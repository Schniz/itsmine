# Web UI and JSON API

The same listener as `/mcp` serves the bundled web UI at `/` and a JSON API under `/api/`. The
API reads archives and also exposes the sync, one-time-code and MCP token settings commands. The
web UI and API run the `Host`, `Origin` and `mcp.Auth` gates before any handler. The API also
accepts an `Origin` equal to `http://<Host>` or `https://<Host>` (the bundled UI). The web UI and
API require a passkey (WebAuthn) session cookie; the SPA document and `/api/auth/*` are public.
`/mcp` keeps its token behaviour: a passkey session never authenticates `/mcp`, and an MCP token
never authenticates `/api`. `mcp.Auth.Tokens` admits web requests, so the passkey session is the
only credential `/api` checks.

## Host and Origin rules

The API is GET, and a GET from a DNS-rebound page sends no `Origin`. So on any bind address, the
web UI and API check `Host` first:

- **Loopback bind** (`127.0.0.1`, the default): the stricter `/mcp` rule. `Host` must be
  `localhost` or an IPv4 address in `127.0.0.0/8`, with no port or with this server's port.
- **Any other bind** (for example Docker's `0.0.0.0`): `Host` is required (a missing header is
  `400`). It is accepted only if it is `localhost`, a strict IPv4 literal, a bracketed IPv6
  literal, or matches the host of an entry in `[mcp] allowed_origins`; each may carry an optional
  port. A foreign or malformed name is `403`, even when its `Origin` also names that host.
- `Origin`, when present, must match an `allowed_origins` entry exactly or equal the request's own
  accepted `Host` (`http://<Host>` or `https://<Host>`). Every API `POST` also requires an
  `Origin` header; without one it gets `403 forbidden`.
- `/mcp` behaviour is unchanged: off loopback it still skips the `Host` check and relies on its
  `POST` `Origin` check.

## Passkey authentication

The web UI registers one passkey per state file (`[mcp] auth_file`, default `itsmine.auth.json`
beside the config; the container uses `/state/itsmine.auth.json`). WebAuthn does not work on an IP
address, so open the UI on a hostname such as `http://localhost:8765/`. The startup line prints
`http://localhost:PORT/` when bound to loopback.

All byte values in JSON requests and answers are base64url without padding. Errors use
`{"error":{"code","message"}}`.

| Route | Without a session | Result |
|---|---|---|
| `GET /api/auth/status` | public | `200 {"registered":bool,"authenticated":bool,"corrupt":bool}` |
| `POST /api/auth/register/options` with `{}` | public | `200 {"challenge","rp_id","rp_name":"itsmine","user_id","user_name":"itsmine","algorithms":[-7,-257]}`; `409 already_registered` when a passkey exists |
| `POST /api/auth/register` with `{"id","client_data_json","authenticator_data","public_key","algorithm"}` | public | `200 {}` and `Set-Cookie`; `409 already_registered`; `400 verification_failed` |
| `POST /api/auth/login/options` with `{}` | public | `200 {"challenge","rp_id","allow_credentials":["<id>"]}`; `409 not_registered` |
| `POST /api/auth/login` with `{"id","client_data_json","authenticator_data","signature"}` | public | `200 {}` and `Set-Cookie`; `400 verification_failed` |
| `POST /api/auth/logout` with `{}` | public | `200 {}` and an expired cookie; the server session is removed |
| every other `/api/*`, including `/api/mcp/*` | session required | `401 {"error":{"code":"unauthenticated","message":"authentication required"}}` |

- `rp_id` is the host of the request's `Host` header. `user_id` is a random handle.
- Registration is allowed only when no passkey exists. Recovery is deleting the auth file and
  restarting. A corrupt or unreadable file counts as registered, accepts no session and refuses
  registration: it fails closed. `corrupt` is true for that state, the startup line warns once
  (naming the file and never its contents), and the UI shows a recovery page instead of the
  sign-in or registration forms.
- Challenge is server-issued, single use, valid for 5 minutes and bounded (the oldest is dropped
  when full). Verification checks `clientDataJSON` type, challenge, origin equal to the request's
  `Origin` header, `rpIdHash == SHA-256(rp_id)`, the UP and UV flags, the credential id, and the
  ES256 or RS256 signature over `authenticatorData || SHA-256(clientDataJSON)`. `public_key` is
  the browser's SPKI DER. A non-zero sign counter must increase; zero is accepted.
- Every auth `POST` requires `Content-Type: application/json` and `Origin`. All API `POST`s require
  both.
- The cookie is `itsmine_session`: `HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000` (`30`
  days) and `Secure` when the `Origin` is `https`. The server stores only the SHA-256 of its random
  32-byte token. Sessions are bounded and persisted in the auth file, so they survive a restart.

### Reverse proxy or hostname

To serve the UI on a name such as `itsmine.example.com`, put that name's browser origin in
`allowed_origins`:

```toml
[mcp]
listen = "0.0.0.0:8765"
allowed_origins = ["https://itsmine.example.com"]
```

Keep the proxy's default `Host` forwarding (`Host: itsmine.example.com`). The comparison uses the
entry's host only; the proxy may send no port, `:443`, or the external port. A name not in
`allowed_origins` is refused as a `Host`. Direct access by IP, such as `http://192.168.1.10:8765/`,
needs no `allowed_origins` entry because a strict IPv4 `Host` is accepted.

