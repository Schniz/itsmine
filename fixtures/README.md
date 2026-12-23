# Oracle fixtures for the WhatsApp receive-side port

Ground-truth vectors from the original Baileys stack, so the Blood port can be checked byte for byte.
Every value here came from running the oracle, not from our own encoder. `manifest.json` pins the
seed, the oracle versions, and a SHA-256 for every file.

| Path | Contents |
|---|---|
| `wabinary/` | Binary XML nodes, frames, token tables, one 1 MiB BINARY_32 frame |
| `curve/` | X25519 key pairs and agreements, XEdDSA signatures (valid and invalid) |
| `signal/` | Signal session transcript (pkmsg, msg, out-of-order, ratchets, errors), sender-key group transcript, recipient keys |
| `noise/` | Noise XX handshake and first transport frames in both directions |
| `manifest.json` | Seed, oracle versions, SHA-256 and size of every file |

## Provenance and reproduction

- Oracles (installed in `.tmp.dontcommit/oracle`, not in git):
  - `baileys` **7.3.0**: TypeScript Baileys. Its `encodeBinaryNode` / `decodeBinaryNode`, `makeNoiseHandler`, `Curve`, `verifyNoiseCertificateChain` are the reference behaviour.
  - `baileys-core` **0.6.1**: the Rust (wacore) core compiled to WASM. Its `encodeNode`, `decodeNode`, `NoiseSession`, `calculateAgreement`, `calculateSignature`, `verifySignature`.
  - `libsignal` **7.0.1**: Signal sessions and sender keys over the same WASM core.
  - `protococktail` **3.1058448691.0**: the token tables the TS oracle uses.
- Upstream sources read: `.tmp.dontcommit/baileys`, `.tmp.dontcommit/whatsapp-rust`. `wacore/binary/src/tokens.json` is copied verbatim to `wabinary/tokens.json`.
- Generator scripts: `tools/oracle/` (`run.mjs` regenerates everything, `verify.mjs` re-checks it).
  - `node tools/oracle/run.mjs` uses a fresh random seed.
  - `node tools/oracle/run.mjs --seed <manifest.seed>` reproduces these files exactly.
  - `node tools/oracle/run.mjs --check` also regenerates into a scratch directory and compares every file.
- **All keys are test keys.** Each one comes from the seeded randomness of one run. Do not use them for anything but tests. Phone numbers and JIDs are fictitious (`15550001111`, `120363000000000001@g.us`, ...).

### Randomness and determinism

The WASM core draws entropy from `globalThis.crypto.getRandomValues`. The generators replace that
function with an HMAC-SHA256 DRBG keyed by the run seed, so one run is reproducible. Each generator
runs in its own process because the WASM RNG state persists per process. Signal ratchet keys and
XEdDSA nonces come from the same stream, so the whole set is reproducible from the seed.

## Conventions (all files)

- Hex is lowercase, no prefix, no separators. Empty byte strings are `""`.
- **Signal public keys** are 33 bytes: `0x05 || u`, where `u` is the 32-byte X25519 u-coordinate. Used in `curve/` and `signal/`.
- **Noise public keys** are 32 bytes, the raw u-coordinate. Baileys' `Curve.generateKeyPair()` strips the type byte, and the Noise wire uses that form. The TS `Curve.sharedKey` adds `0x05` again before DH.
- **Private keys** are 32 raw bytes, as generated. X25519 clamps them when used.
- **Signatures** are XEdDSA over curve25519: 64 bytes, `R || S`.
- **Canonical node** (wabinary, noise): `{"tag": string, "attrs": {k: string}, "content"?: ...}`. `content` is one of:
  - absent (no content element),
  - an array of child nodes (`[]` is an explicit empty child list, distinct from absent),
  - `{"string": s}`: a token or packed string,
  - `{"bytes": hex}`: a raw binary value.

  Attribute order is not significant.
- **Expected values** come from the TS original (Baileys 7.3.0) unless the record says otherwise. Where the WASM oracle disagrees, the record carries both, and `wasm_*` / `known` fields show which one differs.
- **Error results** are recorded as a code (libsignal `SignalError.code`) or a message. Only the fact of failure is normative for the port, not the message text.

