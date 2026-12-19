# safeai-takehome — a small wallet service

Accounts hold a balance in paise. You can create an account, deposit into it, move money between two
accounts, and read a balance. A balance never goes below zero.

## Run it

Needs Node ≥ 26.14 and npm ≥ 11.21.

```sh
npm ci && npm start
```

The server listens on `http://localhost:3000` and keeps its data in `./wallet.sqlite3`, so it survives a
restart. Every boot runs the migrations. `SIGTERM` or `Ctrl+C` stops it cleanly: it finishes the requests
in flight, closes the database and exits 0. If you have a `wallet.sqlite3` from before the
`created_at`/`updated_at` change, delete it first; the migrations were edited in place before release.

| Variable       | Default                                          | Meaning                                                         |
| -------------- | ------------------------------------------------ | --------------------------------------------------------------- |
| `PORT`         | `3000`                                           | `0` picks a free port; the log line shows the one it bound      |
| `SQLITE_FILE`  | `./wallet.sqlite3` (`:memory:` under `npm test`) | where the data lives                                            |
| `CORS_ORIGINS` | none                                             | comma-separated exact origins allowed to call it from a browser |
| `DB_CLIENT`    | `sqlite`                                         | `pg` to use Postgres instead                                    |
| `PG_URL`       | none                                             | Postgres connection URL, used when `DB_CLIENT=pg`               |

Tests (in memory, no setup):

```sh
npm test
```

## Deploy on Render (free)

The repo ships a [`Dockerfile`](Dockerfile) and a Render Blueprint ([`render.yaml`](render.yaml)) for a free
web service backed by your own Postgres. The app runs the migrations itself on every boot, so an empty
database is all it needs.

1. **Postgres.** Create an empty database on any managed Postgres and copy the connection URL your
   provider shows (it starts with `postgres://` and holds the user and password), then add
   `?sslmode=require` to its end. Keep it secret: it goes only into Render's dashboard, never into the
   repo. On Render Postgres, copy the **External Database URL** (host ends in `render.com`). The Internal
   one (host `dpg-…-a`) resolves only for services in the database's region, so from a service in another
   region it fails at boot with `getaddrinfo ENOTFOUND dpg-…-a`.
2. **Render.** In the Render dashboard choose **New → Blueprint**, connect this GitHub repository and pick
   the branch to deploy. Render reads `render.yaml` and asks for `PG_URL`: paste the URL from step 1, then
   apply. The service builds the image and starts; its URL looks like `https://safeai-wallet.onrender.com`.
3. **Check it.**

   ```sh
   curl -s -X POST https://<your-service>.onrender.com/accounts \
     -H 'content-type: application/json' -d '{"name":"Asha","startingBalance":"1000"}'
   ```

Things to know about the free tier:

- It sleeps after 15 minutes without traffic, and the first request after that takes about a minute. A
  free uptime monitor that calls the URL every 10 minutes keeps it awake; one service running all month
  fits in the free 750 hours.
- `render.yaml` puts the service in Render's `singapore` region, the nearest to the Bangalore Postgres
  it was deployed with. Set `region:` (`oregon`, `ohio`, `virginia`, `frankfurt` or `singapore`) to the one
  nearest your database before creating the Blueprint: a transfer makes about 7 database round trips, and
  with the service in Oregon and the database in Bangalore each took about 250 ms. Render cannot move an
  existing service, so changing the region means creating the service again.
- Data lives in Postgres, so it survives restarts, redeploys and sleep.

To run the same image locally against Postgres:

```sh
docker build -t wallet .
docker run --rm -p 10000:10000 -e PORT=10000 -e DB_CLIENT=pg -e PG_URL='postgres://…' wallet
```

CI builds this image and runs it against Postgres 17 on every pull request (`scripts/smoke.ts`: writes,
refusals, an idempotent replay, then a container restart and a read-back), then runs `scripts/races.ts`
against it (see Concurrency below).

## API

Money and ids are JSON **strings of digits** (`"2500"` = ₹25.00), so nothing passes through a float.
Amounts go up to int64 max, `"9223372036854775807"`.

| Request                                                | Reply                                          |
| ------------------------------------------------------ | ---------------------------------------------- |
| `POST /accounts {name, startingBalance?}`              | `201 {id, name, balance}`                      |
| `GET /accounts/:id`                                    | `200 {id, name, balance}`                      |
| `POST /accounts/:id/deposits {amount}`                 | `201 {id, accountId, amount, balance}`         |
| `POST /transfers {fromAccountId, toAccountId, amount}` | `201 {id, fromAccountId, toAccountId, amount}` |

```sh
curl -s -X POST localhost:3000/accounts -H 'content-type: application/json' \
  -d '{"name":"Asha","startingBalance":"1000"}'
curl -s -X POST localhost:3000/transfers -H 'content-type: application/json' \
  -H 'Idempotency-Key: pay-42' \
  -d '{"fromAccountId":"<asha>","toAccountId":"<ravi>","amount":"250"}'
```

A request body must be `application/json` and at most 100 kB. A name is trimmed, then must be 1–100
Unicode characters with no control characters. Every reply carries `Cache-Control: no-store`.

Errors are `application/problem+json` with a `code` of the form `WL-<ctrl>-<svc>-<repo>-<err>` and an
`instance` (the path, without any query string):