- `GET /` and any path not under `/api` returns the embedded single-file UI, gzip-encoded with
  `Content-Encoding: gzip` and an ETag (`If-None-Match` gives `304`).
- Health of a source for polling: `GET /api/sources` gives `name`, `kind` (`chat` or `ledger`)
  and an opaque `revision` that changes when the source database changes.
- Chat: `/api/chats`, `/api/contacts`, `/api/messages`, `/api/message`, `/api/media`,
  `/api/changes`.
- Ledger: `/api/accounts`, `/api/balances`, `/api/transactions`, `/api/transaction`.
- `limit` clamps to `1..=1000`. Errors are `{"error":{"code","message"}}`. A `401` from the
  `mcp.Auth` gate is empty with `WWW-Authenticate`, like `/mcp`; a missing passkey session is
  `401 {"error":{"code":"unauthenticated","message":"authentication required"}}`. All API answers
  are `Cache-Control: no-store`.
- Sync commands (state-changing routes):
  - `GET /api/sync` returns `{"sources":[{"source","state","message","code_deadline","next_run","last_success"}]}`,
    where `state` is `"idle"`, `"running"` or `"needs_code"` and the three times are Unix seconds
    or `null`.
  - `POST /api/sync` with `{"source":"..."}` asks for a scrape now and answers `202 {}`.
  - `POST /api/sync/code` with `{"source":"...","code":"..."}` gives the one-time code to the
    login that waits for it and answers `202 {}`.
  - Both POST routes require `Content-Type: application/json` (parameters allowed; otherwise
    `415 unsupported_media_type`), bound the body by `max_body_bytes` (`413` when larger), and
    never log or echo the code. A malformed or incomplete body is `400 bad_request`. Errors from
    the sync service map to `404 unknown_source`, `409 busy`, `409 not_waiting` and
    `400 bad_code`.
  - A cross-origin page cannot send `application/json` without a CORS preflight, and this server
    never answers a preflight and never sets `Access-Control-Allow-Origin`. These routes also
    require a live passkey session cookie and a matching `Origin`. `/mcp` still has its own token
    rules and ignores the passkey cookie.
- MCP settings and tokens (the web UI uses these; every route requires a passkey session):
  - `GET /api/mcp/settings` returns `{"require_token":false,"tokens":[{"id","name","sources","created_s"}]}`.
  - `POST /api/mcp/settings` with `{"require_token":true}` returns the same shape.
  - `POST /api/mcp/tokens` with `{"name":"claude","sources":["wa-main"]}` returns `201` with
    `{"token":{"id","name","sources","created_s"},"secret":"itsm_..."}`. The secret is shown once;
    only its SHA-256 is stored. `400` on an empty or over-100-byte name, empty sources, an unknown
    source, or more than 100 tokens.
  - `POST /api/mcp/tokens/revoke` with `{"id":"..."}` returns the settings shape, or `404` for an
    unknown id.
  - POST writes to these paths require `Content-Type: application/json` (else `415`) and an
    `Origin`, so a foreign page needs a CORS preflight. Errors are the shared JSON envelope.
  - Source names for the picker come from `GET /api/sources`; the MCP URL is `<origin>/mcp`.
- `GET /api/changes?source=&cursor=&limit=` (chat sources only) returns
  `{"messages":[Message],"cursor","more","reset"}` in insertion order: new message inserts plus
  messages whose media was inserted or replaced after the cursor. With no cursor (or after a
  reset) `messages` is empty and `cursor` is the current head. `more` asks for another call with
  the returned cursor. `reset:true` means the cursor no longer describes the file (replaced,
  restored, or `VACUUM`ed) and the client reloads in the background. Chat/contact renames are not
  changes; refetch them when `revision` changes.
- `revision` in `/api/sources` combines a Writer-maintained revision counter with the database
  and WAL file stamps, so WAL writes are seen even when size and mtime do not change.
- Media is served only from the source's media directory after path and symlink checks. Images
  (jpeg, png, gif, webp), video and audio are inline; every other type is an
  `application/octet-stream` attachment with `nosniff`. SVG and HTML never render inline. The
  attachment file name is reduced to printable ASCII without quotes, backslashes, semicolons or
  control characters, so it cannot add a header line.

## Build the UI

The UI source is in `web/`. `just web` runs `bun install && bun run build` there and then
`bun tools/embed_web.ts`, which gzips `web/dist/index.html` into
`packages/web/embedded_html.blood`. That generated file is committed; `blood build app` does not
need bun. `just web-embed` regenerates it without rebuilding the frontend. When `web/dist/index.html`
is missing, the generator embeds a placeholder.

## Demo data

```sh
bun .tmp.dontcommit/web-ui/seed.ts
./build/itsmine --config .tmp.dontcommit/web-ui/demo/itsmine.toml --no-connect
```

`--no-connect` serves the archives and UI without starting any connector, so no network
connection is made. The demo listens on `127.0.0.1:8799`; open it as `http://localhost:8799/` so
WebAuthn works.

To make the demo change live (messages, delayed media, renames, occasional ledger rows):

```sh
bun .tmp.dontcommit/web-ui/live.ts
```

It writes to `.tmp.dontcommit/web-ui/demo` every second by default; options are
`--dir DIR`, `--interval SECONDS` and `--once`.