---

## `wabinary/`

### Files

| File | Use |
|---|---|
| `cases.json` | Every binary-node vector (72 cases) |
| `tokens.json` | Copy of `wacore/binary/src/tokens.json`: 236 single-byte entries, 4 double-byte dictionaries of 256 entries |
| `tokens-ts-layout.json` | The TS dictionary (`protococktail`) in the same layout. Equal to `tokens.json` (checked) |
| `tokens-protococktail-check.json` | The equality check: `dictionaries_identical: true`, no mismatches |
| `divergence-summary.json` | Names of cases where WASM and TS disagree, split by encoder and decoder |
| `binary32-1mib.hex` | One frame of 1,048,576 bytes of payload, BINARY_32 length. Too large for JSON |

### `cases.json`

Top-level: `format`, `dict_version` (3), `oracle`, `token_tables`, `divergence`, `cases[]`.

Every case has `name`, `group`, and one of these shapes:

1. **Node case** (`group` ≠ `errors`, no `decode_only`):
   - `node`: canonical input (what to encode).
   - `frame`: hex of the frame the TS encoder writes. This frame starts with the flag byte `00`, or `02` for a compressed frame.
   - `decoded`: canonical result of TS `decodeBinaryNode(frame)`. This is the expected decode, and it may differ from `node` (for example `:0` device suffixes are dropped).
   - `plain_frame` (compressed cases only): the uncompressed frame. `frame = 02 || zlib(plain_frame[1:])`.
   - `wasm_encoded_frame` (only where WASM differs): what WASM writes.
   - `wasm_decoded` (only where WASM differs): what WASM decodes `frame` to.
   - `decoded_differs_from_input` (informational).
2. **File case** (`group` = `binary`, `frame_file`): `frame_file` names a hex file in this directory. `frame_sha256` and `frame_length` describe it. `node` is a description, not JSON. The payload is byte `i = (i*17 + (i>>8)) & 0xff` for `i` from 0 to 1048575.
3. **Decode-only case** (`decode_only: true`, group `interop`): `frame`, `decoded`, `wasm_decoded`, `wasm_matches_ts`. No encoder in either oracle writes these, so there is no encode expectation.
4. **Error case** (`group` = `errors`): `frame`, `expect: "error"`. Both decoders reject the frame. `ts` and `wasm` hold the messages, which are informational.

### Frame grammar (what the vectors exercise)

A frame is one flag byte, then one node.

- **Flag byte:** `0x00` = plain. Bit `0x02` set = the rest is a zlib stream (RFC 1950, with zlib header). Other bits are unused.
- **List header:** `0x00` = empty list. `0xF8 n` = LIST_8, `n` entries. `0xF9 hh ll` = LIST_16, big-endian count.
- **Node:** a list of `1 + 2*attrs + (content ? 1 : 0)` entries: the tag (a string value), then `attrs` key/value string pairs, then the content element if present.
- **Children content:** the content element is itself a list header with the child count, followed by that many nodes.
- **String value** (one of):
  - `0x01..0xEB` (1..235): single-byte token, index into `single_byte` (index 0 is `""`).
  - `0xEC..0xEF` (236..239) then one byte: double-byte token, dictionary `tag - 236`, index is the byte.
  - `0xFC n` (BINARY_8), `0xFD n1 n2 n3` (BINARY_20: 20-bit big-endian, top nibble of the first byte is the high bits), `0xFE` + u32 BE (BINARY_32): length, then that many raw bytes (UTF-8 for text, any bytes for binary content).
  - `0xFF n` (NIBBLE_8) or `0xFB n` (HEX_8): packed. `n & 0x7F` = packed byte count, `n & 0x80` = the last low nibble is padding. Nibble alphabet: `0-9`, `10 = '-'`, `11 = '.'`, `15 = pad`. Hex alphabet: `0-9`, `10-15 = A-F` (uppercase), `15 = pad`.
  - `0xFA` (JID_PAIR): user string value (or `0` for empty user), then server string value.
  - `0xF7 dom dev` (AD_JID): domain byte, device byte, then user string value. Domain: `0` = `s.whatsapp.net`, `1` = `lid`, `128` = `hosted`, `129` = `hosted.lid`.
  - `0xF6` (FB_JID): user string value, u16 BE device, then server string value, which must be `msgr`.
  - `0xF5` (INTEROP_JID): user string value, u16 BE device, u16 BE integrator, then the server (`interop`). The TS decoder tolerates the server being absent. See divergences.
  - `0x00` (LIST_EMPTY) as a value: absent / `None`.
