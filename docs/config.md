# Config

The config file is checked against [`itsmine.schema.json`](../itsmine.schema.json), which `itsmine schema` prints. Both come from the same definitions in `app/spec.blood`, so the schema and the parser cannot drift: a test fails when the committed schema is stale. The example files start with a `#:schema` line, so Taplo and Even Better TOML check them as you type.

See `itsmine.example.toml`. Every key is checked: an unknown key is an error, and every error names the key at fault.

| Key | Where | Required | Rule |
|---|---|---|---|
| `listen` | `[mcp]` | no (`127.0.0.1:8765`) | IPv4 address and port 1–65535 |
| `allowed_origins` | `[mcp]` | no (`[]`) | `http://` or `https://` origins, no path, no duplicates |

`[mcp]` may be left out; the defaults apply.

Each account is one `[[whatsapp]]` or `[[telegram]]` table. The file must hold at least one, of any kind.

Keys of both kinds:

| Key | Required | Rule |
|---|---|---|
| `name` | yes | `a-z`, `0-9`, `_`, `-`; unique across connectors |
| `database` | yes | archive file |
| `session` | no | defaults to `database` with `.session.db` for `.db` |
| `media_dir` | no | defaults to `database` with `.media` for `.db` |

`[[whatsapp]]`:

| Key | Required | Rule |
|---|---|---|
| `media_workers` | no (`4`) | whole number from 2 to 16 |

`[[telegram]]`:

| Key | Required | Rule |
|---|---|---|
| `api_id` | yes | whole number from 1 to 2147483647 |
| `api_hash` | yes | secret |
| `password` | no | secret. The two-step verification password, if the account has one |
| `media_workers` | no (`2`) | whole number from 1 to 8 |
| `max_media_mb` | no (`64`) | whole number from 1 to 4096. Larger files are recorded, not downloaded. A file is held in memory while it downloads |
| `channel_media` | no (`false`) | `true` also downloads the files in the history of broadcast channels |

## Telegram

1. Open <https://my.telegram.org> and sign in with your phone number.
2. Open **API development tools** and create an application. It gives you `api_id` and `api_hash`. Use your own: do not copy them from another project.
3. Add a `[[telegram]]` table with both values.
4. Start `itsmine`. It prints a QR code. In the Telegram app: **Settings → Devices → Link Desktop Device**.

If the account has two-step verification, set `password` too. A missing or wrong password is reported once and waits for a restart. A wrong `api_id` or `api_hash` does the same.

Each new Telegram archive is pinned to the first account that uses it. A replacement session for
the same account can resume; a different account is refused. Back up the archive, session and media
directory together.

An existing archive without the identity marker is refused at startup, before migration. This
includes archives made before account pinning and files left by interrupted initialization.
There is no automatic adoption or migration for them. Keep the original files and use a new
database path for a new archive; do not delete or edit the old archive to bypass the check.

Telegram media downloads run concurrently. After logout, in-flight workers are cancelled and joined
before another login. Jobs interrupted by logout are retried after the account check succeeds.

## Secrets

`api_hash` and `password` are plain text in the config file. There is no other way to give them: no environment variable, no separate file.

- Keep the file owner-only: `chmod 600 itsmine.toml`.
- At start, `itsmine` prints one `WARNING` when the file holds a secret and the group or other users can read it.
- Do not commit the file. `itsmine.toml` is in `.gitignore` and `.dockerignore`.
- No config error quotes a value of a secret key.

The schema cannot tell a TOML float from an integer, so it accepts `media_workers = 4.0`. The parser refuses it.

Rules across connectors (the schema cannot state these, so the parser checks them):

- Names are unique.
- Database, session and media paths are unique. A session may not equal its own database.
- A media directory may not equal any database or session path.
- Media directories may not nest: none may sit inside another.

Relative paths resolve against the config file's directory. Paths are normalized before the checks.
