# MCP endpoint

`POST /mcp`, JSON-RPC 2.0, MCP protocol version `2025-06-18`, Streamable HTTP without SSE.

No credentials are needed. The endpoint checks, in this order:

1. The method must be `POST`. Otherwise `405`.
2. The `Host` header, when the server binds loopback: `localhost` or an IPv4 address in `127.0.0.0/8`, with or without the server's port. Another name gets `403`; no `Host` gets `400`. A server on another address does not check `Host`.
3. The `Origin` header, when one is sent: it must be in `allowed_origins`, exactly. Otherwise `403`. A request with no `Origin` (a client program) passes.
4. Authentication: the `mcp.Auth` service. `Auth.Open` admits every request. A layer that refuses gets `401`, before any body is read.
5. The protocol version header, the `application/json` media type, and the body size (`413`).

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
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```
