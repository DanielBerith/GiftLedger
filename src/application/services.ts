import { AuditService } from "./audit/audit-service.js";
import type { CardNumbers } from "./cards/card-numbers.js";
import { CardService } from "./cards/card-service.js";
import { ExpiryService } from "./cards/expiry-service.js";
import { MoneyService } from "./money/money-service.js";
import { ProgrammeService } from "./programmes/programme-service.js";
import { ReportService } from "./reports/report-service.js";
import type { AppUnitOfWork, Repositories } from "./repositories.js";

export interface Services {
  programmes: ProgrammeService;
  cards: CardService;
  money: MoneyService;
  expiry: ExpiryService;
  reports: ReportService;
  audit: AuditService<Repositories>;
}

export function createServices(uow: AppUnitOfWork, numbers: CardNumbers): Services {
  return {
    programmes: new ProgrammeService(uow),
    cards: new CardService(uow, numbers),
    money: new MoneyService(uow),
    expiry: new ExpiryService(uow),
    reports: new ReportService(uow),
    audit: new AuditService(uow),
  };
}
