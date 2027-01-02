# Web UI and JSON API

The same listener as `/mcp` serves the bundled web UI at `/` and a JSON API under `/api`. The
API reads archives and also exposes the sync, one-time-code and MCP token settings commands. The
web UI and API run the `Host`, `Origin` and `mcp.Auth` gates before any handler. They stay
unauthenticated: static MCP tokens protect `/mcp` only (`mcp.Auth.Tokens` admits web requests). The
API also accepts an `Origin` equal to `http://<Host>` or `https://<Host>` (the bundled UI).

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
  accepted `Host` (`http://<Host>` or `https://<Host>`).
- `/mcp` behaviour is unchanged: off loopback it still skips the `Host` check and relies on its
  `POST` `Origin` check.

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
- `limit` clamps to `1..=1000`. Errors are `{"error":{"code","message"}}`; `401` from Auth is
  empty with `WWW-Authenticate`, like `/mcp`. All API answers are `Cache-Control: no-store`.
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
    never answers a preflight and never sets `Access-Control-Allow-Origin`. A client that can
    reach a non-loopback bind can still call these commands directly, like `/mcp`, unless MCP
    tokens are required.
- MCP settings and tokens (the web UI uses these):
  - `GET /api/mcp/settings` returns `{"require_token":false,"tokens":[{"id","name","sources","created_s"}]}`.
  - `POST /api/mcp/settings` with `{"require_token":true}` returns the same shape.
  - `POST /api/mcp/tokens` with `{"name":"claude","sources":["wa-main"]}` returns `201` with
    `{"token":{"id","name","sources","created_s"},"secret":"itsm_..."}`. The secret is shown once;
    only its SHA-256 is stored. `400` on an empty or over-100-byte name, empty sources, an unknown
    source, or more than 100 tokens.
  - `POST /api/mcp/tokens/revoke` with `{"id":"..."}` returns the settings shape, or `404` for an
    unknown id.
  - POST writes to these paths require `Content-Type: application/json` (else `415`), so a foreign
    page needs a CORS preflight. Errors are the shared JSON envelope.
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
connection is made. The demo listens on `127.0.0.1:8799`.

To make the demo change live (messages, delayed media, renames, occasional ledger rows):

```sh
bun .tmp.dontcommit/web-ui/live.ts
```

It writes to `.tmp.dontcommit/web-ui/demo` every second by default; options are
`--dir DIR`, `--interval SECONDS` and `--once`.
