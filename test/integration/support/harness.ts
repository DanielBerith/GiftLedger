import { buildApp, type App } from "../../../src/api/app.js";
import type { CardNumbers } from "../../../src/application/cards/card-numbers.js";
import { cardCode } from "../../../src/domain/cards/card-code.js";
import { atTime } from "../../../src/domain/common/dates.js";
import { applyMigrations, openDatabase } from "../../../src/infrastructure/persistence/database.js";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { GiftTerms } from "../../unit/support/test-data.js";
import { created, EventRecorder, ok, TestClient, type ApiResponse } from "./client.js";

/** Monday 16 March 2026: a gift card activated today lasts until 16 March 2027, a promotional one until 16 April. */
export const StartTime = new Date("2026-03-16T09:00:00Z");
export const EventTypes = ["CardActivated", "CardRedeemed", "BalanceLow", "CardExpired"] as const;

/**
 * Programme 1 (GIFT) has the unit tests' terms: 12 months, loads of 10.00 to 500.00, at most 1,000.00 on a card and
 * low at 20.00. Programme 2 (PROMO) lasts a month, loads 5.00 to 100.00, holds at most 100.00 and has no low mark.
 */
export const Ids = { gift: 1, promo: 2 };

const FirstSerial = 100_000_000_000_000;

/** The code of the <n>th card the test issues. */
export function codeOf(n: number): string {
  return cardCode(String(FirstSerial + n));
}

/** Serials one after another, so the cards of a test have known codes. */
export class SequenceCardNumbers implements CardNumbers {
  #issued = 0;

  next(): string {
    this.#issued++;
    return String(FirstSerial + this.#issued);
  }
}

export interface TestApp {
  app: App;
  clock: ManualClock;
  client: TestClient;
  api: GiftApi;
  events: EventRecorder;
  close(): Promise<void>;
}

/** The API on an in-memory database of its own, with a clock that moves only when told to. */
export async function startApp(options: { seed?: boolean; cardNumbers?: CardNumbers } = {}): Promise<TestApp> {
  const database = openDatabase(":memory:");
  applyMigrations(database);
  const clock = new ManualClock(StartTime);
  const app = buildApp({ database, clock, cardNumbers: options.cardNumbers ?? new SequenceCardNumbers() });
  if (options.seed) {
    await seedSampleData(app.servicesAt, clock);
  } else {
    await app.services.programmes.create("setup", { code: "GIFT", ...GiftTerms });
    await app.services.programmes.create("setup", {
      code: "PROMO",
      name: "Promotional card",
      expiryMonths: 1,
      minLoad: 5,
      maxLoad: 100,
      maxBalance: 100,
      lowBalanceAt: 0,
    });
  }
  const events = new EventRecorder();
  for (const type of EventTypes) {
    app.events.register(type, events.handle);
  }
  await app.server.ready();
  const client = new TestClient(app.server);
  return { app, clock, client, api: new GiftApi(client, clock), events, close: () => app.server.close() };
}

export interface MoneyOptions {
  /** The idempotency key; a new one unless told. */
  key?: string;
  reference?: string | null;
}

/** Shortcuts over HTTP. */
export class GiftApi {
  readonly client: TestClient;
  readonly #clock: ManualClock;
  #keys = 0;

  constructor(client: TestClient, clock: ManualClock) {
    this.client = client;
    this.#clock = clock;
  }

  /** Moves the clock on to <hour> o'clock on <date>. */
  on(date: string, hour = 9): void {
    this.#clock.set(atTime(date, hour));
  }

  newKey(): string {
    this.#keys++;
    return `key-${this.#keys}`;
  }

  /** Posts a money operation with an idempotency key. */
  send(url: string, body: object, key = this.newKey()): Promise<ApiResponse> {
    return this.client.post(url, body, { "idempotency-key": key });
  }

  async issue(programmeId = Ids.gift): Promise<any> {
    return created(await this.client.post("/api/cards", { programmeId }));
  }

  activate(id: number, amount: number, options: MoneyOptions = {}): Promise<ApiResponse> {
    return this.send(`/api/cards/${id}/activate`, { amount, reference: options.reference }, options.key);
  }

  /** A new card on the programme, activated with <amount>. */
  async activated(amount = 100, programmeId = Ids.gift): Promise<any> {
    const card = await this.issue(programmeId);
    return ok(await this.activate(card.id, amount)).card;
  }

  topUp(id: number, amount: number, options: MoneyOptions = {}): Promise<ApiResponse> {
    return this.send(`/api/cards/${id}/top-ups`, { amount, reference: options.reference }, options.key);
  }

  redeem(id: number, amount: number, options: MoneyOptions = {}): Promise<ApiResponse> {
    return this.send(`/api/cards/${id}/redemptions`, { amount, reference: options.reference }, options.key);
  }

  /** Redeems <amount> and gives the new ledger entry's id. */
  async redemption(id: number, amount: number): Promise<number> {
    return ok(await this.redeem(id, amount)).entry.id;
  }

  refund(id: number, redemptionId: number, amount: number, options: MoneyOptions = {}): Promise<ApiResponse> {
    return this.send(`/api/cards/${id}/refunds`, { redemptionId, amount, reference: options.reference }, options.key);
  }

  transfer(fromCardId: number, toCardId: number, amount: number, options: MoneyOptions = {}): Promise<ApiResponse> {
    return this.send("/api/transfers", { fromCardId, toCardId, amount, reference: options.reference }, options.key);
  }

  block(id: number, reason = "Reported lost"): Promise<ApiResponse> {
    return this.client.post(`/api/cards/${id}/block`, { reason });
  }

  card(id: number): Promise<any> {
    return this.client.getOk(`/api/cards/${id}`);
  }

  async ledger(id: number, query = ""): Promise<any[]> {
    return (await this.client.getOk(`/api/cards/${id}/ledger${query}`)).items;
  }

  async expiryRun(): Promise<any> {
    return ok(await this.client.post("/api/expiry-runs"));
  }

  async ids(url: string): Promise<number[]> {
    return (await this.client.getOk(url)).items.map((item: { id: number }) => item.id);
  }
}
