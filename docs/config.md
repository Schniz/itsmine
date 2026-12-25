# Config

The config file is checked against [`itsmine.schema.json`](../itsmine.schema.json), which `itsmine schema` prints. Both come from the same definitions in `app/spec.blood`, so the schema and the parser cannot drift: a test fails when the committed schema is stale. The example files start with a `#:schema` line, so Taplo and Even Better TOML check them as you type.

See `itsmine.example.toml`. Every key is checked: an unknown key is an error, and every error names the key at fault.

| Key | Where | Required | Rule |
|---|---|---|---|
| `listen` | `[mcp]` | no (`127.0.0.1:8765`) | IPv4 address and port 1–65535 |
| `allowed_origins` | `[mcp]` | no (`[]`) | `http://` or `https://` origins, no path, no duplicates |

`[mcp]` may be left out; the defaults apply.

Each account is one `[[whatsapp]]`, `[[telegram]]` or `[[bank]]` table. The file must hold at least one, of any kind.

Keys of both chat kinds:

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

## Banks

Bank support is experimental and has not been verified with a real bank. Login failures can lock an account, and automated access may violate the bank's terms.

| Key | Required | Rule |
|---|---|---|
| `name` | yes | Unique source name: `a-z`, `0-9`, `_`, `-` |
| `company` | yes | `hapoalim`, `leumi`, `max` or `isracard` |
| `database` | yes | One SQLite ledger per login |
| `credentials` | yes | `[bank.credentials]` table; keys below |
| `interval_minutes` | no (`360`) | 60–43200 |
| `lookback_days` | no (`45`) | 1–3650; institution limits still apply |
| `browser_endpoint` | no | Existing browser's HTTP or WebSocket endpoint |
| `browser_executable` | no | Chrome or Chromium executable; cannot be combined with `browser_endpoint` |
| `headless` | no (`true`) | Whether a locally started browser is headless |

Credentials must be nonempty TOML strings without line breaks. Quote numeric values to preserve leading zeroes.

| Company | Credential keys |
|---|---|
| `hapoalim` | `user_code`, `password` |
| `leumi` | `username`, `password` |
| `max` | `username`, `password` |
| `isracard` | `id`, `card6_digits`, `password` |

```toml
[[bank]]
name = "card"
company = "max"
database = "data/card.db"
[bank.credentials]
username = "your-user"
password = "your-password"
```

The login state and lock are `<database>.login` and `<database>.login.lock`. They live beside the ledger and are owner-only. Do not delete or move the state to bypass a wait: it prevents repeated logins that can lock the account.

- A refused or expired password waits until credentials change.
- A blocked account, refused client (403/429), or one-time-code request waits 24 hours unless credentials change. No code can be entered by this connector.
- An unknown, failed or unfinished attempt waits 24 hours even if credentials change. All attempts are at least one hour apart.
- After a successful login, a restart also waits 24 hours from that login. While the same process keeps running, the configured interval applies. This prevents a failed disk sync after a file replacement from looking like a confirmed result. Existing state files from earlier versions get the same conservative wait.
- An unreadable or unwritable state file stops logins; the connector checks again hourly. Fix its permissions or storage.
- Changing `headless` or the network does **not** end a ClientRefused wait. Wait for the stated time or change the credentials.
- A refusal that could not be saved remains in memory. After restart, the unfinished attempt waits 24 hours, but an indefinite password hold is not guaranteed.

## Secrets

Telegram and bank credentials are plain text in the config file. There is no other way to give them: no environment variable, no separate file.

- Keep the file owner-only: `chmod 600 itsmine.toml`.
- At start, `itsmine` prints one `WARNING` when the file holds a secret and the group or other users can read it.
- Do not commit the file. `itsmine.toml` is in `.gitignore` and `.dockerignore`.
- No config error quotes a value of a secret key.

The schema cannot tell a TOML float from an integer, so it accepts `media_workers = 4.0`. The parser refuses it.

Rules across connectors (the schema cannot state these, so the parser checks them):

- Names are unique.
- Database, session and media paths are unique. A session may not equal its own database.
- Bank login-state and lock paths also must not collide with any other path. Two bank tables may not use the same company and credentials.
- A media directory may not equal any database or session path.
- Media directories may not nest: none may sit inside another.

Relative paths resolve against the config file's directory. Paths are normalized before the checks.