- **Encoding choices in the vectors** (TS writer, both agree):
  - An exact token match wins over every packing rule. So `"0"` and `"1"` are tokens, not packed nibbles.
  - A string of length `≤ 127` made only of `[0-9.-]` is packed as NIBBLE (the nibble check runs before hex, so a pure digit string packs as nibble).
  - A string of length `≤ 127` made only of `[0-9A-F]`, with at least one A-F, is packed as HEX. Lowercase is never hex.
  - A string of length `> 127` is always raw.
  - A JID-looking string is JID_PAIR, or AD_JID when it has a device suffix on a server that supports AD form. `:0` is written as AD_JID with device 0 and decodes without the suffix.
  - The empty string is BINARY_8 with length 0, not LIST_EMPTY.

### Token tables

- `single_byte[0] = ""`, `single_byte[i]` for `i` in 1..235 are tokens. Indices 236..255 are not single tokens.
- `double_byte[d][i]` for `d` in 0..3 and `i` in 0..255 is reached by `0xEC+d i`.
- Equality between `tokens.json` and the TS table is checked in `tokens-protococktail-check.json`.

### Known divergences (recorded, TS is the expectation)

Encoder (WASM writes different bytes than TS):

| Case | TS | WASM |
|---|---|---|
| `attr_empty_string` (`{v: ""}`) | `FC 00` (BINARY_8, length 0) | drops the attribute |
| `attr_whitespace_only_value` (`{v: "   "}`) | kept | drops the attribute |
| `legacy_c_us_spelling` (`to=…@c.us`) | raw `c.us` | normalizes to `s.whatsapp.net` |

Decoder (WASM decodes differently or rejects):

| Case | TS | WASM |
|---|---|---|
| `empty_child_list` | `content: []` | no content |
| `empty_user_pair` (`@s.whatsapp.net`) | `"@s.whatsapp.net"` | `"s.whatsapp.net"` |
| `legacy_c_us_spelling` | `…@c.us` | `…@s.whatsapp.net` |
| `unknown_server_kept_verbatim` (`x1@foo.example`) | kept verbatim | rejects: unknown server |
| `interop_jid_with_server` | `7-u1:5@interop` | `u1:5@interop` (integrator dropped) |
| `interop_jid_without_server` | `7-u1:5@interop` (server defaults) | rejects: end of data |

The Rust source comment says the interop writer omits the server and the reader expects it. The TS
reader tolerates both. Neither oracle writes interop, so this is decode-only.

---

## `curve/`

### `x25519.json`

- `rfc7748_6_1`: the RFC 7748 §6.1 vectors: `alice_private`, `alice_public`, `bob_private`, `bob_public`, `shared`. `oracle_matches` shows each one reproduced. `baileys_core_getPublicFromPrivateKey_alice` records what `getPublicFromPrivateKey` returns for Alice's key.
- `rfc7748_5_2`: iterated test. `iterations_1` and `iterations_1000` each have `expected` and `got`.
- `keypairs[]`: `name`, `private` (32), `public` (33, `05 || public32`), `public32` (32). `public` is `X25519(private, basepoint 9)`.
- `agreements[]`: `name` (`k0-k1`), `a`, `b`, `shared` (32). `shared` is the same from either side.
- `ts_curve_generate_keypair_shape_ok`: the TS `Curve.generateKeyPair` yields 32-byte public and private.

**Gotcha:** `baileys-core`'s `getPublicFromPrivateKey` returns the XEdDSA *signing* public key (Edwards form, 33 bytes with `05`). It does not return the X25519 public key. The X25519 public is `calculateAgreement(05||basepoint, priv)`, which is what `generateKeyPair` emits.

### `xeddsa.json`

