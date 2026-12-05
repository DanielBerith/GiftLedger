# GiftLedger

Gift cards: card programmes with an expiry in months, load limits and a maximum balance; cards with a generated
code that ends in a check digit; activation, top-ups, redemptions in part or in full, refunds to the card and
transfers between cards, each kept as a ledger entry and each made once per idempotency key; blocking with a
reason, a daily expiry job and a report of issued, redeemed, expired and outstanding totals.

Backend only: a TypeScript HTTP API on Node.js with Fastify, Drizzle ORM and SQLite
(better-sqlite3), split into domain, application, infrastructure and api layers, with Vitest
unit and integration tests.

## How the cards work

| Part | Rule |
| --- | --- |
| Programme | A code, a name, how many months a card lasts after activation (1 to 120), the smallest and largest load, the most a card can hold and a low-balance mark (0 for none). New limits apply from the next operation; expiry dates already set stay. A programme switched off takes no new cards, activations, top-ups or transfers in; its cards can still be spent, refunded and transferred from |
| Card code | 16 digits: 15 drawn from a cryptographic random source and a Luhn check digit. A lookup accepts spaces and dashes and refuses a code with a wrong check digit before it searches; the check digit catches every mistyped digit and every swap of two neighbouring digits except 09 and 90 |
| Statuses | Inactive → Active on activation; Active → Blocked → Active by blocking and unblocking, each with a reason; Active or Blocked → Expired by the expiry run. Expired is final, and an inactive card never expires |
| Activation | The first load, once per card, from the programme's minimum to its maximum load. The card expires the programme's number of months later and can be used to the end of that day |
| Top-up | A load from the minimum to the maximum load that leaves the card within the maximum balance |
| Redemption | Any amount up to the balance, in part or in full |
| Refund | Part or all of an earlier redemption of the same card, up to what it paid less what was refunded already. The money goes back on the card, so the maximum balance does not apply |
| Transfer | From one usable card to another whose programme is active, within the maximum balance of the receiving card; one entry on each card, each naming the other |
| Ledger | Every movement is an entry with a signed amount, the balance after it and the operation's key; the balance is the sum of the entries. The cards table keeps a copy of the balance for searching, written with the entries in the same transaction |
| Idempotency key | Every money operation needs an `Idempotency-Key` header: up to 100 letters, digits, dots, colons, dashes and underscores. The same request with the same key gets the first answer again, with `Idempotent-Replayed: true`, and moves nothing; another request with the key is refused (`422`, `idempotency_key_reused`). A request that failed keeps nothing, so it can be sent again with its key |
| Two at once | Every write runs in one SQLite transaction that takes the write lock before it reads the card, and saving a card checks its version, so two redemptions at once are paid one after the other from the real balance and the one that would overdraw the card is refused |
| Expiry | Cards whose last day has passed, active or blocked, expire; what they still hold is written off with an `Expiry` entry. A card can't be used after its last day even before the job has run |
| Low balance | A redemption or transfer out that takes a card from above its programme's mark to the mark or below, but not to zero, raises `BalanceLow` |
| Summary | Per programme and in total, for a period that runs to today unless told: cards issued and activated in it, the balance at its start, then loaded (activations and top-ups), refunded, transferred in, redeemed, transferred out and expired, and what the cards hold at its end |

## What is built

- **Programmes** with their limits, switched on and off.
- **Cards** issued with a new code, found by id or by their code as typed, listed by programme, status, part of
  the code, whether they hold money and expiry date; blocked and unblocked with a reason.
- **Money operations**: activation, top-up, redemption, refund to the card and transfer between cards, each with
  an idempotency key and each answering with the card and its new ledger entry.
- **Ledger** per card, the latest entry first, by kind and day.
- **Expiry job** that runs every day at `DAILY_JOB_TIME` and on request with `POST /api/expiry-runs`.
- **Summary report** of issued, loaded, redeemed, expired and outstanding totals, per programme and in total.
- **Audit trail**: every insert, update and delete is written to an audit table in the same transaction, with the
  changed values, the time and the actor from the `X-Actor` header. Entity types are the class names, such as
  `Programme`, `Card`, `LedgerEntry` and `MoneyOperation`.
- **Domain events**, published after the transaction commits to any handler registered on the event dispatcher:
  - `CardActivated`, with the amount loaded and the expiry date;
  - `CardRedeemed`, with the amount paid, the balance left and the reference;
  - `BalanceLow`, when a redemption or transfer out takes a card to its programme's low-balance mark or below;
  - `CardExpired`, with the amount written off.

  The server only logs them; they are the hook for the features below.
