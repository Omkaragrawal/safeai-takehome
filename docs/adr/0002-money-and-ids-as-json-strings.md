# Money and ids travel as JSON strings

Amounts and balances are whole paise held as `bigint`, and ids are 18-digit generated `bigint`s. Both are sent and accepted in JSON as strings of digits (`"10050"`), never as JSON numbers. JSON numbers lose exactness above `Number.MAX_SAFE_INTEGER` (about 9×10¹⁵): our ids already exceed it, and large balances could. Requests that send an amount as a JSON number, a decimal, a negative or exponent notation are refused with a 400; a deposit or transfer amount of zero is refused too (a starting balance of `"0"` is allowed).
