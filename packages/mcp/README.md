# mcp

Remote MCP server over Streamable HTTP (protocol revision `2025-06-18`). It serves archived chats through `connector.Catalog` and bank data through `ledger.LedgerCatalog`. It does not write archives, serve media files or implement the token database; it defines the `Auth` service, the `TokenStore` contract and the `Auth.Tokens` layer.

## Where it fits

`package.blood` depends on `connector`, `ledger`, `jsonrpc` and `http`.

- `app` depends on `mcp`, `web` and `token_store`. It builds `mcp.Config`, provides `archive.Reader`, `ledger_archive.Reader`, `token_store.Store(path)` and `mcp.Auth.Tokens`, and calls `web.serve`, which routes `POST /mcp` to `mcp.respond` beside the web UI and JSON API. `mcp.host_refusal` is shared with `web`.
- `web` depends on `mcp`: the `/api/mcp/*` endpoints use `mcp.TokenStore`, and its gates use `mcp.Auth`.
- It does not depend on `archive`, `ledger_archive` or `token_store`.

## Main API

`Config.new` gives a loopback config on port `8765`. `serve` runs until `shutdown` is cancelled. `respond` is the pure request handler without sockets.

```blood
let config: mcp.Config = mcp.Config.new()
config.port = 8765
config.allowed_origins = []
provide { archive.Reader(move sources), ledger_archive.Reader(move ledgers), token_store.Store(path), mcp.Auth.Tokens } {
    web.serve(move config, move gzip, move etag, shutdown)?
}
```

The code follows `app/main.blood` and `serve_tests.blood`. The endpoint is `POST /mcp`. Tools: `list_sources`, `list_chats`, `list_contacts`, `search_messages`, `list_accounts` and `search_transactions`. `Auth` decides access through the `authenticate` method; `AuthRequest` names the endpoint (`Endpoint.Mcp` or `Endpoint.Web`), and `Principal.sources` is `Option<Vec<str>>` (`.None` means all sources).

`Auth.Open` admits every request for tests. `Auth.Tokens` needs a `TokenStore` (contract in `token.blood`): it admits `Endpoint.Web` requests unconditionally and checks `/mcp` requests. With the switch off and no `Authorization` header it grants all sources. A presented `Authorization: Bearer <secret>` is always checked through `TokenStore.authenticate`; a malformed, unknown or revoked token is `401` with `WWW-Authenticate: Bearer realm="itsmine"`. A store failure is `401` (fail closed). `list_sources` filters to the principal's sources; every tool on an out-of-scope source answers like an unknown source, before any kind check.

## Rules and limits

- Tokens protect `/mcp` only; the web UI and `/api` stay unauthenticated. `Auth.Tokens` is the production layer; the switch is off by default. No scope bypass: every tool checks `Principal.sources` before kind checks or catalog reads. Token secrets are random (`itsm_` + 32 bytes), shown once, and stored only as SHA-256 by the `token_store` package.
- The checks run in this order: method (`POST` only, otherwise `405`), loopback `Host`, `Origin`, `Auth` (`401`), protocol version header, `application/json` media type (`415`), body size (`413`), then JSON-RPC parsing. Nothing reads the body before `Auth` admits the request.
- On loopback, `Host` must be `localhost` or an IPv4 address in `127.0.0.0/8`, with or without the server port. Another name gets `403`; no `Host` gets `400`. Off loopback, the `Host` header is not checked.
- `Origin`, when present, must match an entry in `allowed_origins` exactly. No `Origin` header passes. This stops browser pages, not local programs.
- JSON-RPC batches are refused. Notifications get `202` with no body. Unknown methods get `-32601`.
- Tool arguments with unknown keys or wrong types get `-32602`. A catalog failure or a tool used on the wrong source kind is a tool result with `isError: true`.
- Page limits default to `50` and clamp to `1..=500` (`DEFAULT_LIMIT`, `MAX_LIMIT`).
- Ledger amounts leave as exact decimal strings. The raw source JSON is not served. Message text, names, transaction descriptions and memos are third-party content.
- No media tool and no full-text search exist. Search is a substring match with ASCII-only case folding.
- `Config.validate` refuses zero limits. Default limits: 65,536 body bytes, 16 connections, 10,000 ms request and write timeouts.

## Tests

Run `blood test packages/mcp`.

`protocol_tests.blood`, `tools_tests.blood`, `ledger_tools_tests.blood`, `security_tests.blood`, `serve_tests.blood` and `tokens_tests.blood` use the fake catalogs, token stores and auth layers in `support_tests.blood` and `tokens_tests.blood`. The `http.App` adapter is tested in memory with `http.call`. The socket loop in `serve` is not covered by unit tests. No test uses upstream vectors, network, a real account or Chrome.

## Origin

Original code in this repository under the MIT License (see [LICENSE](../../LICENSE)). No code or vectors are ported from another project. Protocol details are in [docs/mcp.md](../../docs/mcp.md). See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) for third-party notices.
