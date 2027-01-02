# itsmine: specification

Keep a private, queryable copy of your own chat and bank data. Source connectors write it to SQLite and files. MCP serves it. Bank connectors are tested against fake sites only.

**Status key**

| Tag | Meaning |
|---|---|
| ✅ | Built and tested offline |
| 🟢 | Also verified against the real servers |
| 🟡 | Built in part, or a known fault |
| ❌ | Not built |
| 💡 | Proposed. Not agreed yet. |

## 1. Scope

**Goals**

- Archive all data that a linked WhatsApp device can get: history, live messages, media, chats, contacts, groups.
- Append to the same SQLite file on each run. A redelivered message adds nothing.
- Support more than one account, and later more than one source type.
- Serve the archive to AI clients with MCP over HTTP.
- Store bank and credit card data as exact amounts, and serve it with MCP.
- Write it in Blood. No FFI. No `unsafe`.

**Non-goals**

- Sending user messages. The connector is receive-only.
- Calls, business catalogue, newsletter management, group administration.

## 2. Architecture

```
WhatsApp ──WebSocket──▶ socket actor ──▶ connector.Sink ──▶ archive (SQLite)
                          │                                   ▲
                          ▼                                   │
                    session.db (keys, job queue)              │
                          │                                   │
                          ▼                                   │
             history worker + media workers ──HTTPS──▶ media files

MCP client ──HTTP──▶ web ──▶ Auth ──▶ connector.Catalog ──▶ archive (read)
browser ────HTTP──▶  │       │     ├──▶ connector.Browser ──▶ archive (read)
                     │       │     ├──▶ ledger.LedgerCatalog ──▶ ledger_archive (read)
                     │       │     └──▶ ledger.LedgerBrowser ──▶ ledger_archive (read)
                     │       └──▶ token_store (SQLite, /mcp tokens)
                     └──▶ mcp (protocol, tools, Auth)

bank ──▶ ledger.LedgerSink ──▶ ledger_archive (SQLite)
```

| Package | Responsibility | Status |
|---|---|---|
| `connector` | Contract: events, `Sink`, `Catalog` | ✅ |
| `archive` | SQLite store, media files, paged `Browser` reads | ✅ |
| `token_store` | SQLite store of the MCP token switch and static tokens | ✅ |
| `ledger` | Contract for bank and card data, paged `LedgerBrowser` | ✅ |
| `ledger_archive` | SQLite store of one bank login, paged `LedgerBrowser` | ✅ |
| `mcp` | MCP protocol, tools, `Auth` service, `TokenStore` contract | ✅ |
| `web` | Combined HTTP app: embedded web UI, JSON API, `/mcp` routing, token API, passkey gate | ✅ |
| `passkey` | WebAuthn verification and passkey state file; no I/O in the protocol | ✅ |
| `wa_noise` | Noise XX handshake and framing | 🟢 |
| `wa_binary` | Binary XML nodes and JIDs | 🟢 handshake path only |
| `wa_signal` | Curve25519, XEdDSA, sessions, sender keys | ✅ (certificate check is 🟢) |
| `wa_proto` | Protobuf subset | ✅ |
| `wa_inbound` | Message stanza to events, state changes, replies | ✅ |
| `wa_events` | Decrypted payload to events | ✅ |
| `wa_media` | Media download and decrypt | ✅ |
| `wa_store` | Keys, sessions, job queue | ✅ |
| `whatsapp` | Socket, pairing, login, workers | 🟢 up to the QR code |
| `qr` | Terminal QR code | ✅ |
| `tg_tl` | Telegram TL codec, API layer 236 | ✅ |
| `tg_events` | Telegram API values to events | ✅ |
| `tg_crypto` | MTProto 2.0 cryptography, SRP proof | ✅ |
| `tg_mtproto` | MTProto key exchange, transport, encrypted session | ✅ (key exchange and ping are 🟢, test DC) |
| `tg_live` | Manual check of `tg_mtproto` against a Telegram test server | 🟢 test DC |
| `tg_store` | Telegram keys, update positions, backfill, media jobs | ✅ |
| `telegram` | Login, history, updates, media | ✅ against scripted and fake servers only |
| `cdp` | Chrome DevTools Protocol client, used by the bank connectors and app | ✅ local Chrome and Chrome sidecar |
| `bank` | Hapoalim, Leumi, Max and Isracard connectors | 🟡 tested against fake sites only |
| `app` | TOML config, wiring, `main` | ✅ |

