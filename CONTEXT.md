# Wallet

A small wallet service: accounts hold money in paise, and money moves into them and between them.

## Language

**Account**:
A named holder of money with exactly one balance. Names need not be unique; an account is identified by its id.
_Avoid_: wallet, user, customer

**Starting balance**:
Paise given when an account is created. It is recorded as that account's first deposit, so no money appears from nowhere.
_Avoid_: initial balance, opening balance

**Paise**:
The only unit of money: a whole, non-negative count of paise (100 paise = ₹1). There are no fractions of a paisa and no other currency.
_Avoid_: rupees, cents, decimal amounts

**Balance**:
The paise an account holds right now. It is never below zero.
_Avoid_: funds, available amount

**Deposit**:
Money entering an account from outside the system.
_Avoid_: top-up, credit, load

**Transfer**:
Money moving from one account to a different account, all or nothing.
_Avoid_: payment, send, transaction

**Refused transfer**:
A transfer the service rejects, for example because the source balance is too low. A refused transfer moves no money.
_Avoid_: failed transfer, declined payment

**Ledger entry**:
A signed paise amount recorded against one account for one deposit or transfer. A deposit makes one entry (+); a transfer makes two (− on the source, + on the destination). An account's balance always equals the sum of its ledger entries.
_Avoid_: transaction, movement, journal line

**Idempotency key**:
A client-chosen key sent with a request so that sending the same request again has the effect of sending it once.
_Avoid_: request id, dedupe token
