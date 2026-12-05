import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import type { CardNumbers } from "../application/cards/card-numbers.js";
import type { Clock } from "../application/common/ports.js";
import type { Repositories } from "../application/repositories.js";
import { createServices, type Services } from "../application/services.js";
import { RandomCardNumbers } from "../infrastructure/cards/random-card-numbers.js";
import { EventDispatcher } from "../infrastructure/events/event-dispatcher.js";
import type { AppDatabase } from "../infrastructure/persistence/database.js";
import { createRepositories } from "../infrastructure/persistence/repositories.js";
import { SqliteUnitOfWork } from "../infrastructure/persistence/unit-of-work.js";
import { registerJsonBodies } from "./http.js";
import { registerProblemHandling } from "./problems.js";
import { auditRoutes } from "./routes/audit-routes.js";
import { cardRoutes, programmeRoutes } from "./routes/card-routes.js";

export interface AppOptions {
  database: AppDatabase;
  clock: Clock;
  /** Where card codes come from; random unless a test needs them known. */
  cardNumbers?: CardNumbers;
  logger?: FastifyServerOptions["logger"];
}

export interface App {
  server: FastifyInstance;
  services: Services;
  events: EventDispatcher;
  /** Services that read the time from another clock, used to replay the sample history. */
  servicesAt(clock: Clock): Services;
}

export function buildApp(options: AppOptions): App {
  const server = Fastify({ logger: options.logger ?? false });
  const events = new EventDispatcher((message, error) => server.log.error({ err: error }, message));
  const numbers = options.cardNumbers ?? new RandomCardNumbers();
  const servicesAt = (clock: Clock) =>
    createServices(new SqliteUnitOfWork<Repositories>(options.database, clock, events, createRepositories), numbers);
  const services = servicesAt(options.clock);

  registerJsonBodies(server);
  registerProblemHandling(server);
  programmeRoutes(server, services);
  cardRoutes(server, services);
  auditRoutes(server, services.audit);
  server.addHook("onClose", async () => options.database.close());
  return { server, services, events, servicesAt };
}