**A new chat source** adds a package that writes to `connector.Sink`, and a `[[kind]]` table in the config. Archive and MCP do not change. In `app`: a section in `spec.blood`, a `ConnectorConfig` variant and parser in `config.blood`, and an arm in `connectors.blood`.

**Bank and card sources** use `ledger.LedgerSink` (see 5.1). The app serves their ledgers through MCP (see 5.2).

**`cdp` known gaps**

- A locally launched Chrome has a DevTools port on loopback with no authentication. Other local processes, of any user, can connect to it while it runs. They then control the browser and can read its cookies and what is typed.
- A Chrome sidecar has the same port on its Docker network. See [docs/docker.md](docs/docker.md#browser-sidecar-optional).
- The sidecar's Chrome has a route out. It can open an MCP port that is published on a host address other than loopback. MCP tokens are off by default, and the separate networks do not stop this. The web UI and `/api` require a passkey, which a page in the sidecar's Chrome does not have. On OrbStack, the networks also do not stop a connection to the app's container address.
- No popups or new tabs, downloads, request rewriting, or worker traffic.
- JavaScript dialogs close at once. The caller cannot handle them.
- A click does not check whether another element covers the target.
- A page outside an isolated context outlives a killed client, in a browser that stays.
- Not verified: real bank sites and their detection of headless Chrome, `wss://`, headful mode, Linux x86_64.
- CI does not run the tests. The browser tests pass without doing anything when no Chrome is installed.

## 3. Configuration

TOML. `itsmine.schema.json` is generated from the same definitions as the parser (`itsmine schema`). ✅

| Key | Default |
|---|---|
| `[mcp] listen` | `127.0.0.1:8765` (MCP and web UI) |
| `[mcp] allowed_origins` | `[]` |
| `[mcp] database` | `itsmine.mcp.db` in the config file's directory (MCP token switch and tokens) |
| `[mcp] auth_file` | `<config dir>/itsmine.auth.json` (web UI passkey state, owner-only) |
| `[[whatsapp]]`, `[[telegram]]`: `name` | required, `[a-z0-9_-]+`, unique across kinds |
| `database` | required |
| `session` | `<database>.session.db` |
| `media_dir` | `<database>.media` |
| `[[whatsapp]] media_workers` | 4 (2 to 16) |
| `[[telegram]] api_id`, `api_hash` | required |
| `[[telegram]] password` | none |
| `[[telegram]] media_workers` | 2 (1 to 8) |
| `[[telegram]] max_media_mb` | 64 (1 to 4096) |
| `[[telegram]] channel_media` | `false` |
| `[[bank]] name` | required, `[a-z0-9_-]+`, unique across kinds |
| `[[bank]] company`, `database`, `credentials` | required |
| `[[bank]] interval_minutes` | 360 (60 to 43200) |
| `[[bank]] lookback_days` | 45 (1 to 3650) |
| `[[bank]] browser_endpoint`, `browser_executable` | optional; not both |
| `[[bank]] headless` | `true` |

- At least one connector table, of any kind. ✅
- `--no-connect` starts the server with no connector task, so no network connection is made. ✅
- Secrets are plain text in the file. No environment, secret file or password manager support. A start warns when the file holds one and the group or others can read it. ✅
- The container creates its default config with mode `600`. ✅

## 4. WhatsApp connector

### 4.1 Link and login

- No session: print a QR code to stdout. Keep MCP and the other accounts running. ✅ 🟢
- Verify both server certificate signatures. ✅ 🟢
- Verify the pairing signatures, sign the device identity, log in. ✅
- Logged out: erase keys, keep messages, print a new QR code. ✅
- One database belongs to one account. Refuse a different account. ✅
- Reconnect with backoff. Do not retry after a ban. ✅

### 4.2 Receive

The order is mandatory. A crash then causes redelivery, not loss.

1. Decrypt.
2. Write the message to the archive.
3. Save key state and download jobs in one transaction.
4. Acknowledge.

- Direct, group and own-device messages. ✅
- Retry receipts when decryption fails. ✅ (retry count is not stored 🟡)
- Reactions, edits and deletes are new rows that point at the target. ✅
- Unknown types are kept as `other` with the raw bytes. ✅

### 4.3 History and media

- The socket never downloads. One socket per device; downloads run in workers. ✅
- History first. Then media: live before backfill, newest first. ✅
- Jobs survive a restart. ✅
- 404 and 410 are final. 401 and 403 get three tries with fresh hosts. ✅ (not verified live)
- A history bundle over 64 MiB needs its link again on resume. 🟡
- Failed jobs can be requeued in code. No command yet. 🟡
- A large media write delays the socket by up to about 100 ms. Accepted.

### 4.4 Data completeness

| Data | Status |
|---|---|
| Message history and live messages | ✅ |
| Media | ✅ |
| Names that people chose (push names) | ✅ |
| Address book names and labels (app state sync) | ❌ |
| Group names | 🟡 from history and quoted context only |
| Group members and settings | ❌ |
| One person under both a phone ID and a LID ID | 🟡 can appear twice |
| Poll votes and event responses | ❌ |
| Disappearing-message and view-once flags | ❌ |

### 4.5 Telegram

`packages/telegram` is a receive-only client for a user account. It never sends a message, never marks one as read and never sets the account online. It shows as "itsmine" in the account's device list.

| Behaviour | Status |
|---|---|
| QR login on stdout, new code before expiry, move to the account's data centre | ✅ |
| Two-step password. A missing or wrong password waits for a restart. A wrong one is tried once | ✅ |
| Revoked login: new keys and a new code. The archive stays. The session file stays pinned to the first account | ✅ |
| Archive identity pin: first Telegram account claims a newly initialized archive; resumed and replacement sessions must match before archive or media job activity | ✅ |
| Existing archives without a pin marker are refused before migration; no automatic adoption | ✅ |
| All chats of the main list and the archive. Private chats first, then groups, then broadcast channels | ✅ |
| Text history, newest first, resumes after a restart. A failed page parks only that chat and other chats go on | ✅ subject to access and Telegram retaining the messages |
| A partly unreadable page, or one with messages outside its range, archives what is readable and advances | ✅ |
| Updates, gap recovery (common and channel), deletions | 🟡 edits and deletions in a gap that Telegram no longer returns can be missing |
| A failed common difference retries with backoff; after 5 failures or `PERSISTENT_TIMESTAMP_INVALID` it takes the server state and starts over. `differenceTooLong` starts over at once | ✅ |
| `FLOOD_WAIT` honoured exactly, also after a restart. One history request at a time | ✅ |
| Media: queue, workers, other data centres, expired references, size cap (`max_media_mb`, default 64) | ✅ |
| Files of a broadcast channel's history | recorded only, unless `channel_media`. New posts are downloaded |
| Link over MTProto: key, saved key, `rpc_error`, unknown key (404) | ✅ 🟢 test DC 2 only |
| Test data centres (`test_mode`, not a config key) | ✅ |
| A wrong `api_id` or `api_hash`: said once, no further requests until a restart, also from the media workers | ✅ |
| A media worker that fails ends the run, and the app starts the connector again with backoff | ✅ |
| Reconnect, request time limit, silent server, 404, salt change, bad frames, cancellation | ✅ against a fake server on loopback |

The parts below it are built and tested offline.

History failures stay in one chat. An unreadable, wrong-type, refused or unnameable page does not
change the chat's next id or mark it done. It logs one line for each failure without message
content, sets a retry time of 1 hour that doubles up to 24 hours, and other chats go on at once.
Access refusals (`CHANNEL_PRIVATE`, `CHANNEL_INVALID`, `CHAT_ADMIN_REQUIRED`,
`USER_BANNED_IN_CHANNEL`, `PEER_ID_INVALID`) wait 24 hours directly. A parked chat does not hold
back `text_done` or other chats. A successful page clears the failure count and retry time. A page
in which some messages cannot be read, or that holds messages outside the requested range,
archives what is readable, logs the fault count, advances by the lowest message id of that chat,
and is not retried because a retry returns the same bytes. A page in which no message can be read
fails like an unreadable one. A page that cannot advance ends that
chat instead of looping for ever.

A failed common difference does not advance the saved position and retries with the normal
backoff. After 5 consecutive failures, or when the server refuses the position (`PERSISTENT_TIMESTAMP_INVALID`), it takes the
server state (`updates.getState`) on the next request slot and starts over: it resynchronizes the chats and starts a new
listing. `updates.differenceTooLong` is a normal protocol answer: it starts over at once with the
position the server gives. In both start-over cases, edits and deletions made during the gap can
be missing, because reading message history cannot reconstruct them. If `updates.getState` also
fails, sync backs off and keeps the saved position. A difference with `out.faults` archives what is
readable, logs the fault count and advances. A successful difference sets the consecutive failure
count to 0. Sync stops for protocol answers only on a wrong `api_id` or `api_hash`; a refused or
unreadable chat does not stop the connector. For a channel difference that is too long, the current
channel history rescan can likewise miss older edits and deletions.

Telegram media downloads run concurrently. The identity gate serializes only queue mutations and
archive appends with revocation. On logout, the connector closes the gate, cancels and joins the
workers, then removes login keys before a new attempt. A job claimed before logout but not settled
is made due again after the next successful identity check. An append completed just before
revocation can be repeated; archive writes are idempotent. A worker's in-flight transport may
still save or remove a data-centre key while cancellation completes; joining the workers before
the logout key cleanup prevents that state from surviving into the next attempt.

| Part | Status |
|---|---|
| Decode every type of the API schema (TDLib, layer 236). Request encoders for receive-only methods | ✅ |
| Messages, captions, service messages, replies, edits, deletions, reactions, polls, contacts, locations to events | ✅ |
| Names of users, groups and channels. Media descriptors | ✅ |
| Forward and album details. Kept in `raw` only | 🟡 |
| A removed reaction | ❌ not detected |
| Files inside polls, stories, paid media and web previews. Video of a live photo | ❌ |
| Text inside rich messages. Kept in `raw` only | ❌ |
| Secret chats, scheduled messages, poll votes | ❌ |
| MTProto 2.0 cryptography | ✅ |
| Key exchange, encrypted ping and pong, one API call and its `rpc_error` | ✅ 🟢 test DC 2 only |
| Salt rotation, `bad_server_salt`, `bad_msg_notification`, reconnect | ✅ not verified against a real server |
| Login and the SRP proof against a real server. Production data centres | ❌ not verified |
| Timing properties of the cryptography. Source review only, no audit | 🟡 |
| PFS, MTProxy, WebSocket, CDN data centres | ❌ |

Not verified:

- Login, history, updates and media with a real account.
- Reconnect of the link and request time limits against a real server.

## 5. Storage

**Archive** (one for each account)

| Table | Key | Content |
|---|---|---|
| `messages` | `chat_id, id` | sender, time, kind, text, target, raw protobuf |
| `chats` | `chat_id` | name, group flag, last message time |
| `contacts` | `contact_id` | address book name, push name |
| `media` | `chat_id, message_id` | mime, file name, size, SHA-256, relative path |
| `chat_stats` | `chat_id` | message count for the chat list (derived, updated by `Writer`) |
| `changes` | `seq` | message insert / media insert-or-replace stream for `/api/changes` |
| `revision` | `id = 1` | counter advanced by `Writer` on data changes, read by `revision` |

Media files are `media_dir/<2 hex>/<sha256>.<ext>`. A repeated media row with the same metadata
is ignored; different metadata replaces the row and appends a change. Message rows never update:
edits, reactions and revokes are new rows. `Writer` appends to `changes` and advances `revision`
in the same transaction. Ledger files keep their own `revision` counter (migration 2).

**Session** (one for each account): device keys, pre-keys, Signal sessions, sender keys, account pin, job queue. MCP never reads it.

**MCP settings** (one file, `[mcp] database`): the "require token" switch and the static tokens.
Owner-only (`0600`, with WAL and shared memory files). Tokens keep `id`, `name`, `sources` (explicit
source names, chat or ledger, never a wildcard) and `created_s`; only the SHA-256 of a token secret
is stored. A missing file is the default state: switch off, no tokens. An existing unreadable file
makes `/mcp` answer `401` (fail closed).

### 5.1 Ledger (bank and credit card data)

Built and tested offline. The app runs the bank connectors, but the ledger has not seen real bank data.

**Contract** (`ledger`)

- Money is integer minor units, an ISO 4217 code and the ISO exponent. Never a float. Parsers refuse to round, except that one repairs binary float noise such as `12.299999999999999`. ✅
- A charge is negative. Dates are calendar dates in Israel. ✅
- A connector writes a `Snapshot`: all that one account lists from a date to now, and whether that list is complete. ✅

**Storage** (`ledger_archive`): one SQLite file for each bank login. The accounts of one login share it. The database, WAL and shared memory files are owner-only. ✅

| Table | Key | Content |
|---|---|---|
| `accounts` | institution, account id | currency, latest balance and its read time |
| `balance_history` | account, read time | one row for each change of the balance |
| `transactions` | row id | dates, original and charged amounts, text, status, installments, identifier, raw source |

**Identity.** Scrapes overlap, and an identifier can be absent or reused. The full rule is in the `ledger` package doc.

- Completed rows are never deleted. Equal transactions are counted, so two equal purchases are two rows. ✅
- A complete snapshot replaces the pending rows of the account. ✅
- A complete snapshot can rewrite a completed row that the bank renamed, or that settled at another rate. ✅
- An incomplete snapshot deletes and rewrites nothing. ✅

**Known gaps**

- A completed row whose date or original amount changes becomes a second row.
- A change of identifier format makes a second copy of each row.
- After an incomplete scrape, a transaction can show as pending and completed until the next complete scrape.
- Amount filters compare currencies without conversion.
- Balance history has no MCP tool.
- Not tested: a writer and a reader at the same time, performance.

### 5.2 Bank connectors

`bank` is a port of `israeli-bank-scrapers`. **Status: tested against fake sites only.** No connector has contacted a real bank. The fake sites follow the selectors and endpoints of upstream, so they show that the code does what upstream does, not that a bank still works that way. 🟡

**Scope:** Hapoalim, Leumi, Max and Isracard. Accounts, cards, balances and transactions. No loans, mortgages or investments. A one-time code can be entered for Hapoalim only.

**Confidence that a connector works on its real site.** This is a judgement, not a measurement.

| Institution | Confidence | Main risk |
|---|---|---|
| Hapoalim | medium | the login page or the application data changed |
| Max | medium | the site refuses the login that the page sends |
| Isracard | low to medium | bot detection |
| Leumi | low | it depends on many selectors and on page timing |

**Browser**

- Each scrape has its own isolated page context. It is closed on every way out. ✅
- A credential is typed or sent only on the https origin of the institution. ✅
- No screenshot or full page of a bank is saved or logged. The source JSON of each transaction is kept in the ledger (`raw`), and MCP does not serve it. A failure names the institution and the step. ✅
- Max logs off. The other three have no logout upstream; closing the context ends the session in the browser. ✅

**Login safety.** Each login has a state file, `<database>.login`, mode 0600. It holds times, the last refusal and a salted argon2id digest of the credentials, never the credentials. MCP does not read it.

- The attempt is written, durably, before the browser starts, as unfinished. A file that cannot be read or written means no login. A crash before a result waits 24 hours. ✅
- The login step records when a credential can first leave the process and when the institution confirmed the login. ✅
- A refused or expired password: no login until the configured credentials change. ✅
- A blocked account or a refused browser (403 or 429): one login in 24 hours, unless the credentials change. ✅
- A code request that was not answered: no scheduled login until a manual sync, at least 5 minutes later. ✅
- Hapoalim code entry: the login waits 5 minutes for a code from the web UI, and takes at most two. The code is held in memory only. A shutdown during the wait counts as an unanswered code. ✅ on the fake site only.
- A manual sync skips the configured interval, not the one hour between logins, and not the other holds. ✅
- An unknown answer, or a failure after a credential can have left the process and before the login is confirmed: `LoginUnrecognized`, one login in 24 hours, even if the credentials change. A failed Max logoff before login is this failure and waits 24 hours. ✅
- A failure before any credential can leave the process (browser unavailable, login page timeout, network error, changed page, HTTP error): no hold and not unfinished. The next try is after 5 minutes for `BrowserUnavailable`, and after one hour for other failures. An earlier `InvalidPassword`, `ChangePassword` or `Blocked` hold stays. ✅
- A failure after the institution confirmed the login (for example a data page timeout or a ledger write error): no 24-hour hold; the configured interval applies, at least one hour. A `ClientRefused` after a confirmed login keeps its 24-hour wait unless the credentials change. ✅
- A successful login is saved as finished. After a restart the next scrape is due at the last login attempt plus the configured interval, at least one hour, not at once. ✅
- When the result cannot be saved, memory keeps it and the file still says unfinished, so a restart waits 24 hours. ✅
- In every case, one hour or more between two logins, also across restarts. ✅
- The connector does not stop with a failure after a refusal. It waits, and logs once why and until when. ✅
- The last success is kept across restarts. A ledger that holds no account uses the full history on its long scrapes. ✅
- A stored long scrape with no history failure is complete. It moves the last success and clears the partial marks. A short scrape never moves the last success and never clears the partial marks. ✅
- A stored scrape whose history failures are all `ChangedPage` is partial. A clean short scrape while a gap is open is also partial. It does not move the last success. It saves the partial time; a long `ChangedPage` scrape also saves the long-read time. Other history failures keep the window as before. ✅
- A scrape that fails completely with `ChangedPage` after the login is confirmed opens or keeps the gap. It saves the long-read time when it used the long window and does not move the last success. Its short window starts at the last scrape that stored data, or at the failed scrape when nothing was stored. ✅
- While a gap is open, the next scrape uses the short window. This holds until 7 days after the last long read. Then one scrape uses the long window from the last success. Only a long scrape without a history failure closes the gap. A long-read time in the future counts as old. An empty ledger uses the same 7-day limit and a short window between long scrapes. Older state files stay valid. ✅
- Max home page cards, Max categories, Isracard balances and Leumi savings report a fixed failure. They do not make a snapshot incomplete, open a gap or change the long window. ✅

**Known gaps**

- When a result cannot be written after a login, only memory holds it. After a restart, the unfinished attempt in the file waits 24 hours; this does not guarantee an indefinite hold for a refused password.
- The state belongs to the database path. A new path, or a removed state file, forgets a refusal.
- A clock that jumps forward shortens a wait.
- The config check refuses two bank logins with the same company and credentials.
- A scrape that leaves a gap can miss data until the next long read: the first scrape that is 7 days or more after the last one.
- A long scrape with a history failure other than `ChangedPage`, such as `Http` or `Timeout`, is repeated with the full window on the next scrape, also when the scrape fails completely.
- The Hapoalim code form selectors (`form.auth-otp-login`) come from a third-party fork and are not verified against the real bank. Another form reads as an unknown answer, which waits 24 hours.
- Every scrape uses a new browser profile, so Hapoalim can ask for a code each time. Device trust is not kept.
- Other institutions: a code page is found only by `input[autocomplete="one-time-code"]`, and no code can be entered.
- Isracard keeps the page cache on. Upstream turns it off, and an open upstream pull request reports 403 with it off.
- Hapoalim: a full single day, or more than 16 transaction requests for one account, marks the account incomplete and reports a failure. Full pages are split into date ranges.
- Leumi: a row without `DateUTC` fails its account. The time zone of dates and the completeness of a search are not confirmed.
- Max: the currency of a row with no payment currency is a guess.
- Isracard: transaction categories are not read.
- CI does not run the tests. The browser tests do nothing when no Chrome is installed.

## 6. MCP

- `POST /mcp`, protocol `2025-06-18`, on the listener shared with the web UI. ✅
- Tools: `list_sources`, `list_chats`, `list_contacts`, `search_messages`. ✅
- Ledger tools: `list_accounts`, `search_transactions`. Amounts are decimal strings. The raw source JSON is not served. ✅
- `list_sources` gives the kind of each source, `chat` or `ledger`. A tool on the wrong kind returns an error. ✅
- Read media files. ❌
- Full-text search. ❌ (substring only, case folding for ASCII only)
- `Auth` service decides each request; `AuthRequest` names the endpoint (`Mcp` or `Web`) and
  `Principal.sources` scopes a caller. `Auth.Open` admits all (tests). ✅
- `Auth.Tokens` protects `/mcp` with static bearer tokens scoped to explicit source names; the
  persisted "require token" switch is off by default. A presented token is always checked; bad,
  malformed or revoked tokens are `401` with `WWW-Authenticate: Bearer realm="itsmine"`; an
  unreadable token database is `401` (fail closed). Secrets are 256-bit random (`itsm_`), shown
  once, stored only as SHA-256. ✅
- A scoped caller sees only its sources in `list_sources`; every tool on an out-of-scope source
  answers exactly as for an unknown source. ✅
- `Origin` and loopback `Host` checks stay. ✅

### 6.1 Web UI and JSON API

- `GET /` and any non-API path serve the embedded single-file UI (gzip, ETag, SPA fallback). ✅
- Read-only JSON API under `/api/`: sources, chats, contacts, messages, message detail, media,
  accounts, balances, transactions, transaction detail. Keyset pagination with opaque cursors. ✅
- Same `Host`, `Origin` and `mcp.Auth` checks as `/mcp`; the API also accepts the request's own
  `Host` as `Origin`, so the bundled page works without an `allowed_origins` entry. API POSTs
  require `Content-Type: application/json` and an `Origin` header. ✅
- The web UI requires a passkey (WebAuthn) session cookie; `/api/auth/*` is the only `/api/`
  prefix reachable without one, and the SPA document stays public. ✅
- One passkey, registered only when no passkey exists. The state file holds the credential, session
  hashes and bounded single-use challenges, mode `0600`, written atomically. A corrupt or unreadable
  file fails closed: status reports `corrupt`, startup warns once naming the file, and the UI shows a
  recovery page. Recovery: delete the auth file and restart. ✅
- Every other `/api/*` route without a valid session cookie answers
  `401 {"error":{"code":"unauthenticated","message":"authentication required"}}`. This includes the
  MCP token routes. `mcp.Auth.Tokens` admits the web endpoint without a token; the passkey session
  is the only credential `/api` checks, and an MCP token does not open `/api`. ✅
- `GET /api/auth/status`; `POST /api/auth/register/options`, `/api/auth/register`,
  `/api/auth/login/options`, `/api/auth/login`, `/api/auth/logout`. Registration and assertions
  verify challenge, origin, rpIdHash, UP/UV flags, ES256/RS256 signature and the sign counter. ✅
- MCP settings and token API: `GET /api/mcp/settings`, `POST /api/mcp/settings`,
  `POST /api/mcp/tokens`, `POST /api/mcp/tokens/revoke`. Every route requires a passkey session.
  Writes require `Content-Type: application/json` (else `415`); inputs are validated (name 1..100
  bytes, non-empty sources, existing source names, at most 100 tokens). ✅
- Media bytes come only from the source's media directory after path and symlink checks; safe
  image/video/audio types are inline, everything else (including SVG and HTML) is an
  `application/octet-stream` attachment with `nosniff`. ✅
- UI source in `web/`; `just web` builds and embeds it into `packages/web/embedded_html.blood`
  (committed). `blood build app` needs no bun. ✅
- The sidebar lists every source with its views and favorites. There is no source switcher. ✅
- The UI works on phones (single column, drawer sidebar, full-screen detail views, safe areas,
  16px inputs so iOS does not zoom on focus) and on desktop with resizable, persisted panes. ✅
- `--no-connect` serves the archives, MCP and UI without starting connectors. ✅
- `GET /api/changes?source=&cursor=&limit=` streams newly inserted messages and messages whose
  media was inserted/replaced, in insertion order, with opaque cursors; `reset:true` when the
  cursor's change-row identity, `schema_version` or file identity no longer match (replaced,
  restored, `VACUUM`). Old/unmigrated files without the change tables still answer empty change
  pages. ✅