- `valid[]`: `name`, `private` (32), `public` (33, or 32 when `public_form` is `"32"`), `message`, `signature` (64), `verify` (`core`, `libsignal`, `ts_curve`, all `true`).
- `invalid[]`: `name`, `public`, `message`, `signature`, `expect_valid: false`, `core` (`{"returns": bool}` or `{"throws": msg}`), `libsignal` (same shape), `ts_curve_returns` (Baileys `Curve.verify`, which returns `false` when the core throws), and `spec_note` where relevant.
- `oracle_accepts_invalid`: which oracles accept which invalid input.

Invalid cases: bit flips in R and S, all-zero signature, wrong message, extended message, wrong public key, truncated (63) and extended (65) signatures, all-zero `u`, and a non-canonical `S + L`.

**Recorded decision for the principal:** `non_canonical_S_plus_L` (`S` replaced by `S + L`, where `L` is the group order) is accepted by all three oracles. XEdDSA and RFC 8032 reject `S ≥ L`. `expect_valid` is the spec value (`false`), and `core.returns` is the oracle's. The port has to choose which one to match.

---

## `signal/`

### `keys.json`

- `bob`: the recipient, the Blood side.
  - `address`: `{name, device_id, string}`, `string` is `"15550002222.0"`.
  - `registration_id`.
  - `identity`: `{public, private}`.
  - `signed_prekey`: `{id: 1, public, private, signature}`. `signature` is XEdDSA over the 33-byte `public`, made with the identity private key.
  - `one_time_prekeys[]`: `{id, public, private, consumed_by_transcript}`. ID 100 is used by the transcript and removed from the store. ID 101 is not used and must remain.
- `alice`: the sender (oracle side). Same shape, without one-time prekeys. Included so the pkmsg identity can be checked.
- `bundle_sent_to_alice`: the public bundle the sender used to start the session.

### `sessions.json`

- `address_bob`, `address_alice`: store addresses.
- `events[]`: run **in order**. `seq` is the position.
  - `process_bundle` (`actor: alice`): sender starts the session from `bundle_sent_to_alice`.
  - `encrypt` (`actor: alice`): `label`, `type` (`pkmsg` or `msg`), `plaintext`, `ciphertext`. Input to the port. Alice's state is not reproduced.
  - `decrypt` (`actor: bob`): `from_seq`, `type`, `ciphertext`, `state_before`, `state_after`, and either `plaintext` or `error`. Bob must decrypt to `plaintext`, or fail with `error`. A failed decrypt leaves state unchanged (checked).
  - `encrypt` (`actor: bob`): `label`, `type`, `plaintext`, `ciphertext`, `state_before`, `state_after`, `ratchet_private_used`, `dh_step`. Bob must produce `ciphertext` exactly.
  - `decrypt` (`actor: alice`): `from_seq`, `type`, `ciphertext`, and `plaintext` or `error`. Checks Alice's side only.
- `final_state`: `{bob, alice}` ratchet states after the last event.
- `prekey_check`: `100_consumed: true`, `101_present: true`.

Error events in this transcript:

| seq | actor | error | Meaning |
|---|---|---|---|
| 61 | bob | `INVALID_MESSAGE` | Replay of an already consumed message (`from_seq` 11). libsignal reports `INVALID_MESSAGE` here, not `DUPLICATE_MESSAGE`. |
| 62 | alice | `INVALID_MESSAGE` | Last byte of Bob's reply (`from_seq` 9) flipped, so the MAC fails. The next message from Alice still decrypts, so the failed attempt left no state behind. |

**Ratchet state object** (`state_before`, `state_after`):

- `root_key` (32), `ratchet_private` (32), `ratchet_public` (33), `last_remote_ratchet_public` (33), `previous_counter` (int; may be `-1`).
- `sending_chain`: `{ratchet_public, chain_key (32), counter}`, or `null` before the first session. `counter` is `-1` when nothing has been sent on that chain.
- `receiving_chains[]`: `{ratchet_public, chain_key, counter, skipped_message_keys}`. `skipped_message_keys` is a count.
- `base_key` (33) and `remote_identity_key` (33) identify the session.

**Replay rules for the Blood side**

