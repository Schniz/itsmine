# token_store

SQLite implementation of `mcp.TokenStore`: the persisted "require token" switch and the static MCP
tokens. It stores only SHA-256 digests of secrets and creates its database, WAL and shared memory
files owner-only (`0600`).

## Where it fits

`package.blood` depends on `mcp`, `sql` and `sql.sqlite`.

- `mcp` holds the contract (`mcp.TokenStore`, `Token`, `Settings`, `Created`, `TokenError` and the
  pure helpers `hash_secret`, `new_secret`, `new_id`, `validate_name`, `validate_sources`). No I/O.
- `app` depends on `token_store`. It provides `token_store.Store(path)` and `mcp.Auth.Tokens` once
  it has loaded `[mcp] database` (default `itsmine.mcp.db` beside the config file). The path comes
  from `config.mcp.database`.
- `web` uses only the `mcp.TokenStore` service contract for the `/api/mcp/*` endpoints.

## Main API

```blood
pub layer Store(path: str): mcp.TokenStore needs { std.sys.Fs, std.sys.Clock, std.sys.Random }
```

`Store` implements `settings`, `set_require_token`, `create`, `revoke` and `authenticate`. It opens
one connection per call and closes it. Providing the layer does not touch the disk, so a broken
path still lets the server start and answer `/mcp` with `401` (fail closed).

- `settings`: the switch and tokens in creation order. A missing file is the default state (switch
  off, no tokens). An existing file that cannot be read is `TokenError.Storage`.
- `set_require_token`: creates/migrates the file if needed and persists the switch.
- `create(name, sources)`: validates name and sources, generates `id` and `secret` (`itsm_` plus
  32 random bytes as hex), stores only `hash_secret(secret)`, and refuses a 101st token.
- `revoke(id)`: deletes the token row; unknown id or missing file is `TokenError.NotFound`.
- `authenticate(secret)`: hashes the presented secret and finds the live token, or `.None`.

The schema has `settings` (one row) and `tokens` (`id`, `name`, `secret_hash` UNIQUE, `sources`
JSON text, `created_s`).

## Rules and limits

- Database, `-wal` and `-shm` files are `0600`, whatever the umask; an existing loose file is
  tightened on the next write.
- Secrets are 256 bits from `std.sys.Random`; only SHA-256 hex digests are stored.
- Name: 1 to 100 bytes. At least one source, at most 100 tokens. No "all sources" wildcard.
- No error carries SQLite text; all failures are `mcp.TokenError` variants.
- `authenticate` is fail closed: an unreadable store fails `Storage`, which the auth layer maps to
  `401`.

## Tests

Run `blood test packages/token_store`. `store_tests.blood` covers persistence across reopens, hash
only storage, validation, the 100-token cap, revoking, missing-file defaults, unreadable files and
`0600` modes for the database, WAL and shared memory files. No test uses network or a real account.

## Origin

Original code in this repository under the MIT License (see [LICENSE](../../LICENSE)).
