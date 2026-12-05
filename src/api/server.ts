import { SystemActor } from "../application/common/ports.js";
import type { BalanceLow, CardActivated, CardExpired, CardRedeemed } from "../domain/cards/card.js";
import { DailyJob } from "../infrastructure/jobs/daily-job.js";
import { applyMigrations, openDatabase } from "../infrastructure/persistence/database.js";
import { seedSampleData } from "../infrastructure/seeding/sample-data.js";
import { SystemClock } from "../infrastructure/time/clocks.js";
import { buildApp } from "./app.js";
import { readBoolean, readInteger, readText, readTimeOfDay } from "./settings.js";

const env = process.env;
const port = readInteger(env, "PORT", 5110, 1, 65535);
const host = readText(env, "HOST", "127.0.0.1");
const databasePath = readText(env, "DATABASE_PATH", "giftledger.db");
const seed = readBoolean(env, "SEED_SAMPLE_DATA", true);
const jobEnabled = readBoolean(env, "DAILY_JOB_ENABLED", true);
const minuteOfDay = readTimeOfDay(env, "DAILY_JOB_TIME", "00:30");
const level = readText(env, "LOG_LEVEL", "info");

const database = openDatabase(databasePath);
applyMigrations(database);
const clock = new SystemClock();
const { server, services, events, servicesAt } = buildApp({ database, clock, logger: { level } });

if (seed) {
  const seeded = await seedSampleData(servicesAt, clock);
  server.log.info(seeded ? "Sample data added." : "Sample data already present.");
}

events.register<CardActivated>("CardActivated", (e) =>
  server.log.info(`Card ${e.cardId} activated with ${e.amount}, expiring after ${e.expiresOn}.`),
);
events.register<CardRedeemed>("CardRedeemed", (e) => server.log.info(`Card ${e.cardId} paid ${e.amount}; ${e.balance} left.`));
events.register<BalanceLow>("BalanceLow", (e) =>
  server.log.info(`Card ${e.cardId} is down to ${e.balance}, at or below ${e.lowBalanceAt}.`),
);
events.register<CardExpired>("CardExpired", (e) =>
  server.log.info(`Card ${e.cardId} expired after ${e.expiresOn}; ${e.writtenOff} written off.`),
);

if (jobEnabled) {
  const job = new DailyJob({
    name: "Card expiry",
    clock,
    minuteOfDay,
    work: async () => {
      const { expired } = await services.expiry.run(SystemActor);
      return `${expired.length} cards expired`;
    },
    logger: { info: (message) => server.log.info(message), error: (message, error) => server.log.error({ err: error }, message) },
  });
  job.start();
  server.addHook("onClose", async () => job.stop());
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void server.close().then(() => process.exit(0));
  });
}

await server.listen({ port, host });
