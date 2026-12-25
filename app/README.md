# app

Entry point of `itsmine`. It reads the TOML config, creates and migrates the archives, serves MCP, and runs one supervised task for each connector until SIGINT or SIGTERM. `itsmine schema` prints the JSON Schema. It does not implement connectors, storage or MCP; it wires those packages together.

## Where it fits

- `package.blood` uses `connector`, `ledger`, `ledger_archive`, `bank`, `cdp`, `archive`, `mcp`, `whatsapp`, `telegram` and `toml`. The entry is `itsmine.main`.
- No package imports `app`. It is the binary that [README.md](../README.md) builds and that the container starts.
- The config keys and rules are in [docs/config.md](../docs/config.md). The schema lives in [itsmine.schema.json](../itsmine.schema.json).

## Main API

- `main() -> u8` is the process entry point. It provides `std.sys.Host`, `std.tasks.PoolTasks` and `mcp.Auth.Open`.
- `load(path)` and `parse(text, dir)` return a `Config` or fail `ConfigError`. `load` reads the file and resolves relative paths against its directory.
- `sections()`, `parse_listen` and `Rule.accepts` in `spec.blood` define the config shape and rules. `schema_text()` in `schema.blood` builds the JSON Schema from them.
- `open_archive(c)` creates and migrates one archive. `supervise(c)` runs one connector with backoff from 1 s to 60 s. `supervise_all(connectors, i)` starts one task for each connector.
- `ConnectorConfig.name`, `ConnectorConfig.database`, `ConnectorConfig.session`, `ConnectorConfig.media_dir` and `ConnectorConfig.holds_secret` read a connector instance.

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
- Relative paths resolve against the config directory and are normalized. Connector names are unique across kinds. Database, session, media and bank login state paths are unique across connectors. Media directories do not nest. A session may not equal its own database. Two bank tables may not use the same company and credentials.
- `api_hash`, Telegram `password` and bank credentials are plain text in the config. Start prints one warning when the file holds a secret and group or others can read it. A listen address that is not loopback gets a warning because `mcp.Auth.Open` admits every request.
- `spec.blood` is the only definition of the schema. `schema_tests.blood` fails when `itsmine.schema.json` is stale. Regenerate it with `blood build app -o build/itsmine && build/itsmine schema > itsmine.schema.json`.
- Startup order: load config, warn on secrets, create parent directories, create and migrate each archive, open the signal watcher, then serve. A Telegram archive without its identity pin is refused before migration. A bank ledger that cannot be created prints a warning and does not stop startup.
- The MCP server and connector supervisors run in one forked scope. A failure cancels the scope and stops the others. A connector error is logged and retried; a WhatsApp refusal is final and waits for shutdown.
- Exit status: 0 after a clean shutdown or `--help`, 1 on an error, 2 for a bad command line. `itsmine schema` prints the schema on stdout.

## Tests

Run `blood test app` from the repository root. The tests need no network, no real account and no Chrome.

- `config_tests.blood` checks the config keys, the rules and the error text.
- `main_tests.blood` checks argument parsing, address formatting, the secret warning, startup archive paths and pins, and bank ledger startup and MCP listing.
- `schema_tests.blood` reads `itsmine.schema.json` at the repository root, so run the tests from the root.
- CI does not run these tests. [.github/workflows/image.yml](../.github/workflows/image.yml) only builds and smoke-tests the image.

## Origin

This package is original code under the MIT licence ([LICENSE](../LICENSE)). It has no entry in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).
