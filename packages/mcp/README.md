# mcp

Remote MCP server over Streamable HTTP (protocol revision `2025-06-18`). It serves archived chats through `connector.Catalog` and bank data through `ledger.LedgerCatalog`. It does not write archives, serve media files or implement authentication.

## Where it fits

`package.blood` depends on `connector`, `ledger`, `jsonrpc` and `http`.

- `app` depends on `mcp` and `web`. It builds `mcp.Config`, provides `mcp.Auth.Open`, and calls `web.serve`, which routes `POST /mcp` to `mcp.respond` beside the web UI and JSON API. `mcp.host_refusal` is shared with `web`.
- The server reads `connector.Catalog` and `ledger.LedgerCatalog`. `app` provides `archive.Reader`, `ledger_archive.Reader` and `Auth.Open`.
- It does not depend on `archive` or `ledger_archive`.

## Main API

`Config.new` gives a loopback config on port `8765`. `serve` runs until `shutdown` is cancelled. `respond` is the pure request handler without sockets.

```blood
let config: mcp.Config = mcp.Config.new()
config.port = 8765
config.allowed_origins = []
provide { archive.Reader(move sources), ledger_archive.Reader(move ledgers), mcp.Auth.Open } {
    mcp.serve(move config, shutdown)?
}
```

The code follows `app/main.blood` and `serve_tests.blood`. The endpoint is `POST /mcp`. Tools: `list_sources`, `list_chats`, `list_contacts`, `search_messages`, `list_accounts` and `search_transactions`. `Auth` decides access through the `authenticate` method; `Auth.Open` admits every request.

## Rules and limits

- There is no authentication. `Auth.Open` returns a principal for every request. Any client that can reach the listen address reads every archived message and transaction. Loopback is the default boundary; `app` warns when the address is not loopback. A real authentication layer must implement `Auth` and refuse with `Unauthorized`.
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

`protocol_tests.blood`, `tools_tests.blood`, `ledger_tools_tests.blood`, `security_tests.blood` and `serve_tests.blood` use the fake catalogs and auth layers in `support_tests.blood`. The `http.App` adapter is tested in memory with `http.call`. The socket loop in `serve` is not covered by unit tests. No test uses upstream vectors, network, a real account or Chrome.

## Origin

Original code in this repository under the MIT License (see [LICENSE](../../LICENSE)). No code or vectors are ported from another project. Protocol details are in [docs/mcp.md](../../docs/mcp.md). See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) for third-party notices.
