# tg_store

Session state for the Telegram connector in one SQLite file: the account pin, named numbers,
per-data-centre authorization keys, peers, chats, backfill progress, channel gaps, chat-list
cursors, message-to-chat mappings and the media job queue.

It holds no messages; those go to the archive. The file holds login keys and is not encrypted.

## Where it fits

`package.blood` depends on the Blood packages `sql` and `sql.sqlite`. The package uses only those
deps and `std`.

Used by `telegram` as its session store. `app` reaches it through `telegram`.

## Main API

`Store.Sqlite(path)` is the `Store` layer. It creates the file with owner-only mode, applies the
schema migrations, and fails `StoreError` on a storage error. `Store` gives the operations:

- Account and keys: `account`, `pin`, `dc_key`, `save_dc_key`, `remove_dc_key`, `forget_login`.
- Numbers: `number` for small named values such as `authorized`, `pts` and flood times.
- Peers and chats: `peer`, `chat`, `commit`, `chats_of`, `next_backfill`, `next_gap`,
  `dialog_cursor`.
- Media queue: `claim_media`, `settle_media`, `relocate_media`, `requeue_media`.

```blood
provide { Store.Sqlite(path) } {
    Store.pin(5)?
    Store.save_dc_key(DcKey { dc: 2, auth_key: [9u8, 9u8], server_salt: 0, time_offset: 0 })?
    Store.commit(Commit { numbers: [("authorized", 1), ("pts", 10)] })?
}
```

This matches `store_tests.blood`.

`Commit` carries all changes of one transaction: `numbers`, `peers`, `chats`, `progress`,
`channels`, `message_chats`, `media`, `cursors`, `resync`, `resync_common` and `retries`.
`Settle` ends a claimed media job: `Done`, `Retry`, `Failed` or `Skipped`. `Retry.count` adds a
failed attempt; a wait that the server asked for does not.

## Rules and limits

- The database file and its `-wal` and `-shm` files have mode 0600. The `-wal` and `-shm` files are
  made before SQLite opens them, because SQLite creates them with a wider mode.
- `Store.Sqlite` holds a process-local mutex, so one connection of this process opens the file at a
  time. Each call opens the file, runs its statements and closes it. A connection waits up to 5000
  ms for a lock.
- `pin` pins the file to the first account. Another account fails `StoreError.AccountMismatch`.
  `forget_login` removes every key and `authorized`; it keeps the pin, positions and progress.
- `commit` writes in one transaction with `PRAGMA synchronous = FULL`. A failure changes nothing.
  `resync` runs before `chats`, so a finished chat stops at the newest id from before the commit.
- A reduced peer never replaces a full access hash. `progress` clears a chat failure count and retry
  time.
- Media lanes run in order: `LANE_LIVE` (0), `LANE_CHATS` (1), `LANE_CHANNELS` (2). Claims take the
  lowest lane, then the newest `sort_s`. `SKIP_TOO_LARGE` and `SKIP_CHANNEL` record a skipped file
  without queuing it. `requeue_media` makes claimed jobs due again and queues skipped files when the
  size cap and `channel_history` now allow them.
- `chats_of` splits large id lists into chunks of 500. A media size above the `i64` maximum is
  capped.
- Errors are `StoreError.AccountMismatch` or `StoreError.Storage { step }`. No SQL text reaches a
  caller. `step` names the call, never a data value.
- The schema is forward-only. Append a new migration; never edit an applied migration (`schema.blood`).

## Tests

Run `blood test packages/tg_store`. Tests are in `store_tests.blood` and use temporary directories.
They prove the owner-only file mode, pin and key persistence across reopen, the reduced-peer rule,
backfill order, resync and channel gaps, and media lanes, retries and requeue. There are no fixture
files. No test needs network, a real account or Chrome.

## Origin

The package is original code of this repository (MIT; see [LICENSE](../../LICENSE)). It is not a
port and has no upstream vectors. SQLite access uses the Blood `sql` and `sql.sqlite` packages. See
[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
