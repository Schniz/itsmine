# telegram

The receive-only Telegram client for a user account. It logs in with a QR code and the two-step
password, pins the archive to the first account, reads chat lists and history, follows updates and
downloads media. Messages go to `connector.Sink`; keys and progress go to `tg_store.Store`.

It never sends a message, never marks one as read and never sets the account online.

## Where it fits

`package.blood` depends on `connector`, `qr`, `tg_tl`, `tg_events`, `tg_crypto`, `tg_mtproto` and
`tg_store` (`.Clock`, `.Fs`, `.Stdio`); `sql` and `sql.sqlite` are test deps that damage a session
file. It also uses `std.sys.Net`, `std.sys.Poll`, `std.sys.Clock`, `std.sys.Random`, `std.sys.Fs`,
`std.sys.Stdio` and `std.tasks.Tasks`. `app` parses `[[telegram]]` and calls `run` with an `ArchiveIdentity` layer.

## Main API

`run(options)` runs until the scope is cancelled. It fails only for `Error`: `AccountMismatch`,
`Store { step }` or `Setup { what }`. A blocked login reports what to change and waits.

`check_options(options)` validates `Options`. `ArchiveIdentity.claim(id)` persists the archive
owner and fails closed on storage error. `Api` and `Srp` are the testable network and password
services; `ApiError`, `Push`, `PasswordProof` and `SrpError` are their value types. Constants are
`MEDIA_WORKERS_DEFAULT`, `MEDIA_WORKERS_MAX`, `MAX_MEDIA_MB_DEFAULT` and `MAX_MEDIA_MB_MAX`.
This matches the caller in `app/connectors.blood`:

```blood
let options = Options {
    name: "tg", session_path: "tg.session.db", api_id: 12345, api_hash: "...",
    password: "", media_workers: MEDIA_WORKERS_DEFAULT, max_media_mb: MAX_MEDIA_MB_DEFAULT, channel_media: false, test_mode: false,
}
run(options)?
```

## Rules and limits

- There is no required pairing step. With no session, or after a revoked login, the client prints a
  QR code to stdout and keeps serving; it replaces a code before expiry and moves to the account's data centre.
- A session file and archive are pinned to the first account; another account is refused and nothing
  is archived. An archive without an identity marker is refused before migration; there is no adoption.
- `Options.api_id` and `Options.api_hash` are required. `Options.password` is empty without two-step
  verification. `media_workers` is 1 to 8 (default 2); `max_media_mb` is MiB (1048576 bytes), 1 to 4096
  (default 64). A file is held in memory while it downloads. `test_mode` uses test data centres; it is not a config key.
- A wrong `api_id` or `api_hash` is reported once and stops requests until a restart, also from media
  workers. A missing or wrong password waits for a restart; a wrong password is tried once.
- The client reads all chats of the main list and archive: private chats, groups, then broadcast channels.
  Text history is newest first and resumes after a restart. A failed history page parks only that chat
  (retry 1 hour, doubling to 24 hours; access refusals wait 24 hours). A partly unreadable page archives
  what is readable and advances.
- A failed common difference retries with backoff. After 5 failures or `PERSISTENT_TIMESTAMP_INVALID`
  it takes the server state and starts over; a too-long difference answer starts over at once. Edits and
  deletions in a gap that Telegram no longer returns can be missing. `FLOOD_WAIT` is honoured and saved in the session file.
- Appends and short media queue mutations take the identity gate. On logout the client closes the gate,
  cancels and joins workers, then removes login keys. Interrupted claims become due again after the next
  authorized attempt. A worker failure ends the run.
- Media uses `upload.getFile` in 512 KiB parts with a 100 ms pause. The size cap applies, broadcast channel
  history files are recorded only unless `channel_media` is on, expired references are refetched once, and
  files can move to another data centre.
- Not implemented: sending, read receipts, online status, secret chats, scheduled messages, poll votes, PFS,
  MTProxy, WebSocket and CDN data centres. Forward details stay in `raw` only. A removed reaction is not
  detected. Files inside polls, stories, paid media and web previews are not downloaded.
- The Telegram connector has not been verified with a real account. Only test DC 2 key exchange, ping and
  one `help.getNearestDc` call are proven live against Telegram test servers; production DCs and login/SRP are not verified.

## Tests

Run `blood test packages/telegram`. Tests use invented data from scripted `Api` layers and a fake
MTProto server on loopback TCP, plus the real session store in temporary directories.
`login_tests.blood`, `sync_tests.blood`, `media_tests.blood`, `gate_tests.blood` and
`link_tests.blood` cover login, history order, restart and crash idempotence, updates, gaps, flood
waits, differences, media, the archive gate, revocation, reconnect, timeouts, bad frames and
cancellation. `app_integration_tests.blood` exposes `fake_archive_session` for app tests. No tests
need external network, a real account or Chrome; link tests need loopback TCP.

## Origin

The connector code is original to this repository (MIT; see [LICENSE](../../LICENSE)). `tg_tl` uses
TDLib's `packages/tg_tl/gen/telegram_api.tl` schema (BSL-1.0); `tg_crypto` and `tg_mtproto` are
ported from mtcute (MIT), and mtcute's `authorization.ts` is based on Telethon (MIT). See
[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