| Suffix | Status | Meaning                                                   |
| ------ | ------ | --------------------------------------------------------- |
| `-001` | 404    | no such route                                             |
| `-002` | 400    | invalid body, path id or `Idempotency-Key`                |
| `-003` | 400    | malformed JSON (or a body that claims gzip but is not)    |
| `-004` | 413    | body over 100 kB                                          |
| `-005` | 404    | account not found (a transfer's `detail` names the field) |
| `-006` | 400    | transfer to the same account                              |
| `-007` | 422    | insufficient funds                                        |
| `-008` | 422    | the balance would pass int64 max                          |
| `-009` | 422    | idempotency key already used for a different request      |
| `-010` | 415    | body is not `application/json`, or an unsupported charset |
| `-000` | 500    | server fault (no internals in the reply; logged)          |

When several apply, the first in this order wins: shape → same account → key reuse → not found (source
first) → insufficient funds → balance limit.

**Idempotency keys.** Every `POST` takes an optional `Idempotency-Key` (1–255 visible ASCII characters).
The same key with the same request replays the stored reply byte for byte, refusals (404, 422) included;
the same key with a different request is `-009`. Keys never expire and no 400, 413, 415 or 500 is stored,
so a client can fix the request or retry after a fault under the same key. The effect and its stored
reply commit in one transaction.

## How it works

- Each account stores its balance, and every change also writes a ledger entry (a deposit writes one, a
  transfer writes −amount and +amount in one insert). Ledger entries, deposits, transfers and stored
  replies are append-only; only an account's balance (and its `updated_at`) ever changes. The tests check
  after every money-moving case that each balance equals the sum of its ledger entries and that all
  balances add up to all deposits. See [ADR 0001](docs/adr/0001-stored-balance-plus-double-entry-ledger.md).
- A balance only changes through a conditional `UPDATE` (`balance >= amount` for a debit,
  `balance <= MAX − amount` for a credit), inside the transaction that writes the ledger entries. A
  refused transfer rolls back and leaves no trace. A transfer is 5 SQL statements; a replay is 1.
- CORS is off unless `CORS_ORIGINS` lists origins; helmet's security headers are on every reply.
- Stack: Express 5, Knex on better-sqlite3 (pg also wired), Zod 4, Vitest + supertest.
- Domain terms are in [CONTEXT.md](CONTEXT.md).

## Tests

Every test maps to a case in [docs/test-cases.md](docs/test-cases.md): 351 tests in all.

- **W1–W6:** accounts, deposits, transfers, idempotency keys, concurrency, restart.
- **Q1–Q7:** unit, integration (migrations, database constraints, faults injected mid-write), functional
  journeys (including a 400-step seeded run checked against a model), boundary values, security (OWASP
  API style: headers, leaks, size limits, media types, path tricks, prototype pollution, CORS, a secret
  scan), reliability (faults, restarts, broken storage, graceful shutdown) and performance (exact SQL
  statement counts per request, index-only query plans at 5,000 rows, a median latency budget).

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs lint, typecheck and the full suite on
every pull request, and `npm audit` for high or critical advisories as its own job.

**Concurrency, honestly.** The concurrency tests fire up to 200 requests at once and check that no money
is created or lost and that no balance goes negative. On SQLite all transactions queue on one connection,
so these tests prove the logic is right under interleaved requests, not that it survives true parallel
database races. Those are covered on Postgres by `scripts/races.ts`, which CI runs against the Docker image:
three rounds of 40 opposite-direction transfers between two accounts and 20 parallel requests sharing one
`Idempotency-Key`, each expecting every reply to be 201 and the money to move exactly once.

## How it was built

I wrote the test-case list, Antigravity wrote a second one, and I merged them into
`docs/test-cases.md`. Codex (GPT, extra-high effort) then wrote all the code, tests first and then the
feature, one slice per pull request. I reviewed every diff, ran lint, typecheck and tests, and sent
changes back (at most three review rounds per slice). For the quality pass, one prompt went to Opus,
Codex and Antigravity; their three lists are kept in `docs/test-case-sources/` and merged into the Q
cases, and Codex wrote the tests and the fixes they exposed.

## Not built

- **Authentication and authorisation.** Anyone who knows an account id can read it and move its money. A
  real deployment needs callers to authenticate and to own the accounts they touch, with idempotency keys
  scoped per caller.
- **Rate limiting.** Left to a gateway in front of the service.

## One thing I'd change

Run the whole suite on Postgres in CI. SQLite serialises everything, so it hid two real races that the
live test on Postgres found: opposite transfers (A→B and B→A) deadlocked, and parallel requests with one
new idempotency key all missed the lookup and all but one failed with a 500. Both are fixed: a transfer
locks both accounts in id order before changing either balance, and a request whose key was saved first
by a parallel request rolls back and runs once more, replaying the stored reply. `scripts/races.ts` checks
both on Postgres, but the 351 tests still run only on SQLite.

## frty2

The same patterns would carry over to frty2's APIs. An Assure inspection verdict (pass/fail with photo
proof) or a WAWM message sent to WhatsApp or Slack is an action a client will retry over a flaky network,
so an idempotency key that replays the stored verdict or delivery receipt stops a retry from inspecting
or sending twice. A refusal that changes nothing and an append-only record per change (the ledger here)
give the audit trail an inspection result needs.