- `revision` combines a Writer-maintained counter with DB/WAL file stamps, so it changes on WAL
  writes even when size and mtime match; old files fall back to stamps. ✅
- The API is fast on 500k messages: single-table ordered index scans for message pages and
  previews, `chat_stats` counts, page-only lookups for names and media. Substring search over all
  messages still scans (no full-text index). ✅ (search is O(n))

## 7. Deployment

- Local binary on macOS arm64. ✅ 🟢
- Docker, linuxserver style: `/config`, `/data`, `/state`, `PUID`, `PGID`, `UMASK`, `TZ`. ✅ on arm64
- amd64 image build. ❌ not verified
- Chrome sidecar, optional (`docker/compose.browser.yaml`). ✅ on arm64. ❌ amd64 not run
- TLS for remote access: use a proxy or tunnel. Not part of the app.

## 8. Quality requirements

- Untrusted input never stops the process. ✅
- Protocol code has no I/O and is verified against upstream vectors. ✅
- Session files are owner-only. ✅ Media files are owner-only. ✅ Ledger files are owner-only. ✅
- MCP token database, WAL and shared memory files are owner-only. ✅
- Archive database is owner-only. ❌
- Web API and media follow the Host/Origin/Auth gates and the passkey session cookie; only the
  SPA and `/api/auth/*` are public. The auth file is owner-only and no session, login or config
  data is exposed. ✅
- Constant-time secret handling: source review only. No timing test. 🟡
- Blood cryptography and TLS are pre-alpha and not audited. Accepted risk.
- IPv4 only.

## 9. Remaining work

**M1: first real use**
1. Scan the QR code. Verify pairing, login, history, live messages, media.
2. Fix what breaks.

**M2: complete data**
1. App state sync (address book names, labels).
2. Group metadata.
3. Join phone IDs and LID IDs.
4. Poll votes.

**M3: operate it** 💡
1. CI: check, test, lint, image build on amd64 and arm64.
2. Owner-only archive files.
3. Health endpoint and job queue status. Command to requeue failed jobs.
4. Backup and restore instructions.

**M4: access**
1. Web UI passkey login ✅, static MCP tokens scoped to sources with a "require token" switch (off by default) ✅.
2. Media over MCP. 💡
3. Full-text search. 💡

**M5: more sources.** Not chosen yet.

## 10. Acceptance for M1

- A scan links the device, and history arrives in the database.
- A new text, group message and image appear in MCP search within 10 seconds. 💡
- A restart does not lose or duplicate a message.
- A stop during a download resumes the download.
