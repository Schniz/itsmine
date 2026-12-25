# tg_mtproto

MTProto 2.0 for one Telegram data centre: the key exchange (`Handshake`), the obfuscated2 TCP
transport with intermediate framing (`Transport`) and the encrypted session (`Session`).

It is sans-I/O. Bytes go in, and bytes and typed events come out. The caller owns sockets and
timers; time comes from `std.sys.Clock` and randomness from `std.sys.Random`. API objects are
opaque bytes.

## Where it fits

`package.blood` depends on `tg_crypto`; the package uses only `tg_crypto` and `std`. `tg_live` uses
it for the live check against test data centre 2. `telegram` uses it as its network layer.

## Main API

1. `Handshake.start` returns a `Handshake` and the first message. Give answers to
   `Handshake.receive` until it returns `HandshakeStep.Done(state)` with an `AuthState`.
2. `Session.new(state)` makes a `Session`. `Session.send(token, body)` queues one request.
   `Session.flush()` returns packets to send now. `Session.receive(packet)` returns `Event` values.
   `Session.state()` gives the state to save.
3. On a new connection, make a new `Transport` and keep the `Session`, then call
   `Session.reconnected`. `Transport.new` makes a connection; `Transport.encode` and
   `Transport.receive` frame bytes and return `Frame.Packet` or `Frame.Error`. Reconnect when
   `Session.receive` fails or `Session.is_stale` is true.

```blood
let started = Handshake.start(HandshakeOptions { dc_id: 2, test_mode: true, media: false })?
let handshake = started.0
let step = handshake.receive(packet)?

let session = Session.new(state)?
session.send(token, query.view_of())?
let packets = session.flush()?
let events = session.receive(packet)?
```

These calls match `tg_live.blood`. `Event` variants are `Result`, `Failed`, `Update` and
`UpdatesLost`. `Session.send` can fail `BadRequest`, `Busy` or `DuplicateToken`. `Session.cancel`
forgets a request. `Session.wait_ms` gives the next timer delay in milliseconds.

## Rules and limits

- A failed security check is `MtError.Rejected` and nothing of the message is used. Close the
  connection; after a failed handshake, start a new one. No error carries a key or message.
- `AuthState.auth_key` is a secret of 256 bytes with full account access after login.
- Bounds: `PACKET_MAX_LEN` 17,825,792 bytes, `REQUEST_MAX_LEN` 1,044,404, `PENDING_MAX` 4096
  requests, `INFLATE_MAX_LEN` 16,777,216 bytes per packet. The replay check keeps a bounded set of
  server message ids. A packet is accepted from 300 seconds past to 30 seconds future. Pings run
  every 60 seconds; a pong times out after 20 seconds. A request is resent at most 8 times.
- `Transport.receive` rejects a bad length with `BadFrame` and kills the transport. Memory grows
  with received bytes, not a declared length. `Transport.encode` rejects empty, unaligned or
  over-size payloads.
- `Session.receive` checks `msg_key`, `session_id`, lengths and padding before it reads a plaintext.
  A bad container rejects the whole packet. A repeated or old message is dropped without failure.
  An authentic message that cannot be read gives `UpdatesLost`.
- A request can run twice on the server: resends keep a message id, and a new session repeats
  pending requests. Not implemented: PFS, MTProxy, WebSocket and CDN data centres.

## Tests

Run `blood test packages/tg_mtproto`. Tests are offline:

- `handshake_tests.blood`: the worked example of `https://core.telegram.org/mtproto/samples-auth_key`
  (production key, data centre 2) with its random bytes. Message ids are not compared.
- `session_tests.blood`: a scripted server, plus mtcute (MIT) vectors from
  `packages/core/src/network/auth-key.test.ts`.
- `transport_tests.blood`: mtcute (MIT) `packages/core/src/network/transports/obfuscated.test.ts`
  and `intermediate.test.ts`.

No test needs network, a real account or Chrome. Only test DC 2 key exchange, ping and one
`help.getNearestDc` call are proven live against Telegram test servers (`tg_live`). Production DCs
and login/SRP are not verified. The Telegram connector has not been verified with a real account.

## Origin

`packages/tg_mtproto` is ported from mtcute `packages/core/src/network` (MIT): `handshake.blood`
from `authorization.ts`, `session.blood` from `session-connection.ts`, `auth-key.ts` and
`mtproto-session.ts`, and `transport.blood` from `transports`. mtcute's `authorization.ts` says it
is heavily based on Telethon (MIT). See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
