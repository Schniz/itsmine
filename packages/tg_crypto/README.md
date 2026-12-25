# tg_crypto

The cryptography of MTProto 2.0 and the Telegram SRP proof: bitsliced AES-256, IGE and CTR modes,
Montgomery modular arithmetic, Diffie-Hellman checks, RSA_PAD and server keys, `pq` factorisation,
message key derivation and the two-factor password proof.

It is sans-I/O. No function reads a clock, a socket or a random source. Every random value is an
input. The package is UNAUDITED.

## Where it fits

`package.blood` has no package deps; it uses only `std`. `tg_mtproto` depends on it for the key
exchange, transport and session. `telegram` uses `srp_prove` and the SRP types for the password.

## Main API

The entry points are:

- `Aes256.new`, `Aes256.encrypt_block` and `Aes256.decrypt_block` for one block.
- `ige_encrypt`, `ige_decrypt`, `Ctr.new` and `Ctr.apply` for MTProto modes.
- `modpow`, `is_probable_prime`, `is_known_dh_prime`, `known_dh_prime`, `check_dh_prime` and
  `check_dh_value` for big-number and Diffie-Hellman work.
- `factorize_pq` for the `pq` proof of work, and `RsaKey`, `server_key`, `rsa_fingerprint` and
  `rsa_pad` for the RSA step.
- `msg_key`, `message_key_iv`, `nonce_key_iv` and `auth_key_id` for key derivation.
- `srp_password_hash`, `srp_prove`, `SrpAlgo` and `SrpProof` for the password proof.

```blood
let aes = Aes256.new(key.view_of())
let cipher = aes.encrypt_block(block)
let plain = aes.decrypt_block(cipher)

let proof: SrpProof = srp_prove(password.view_of(), algo, srp_b.view_of(), secret.view_of(), [])?
```

These match `vectors_tests.blood`.

## Rules and limits

- Callers obey the `requires` contracts on key, IV, nonce and modulus lengths; a violation traps.
  Fallible operations fail with `CryptoError`, never with untrusted text.
- Bounds: `MODULUS_MAX_LEN` 512 bytes, `EXPONENT_MAX_LEN` 1024, `DH_PRIME_LEN` 256,
  `DH_WITNESS_LEN` 10240, `MILLER_RABIN_ROUNDS` 20, `RSA_PAD_MAX_DATA` 144, `RSA_PAD_LEN` 192,
  `RSA_PAD_TEMP_KEY_LEN` 32, `SRP_SECRET_LEN` 256 and `AUTH_KEY_LEN` 256. All but the round count
  are bytes.
- `rsa_pad` returns `.None` when the padded value is not below the modulus; call again with a new
  `temp_key`. `factorize_pq` fails `NotFactorable` for even, prime or square input, input at or over
  2^63, or a factor not found within its step limit. Its inputs are public.
- `srp_prove` fails `BadPrime`, `BadGenerator`, `BadLength` or `OutOfRange`. After `OutOfRange` for
  `A`, call again with a new secret.
- Timing properties are from source review only, with no timing test. AES is a bitsliced circuit
  with no lookup table or branch on key or data. `modpow` uses a fixed window and scans the whole
  window table per digit. The compiler can still turn a mask into a branch. Prime tests and
  factorisation are variable time. Secrets are not wiped from memory.

## Tests

Run `blood test packages/tg_crypto`. Tests are offline and inline in `vectors_tests.blood`; there
are no fixture files. Vectors come from FIPS 197 appendix C.3, mtcute (MIT)
`packages/test/src/crypto.ts`, `packages/core/src/utils/crypto/*.test.ts`,
`packages/core/src/network/auth-key.test.ts`, the Telegram sample handshake
(`https://core.telegram.org/mtproto/samples-auth_key`), and a `node:crypto` and BigInt script for
long inputs and `RSA_PAD`. No test needs network, a real account or Chrome.

## Origin

`packages/tg_crypto` is ported from mtcute (MIT): `dh.blood` from
`packages/core/src/network/authorization.ts` and `utils/crypto/miller-rabin.ts`, `kdf.blood` from
`packages/core/src/utils/crypto/mtproto.ts`, `pq.blood` from `utils/crypto/factorization.ts`,
`rsa.blood` keys from `packages/core/src/tl/binary/rsa-keys.js` and `rsa_pad` from
`authorization.ts`, and `srp.blood` from `packages/core/src/utils/crypto/password.ts`.
mtcute's `authorization.ts` says it is heavily based on Telethon (MIT). `packages/tg_crypto/aes.blood`
provides bitsliced AES, and its S-box circuit follows the form in Blood's `std/crypto/aes.blood`
(MIT); `modes.blood` provides IGE and CTR. See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
