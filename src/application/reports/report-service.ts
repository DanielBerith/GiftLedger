import { z } from "zod";
import { dateOf } from "../../domain/common/dates.js";
import { summaryOf, type ProgrammeSummary, type Summary } from "../../domain/reports/summary.js";
import { checkDateRange, parse, query } from "../common/validation.js";
import { programmeWith, type AppUnitOfWork } from "../repositories.js";

const summaryQuery = z
  .object({ from: query.date(), to: query.date(), programmeId: query.id() })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

export interface SummaryReport {
  from: string | null;
  to: string;
  programmes: (ProgrammeSummary & { programmeCode: string })[];
  total: Summary;
}

export class ReportService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  /** Issued, loaded, redeemed, expired and outstanding amounts per programme, for a period up to today unless told. */
  summary(input: unknown): SummaryReport {
    const filter = parse(summaryQuery, input);
    return this.#uow.read((tx) => {
      const period = { from: filter.from ?? null, to: filter.to ?? dateOf(tx.now), programmeId: filter.programmeId };
      const programmes = filter.programmeId === undefined ? tx.programmes.all() : [programmeWith(tx, filter.programmeId)];
      const summary = summaryOf(
        programmes.map((programme) => programme.id),
        tx.cards.entryTotals(period),
        tx.cards.cardCounts(period),
      );
      return {
        from: period.from,
        to: period.to,
        programmes: summary.programmes.map((row) => ({ ...row, programmeCode: programmeWith(tx, row.programmeId).code })),
        total: summary.total,
      };
    });
  }
}