- **Lists**: every list endpoint supports filters plus `page` and `pageSize` (max 100).
- **Seed data**: 150 days up to yesterday, replayed through the same rules with the expiry job every night: four programmes
  (gift, promotional, corporate, and a legacy one switched off on day 60) and 24 cards. Four were never activated;
  others were spent in part and in full, topped up to the maximum balance, refunded in full and in part and
  transferred in part and in full. One is blocked, one was blocked and unblocked, promotional cards expired with a
  balance written off, with nothing left and while blocked, some cards are below their low-balance mark, and one
  redemption was sent twice with the same idempotency key.

## Not built yet

These are deliberately left for later. The domain events above and the design leave room for them:

- PIN protection
- Bulk issue
- Multi-currency
- Fraud checks
- Till integration

Authentication is also outside the current scope: the `X-Actor` header only labels audit entries. Amounts have no
currency; they are kept in whole cents. Idempotency keys are kept with the answers they gave and are not cleared.

## Requirements

- Node.js 22 or later, with npm

## Build, run and test

From the repository root:

```bash
npm install
npm run build
npm test
npm start
```

`npm test` runs the unit and integration tests; `npm run test:unit` and `npm run test:integration` run one
group, and `npm run typecheck` checks the types of the source and the tests. `npm run dev` starts the API
from the TypeScript sources without a build.

The API listens on `http://localhost:5110`. On start-up it applies the migrations in `drizzle/` to a SQLite
file named `giftledger.db` in the current folder, then loads the seed data if the database is empty. Delete
the file to start over.

Settings are read from environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `5110` | Port to listen on |
| `HOST` | `127.0.0.1` | Address to listen on |
| `DATABASE_PATH` | `giftledger.db` | SQLite database file |
| `SEED_SAMPLE_DATA` | `true` | Load sample data into an empty database |
| `DAILY_JOB_ENABLED` | `true` | Run the expiry job every day |
| `DAILY_JOB_TIME` | `00:30` | Time of day (`HH:mm`, UTC) of the expiry job |
| `LOG_LEVEL` | `info` | Log level (`fatal`, `error`, `warn`, `info`, `debug`) |

To add a migration after changing `src/infrastructure/persistence/schema.ts`:

```bash
npm run db:generate
```

## Example requests

The ids refer to the seed data in a new database: programme 1 (`GIFT`) loads 10.00 to 500.00 and holds at most
1,000.00, card 2 is an active gift card that holds nothing, and the seed has 24 cards and 47 ledger entries, so the
new card gets id 25 and its first entries ids 48 onwards. Card codes are random, so the lookup reads the new
card's code first.

