# Config

The config file is checked against [`itsmine.schema.json`](../itsmine.schema.json), which `itsmine schema` prints. Both come from the same definitions in `app/spec.blood`, so the schema and the parser cannot drift: a test fails when the committed schema is stale. The example files start with a `#:schema` line, so Taplo and Even Better TOML check them as you type.

See `itsmine.example.toml`. Every key is checked: an unknown key is an error, and every error names the key at fault.

| Key | Where | Required | Rule |
|---|---|---|---|
| `listen` | `[mcp]` | no (`127.0.0.1:8765`) | IPv4 address and port 1–65535 |
| `allowed_origins` | `[mcp]` | no (`[]`) | `http://` or `https://` origins, no path, no duplicates |
| `name` | `[[whatsapp]]` | yes | `a-z`, `0-9`, `_`, `-`; unique across connectors |
| `database` | `[[whatsapp]]` | yes | archive file |
| `session` | `[[whatsapp]]` | no | defaults to `database` with `.session.db` for `.db` |
| `media_dir` | `[[whatsapp]]` | no | defaults to `database` with `.media` for `.db` |
| `media_workers` | `[[whatsapp]]` | no (`4`) | whole number from 2 to 16 |

`[mcp]` may be left out; the defaults apply. 

The schema cannot tell a TOML float from an integer, so it accepts `media_workers = 4.0`. The parser refuses it.

Rules across connectors (the schema cannot state these, so the parser checks them):

- Names are unique.
- Database, session and media paths are unique. A session may not equal its own database.
- A media directory may not equal any database or session path.
- Media directories may not nest: none may sit inside another.

Relative paths resolve against the config file's directory. Paths are normalized before the checks.
