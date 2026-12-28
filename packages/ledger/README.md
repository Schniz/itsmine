# ledger

Contract for bank and credit card data: exact money, calendar dates, snapshots, `LedgerSink`, `LedgerCatalog` and the paged `LedgerBrowser` for the web UI. It does not scrape banks, store data or open sockets.

## Where it fits

`package.blood` lists no dependencies.

- `ledger_archive` depends on `ledger` and implements `LedgerSink`, `LedgerCatalog` and `LedgerBrowser`.
- `bank` depends on `ledger` and returns `Snapshot` values. `ledger_archive` validates them before it writes.
- `mcp` depends on `ledger` and reads `LedgerCatalog`; `web` reads `LedgerCatalog` and `LedgerBrowser`.
- `app` depends on `ledger`, `ledger_archive` and `bank`. It wires `ledger_archive.Writer` to each bank connector and `ledger_archive.Reader` to MCP.

## Main API

```blood
let amount = ledger.Money.from_decimal("-12.34", "ILS")?
assert amount.minor == -1234

let date = ledger.Date.parse("2026-01-31")?
let next = ledger.Date.add_months(date, 1)?
assert ledger.Date.to_text(next) == "2026-02-28"

let a = ledger.Money.new(500, "ILS")?
let b = ledger.Money.new(700, "ILS")?
let difference = ledger.Money.subtract(a, b)?
assert difference.minor == -200
let total = ledger.Money.add(a, b)?
assert total.minor == 1200
```

The calls match the tests in `money_tests.blood` and `date_tests.blood`. A connector writes a validated `Snapshot` through `LedgerSink.record`. Readers use `LedgerCatalog.sources`, `accounts`, `transactions` and `balances`.

## Rules and limits

- Money is integer minor units (`Money.minor`), an ISO 4217 currency code and the ISO exponent. It is never a float.
- The magnitude of `Money.minor` is at most `MAX_MINOR` (`10^14`). Codes with no ISO minor unit, such as metals and `XXX`, are refused.
- Parsers do not round. `Money.from_decimal` and `Money.from_json_number` fail with `TooPrecise` for extra non-zero decimals. `Money.from_json_float` repairs binary float noise only when at least 6 digits follow the currency's last decimal and the first 6 of them are all `0` or all `9`.
- Arithmetic checks the currency (`CurrencyMismatch`) and the limit (`Overflow`).
- A charge is negative. A date is a calendar date with no time or zone, in the years 1900 to 2200. Connectors convert instants to Israel local time before they take the date.
- A `Snapshot` is everything one account lists from `from_date` to now, and whether that list is complete. `Snapshot.validate_all` applies the checks of `Snapshot.validate` and refuses duplicate accounts in one batch. Limits: 256 snapshots per batch, 50,000 transactions per snapshot, 256 bytes per id, 4096 bytes per text field and 262,144 bytes per raw source.
- The identity and reconciliation rule is in the package doc of `ledger.blood`. Do not build an identifier from a missing value.
- `LedgerBrowser` returns a page of `KeyedTransaction` values (newest date first, opaque keyset cursor unique per source) and one transaction by key; invalid cursors fail `CatalogError` with a message starting with `invalid cursor`.
- Keep this package free of I/O. It contains no storage and no bank integration.

## Tests

Run `blood test packages/ledger`.

The tests in `date_tests.blood` and `money_tests.blood` use inline values and generated seeds. They do not use upstream vectors. No test needs network, a real account or Chrome.

## Origin

The transaction model follows `israeli-bank-scrapers` (MIT), `src/transactions.ts`, as recorded in [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md). The other code is original and uses the MIT License (see [LICENSE](../../LICENSE)).