```bash
# The programmes and what every card has taken and holds so far
curl http://localhost:5110/api/programmes
curl http://localhost:5110/api/reports/summary

# A new gift card is issued inactive, then found by its code as a customer would type it
curl -X POST http://localhost:5110/api/cards -H "X-Actor: user2" -H "Content-Type: application/json" -d '{"programmeId":1}'
CODE=$(curl -s http://localhost:5110/api/cards/25 | grep -o '"code":"[0-9]*"' | cut -d'"' -f4)
curl "http://localhost:5110/api/cards/lookup?code=${CODE:0:4}-${CODE:4:4}-${CODE:8:4}-${CODE:12:4}"

# Activated with 100.00; the same request sent again gets the same answer, marked as a replay, and loads nothing
curl -X POST http://localhost:5110/api/cards/25/activate -H "X-Actor: user2" -H "Idempotency-Key: sale-0001" \
     -H "Content-Type: application/json" -d '{"amount":100,"reference":"SALE-0001"}'
curl -i -X POST http://localhost:5110/api/cards/25/activate -H "X-Actor: user2" -H "Idempotency-Key: sale-0001" \
     -H "Content-Type: application/json" -d '{"amount":100,"reference":"SALE-0001"}'

# A load above the programme's maximum is refused (422); a top-up of 200.00 brings the card to 300.00
curl -X POST http://localhost:5110/api/cards/25/top-ups -H "X-Actor: user2" -H "Idempotency-Key: sale-0002" \
     -H "Content-Type: application/json" -d '{"amount":600}'
curl -X POST http://localhost:5110/api/cards/25/top-ups -H "X-Actor: user2" -H "Idempotency-Key: sale-0003" \
     -H "Content-Type: application/json" -d '{"amount":200}'

# A payment of 120.00 (entry 50); more than the card holds is refused (422), and so is the first key with
# another amount (422); then 20.00 of the payment is refunded to the card
curl -X POST http://localhost:5110/api/cards/25/redemptions -H "X-Actor: till-01" -H "Idempotency-Key: till-01-0001" \
     -H "Content-Type: application/json" -d '{"amount":120,"reference":"TILL-0001"}'
curl -X POST http://localhost:5110/api/cards/25/redemptions -H "X-Actor: till-01" -H "Idempotency-Key: till-01-0002" \
     -H "Content-Type: application/json" -d '{"amount":500}'
curl -X POST http://localhost:5110/api/cards/25/redemptions -H "X-Actor: till-01" -H "Idempotency-Key: till-01-0001" \
     -H "Content-Type: application/json" -d '{"amount":125,"reference":"TILL-0001"}'
curl -X POST http://localhost:5110/api/cards/25/refunds -H "X-Actor: till-01" -H "Idempotency-Key: till-01-0003" \
     -H "Content-Type: application/json" -d '{"redemptionId":50,"amount":20,"reference":"RETURN-0001"}'

# 50.00 moves to card 2, which leaves 150.00 on card 25
curl -X POST http://localhost:5110/api/transfers -H "X-Actor: user2" -H "Idempotency-Key: move-0001" \
     -H "Content-Type: application/json" -d '{"fromCardId":25,"toCardId":2,"amount":50}'

# Blocked, a payment is refused (422) until the card is unblocked
curl -X POST http://localhost:5110/api/cards/25/block -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"reason":"Reported lost"}'
curl -X POST http://localhost:5110/api/cards/25/redemptions -H "X-Actor: till-01" -H "Idempotency-Key: till-01-0004" \
     -H "Content-Type: application/json" -d '{"amount":10}'
curl -X POST http://localhost:5110/api/cards/25/unblock -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"reason":"Found by the holder"}'

# The card's ledger, the expiry job run now, the cards that expired, and the gift programme's summary
curl http://localhost:5110/api/cards/25/ledger
curl -X POST http://localhost:5110/api/expiry-runs -H "X-Actor: user1"
curl "http://localhost:5110/api/cards?status=Expired"
curl "http://localhost:5110/api/reports/summary?programmeId=1"

# Corporate cards that still hold money, and the history of the new card
curl "http://localhost:5110/api/cards?programmeId=3&hasBalance=true"
curl "http://localhost:5110/api/audit?entityType=Card&entityId=25"
```

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET, POST | `/api/programmes` | List programmes (`search`, `isActive`), or create one |
| GET, PUT | `/api/programmes/{id}` | Read a programme, or change its name and limits |
| POST | `/api/programmes/{id}/activate`, `/api/programmes/{id}/deactivate` | Switch a programme on or off |
| GET, POST | `/api/cards` | List cards (`programmeId`, `status`, `search`, `hasBalance`, `expiresBefore`), or issue one |
| GET | `/api/cards/{id}` | Read a card with its balance |
| GET | `/api/cards/lookup` | Find a card by its `code`, with or without spaces and dashes |
| GET | `/api/cards/{id}/ledger` | The card's ledger entries, the latest first (`kind`, `from`, `to`) |
| POST | `/api/cards/{id}/activate` | Activate a card with its first load |
| POST | `/api/cards/{id}/top-ups` | Load more money onto a card |
| POST | `/api/cards/{id}/redemptions` | Pay from a card |
| POST | `/api/cards/{id}/refunds` | Refund part or all of a redemption to the card |
| POST | `/api/transfers` | Move money from one card to another |
| POST | `/api/cards/{id}/block`, `/api/cards/{id}/unblock` | Block or unblock a card, with a `reason` |
| POST | `/api/expiry-runs` | Expire the cards whose last day has passed, now |
| GET | `/api/reports/summary` | Issued, loaded, redeemed, expired and outstanding totals (`from`, `to`, `programmeId`) |
| GET | `/api/audit` | The audit trail (`entityType`, `entityId`, `action`, `actor`, `from`, `to`) |

Errors use problem details:

- `400` for invalid input, with field errors, and for unreadable bodies or query values.
- `404` for unknown records.
- `409` for invalid status changes, with a `code`, and for duplicates and stale updates.
- `422` for broken business rules, with a `code` such as `insufficient_balance`, `invalid_load`, `balance_limit`, `card_blocked`, `card_expired` or `idempotency_key_reused`.

## Project layout

```
src/
  domain/          Programmes, cards and their codes, the ledger, money operations and the summary
  application/     Use cases, request validation, paging, DTOs, repository ports
  infrastructure/  Drizzle schema and repositories, change tracking with audit, events, the daily expiry job, seed data
  api/             Fastify routes, error mapping, settings, server start-up
drizzle/           Generated SQL migrations
test/
  unit/            Domain and validation rules, no database
  integration/     The HTTP API against an in-memory SQLite database, including concurrent requests
```

The calculations live in plain functions and classes without database access. Routes only read the request
and call an application service. Times come from a `Clock`, so tests use a manual clock.

## License

Released under the MIT License. See [LICENSE](LICENSE).
