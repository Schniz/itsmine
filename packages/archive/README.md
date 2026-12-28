# archive

SQLite archive of connector events and the media files they refer to. `Writer` implements `connector.Sink`, `Reader` implements `connector.Catalog` and `Browser` implements the paged `connector.Browser` for the web UI. It does not connect to chat servers, download media or serve HTTP.

## Where it fits

`package.blood` depends on `connector`, `sql` and `sql.sqlite`.

- `app` depends on `archive`. It uses `Writer`, `Reader`, `Browser`, `Source`, `WebSource`, `initialize_pin` and `claim_pin`.
- `mcp` and `web` do not depend on `archive`. `app` provides `archive.Reader` and `archive.Browser` as the `connector` services.
- Every database access uses `sql` with bound parameters.

## Main API

```blood
provide { archive.Writer(path.clone(), media.clone()), archive.Reader([archive.Source { name: "db", path: path.clone() }]) } {
    let added = connector.Sink.append([msg("w1", "c1", "u1", 10, false, "hi")])?
    assert added == 1u64
    let rows = connector.Catalog.messages("db", query("", "", 0, 0, 10))?
    assert rows.len() == 1u64
}
```

The example is from `read_tests.blood`; `msg` and `query` are test helpers that build `connector` values. `pin.blood` adds `initialize_pin` and `claim_pin` for account pinning of explicitly initialized archives.

## Rules and limits

- `Writer` creates the file and applies the migrations when the layer is provided. It stores media files first, then writes all events in one transaction. A failed commit can leave an orphan media file with no row; the next append of the same bytes reuses it.
- `Sink.append` is idempotent on `(chat_id, id)` for messages. A redelivered message adds nothing and changes no text. It returns the number of new messages.
- Media files are stored at `<2 hex>/<sha256>.<extension>`. The extension comes from an allowlist of MIME types; all other types use `bin`. The sender file name and MIME text are stored as text and never enter the path. Prefix folders use mode `0o700`, and media files are owner-only. The write of a file is atomic, so a crash leaves no partial file under its final name. The archive database file itself is not set owner-only by this package.
- `Reader` opens the file read-only for each call and closes it again. WAL lets reads run while a `Writer` appends. A missing file is an error and is not created.
- `Browser` reads pages with opaque keyset cursors, `message_count` from `chat_stats`, previews, message detail with raw bytes, media bytes, and incremental changes. Cursors use URL-safe base64 and bad cursors fail `CatalogError` starting with `invalid cursor`. Message order is newest first (`timestamp_s DESC, rowid ASC`). `Writer` keeps `chat_stats` in step with new message rows; migration 2 backfills it and adds the paging indexes. A reader on an un-migrated file still works: counts fall back to `COUNT(*)` when `chat_stats` is absent.
- `Browser.changes` reads the `changes` stream in insertion order: new messages and messages whose media row was inserted or replaced. A cursor embeds the change row's `(chat_id, message_id)`, the SQLite `schema_version` and the file identity; a stale cursor returns `reset: true` and the current head cursor. A file without `changes` still answers empty pages at cursor zero.
- `Writer` appends to `changes` on a new message or media insert/replace, and advances `revision.counter` when an append changes data (message insert, media change, chat/contact upsert; duplicate message-only appends do not). Media rows with identical metadata are ignored; different metadata replaces the row. Message rows are insert-only: edits, reactions and revokes are new rows. `Browser.revision` returns `counter|db stamp|wal stamp`, falling back to stamps on an old file without the `revision` table.
- Hot browser queries stay single-table with a covered filter and one `ORDER BY` term so the SQLite engine trims ordered index scans to the page size; names and media metadata are resolved only for the returned page. Substring search still scans matching rows.
- Media bytes from `Browser.media` must be plain files under the source's `media_dir` after resolving symlinks, with the writer's `<2 hex>/<64 hex>.<ext>` shape; any other path, link escape, directory or missing file yields `.None`.
- Page limits clamp to `1..=500`. `contains` is a case-insensitive substring match; `%`, `_` and `\` match themselves. User text never becomes SQL text.
- `initialize_pin` creates a new file exclusively with mode `0o600`, or checks an existing marker. An unmarked or interrupted archive fails closed. `claim_pin` claims an unclaimed archive or checks the identity; it returns `false` for another account and fails for an empty identity. Busy pin writes retry up to 200 times.
- The package opens its files with SQLite's `trusted: true`, which skips the check of the whole file. Never point a source at a file that this package did not write.
- Schema migrations are forward-only. Append new versions; never edit an applied one.
- Archive history tables hold messages, chats, contacts and media metadata. Media bytes live in files.

## Tests

Run `blood test packages/archive`.

`write_tests.blood`, `read_tests.blood`, `browse_tests.blood`, `changes_tests.blood`, `media_tests.blood`, `pin_tests.blood` and `bench_tests.blood` use made-up data in temporary directories. No test uses upstream vectors, network, a real account or Chrome. The throughput test runs only when `ARCHIVE_BENCH=1` is set:

```sh
ARCHIVE_BENCH=1 blood test packages/archive --release -k 100k --show-output
```

## Origin

Original code in this repository under the MIT License (see [LICENSE](../../LICENSE)). No code or vectors are ported from another project. See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) for third-party notices.
