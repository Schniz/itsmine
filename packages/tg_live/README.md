# tg_live

A manual live check of `tg_mtproto` against Telegram test data centre 2. It connects to
149.154.167.40:443, creates an authorization key with `tg_mtproto.Handshake`, starts a
`tg_mtproto.Session` on the new `tg_mtproto.AuthState`, and sends one `help.getNearestDc` request,
which needs no account. It waits for the pong of the first ping and for the answer. It prints no key
material.

It is an executable check, not a library and not part of `blood test`.

## Where it fits

`package.blood` has `entry: "tg_live.main"` and depends on `tg_mtproto` with `.Clock` and
`.Random` capabilities. The file uses `std.sys.Net`, `std.sys.Clock`, `std.sys.Random` and
`std.sys.Stdio` directly.

No package depends on `tg_live`.

## Main API

There is one entry point: `main`. It opens the TCP connection with a 10-second connect timeout,
runs the key exchange, then sends `HELP_GET_NEAREST_DC` with token 1. It reads at most `MAX_READS`
(32) rounds of packets. It exits when the pong is received and `pending()` is zero. A failure ends
the program and prints the error. It prints progress and the result as hex to stderr.

```sh
blood run tg_live.main
```

There is no Blood library example; the whole file is the check. The handshake and session calls
match `tg_mtproto`'s driver order.

## Rules and limits

- It needs network access to Telegram test data centre 2 (`TEST_DC2`, port `PORT` 443). Do not run
  it often.
- It uses test mode (`HandshakeOptions` with `test_mode: true`), no account, no login and no
  SRP. It does not save the key to disk.
- Output has byte counts, the auth key length, the time offset and the result hex. The auth key bytes
  are never printed.
- It fails on a closed socket (`LiveError.Closed`), a transport error (`LiveError.Transport`), silence
  after `MAX_READS` (`LiveError.Silent`), `tg_mtproto.MtError` or `std.sys.IoError`.
- It proves only test data centre 2 key exchange, ping and one `help.getNearestDc` call against Telegram test servers. Production
  data centres and login/SRP are not verified. The Telegram connector has not been verified with a
  real account.

## Tests

There are no test files in this package. `blood test packages/tg_live` selects no tests. Use
`blood run tg_live.main` for the manual network check. No real account and no Chrome are needed.
The check does need network access to Telegram test data centre 2.

## Origin

The check is original code of this repository (MIT). It uses `tg_mtproto`, which is ported from
mtcute (MIT); mtcute's `authorization.ts` says its key exchange is heavily based on Telethon (MIT).
There are no vectors for this package. See
[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
