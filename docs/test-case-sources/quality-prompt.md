# Prompt: quality test cases (unit, integration, functional, boundary, security, reliability, performance)

This prompt was given unchanged to three models (Antigravity at xhigh effort, Codex at xhigh effort,
Claude Opus 5.5 at high effort). Their raw lists sit beside this file; the merged result is in
`docs/test-cases.md` (sections Q1–Q7).

---

You are a senior QA engineer reviewing a small wallet HTTP API before it ships. Write **test cases**, not
code. Another agent will turn your cases into Vitest tests, so every case must be precise enough to code
without guessing.

## Read first

- `README.md` (the API, errors, idempotency rules), `CONTEXT.md` (domain terms), `docs/adr/*.md`.
- `docs/test-cases.md` — the 101 cases W1–W6 that already exist and pass. **Do not repeat them.** Add only
  what they miss.
- `src/` — Express 5 + Knex (better-sqlite3; pg wired but untested) + Zod 4. Note in particular
  `src/app.ts` (helmet, compression, cors, morgan, `express.json()` with its default 100 kB limit),
  `src/middleware/*`, `src/schemas/*`, `src/services/*`, `src/repositories/*`, `src/tools/id.ts`,
  `src/database/config.ts`, `src/errors/*`.
- `tests/` — the existing tests and helpers (`tests/helpers/*`), to see what is already covered.

## What to cover

Group the cases under these headings, in this order. Prefix each ID with its group.

1. **Q1 Unit** (`Q1-nn`) — pure functions in isolation, no HTTP: Zod schemas (`accountSchemas`,
   `transferSchemas`), the `Idempotency-Key` check, the request fingerprint, `serializeProblem`,
   `AppError.from` / `code`, `createId` / `createIds`, the database config builder, `env.ts`.
2. **Q2 Integration** — HTTP + real database: migrations (up, down, up again on a populated file), the
   database's own constraints (balance ≥ 0, amount > 0, from ≠ to, foreign keys) holding even if the
   service layer were bypassed, a database failure mid-write leaving no partial rows, transactions and
   savepoints in the idempotency path.
3. **Q3 Functional** — end-to-end user journeys across several endpoints (for example: open two
   accounts, fund, pay with a key, retry the payment, read balances, audit the ledger).
4. **Q4 Boundary value analysis** — for **every** input (name, startingBalance, amount, path id, body ids,
   `Idempotency-Key`, request body size), the values just below, at, and just above each limit, plus
   representative values inside. Include the limits W1–W6 do not already test (for example: name exactly
   100 vs 101 characters after trimming, multi-byte characters in a name, 19 vs 20 digit strings, key
   characters `0x20`/`0x21`/`0x7E`/`0x7F`, body just under and over the JSON size limit).
5. **Q5 Security** — OWASP API Top 10 style: security headers from helmet and no `X-Powered-By`; no stack
   trace, SQL or file path in any error body (including a forced 500); 413 for an oversized body; prototype
   pollution keys (`__proto__`, `constructor`); SQL injection strings stored as plain text; bodies sent as
   `text/plain` or form data; unknown routes and methods; header injection; path tricks in ids; regexes that
   cannot be made slow (ReDoS); what the CORS policy is; dependency audit; no secrets in the repository.
6. **Q6 Reliability** — what a client sees when the database fails (500 problem+json, nothing half-written,
   the next request works), restart behaviour beyond W6, repeated identical keyed requests after an error.
7. **Q7 Performance** — budgets that **cannot flake on a CI runner**: prefer counting SQL queries per
   request (via knex's `query` event) over wall-clock time; if you use time, give a generous budget over many
   requests (for example the median of 200 requests) and say why it is safe. Cover every endpoint and the
   idempotent replay path (a replay should not touch the accounts tables).

## Rules

- Every case must be deterministic and run offline in CI with `npm test` (Linux runner, Node 26, SQLite in
  memory or a temp file). No external network, no sleeps, no real clock races.
- State the request exactly (method, path, headers, body as JSON) and the exact expected result (status,
  error suffix like `-002`, body fields, rows written, headers).
- If the current code would **fail** a case you believe is right, still write the case and mark it
  `FAILS-TODAY: <one-line reason>`; a later run will fix the code.
- If the right behaviour is a **product decision** nobody has made (for example the CORS origins, rate
  limits, what a `text/plain` body should return), do not guess: write the case with
  `OPEN: <the question> — recommend: <your answer>`.
- Test behaviour through the public surface (HTTP, or the module's exports for Q1), never private details.
- Quality over count: aim for 50–90 cases in total. No duplicates of W1–W6, no two cases that prove the
  same thing.

## Output

One Markdown document, one table per group, columns:

| ID | Case | Setup and request | Expect | Notes (FAILS-TODAY / OPEN / why it matters) |

End with a short list: the three gaps in the current code you consider most serious, one line each.
