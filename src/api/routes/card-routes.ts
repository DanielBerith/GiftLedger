import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Outcome } from "../../application/money/idempotency.js";
import type { Services } from "../../application/services.js";
import { actorOf, created, idParam } from "../http.js";

const ReplayHeader = "idempotent-replayed";

function keyOf(request: FastifyRequest): unknown {
  return request.headers["idempotency-key"];
}

/** The first answer again for a repeated key, marked as such. */
function answer<T>(reply: FastifyReply, { result, replayed }: Outcome<T>): T {
  if (replayed) {
    reply.header(ReplayHeader, "true");
  }
  return result;
}

export function programmeRoutes(app: FastifyInstance, { programmes }: Services): void {
  const base = "/api/programmes";
  app.get(base, async (request) => programmes.list(request.query));
  app.get(`${base}/:id`, async (request) => programmes.get(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await programmes.create(actorOf(request), request.body)));
  app.put(`${base}/:id`, async (request) => programmes.change(actorOf(request), idParam(request), request.body));
  app.post(`${base}/:id/activate`, async (request) => programmes.setActive(actorOf(request), idParam(request), true));
  app.post(`${base}/:id/deactivate`, async (request) => programmes.setActive(actorOf(request), idParam(request), false));
}

export function cardRoutes(app: FastifyInstance, { cards, money, expiry, reports }: Services): void {
  const base = "/api/cards";
  const one = `${base}/:id`;
  app.get(base, async (request) => cards.list(request.query));
  app.get(`${base}/lookup`, async (request) => cards.lookup(request.query));
  app.get(one, async (request) => cards.get(idParam(request)));
  app.get(`${one}/ledger`, async (request) => cards.ledger(idParam(request), request.query));
  app.post(base, async (request, reply) => created(reply, base, await cards.issue(actorOf(request), request.body)));
  app.post(`${one}/block`, async (request) => cards.block(actorOf(request), idParam(request), request.body));
  app.post(`${one}/unblock`, async (request) => cards.unblock(actorOf(request), idParam(request), request.body));

  app.post(`${one}/activate`, async (request, reply) =>
    answer(reply, await money.activate(actorOf(request), idParam(request), request.body, keyOf(request))),
  );
  app.post(`${one}/top-ups`, async (request, reply) =>
    answer(reply, await money.topUp(actorOf(request), idParam(request), request.body, keyOf(request))),
  );
  app.post(`${one}/redemptions`, async (request, reply) =>
    answer(reply, await money.redeem(actorOf(request), idParam(request), request.body, keyOf(request))),
  );
  app.post(`${one}/refunds`, async (request, reply) =>
    answer(reply, await money.refund(actorOf(request), idParam(request), request.body, keyOf(request))),
  );
  app.post("/api/transfers", async (request, reply) => answer(reply, await money.transfer(actorOf(request), request.body, keyOf(request))));

  app.post("/api/expiry-runs", async (request) => expiry.run(actorOf(request)));
  app.get("/api/reports/summary", async (request) => reports.summary(request.query));
}
