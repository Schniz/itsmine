# wa_inbound

Turns one inbound WhatsApp `<message>` stanza into events, store changes and reply nodes. It never writes to the store or sends a reply itself. The caller applies the outcome in order. It does not do socket I/O.

## Where it fits

`package.blood` declares dependencies on `connector`, `wa_binary`, `wa_proto`, `wa_signal`, `wa_events`, `wa_store`, and Blood `proto` (with `wa_store` capped to `.Clock`, `.Fs`, `.Stdio`). The source calls `connector`, `wa_binary`, `wa_signal`, `wa_events` and `wa_store`. The source does not call `wa_proto` or `proto` directly.

- `whatsapp` calls `handle_message` through its `Inbound` service and applies the returned `Outcome` with `inbound_apply`.

## Main API

- `handle_message(node, me, fresh)` returns an `Outcome` or fails with `InboundError`.
- `Outcome` holds `events`, `changes`, `replies`, `media` and `history`.
- `Me` holds this device's `jid`, `lid` and encoded `account_identity`.
- `Fresh` holds at least 512 random bytes from the caller.

Apply the outcome in this order: `connector.Sink.append(events)`, then `wa_store.Store.commit(changes)`, then send `replies`. If a commit or append fails, do not send replies.

```blood
let out: Outcome = handle_message(node, me, fresh)?
let sent: Result<u64, connector.SinkError> = try connector.Sink.append(out.events.view_of())
```

The call flow is from `packages/whatsapp/inbound.blood`.

## Rules and limits

- The caller supplies the store. `handle_message` reads the store only through `wa_store.Store.lookup` and `Store.credentials`. It returns the changes in `Outcome.changes`.
- `fresh.random` must hold at least 512 bytes. Fewer fails `InboundError`. One 32-byte block is used per payload, plus one for a retry key.
- A stanza with no `id` or `from`, or with an empty one, fails `InboundError` and is not acknowledged. Other bad stanzas receive an ack with a status code.
- A stanza may carry at most 8 payloads. A retry count is clamped to 255. A retry count over 5 keeps the message as an `other` stub.
- A JID attribute longer than 256 bytes gets a 500 ack. It is not sent to the store.
- Pairwise payloads run before group payloads, so a sender-key distribution in the same stanza applies first. Repeated payloads are skipped as duplicates.
- On a decrypt failure, the outcome carries a retry receipt. The second retry and later carry a fresh key bundle.
- A changed identity key in a pre-key message is accepted and replaces the stored one. A new session consumes its one-time pre-key.
- LID mappings proved by the stanza are always committed, even when decryption fails.
- Group sender keys are stored only for group JIDs (`@g.us`).

## Tests

Run `blood test packages/wa_inbound`. The tests are offline and use `Store.Memory`.

- `inbound_tests.blood` wraps fixture ciphertexts from `fixtures/signal/` in `<message>` stanzas. The hex constants are copied from `sessions.json`, `group.json` and `keys.json` by a generator outside the repository.
- `reference_tests.blood` uses libsignal 7.0.1 and Baileys 7.3.0 reference stanzas pinned as hex.
- `sender_tests.blood` builds senders with `wa_signal`.

WhatsApp pairing and everything after it are not verified against a real account. See [SPEC.md](../../SPEC.md).

## Origin

The stanza, ACK and retry rules follow Baileys (`decodeMessageNode`, `extractAddressingContext`, `buildAckStanza`, `sendReceiptInternal`, `sendRetryReceipt`). Signal behavior comes from `wa_signal`, which follows whatsapp-rust. Test vectors come from libsignal 7.0.1 and Baileys 7.3.0. All use the MIT licence. See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
