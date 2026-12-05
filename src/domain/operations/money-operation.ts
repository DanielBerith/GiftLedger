import { AggregateRoot } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";

export const OperationKinds = ["Activation", "TopUp", "Redemption", "Refund", "Transfer"] as const;
export type OperationKind = (typeof OperationKinds)[number];

export interface MoneyOperationState {
  id: number;
  version: number;
  key: string;
  kind: OperationKind;
  /** The request in a fixed form, to tell the same request from another one with the key. */
  fingerprint: string;
  /** The answer the operation gave. */
  response: unknown;
  recordedAt: string;
}

/** A money operation done under an idempotency key, so the same request sent again gets the same answer. */
export class MoneyOperation extends AggregateRoot {
  static readonly KeyMaxLength = 100;

  readonly state: Readonly<MoneyOperationState>;

  private constructor(state: MoneyOperationState) {
    super(state.id, state.version);
    this.state = { ...state };
  }

  static record(key: string, kind: OperationKind, fingerprint: string, response: unknown, now: Date): MoneyOperation {
    return new MoneyOperation({
      id: 0,
      version: 0,
      key,
      kind,
      fingerprint,
      response: structuredClone(response),
      recordedAt: now.toISOString(),
    });
  }

  static restore(state: MoneyOperationState): MoneyOperation {
    return new MoneyOperation(state);
  }

  /** The first answer, for the same request sent again; another request under the key breaks a rule. */
  replay(kind: OperationKind, fingerprint: string): unknown {
    if (kind !== this.state.kind || fingerprint !== this.state.fingerprint) {
      throw new BusinessRuleError("idempotency_key_reused", `Idempotency key ${this.state.key} was used for another request.`, {
        extensions: { kind: this.state.kind },
      });
    }
    return structuredClone(this.state.response);
  }
}
