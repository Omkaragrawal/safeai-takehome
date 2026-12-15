# Stored balance plus a double-entry ledger

Each account keeps a stored balance, and every deposit and transfer also writes signed ledger entries (one `+` for a deposit; a `−` and a `+` for a transfer) in the same database transaction. The stored balance makes "never below zero" a single atomic conditional update, so a refused transfer changes nothing. The ledger is the audit trail and makes the money-conservation checks direct: each balance equals the sum of its entries, and the sum of all balances equals the sum of all deposits.

## Considered Options

- **Stored balance only**: simplest, but no record of how a balance came to be and no independent check that money was conserved.
- **Ledger only (balance = sum of entries)**: one source of truth, but the overdraft check becomes read-then-write and needs locking to be safe under concurrent transfers.

## Consequences

There are two representations of the same money. Both are written only together inside one transaction, and tests assert they agree.