1. Replay events in order. Start from the keys in `keys.json`.
2. Whenever Blood generates a fresh ratchet key pair (a DH ratchet step), use `state_after.ratchet_private` instead of a random key. In this transcript the ratchet steps happen on decrypt (a new remote ratchet key arrives), so the decrypt events carry `state_after` too. Every Bob encrypt has `dh_step: false`. The encrypt-side rule (`ratchet_private_used`) is kept for completeness, and the port must still handle it.
3. Consecutive Bob events chain exactly: `state_after` of one equals `state_before` of the next (checked).
4. Compare every Bob encrypt output byte for byte. Compare every Bob decrypt plaintext (or error).

### Wire formats (verified by an independent protobuf reader)

All Signal messages start with the version byte `0x33` (version 3). Protobuf fields are standard (varint for integers, length-delimited for bytes).

- **pkmsg** (PreKeySignalMessage): `33` then protobuf:
  - `1` preKeyId (varint),
  - `2` baseKey (33 bytes),
  - `3` identityKey (33 bytes),
  - `4` message (bytes: a WhisperMessage, see msg),
  - `5` registrationId (varint),
  - `6` signedPreKeyId (varint).
- **msg** (SignalMessage): `33`, then protobuf, then an 8-byte MAC:
  - `1` ratchetKey (33 bytes),
  - `2` counter (varint),
  - `3` previousCounter (varint),
  - `4` ciphertext (AES-256-CBC with PKCS#7; a whole number of 16-byte blocks).
  - MAC: the last 8 bytes, a truncated HMAC-SHA256 over both identity keys and the serialized message, per the Signal spec. The fixtures do not re-derive it. libsignal checks it on every decrypt in the generator, and a flipped byte is rejected (error events).
- **skdm** (SenderKeyDistributionMessage): `33`, then protobuf: `1` id, `2` iteration, `3` chainKey (32 bytes), `4` signingKey (33 bytes).
- **skmsg** (SenderKeyMessage): `33`, then protobuf: `1` senderKeyId (= skdm id), `2` iteration, `3` ciphertext (AES-CBC, whole blocks), then a 64-byte XEdDSA signature over `33 || protobuf`, under `signingKey`.

Blood side: the pkmsg prekey fields are checked against `keys.json` by the verifier (`preKeyId = 100`, `signedPreKeyId = 1`, `identityKey` = Alice's identity, `registrationId` = Alice's).

### `group.json`

- `group_id`, `alice_address`, `bob_address`, `sender_key_id_alice`, `sender_key_id_bob`.
- `events[]`:
  - `alice_creates_distribution` / `bob_creates_distribution`: `skdm` (hex).
  - `bob_processes_distribution` / `alice_processes_distribution`: marks the distribution being stored on the receiver.
  - `alice_encrypts`: `plaintext`, `ciphertext` (skmsg), `skdm_attached`.
  - `bob_decrypts`: `from_seq` (position of the matching `alice_encrypts`), `ciphertext`, `plaintext`. Delivered out of order (3, 1, 2, 4).
  - `bob_encrypts` / `alice_decrypts`: Bob's own sender key, two messages.
  - `bob_decrypts_replay`: DUPLICATE_MESSAGE.
  - `bob_decrypts_unknown_sender`: NO_SESSION (Carol has no distribution).
- `alice_stores_bob_record_bytes`: Alice's stored sender-key record for Bob, as libsignal's commit wrote it. These are UTF-8 JSON bytes (legacy form, an array of `{senderKeyId, senderChainKey, ...}`). They are a libsignal storage format, not a Blood format.

**Group signature rule:** `bob_encrypts` ciphertexts carry a randomized XEdDSA signature. The Blood port cannot reproduce the 64 trailer bytes. It must match everything before the trailer, and verify the trailer with `signingKey`. `alice_encrypts` works the same way.

---

## `noise/handshake.json`

Noise_XX_25519_AESGCM_SHA256, client = Baileys' `makeNoiseHandler` (TS, WASM-backed), server = independent responder written on `node:crypto`.

### Fields

- `prologue`: `57410603`. The WA header, `"WA"`, magic 6, dictionary version 3. It is the Noise prologue, and the first 4 bytes on the wire.
- `protocol_name_padded`: `"Noise_XX_25519_AESGCM_SHA256"` zero-padded to 32 bytes. Used as `h` and `ck` (length is 32, so not hashed).
- `keys`: `client_ephemeral`, `client_static`, `server_ephemeral`, `server_static`, each `{private, public}`, all 32 bytes.
- `test_certificate_authority`: `root` (`private`, `public`, `serial` 1), `intermediate` (`serial` 2), `leaf_serial` 3. The server static key is the leaf key. **This is a test CA.** The vectors pass it to the TS handler as `certificateRoot`. WhatsApp's root is not used.
- `cert_chain` (216 bytes): protobuf `CertChain { intermediate {details, signature}, leaf {details, signature} }`. `details` is `NoiseCertificate.Details {serial, issuerSerial, key}`.
- `wire`: exact bytes on the wire.
  - `client_hello_frame` (43 bytes): `57410603 | 000024 | HandshakeMessage{clientHello{ephemeral}}`.
  - `server_hello_frame` (325): `000142 | HandshakeMessage{serverHello{ephemeral, static, payload}}`.
  - `client_finish_frame` (84): `000051 | HandshakeMessage{clientFinish{static, payload}}`.
  - `client_static_encrypted` (48), `client_payload_plaintext` (11), `client_payload_encrypted` (27), plus the handshake message bodies for the three frames.
- `handshake_hashes`: `after_client_hello`, `after_server_ephemeral`, `after_server_hello`, `final`. Noise `h` at each point.
- `transport`:
  - `server_to_client.frames[]`: `{node, plaintext, frame}`. `plaintext` is `00 || list`. `frame` is `len(3) || AEAD(c2)(plaintext)`.
  - `client_to_server.frames[]`: same shape, sealed with `c1`.

### Protocol (exact)

- Frame: 3-byte big-endian body length, then the body. The first frame on the wire is preceded by the 4-byte WA header (and only the first).
- Handshake messages are protobuf `HandshakeMessage`, as `protococktail` defines it. They are sent as plain frames. The encrypted fields inside them are AEAD-sealed.
- Noise steps:
  1. `h = name_padded; ck = h; MixHash(prologue); MixHash(e_c)`.
  2. Server: `MixHash(e_s); MixKey(DH(e_s, e_c)); EncAndHash(s_s); MixKey(DH(s_s, e_c)); EncAndHash(cert_chain)`.
  3. Client: `DecAndHash` for each of those; `MixKey(DH(e_c, e_s))`, then `MixKey(DH(e_c, s_s))`.
  4. Client: `EncAndHash(s_c)`; `MixKey(DH(s_c, e_s))`; `EncAndHash(ClientPayload)`.
  5. `(c1, c2) = HKDF(ck, empty, 2)`. `c1` is client → server, `c2` is server → client.
- AEAD: AES-256-GCM, 12-byte nonce `00000000 || u64_be(n)`, 16-byte tag. Handshake `EncAndHash` uses AAD = `h` and the key from the latest `MixKey`, with `n` reset to 0 on each `MixKey`. Transport uses empty AAD, `n` counts from 0 per direction.
- `ClientPayload` in the vectors is `{username: 15550001111, device: 0, passive: false}`, 11 bytes.

Blood side: decrypt `server_hello_frame`, check the cert chain with the test root, and produce `client_finish_frame` byte for byte from the fixture keys. Then check `server_to_client` frames decode, and `client_to_server` frames seal byte for byte.

---

## What is not covered, and why

- **Byte-exact XEdDSA signatures** (`skmsg` and `xeddsa` valid signatures): the nonce is random in libsignal and in the core, and cannot be injected. Verify-only checks are provided: the port must verify these signatures, not reproduce them.
- **Interop JIDs on the encode side:** neither oracle writes INTEROP_JID, so only decode vectors are given.
- **Real WhatsApp root certificate:** not available offline. Noise uses a test CA.
- **Message MAC re-derivation:** the msg/skmsg MAC keys are not exposed by libsignal. MACs are checked by libsignal's decrypt when the generator runs, and by the replay for pkmsg (which depends only on Bob's keys).
- **Alice's (sender's) ratchet state:** not replayed. The port only receives Alice's messages.
- **Routing info (`ED` edge routing) on the Noise handshake:** not exercised.
