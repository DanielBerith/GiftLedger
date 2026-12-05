import { MoneyOperation, type OperationKind } from "../../domain/operations/money-operation.js";
import type { Tx } from "../repositories.js";

export interface Outcome<T> {
  result: T;
  /** True when the key was used before and this is the first answer again. */
  replayed: boolean;
}

/**
 * Runs a money operation once per idempotency key. The same request sent again under the key gets the first answer
 * and changes nothing; another request under the key is refused. A failed operation stores nothing, so it can be
 * retried with its key.
 */
export function once<T>(tx: Tx, key: string, kind: OperationKind, request: object, work: () => T): Outcome<T> {
  const fingerprint = JSON.stringify(request);
  const earlier = tx.operations.find(key);
  if (earlier) {
    return { result: earlier.replay(kind, fingerprint) as T, replayed: true };
  }
  const result = work();
  tx.operations.add(MoneyOperation.record(key, kind, fingerprint, result, tx.now));
  return { result, replayed: false };
}
