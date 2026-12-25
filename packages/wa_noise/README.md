# wa_noise

The initiator side of WhatsApp's Noise XX handshake and its transport. It uses `Noise_XX_25519_AESGCM_SHA256`, with WhatsApp's connection header and certificate chain checks. It is sans-I/O: keys, bytes and sockets stay with the caller. It does not verify XEdDSA signatures. The code is not audited.

## Where it fits

`package.blood` declares no package dependencies. The code uses Blood `std.crypto` and its own protobuf subset.

- `whatsapp` uses it for every link: handshake, frame encoding and decoding, and transport sealing. `whatsapp` checks the two certificate claims with `wa_signal.curve_verify`.

## Main API

- `KeyPair.from_secret` derives a Curve25519 public key from 32 secret bytes.
- `XxClient.start`, `XxClient.client_hello`, `XxClient.read_server_hello` and `XxAwaitingCert.finish` run the handshake. `finish` needs a `SignatureVerdict` for the intermediate and the leaf.
- `CertChain`, `cert_chain_parse`, `cert_chain_check_pinned`, `CertChain.intermediate_claim` and `CertChain.leaf_claim` handle the certificate chain.
- `Transport.from_keys`, `Transport.seal` and `Transport.open` seal and open transport messages.
- `intro_plain`, `intro_edge`, `FrameEncoder` and `FrameDecoder` handle the 3-byte length frames and the connection intro.

```blood
let x = XxClient.start(identity, ephemeral, payload)
let hello: Vec<u8> = XxClient.client_hello(x)
let a: XxAwaitingCert = XxClient.read_server_hello(move x, server_hello)?
let v = SignatureVerdict.Verified
let f: XxFinished = XxAwaitingCert.finish(move a, v, v)?
```

The call order is documented in `handshake.blood`.

## Rules and limits

- Handshake and transport failures return `NoiseError`. A failed `open` does not move the receive counter. Drop the connection after any failure.
- `NONCE_LIMIT` is 4294967295. A counter at or over the limit fails with `CounterExhausted`.
- `FRAME_MAX_LEN` is 16777215. `FrameDecoder` refuses a declared frame over its cap at the length prefix and becomes desynced.
- Certificate parsing checks structure and pins only. It never verifies a signature. The caller must pass both verdicts. Only two `Verified` verdicts give `CertTrust.Verified`.
- `WA_ROOT_KEY` and `WA_ROOT_SERIAL` pin the WhatsApp root. The chain itself is not trusted until the signatures verify.
- Reading a ServerHello requires ephemeral, static and payload fields. Unknown protobuf fields are skipped by wire type.

## Tests

Run `blood test packages/wa_noise`. The tests are offline.

- `handshake_vectors_tests.blood` holds vectors generated from an independent node:crypto responder by a script outside the repository. The tests check byte-exact handshake messages and transport frames.
- `fixtures/noise/handshake.json` holds the oracle transcript described in [fixtures/README.md](../../fixtures/README.md), produced with Baileys 7.3.0 and an independent responder. The package tests do not read it at run time.
- `cert_tests.blood`, `frame_tests.blood`, `proto_tests.blood` and `transport_tests.blood` use constructed inputs.

WhatsApp pairing and everything after it are not verified against a real account. See [SPEC.md](../../SPEC.md).

## Origin

Ported from whatsapp-rust's Noise handshake and from Baileys' Noise handler. Both use the MIT licence. See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
