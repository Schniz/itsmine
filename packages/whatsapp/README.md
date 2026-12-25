# whatsapp

The receive-only WhatsApp Web connector. `run` makes or loads a device, dials the server, prints a QR code when the device is not linked, keeps the link alive, applies inbound messages, and runs media and history workers. It never sends a user message. It answers protocol messages only: pairing, keepalive, pre-keys, acks and receipts.

## Where it fits

`package.blood` depends on `connector`, `qr`, `wa_binary`, `wa_proto`, `wa_noise`, `wa_signal`, `wa_events`, `wa_inbound`, `wa_media`, `wa_store`, Blood `proto` and Blood `http`. The caps on `wa_inbound`, `wa_media`, `wa_store` and `http` cover the clock, file system, network, process, randomness, scheduler and stdout.

- `app` calls `whatsapp.run` for each `[[whatsapp]]` config entry.
- The package wires all `wa_*` packages: Noise and binary frames over WebSocket, Signal decrypt, inbound stanza handling, media download and decrypt, history import, and the SQLite session store.

## Main API

- `run(Options { name, session_path, media_workers })` runs until the task scope is cancelled. It returns only on `Error`.
- `Options.media_workers` accepts 2 to 16.
- `Error` lists `AccountMismatch`, `Refused { code }`, `Store { step }` and `Setup { what }`.
- `qr_text` and `pair_success` handle pairing data and checks.
- `registration_payload` and `login_payload` build the `ClientPayload` for the Noise handshake.
- `Session.start`, `Session.on_tick`, `Session.on_stanza` and `Session.begin_upload` are the pure protocol state machine.
- `inbound_apply` stores an outcome in order: events, then state and jobs, then replies.

```blood
let options = whatsapp.Options {
    name: "personal",
    session_path: "personal.session.db",
    media_workers: 4,
}
whatsapp.run(options)?
```

This agrees with how `app/connectors.blood` starts one connector.

## Rules and limits

- The connector is receive-only. It never sends a user message.
- The session file pins to the first account that pairs. A different account fails `AccountMismatch`.
- A logged-out device keeps its account pin, clears keys and Signal state, and prints a new QR code. A ban or refusal ends the run.
- The apply order is mandatory: append events, commit state, then send replies. A crash causes redelivery, not loss.
- Media files are capped at `MEDIA_MAX_BYTES` (64 MiB). Workers are bounded by `media_workers`. Backfill media leaves a worker for live media.
- Jobs survive a restart. A held claim is requeued without counting a failure. Failed jobs can be requeued in code with `Store.requeue_failed`.
- `HISTORY_MAX_BYTES` is 256 MiB before inflation. `HISTORY_BATCH` is 100 items. History workers do not apply sender-key distributions from history; the comment in `history.blood` says they are not processed yet.
- IPv4 only. DNS resolves through `std.sys.Dns` and keeps IPv4 addresses only.
- Pairing and everything after it are not verified against a real account.

## Tests

Run `blood test packages/whatsapp`. The tests are offline and do not open a network connection.

- `baileys_vectors_tests.blood` pins values from npm `baileys` 7.3.0. The generator is not in the repository.
- `session_tests`, `pairing_tests`, `payload_tests`, `reconnect_tests`, `jobs_tests`, `link_tests`, `inbound_tests` and `media_tests` use scripted inputs, `Store.Memory` and stubs.
- `flow_tests.blood` runs the protocol and workers on real time with a scripted `Inbound`, a hanging `http.Client` stub and `Store.Memory`.
- No test uses a real account, a live socket or Chrome.

## Origin

Ported from Baileys' receive path and its `Socket/socket.ts`, `Socket/messages-recv.ts`, `Utils/validate-connection.ts`, `Utils/companion-reg-client-utils.ts` and pairing code. The protocol core and Signal semantics come from whatsapp-rust; Curve25519 parts follow curve25519-dalek by way of whatsapp-rust. Test values come from Baileys 7.3.0. Baileys and whatsapp-rust use the MIT licence; curve25519-dalek uses BSD-3-Clause. See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
