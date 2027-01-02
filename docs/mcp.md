# MCP endpoint

`POST /mcp`, JSON-RPC 2.0, MCP protocol version `2025-06-18`, Streamable HTTP without SSE.

Tokens are optional and off by default. The web UI on the same listener has its own passkey (WebAuthn) gate; `/mcp` never reads its cookie, and a passkey session does not authenticate `/mcp`. The endpoint checks, in this order:

1. The method must be `POST`. Otherwise `405`.
2. The `Host` header, when the server binds loopback: `localhost` or an IPv4 address in `127.0.0.0/8`, with or without the server's port. Another name gets `403`; no `Host` gets `400`. A server on another address does not check `Host`.
3. The `Origin` header, when one is sent: it must be in `allowed_origins`, exactly. Otherwise `403`. A request with no `Origin` (a client program) passes.
4. Authentication: the `mcp.Auth` service. `app` provides `Auth.Tokens`; a layer that refuses gets `401`, before any body is read.
5. The protocol version header, the `application/json` media type, and the body size (`413`).

## Tokens

`app` uses `mcp.Auth.Tokens`, backed by the SQLite file in `[mcp] database` (default
`itsmine.mcp.db` beside the config file). Tokens protect `/mcp` only. `Auth.Tokens` admits web
requests without a token; `/api` is protected by the passkey session gate in `packages/web`, and an
MCP token never opens `/api`.

When no token exists and the switch is off (the default), `/mcp` answers any client that can reach
it, with all sources.

- The persisted **require token** switch is off by default, so an existing setup keeps working.
- Off + no `Authorization` header: all sources, as before.
- On + no token: `401` with `WWW-Authenticate: Bearer realm="itsmine"`.
- A presented `Authorization: Bearer <token>` is always checked, also while the switch is off. A
  valid token scopes the caller to its sources. A bad, malformed or revoked token is `401`.
- If the token database cannot be read, `/mcp` answers `401` (fail closed).
- A token has a name, an explicit non-empty list of source names (chat and ledger), and a creation
  time. There is no "all sources" wildcard: a new source is not granted automatically.
- The secret is random (256 bits from `std.sys.Random`), starts with `itsm_`, and is shown once
  when created. Only its SHA-256 is stored.
- A scoped caller sees only its sources in `list_sources`. Every other tool on an out-of-scope
  source answers exactly as for an unknown source.
- Tokens are managed in the web UI or with the `/api/mcp/*` endpoints in [docs/web.md](web.md).

Tools:

| Source kind | Tools |
|---|---|
| any | `list_sources` (gives the kind of each source) |
| `chat` | `list_chats`, `list_contacts`, `search_messages` |
| `ledger` (bank or credit card) | `list_accounts`, `search_transactions` |

Message text, names, descriptions, memos and categories are third-party data. Amounts are exact decimal strings.

```sh
curl -sS http://127.0.0.1:8765/mcp \
  -H "Host: 127.0.0.1:8765" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer itsm_..." \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```
