# ledger_archive

SQLite store of ledger snapshots. `Writer` implements `ledger.LedgerSink` and reconciles snapshots into one file; `Reader` implements `ledger.LedgerCatalog` and `Browser` implements the paged `ledger.LedgerBrowser` for the web UI. It does not scrape banks, download data or serve HTTP.

## Where it fits

`package.blood` depends on `ledger`, `sql` and `sql.sqlite`.

- It implements the services from `ledger`.
- `app` depends on `ledger_archive`. It creates and migrates one database for each `[[bank]]` login, provides `Reader` and `Browser` to `web`/MCP, and provides `Writer` to each bank connector.
- Every database access uses `sql` with bound parameters.

## Main API

```blood
let shot = snapshot(true, [full_row(), pending(6, -100, "bus"), charge(2, -1500, "coffee"), charge(2, -1500, "coffee")])
provide { Writer(path.clone()), Reader([Source { name: "bank", path: path.clone() }]) } {
    let done = ledger.LedgerSink.record([shot.clone()])?
    assert done.added == 4u64
    let rows = ledger.LedgerCatalog.transactions("bank", everything())?
    assert rows.len() == 4u64
}
```

The example matches `sqlite_tests.blood`; `snapshot`, `full_row`, `pending`, `charge` and `everything` are test helpers, and `path` is a temporary file. `record` accepts one batch of `ledger.Snapshot` values. `Reader` serves the configured `Source` entries by name.

## Rules and limits

- `Writer` creates the file when the layer is provided, sets mode `0o600` on the database, WAL and shared memory files, and applies the migrations. An existing loose file is tightened on open.
- `record` calls `ledger.Snapshot.validate_all` first. One invalid snapshot writes nothing. All snapshots in one call commit in one immediate transaction.
- The reconciliation rule is in the package doc of `ledger`. `reconcile.blood` is pure and decides inserts, updates and deletes. Completed rows are never deleted. A complete snapshot replaces pending rows. An incomplete snapshot deletes and rewrites nothing.
- Error messages carry no database text, account number, amount or transaction text. `SinkError` is generic; a validation error names the field only.
- `Reader` opens the file read-only for each call. A missing file is an error and is not created. Unknown sources return `ledger.CatalogError`.
- `Browser` pages transactions newest date first with an opaque keyset cursor and a source-unique `key` (the row primary key as decimal text), and looks one transaction up by key. Bad cursors fail with `invalid cursor`.
- Ledger migration 2 creates the `revision` table; `Writer.record` advances its counter when snapshots are written. `Browser.revision` combines that counter with DB/WAL file stamps, so WAL writes show up even when size and mtime match; an old ledger without the table falls back to stamps.
- Page limits clamp to `1..=500`. `contains` is a case-insensitive substring match on description or memo; `%`, `_` and `\` match themselves.
- Amount filters compare values in ten-thousandths of the major unit (`amount_e4`) without currency conversion.
- `balances` returns one entry for each change of the balance, newest first. An older reading is ignored on write.
- The package opens its files with SQLite's `trusted: true`, which skips the check of the whole file. Never point a source at a file that this package did not write.
- Schema migrations are forward-only. Append new versions; never edit an applied one.
- Known gaps listed in [SPEC.md](../../SPEC.md): a completed row whose date or original amount changes becomes a second row; a change of identifier format makes a second copy; an incomplete scrape can show a transaction as both pending and completed until the next complete scrape.

## Tests

Run `blood test packages/ledger_archive`.

`reconcile_tests.blood` covers the identity cases. `property_tests.blood` runs generated histories. `sqlite_tests.blood` tests the writer, reader, permissions, balance history and queries over temporary files. `browse_tests.blood` covers the paged browser. `support_tests.blood` holds made-up fixtures. No test uses upstream vectors, network, a real account or Chrome.

## Origin

Original code in this repository under the MIT License (see [LICENSE](../../LICENSE)). No code or vectors are ported from another project. See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) for third-party notices.
