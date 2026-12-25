# wa_signal

Curve25519 keys, XEdDSA signatures, Signal wire messages, pairwise Double Ratchet sessions and sender-key group sessions. It is sans-I/O: every random byte is an argument, and every session operation takes the state by value and returns the new state. It does not store sessions and does not verify certificates. The code is not audited.

## Where it fits

`package.blood` declares a dependency on Blood `proto`; no source file in this package calls it. The code uses Blood `std.crypto`.

- `wa_inbound` decrypts pairwise and group payloads and saves session state.
- `wa_media` uses `aes256_cbc_decrypt` for media files.
- `whatsapp` signs pairing data, verifies Noise certificate claims and makes pre-keys.

## Main API

- `curve_keypair_from_random`, `curve_agreement`, `curve_sign`, `curve_verify`, `curve_public_to_wire` and `curve_public_from_wire` cover Curve25519 and XEdDSA.
- `signal_identity_from_random`, `signal_signed_pre_key_from_random` and `signal_one_time_pre_key_from_random` make keys.
- `signal_initiate`, `signal_encrypt`, `signal_decrypt`, `signal_peek_prekey` and `signal_receive_prekey` run pairwise sessions.
- `signal_group_create_sender`, `signal_group_distribution`, `signal_group_process_distribution`, `signal_group_encrypt` and `signal_group_decrypt` run sender-key groups.
- `SignalSession.to_bytes` and `SignalSession.from_bytes` save and load a session.

```blood
let signing = signal_identity_from_random([0x05u8; 32])
let sender0: SignalSenderKeyRecord = SignalSenderKeyRecord { states: Vec.new() }
let sender1 = signal_group_create_sender(move sender0, [0x06u8; 32], 4242, signing)
let skdm: Vec<u8> = signal_group_distribution(sender1)?
let receiver0: SignalSenderKeyRecord = SignalSenderKeyRecord { states: Vec.new() }
let receiver1 = signal_group_process_distribution(move receiver0, skdm.view_of())?
let msg: Vec<u8> = [0x68u8, 0x69u8]
let (_sender2, wire) = signal_group_encrypt(move sender1, msg.view_of(), [0x07u8; 64])?
let (_receiver2, plain) = signal_group_decrypt(move receiver1, wire.view_of())?
assert plain == msg
```

This is the group round trip from `signal_keys_tests.blood`.

## Rules and limits

- A failure returns `SignalError` and no new state. A bad MAC or signature changes nothing.
- Limits: `SIGNAL_MAX_RECEIVER_CHAINS` is 5, `SIGNAL_MAX_SKIPPED` is 2000, and `SIGNAL_PEER_FUTURE_LIMIT` is 2000. Sender keys use `SIGNAL_MAX_SENDER_STATES` 5, `SIGNAL_MAX_SENDER_SKIPPED` 2000 and `SIGNAL_SENDER_FUTURE_LIMIT` 2000.
- This package keeps one session per peer. A new session replaces the old one; it does not archive old sessions.
- `signal_receive_prekey` does not replace a session with a changed identity on its own. It fails `IdentityChanged`. The caller decides to call again with `existing = None`.
- `curve_verify` is cofactorless and not constant time; it handles public inputs only. Signing and scalar operations use fixed ladders and masked swaps.
- Callers must not tell `AesError.BadLength` and `AesError.BadPadding` apart. Verify the MAC before CBC decryption.
- State decoding checks counts against the live limits and rejects trailing bytes.

## Tests

Run `blood test packages/wa_signal`. The tests are offline.

- Curve vectors come from `fixtures/curve/x25519.json` and `fixtures/curve/xeddsa.json`. The oracle scripts are in [tools/oracle/README.md](../../tools/oracle/README.md).
- Pairwise session and group vectors come from `fixtures/signal/keys.json`, `sessions.json` and `group.json`, produced with Baileys 7.3.0, baileys-core 0.6.1 and libsignal 7.0.1.
- AES-256-CBC tests use Node.js (OpenSSL) vectors and FIPS-197 C.3.
- The session tests replay transcripts byte for byte.

WhatsApp pairing and everything after it are not verified against a real account. See [SPEC.md](../../SPEC.md).

## Origin

Ported from whatsapp-rust's Signal engine, curve code and XEdDSA. Parts of the Curve25519 code follow curve25519-dalek by way of whatsapp-rust (BSD-3-Clause). whatsapp-rust and Baileys use the MIT licence. See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
