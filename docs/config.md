# Config

The config file is checked against [`itsmine.schema.json`](../itsmine.schema.json), which `itsmine schema` prints. Both come from the same definitions in `app/spec.blood`, so the schema and the parser cannot drift: a test fails when the committed schema is stale. The example files start with a `#:schema` line, so Taplo and Even Better TOML check them as you type.

See `itsmine.example.toml`. Every key is checked: an unknown key is an error, and every error names the key at fault.

| Key | Where | Required | Rule |
|---|---|---|---|
| `listen` | `[mcp]` | no (`127.0.0.1:8765`) | IPv4 address and port 1–65535 |
| `allowed_origins` | `[mcp]` | no (`[]`) | `http://` or `https://` origins, no path, no duplicates |
| `auth_file` | `[mcp]` | no (`itsmine.auth.json` beside the config) | non-empty path; must not equal any connector or `mcp.database` path |
| `database` | `[mcp]` | no (`itsmine.mcp.db` beside the config file) | SQLite file for the token switch and static tokens; owner-only when created; must not equal any connector or `mcp.auth_file` path |

`[mcp]` may be left out; the defaults apply. `auth_file` holds the web UI passkey, session hashes
and pending challenges. It is written with mode `0600` and atomically. A corrupt or unreadable
file fails closed: registration is refused and no session is accepted. Recovery: delete the auth
file and restart. `/mcp` does not use it: a passkey session never opens `/mcp`.

The token database holds the "require token" switch and SHA-256 digests of static MCP tokens. It is
not the archive. Tokens protect `/mcp` only: with the switch off (the default) and no token, `/mcp`
admits any client that can reach it, all sources. Presenting a bad, malformed or revoked token is
`401`. The web UI and `/api` require a passkey session; an MCP token does not open `/api`. A missing
file is the default state (switch off, no tokens). An existing file that cannot be read makes `/mcp`
answer `401` (fail closed).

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

Each new Telegram archive is pinned to the first account that uses it. A replacement session for
the same account can resume; a different account is refused. Back up the archive, session and media
directory together.

An existing archive without the identity marker is refused at startup, before migration. This
includes archives made before account pinning and files left by interrupted initialization.
There is no automatic adoption or migration for them. Keep the original files and use a new
database path for a new archive; do not delete or edit the old archive to bypass the check.

Telegram media downloads run concurrently. After logout, in-flight workers are cancelled and joined
before another login. Jobs interrupted by logout are retried after the account check succeeds.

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

**One-time codes (Hapoalim).** When the bank asks for a code, the web UI shows a field for 5 minutes. The code stays in memory only. A browser at `browser_endpoint` must keep the session open for longer than that: for browserless, add `timeout=600000` to the URL.

**Sync now** starts a scrape at once. It skips `interval_minutes`, but not the one hour between two logins, and not the wait after a refused password, a blocked account, a refused browser or an unknown answer.

The attempt is written before the browser starts, with the credential digest. The connector records whether a credential could have left the process and whether the institution confirmed the login. The waits are:

| Wait | When it applies | How to end it |
|---|---|---|
| No time ends it | The institution refused the password or asks for a new one (`InvalidPassword`, `ChangePassword`) | Change the credentials in the config |
| 24 hours, even with new credentials | An unknown answer, a failure after a credential could have left the process and before the institution confirmed the login (including a failed Max logoff before login), or an unfinished attempt after a crash | Wait 24 hours |
| 24 hours, unless credentials change | A blocked account, a refused browser (403/429), including after a confirmed login | Wait 24 hours, or change the credentials. New credentials still wait one hour after the last attempt |
| Until you press **Sync now** | The bank asked for a one-time code, and none arrived in 5 minutes or two codes were refused. Only Hapoalim accepts a code | Press **Sync now** in the web UI, at least 5 minutes after that login |
| 5 minutes | No browser was available, before any credential was sent | Wait 5 minutes, or configure `browser_endpoint` or install Chrome |
| One hour | A failure before any credential was sent: login page timeout, network error, changed page or HTTP error. Also the minimum between two logins | Wait one hour, and fix the site, network or page |
| `interval_minutes` (at least one hour) | A successful scrape, or a login that the institution confirmed followed by a data-page or ledger-write failure (except a refused browser, which keeps its 24-hour wait unless credentials change) | Wait the configured interval |

If a bank leaves out part of the transactions, `itsmine` stores what it got and logs the part that is missing. The next scrapes stay short. The full period is read again after 7 days, until nothing is missing.

A scrape that logs in, and then reads nothing because a page changed, also uses this 7-day wait. The next scrapes look back at least to the last scrape that stored data. If no scrape stored data, they look back from the failed scrape. This also applies when the ledger is empty. History is not lost.

A transaction part that fails in another way, such as a timeout, makes the next scrape read the full period again. A missing Max card or category list, Isracard balance or Leumi savings list is logged. It does not change when the full period is read.

- An earlier `InvalidPassword`, `ChangePassword` or `Blocked` hold stays when a later attempt fails before sending any credential.
- A successful login is saved as finished. After a restart, the next scrape is due at the last login attempt plus `interval_minutes`, and at least one hour later. It does not wait 24 hours.
- If the result cannot be saved, memory keeps it and the file still says the attempt is unfinished, so a restart waits 24 hours. A refusal that could not be saved remains in memory, but an indefinite password hold is not guaranteed after a restart.
- An unreadable or unwritable state file stops logins; the connector checks again hourly. Fix its permissions or storage.
- Changing `headless` or the network does **not** end the wait after a refused browser. Wait for the stated time or change the credentials.
- Removing the state file forgets all holds and waits, including a refused password hold.
- The source JSON of each transaction is kept in the ledger (`raw`); MCP does not serve it.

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
