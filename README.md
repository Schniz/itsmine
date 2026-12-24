# itsmine

Archives your own chat data into SQLite and serves it over MCP. Written in Blood.

## Run

```sh
export ITSMINE_MCP_TOKEN="$(openssl rand -hex 16)"   # at least 32 bytes
cp itsmine.example.toml itsmine.toml
blood build app -o build/itsmine
./build/itsmine --config itsmine.toml
```

`--config` defaults to `./itsmine.toml`. `-h` or `--help` prints usage.

At start-up it creates each connector's directories, creates and migrates each archive, then serves.
Stop it with Ctrl-C (SIGINT) or SIGTERM. It stops the MCP server and every connector, then exits 0.
A fatal error (bad config, a fatal start-up error, or the MCP server failing) prints `itsmine: ...` on stderr and exits 1.
A bad command line exits 2.

## Config

See `itsmine.example.toml`. Every key is checked: an unknown key is an error, and every error names the key at fault.

| Key | Where | Required | Rule |
|---|---|---|---|
| `listen` | `[mcp]` | no (`127.0.0.1:8765`) | IPv4 address and port 1–65535 |
| `token_env` | `[mcp]` | one of the two | name of an environment variable holding the token |
| `token` | `[mcp]` | one of the two | literal token; never printed |
| `allowed_origins` | `[mcp]` | no (`[]`) | `http://` or `https://` origins, no path, no duplicates |
| `name` | `[[whatsapp]]` | yes | `a-z`, `0-9`, `_`, `-`; unique across connectors |
| `database` | `[[whatsapp]]` | yes | archive file |
| `session` | `[[whatsapp]]` | no | defaults to `database` with `.session.db` for `.db` |
| `media_dir` | `[[whatsapp]]` | no | defaults to `database` with `.media` for `.db` |
| `media_workers` | `[[whatsapp]]` | no (`4`) | whole number from 2 to 16 |

Rules across connectors:

- Names are unique.
- Database, session and media paths are unique. A session may not equal its own database.
- A media directory may not equal any database or session path.
- Media directories may not nest: none may sit inside another.

Relative paths resolve against the config file's directory. Paths are normalized before the checks.

The token must be at least 32 bytes. Errors never print it.

## MCP endpoint

`POST /mcp`, JSON-RPC 2.0, MCP protocol version `2025-06-18`, Streamable HTTP without SSE.

Every request needs `Authorization: Bearer <token>` and `Content-Type: application/json`.

Tools: `list_sources`, `list_chats`, `list_contacts`, `search_messages`. Message text and names are third-party data.

```sh
curl -sS http://127.0.0.1:8765/mcp \
  -H "Authorization: Bearer $ITSMINE_MCP_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## Limits

- WhatsApp is receive-only and has not been verified against a paired account yet. It prints a QR code on stdout when it needs pairing. Contacts and labels sync is not implemented.
- No pairing step yet. The QR code is not printed.
- Path checks compare normalized strings. Symlinks and case-insensitive file systems are not resolved, so two spellings of one file can pass.
