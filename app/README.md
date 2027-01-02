# app

Entry point of `itsmine`. It reads the TOML config, creates and migrates the archives, serves MCP, the JSON API and the embedded web UI on one listener, and runs one supervised task for each connector until SIGINT or SIGTERM. `--no-connect` skips the connectors and makes no network connection. `itsmine schema` prints the JSON Schema. It does not implement connectors, storage, MCP or the HTTP app; it wires those packages together.

## Where it fits

- `package.blood` uses `connector`, `ledger`, `ledger_archive`, `bank`, `cdp`, `archive`, `mcp`, `token_store`, `web`, `whatsapp`, `telegram` and `toml`. The entry is `itsmine.main`.
- No package imports `app`. It is the binary that [README.md](../README.md) builds and that the container starts.
- The config keys and rules are in [docs/config.md](../docs/config.md). The schema lives in [itsmine.schema.json](../itsmine.schema.json).

## Main API

- `main() -> u8` is the process entry point. It provides `std.sys.Host` and `std.tasks.PoolTasks`. `--config PATH` and `--no-connect` are parsed by `parse_args`. `serve_mcp` opens the passkey auth file and passes it to `web.serve`, which provides `passkey.Auth`.
- `load(path)` and `parse(text, dir)` return a `Config` or fail `ConfigError`. `load` reads the file and resolves relative paths against its directory. `McpSettings` holds the listen address, allowed origins, `database` (default `itsmine.mcp.db` beside the config) and `auth_file` (default `itsmine.auth.json` beside the config).
- `sections()`, `parse_listen` and `Rule.accepts` in `spec.blood` define the config shape and rules. `schema_text()` in `schema.blood` builds the JSON Schema from them.
- `open_archive(c)` creates and migrates one archive. `supervise(desk, c)` runs one connector with backoff from 1 s to 60 s. `supervise_all(desk, connectors, i)` starts one task for each connector; `connectors_task` skips them with `--no-connect`.
- `sources_of` and `web_sources_of` build `archive.Source` and `archive.WebSource` lists; `ledgers_of` builds `ledger_archive.Source` lists for both Reader and Browser. `serve_catalog` provides `archive.Reader`, `archive.Browser`, `ledger_archive.Reader`, `ledger_archive.Browser`, `token_store.Store(config.mcp.database)` and `mcp.Auth.Tokens`, then calls `web.serve`, which provides `passkey.Auth`.
- `ConnectorConfig.name`, `ConnectorConfig.database`, `ConnectorConfig.session`, `ConnectorConfig.media_dir` and `ConnectorConfig.holds_secret` read a connector instance.
- Startup logs `itsmine: web UI on http://localhost:PORT/` when bound to loopback, because WebAuthn does not work on an IP address. Off loopback it prints the bind address and warns that MCP tokens are off by default, so `/mcp` is open to every client, and that the web UI needs a hostname for WebAuthn.

Example, as in `config_tests.blood`:

```blood
let cfg: Config = parse(
    "[[whatsapp]]\nname = 'personal'\ndatabase = 'data/personal.db'\n",
    "/cfg",
)?
// cfg.mcp.addr is 127.0.0.1 in host byte order, and cfg.mcp.port is 8765.
```

## Rules and limits

- A config needs at least one `[[whatsapp]]`, `[[telegram]]` or `[[bank]]` table. Unknown keys fail and name the key at fault. No error quotes a value of a secret key.
- Relative paths resolve against the config directory and are normalized. Connector names are unique across kinds. Database, session, media, bank login state, `mcp.database` and `mcp.auth_file` paths are unique across connectors. Media directories do not nest. A session may not equal its own database. Two bank tables may not use the same company and credentials.
- `api_hash`, Telegram `password` and bank credentials are plain text in the config. Start prints one warning when the file holds a secret and group or others can read it. A listen address that is not loopback gets a warning because MCP tokens are off by default, so `/mcp` is open to every client; the web UI requires a passkey (WebAuthn), which needs a hostname.
- `spec.blood` is the only definition of the schema. `schema_tests.blood` fails when `itsmine.schema.json` is stale. Regenerate it with `blood build app -o build/itsmine && build/itsmine schema > itsmine.schema.json`.
- Startup order: load config, warn on secrets, create parent directories, create and migrate each archive, open the signal watcher, then serve. A Telegram archive without its identity pin is refused before migration. A bank ledger that cannot be created prints a warning and does not stop startup. `--no-connect` skips the connector tasks only; archives are still prepared and served.
- The MCP server and connector supervisors run in one forked scope. A failure cancels the scope and stops the others. A connector error is logged and retried; a WhatsApp refusal is final and waits for shutdown.
- Exit status: 0 after a clean shutdown or `--help`, 1 on an error, 2 for a bad command line. `itsmine schema` prints the schema on stdout.

## Tests

Run `blood test app` from the repository root. The tests need no network, no real account and no Chrome.

- `config_tests.blood` checks the config keys, the rules and the error text.
- `main_tests.blood` checks argument parsing (including `--no-connect`), address formatting, the secret warning, startup archive paths and pins, and bank ledger startup and MCP listing.
- Token store and auth layer tests live in `packages/token_store` and `packages/mcp`; the token API is tested in `packages/web`.
- The HTTP app, web UI and JSON API are tested in `packages/web`; paged archive and ledger reads in `packages/archive/browse_tests.blood` and `packages/ledger_archive/browse_tests.blood`. The demo data is `.tmp.dontcommit/web-ui/seed.ts`.
- `schema_tests.blood` reads `itsmine.schema.json` at the repository root, so run the tests from the root.
- CI does not run these tests. [.github/workflows/image.yml](../.github/workflows/image.yml) only builds and smoke-tests the image.

## Origin

This package is original code under the MIT licence ([LICENSE](../LICENSE)). It has no entry in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).
