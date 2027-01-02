# passkey

WebAuthn (passkey) verification and state for the web UI. One credential per state file, ES256
(`-7`) and RS256 (`-257`), attestation `none`. The protocol checks are sans-I/O: bytes in, a result
out. Clock, randomness and file access come from `std.sys` services.

## Where it fits

`package.blood` depends on `tls` for ECDSA P-256 and RSA PKCS#1 v1.5 verification.

- `web` depends on `passkey`: `web.serve` opens the auth file and provides `passkey.Store.Auth` to
  `WebApp`; `auth.blood` exposes the session cookie and `/api/auth/*` routes.
- `app` does not depend on `passkey` directly. It configures `[mcp] auth_file`.
- No package imports `passkey` except `web`.

## Main API

- `verify_registration(input, params)` checks `clientDataJSON` (type `webauthn.create`,
  challenge, origin), `rpIdHash == SHA-256(rp_id)`, UP and UV flags, the credential id, the
  algorithm and the SPKI public key, and returns `Credential`.
- `verify_login(input, params, credential)` checks type `webauthn.get`, challenge and origin,
  credential id, rpIdHash, UP and UV, the ES256/RS256 signature over
  `authenticatorData || SHA-256(clientDataJSON)`, and the sign counter (a non-zero counter must
  increase; zero is accepted). Returns the sign count to store.
- `client_challenge(client_data_json)` extracts the challenge string for matching a pending
  challenge. `encode_b64url` and `ct_eq_str` are helpers.
- `Store` owns the JSON state file: one `Credential`, bounded `sessions` (SHA-256 of the cookie
  token, 30-day expiry) and bounded single-use `pending` challenges (5-minute expiry).
  `Store.open(path)` reads and validates it: a missing file is fresh; a corrupt or unreadable file
  fails closed (`registered` true, no session, no registration). Every write is atomic, mode `0600`.
  Registration is allowed only when no credential exists. Recovery is deleting the file and
  restarting.
- `Store.Auth(store)` provides the `Auth` service used by `web`: `status`, `register_options`,
  `register`, `login_options`, `login`, `logout`. Challenges and tokens are 32 random bytes from
  `std.sys.Random`; times come from `std.sys.Clock`.

## Rules and limits

- Never traps on untrusted input: lengths are bounded before decoding and parsing; malformed
  base64url, JSON, DER and SPKI return a failure.
- Signatures are verified with `tls.ecdsa_verify` and `tls.rsa_pkcs1_verify`. The tests use real
  WebCrypto vectors generated with bun, not only the package's own encoders.
- The state file holds no plaintext session tokens, only their SHA-256. `Credential.public_key` is
  SPKI DER as base64url.
- Session and pending lists are bounded: expired entries are dropped and the oldest is removed
  when full.

## Tests

Run `blood test packages/passkey`. `passkey_tests.blood` covers ES256 and RS256 real vectors,
wrong origin, rpId, type, challenge, flags, algorithm, key and signature, sign counter rules,
registration lockout, challenge replay and expiry, session expiry, logout, corrupt/unreadable state,
persistence and the `Auth` service. It needs no network or Chrome.
