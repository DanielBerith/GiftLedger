import { round } from "../common/numbers.js";
import type { EntryKind } from "../cards/card.js";

/** The sum of one kind of entry of a programme, before the period or within it. */
export interface EntryTotal {
  programmeId: number;
  kind: EntryKind;
  beforePeriod: boolean;
  amount: number;
}

export interface CardCount {
  programmeId: number;
  issued: number;
  activated: number;
}

export interface Summary {
  cardsIssued: number;
  cardsActivated: number;
  /** What the cards held when the period began. */
  openingBalance: number;
  /** Activations and top-ups. */
  loaded: number;
  refunded: number;
  transferredIn: number;
  redeemed: number;
  transferredOut: number;
  expired: number;
  /** What the cards held when the period ended: the money still owed to card holders. */
  outstanding: number;
}

export interface ProgrammeSummary extends Summary {
  programmeId: number;
}

const empty = (): Summary => ({
  cardsIssued: 0,
  cardsActivated: 0,
  openingBalance: 0,
  loaded: 0,
  refunded: 0,
  transferredIn: 0,
  redeemed: 0,
  transferredOut: 0,
  expired: 0,
  outstanding: 0,
});

const fieldOf: Record<EntryKind, keyof Summary> = {
  Activation: "loaded",
  TopUp: "loaded",
  Refund: "refunded",
  TransferIn: "transferredIn",
  Redemption: "redeemed",
  TransferOut: "transferredOut",
  Expiry: "expired",
};

/**
 * What came onto the cards of each programme in a period and what left them, from the totals of their entries.
 * Money leaving is shown as a positive amount. Opening balance plus what came on less what left is the outstanding
 * balance at the end, which is the sum of every entry up to then.
 */
export function summaryOf(
  programmeIds: readonly number[],
  totals: readonly EntryTotal[],
  counts: readonly CardCount[],
): { programmes: ProgrammeSummary[]; total: Summary } {
  const programmes = programmeIds.map((programmeId): ProgrammeSummary => {
    const summary = empty();
    for (const total of totals.filter((one) => one.programmeId === programmeId)) {
      if (total.beforePeriod) {
        summary.openingBalance = round(summary.openingBalance + total.amount);
      } else {
        const field = fieldOf[total.kind];
        summary[field] = round(summary[field] + Math.abs(total.amount));
      }
    }
    const count = counts.find((one) => one.programmeId === programmeId);
    summary.cardsIssued = count?.issued ?? 0;
    summary.cardsActivated = count?.activated ?? 0;
    summary.outstanding = round(
      summary.openingBalance +
        summary.loaded +
        summary.refunded +
        summary.transferredIn -
        summary.redeemed -
        summary.transferredOut -
        summary.expired,
    );
    return { programmeId, ...summary };
  });
  const total = empty();
  for (const programme of programmes) {
    for (const field of Object.keys(total) as (keyof Summary)[]) {
      total[field] = round(total[field] + programme[field]);
    }
  }
  return { programmes, total };
}
