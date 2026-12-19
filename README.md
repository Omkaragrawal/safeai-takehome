# safeai-takehome — a small wallet service

Accounts hold a balance in paise. You can create an account, deposit into it, move money between two
accounts, and read a balance. A balance never goes below zero.

## Run it

Needs Node ≥ 26.14 and npm ≥ 11.21.

```sh
npm ci && npm start
```

The server listens on `http://localhost:3000` and keeps its data in `./wallet.sqlite3`, so it survives a
restart. Every boot runs the migrations. Set `SQLITE_FILE` to use another file.

Tests (in memory, no setup):

```sh
npm test
```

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

Errors are `application/problem+json` with a `code` of the form `WL-<ctrl>-<svc>-<repo>-<err>`:

| Suffix | Status | Meaning                                                   |
| ------ | ------ | --------------------------------------------------------- |
| `-002` | 400    | invalid body, path id or `Idempotency-Key`                |
| `-003` | 400    | malformed JSON                                            |
| `-005` | 404    | account not found (a transfer's `detail` names the field) |
| `-006` | 400    | transfer to the same account                              |
| `-007` | 422    | insufficient funds                                        |
| `-008` | 422    | the balance would pass int64 max                          |
| `-009` | 422    | idempotency key already used for a different request      |

When several apply, the first in this order wins: shape → same account → key reuse → not found (source
first) → insufficient funds → balance limit.

**Idempotency keys.** Every `POST` takes an optional `Idempotency-Key` (1–255 visible ASCII characters).
The same key with the same request replays the stored reply byte for byte, refusals (404, 422) included;
the same key with a different request is `-009`. Keys never expire and no 400 is stored. The effect and its
stored reply commit in one transaction.

## How it works

- Each account stores its balance, and every change also writes a ledger entry (a deposit writes one, a
  transfer writes −amount and +amount). The tests check after every money-moving case that each balance
  equals the sum of its ledger entries and that all balances add up to all deposits. See
  [ADR 0001](docs/adr/0001-stored-balance-plus-double-entry-ledger.md).
- A balance only changes through a conditional `UPDATE` (`balance >= amount` for a debit,
  `balance <= MAX − amount` for a credit), inside the transaction that writes the ledger entries. A
  refused transfer rolls back and leaves no trace.
- Stack: Express 5, Knex on better-sqlite3 (pg also wired), Zod 4, Vitest + supertest.
- Domain terms are in [CONTEXT.md](CONTEXT.md); every test maps to a case in
  [docs/test-cases.md](docs/test-cases.md) (226 tests: accounts, deposits, transfers, idempotency,
  concurrency, restart).

**Concurrency, honestly.** The concurrency tests fire up to 200 requests at once and check that no money
is created or lost and that no balance goes negative. On SQLite all transactions queue on one connection,
so these tests prove the logic is right under interleaved requests, not that it survives true parallel
database races.

## How it was built

I wrote the test-case list, Antigravity wrote a second one, and I merged them into
`docs/test-cases.md`. Codex (GPT, extra-high effort) then wrote all the code, tests first and then the
feature, one slice per pull request. I reviewed every diff, ran lint, typecheck and tests, and sent
changes back (at most two review rounds per slice).

## One thing I'd change

Run the whole suite on Postgres in CI. SQLite serialises everything, so it cannot show two real races
that Postgres would: opposite transfers (A→B and B→A) can deadlock because the debit runs before the
credit, and two requests with one new idempotency key can both miss the lookup. The fixes are small and
marked as `shortcut:` comments (lock both accounts in id order; take an advisory lock on the key), but
without a Postgres run they would be untested.

## frty2

The same patterns would carry over to frty2's APIs. An Assure inspection verdict (pass/fail with photo
proof) or a WAWM message sent to WhatsApp or Slack is an action a client will retry over a flaky network,
so an idempotency key that replays the stored verdict or delivery receipt stops a retry from inspecting
or sending twice. A refusal that changes nothing and an append-only record per change (the ledger here)
give the audit trail an inspection result needs.
