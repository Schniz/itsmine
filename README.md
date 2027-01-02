# itsmine

> [!WARNING]
> **Experimental, and completely vibe coded.** AI agents wrote this code. No human has reviewed it line by line.
> - Pairing and everything after it has **not been verified against a real WhatsApp account**.
> - Login and everything after it has **not been verified against a real Telegram account**.
> - Bank and card logins have **not been verified with a real bank**. A failed login can lock your account. Automated access may be against the institution's terms.
> - It uses [Blood](https://github.com/anomalyco/blood), a pre-alpha language whose cryptography and TLS are unaudited. The Signal and MTProto protocols here are fresh, unaudited ports.
> - It is an unofficial client. WhatsApp and Telegram can restrict or ban accounts that use one.
> - It is not affiliated with or endorsed by WhatsApp, Meta or Telegram.
>
> Use it at your own risk.

Keep your own copy of your chat and bank data. `itsmine` links to WhatsApp as a companion device and to Telegram as a user account, and can read Hapoalim, Leumi, Max and Isracard. It archives data into SQLite and serves it over [MCP](docs/mcp.md), a [JSON API](docs/web.md) and a bundled web UI on the same listener. It never sends messages.

## Quick start

You need macOS 15+ on Apple Silicon or Linux, Clang 16+, and [Blood](https://github.com/anomalyco/blood#get-started) 0.0.28.

```sh
git clone https://github.com/Schniz/itsmine && cd itsmine
cp itsmine.example.toml itsmine.toml
blood build app -o build/itsmine
./build/itsmine
```

Scan the QR code on your phone, in WhatsApp: **Linked devices → Link a device**.

MCP and the web UI listen on `127.0.0.1:8765` by default. Open <http://localhost:8765/> for the web UI, or connect MCP at `/mcp`. Change the listen hostname and port in `itsmine.toml`:

```toml
[mcp]
listen = "127.0.0.1:8765" # or "0.0.0.0:8765" to accept connections from other machines
```

The web UI and JSON API require a passkey (WebAuthn) session. WebAuthn does not work on an IP address, so open the UI on a hostname such as `http://localhost:8765/`. Registration is allowed only while no passkey exists; to recover a lost passkey, delete the auth file (`itsmine.auth.json` beside the config, or `/state/itsmine.auth.json` in the container) and restart. `/mcp` uses optional static bearer tokens, off by default: open **Settings** in the web UI to require a token and create scoped tokens. A passkey session never opens `/mcp`, and an MCP token never opens `/api`. A non-loopback `listen` prints a warning at start-up, and while tokens are off any client that can reach `/mcp` can read every archived message and bank transaction through it.

### Telegram

1. Get your own `api_id` and `api_hash` at <https://my.telegram.org>, under **API development tools**.
2. Add them in a `[[telegram]]` table of `itsmine.toml`. Delete the `[[whatsapp]]` table if you only want Telegram.
3. `chmod 600 itsmine.toml`. The values are plain text.
4. Start `itsmine` and scan the code in Telegram: **Settings → Devices → Link Desktop Device**.

See [docs/config.md](docs/config.md#telegram). Telegram has **not been verified with a real account**.

### Banks

Add a `[[bank]]` table as shown in [docs/config.md](docs/config.md#banks). A browser is required. Credentials are plain text: restrict the config file to your user.

With Docker (see [docs/docker.md](docs/docker.md)). The published image is `ghcr.io/schniz/itsmine`: `docker pull ghcr.io/schniz/itsmine:main`. The `main` tag follows the `main` branch; version tags come with releases.

```sh
docker compose up -d --build
docker compose logs -f itsmine
```

## Documentation

| Document | Content |
|---|---|
| [SPEC.md](SPEC.md) | Scope, architecture and what is missing |
| [docs/config.md](docs/config.md) | Configuration |
| [docs/mcp.md](docs/mcp.md) | MCP endpoint |
| [docs/web.md](docs/web.md) | Web UI and JSON API |
| [docs/docker.md](docs/docker.md) | Docker |

## Packages

Each package has a README with its contract, main API and limits. The app has one too.

**Contracts**

- [connector](packages/connector/README.md): source-agnostic events, `Sink`, `Catalog` and `Browser`. No I/O.
- [ledger](packages/ledger/README.md): money, dates, snapshots, `LedgerSink`, `LedgerCatalog` and `LedgerBrowser`. No I/O.

**Storage**

- [archive](packages/archive/README.md): SQLite `Writer`, `Reader` and paged `Browser` for connector events and media files.
- [ledger_archive](packages/ledger_archive/README.md): SQLite `Writer`, `Reader` and paged `Browser` for one bank login.
- [token_store](packages/token_store/README.md): SQLite store of the MCP token switch and static tokens.
- [wa_store](packages/wa_store/README.md): WhatsApp keys, Signal sessions and the download job queue.
- [tg_store](packages/tg_store/README.md): Telegram keys, update positions, backfill and media jobs.

**WhatsApp**

- [wa_binary](packages/wa_binary/README.md): binary XML nodes, token tables and JIDs.
- [wa_proto](packages/wa_proto/README.md): hand-written protobuf codecs for the WAProto subset.
- [wa_noise](packages/wa_noise/README.md): Noise XX handshake, frames and certificate chains. Sans-I/O.
- [wa_signal](packages/wa_signal/README.md): Curve25519, XEdDSA, Signal sessions and sender keys. Sans-I/O.
- [wa_events](packages/wa_events/README.md): decrypted payloads to `connector.Event`. Pure.
- [wa_inbound](packages/wa_inbound/README.md): `<message>` stanza to events, state changes and replies. Never writes.
- [wa_media](packages/wa_media/README.md): media URL download and decrypt.
- [whatsapp](packages/whatsapp/README.md): the WhatsApp connector: socket loop, pairing, login, history and workers.

**Telegram**

- [tg_tl](packages/tg_tl/README.md): Telegram TL codec, schema tables, decoder and request encoders.
- [tg_crypto](packages/tg_crypto/README.md): MTProto 2.0 cryptography, big numbers and the SRP proof. Sans-I/O.
- [tg_mtproto](packages/tg_mtproto/README.md): MTProto key exchange, transport and encrypted session. Sans-I/O.
- [tg_events](packages/tg_events/README.md): Telegram API values to `connector.Event`. Pure.
- [tg_live](packages/tg_live/README.md): manual check of `tg_mtproto` against a Telegram test server.
- [telegram](packages/telegram/README.md): the Telegram connector: QR login, history, updates and media.

**Bank and browser**

- [bank](packages/bank/README.md): Hapoalim, Leumi, Max and Isracard connectors. Browser login and scraping.
- [cdp](packages/cdp/README.md): Chrome DevTools Protocol client at the level of a page. Knows nothing about banks.

**Server and support**

- [mcp](packages/mcp/README.md): remote MCP server over Streamable HTTP, `Auth` service and tools.
- [web](packages/web/README.md): combined HTTP app with the embedded web UI, JSON API, passkey gate and `/mcp` routing.
- [passkey](packages/passkey/README.md): WebAuthn verification (ES256 and RS256) and the passkey state file.
- [qr](packages/qr/README.md): QR code encoder and terminal renderer.
- [app](app/README.md): TOML config, connector wiring and `main`.

## Security

- **The web UI and `/api` require a passkey (WebAuthn) session.** The SPA and `/api/auth/*` are public; every other `/api/*` route, including the MCP token settings, needs a session cookie. Cookie tokens live only as SHA-256 hashes in the auth file (mode `0600`), with 30-day expiry and `HttpOnly; SameSite=Strict` (`Secure` on https origins). WebAuthn needs a hostname such as `localhost`, not an IP address. One passkey per state file; delete the file and restart to register again. A corrupt or unreadable auth file fails closed. The `Origin` and `Host` checks still run first.
- **`/mcp` has static bearer tokens, scoped to explicit sources, and a persisted "require token" switch that is off by default.** With no token and the switch off, `/mcp` admits any client that can reach it (all sources). A presented token is always checked (valid, bad or revoked); an unreadable token database makes `/mcp` answer `401`. A passkey session cookie does not authenticate `/mcp`, and an MCP token does not authenticate `/api`. Manage tokens in the web UI or `/api/mcp/*`. Only loopback is safe by default. A non-loopback `listen` prints a `WARNING` at start-up.
- **Token storage.** The token database (`[mcp] database`, default `itsmine.mcp.db` beside the config file) is owner-only (`0600`, with its WAL and shared memory files). Only SHA-256 digests of secrets are stored; a secret is shown once at creation.
- **Loopback is the default**, and it is the boundary. Any process on the machine, under any user account, can reach it.
- **The `Origin` and `Host` checks are what stop a browser page.** A page on another site cannot read responses from a loopback server, but it can send a request. `Origin` refuses a foreign page, and `Host` refuses DNS rebinding, where a foreign name resolves to 127.0.0.1. Neither check stops a local program.
- **The files are not encrypted.** A session database holds your login keys. Treat it like a logged-in WhatsApp Web or Telegram Desktop. The config file holds Telegram and bank credentials in plain text. The message database is currently readable by other users of the machine.

## Development

```sh
blood check
blood test app packages/*
blood lint
```

The web UI source lives in `web/` and embeds into `packages/web/embedded_html.blood` with
`just web` (bun). The generated file is committed, so `blood build app` needs no bun. Run these
from the repository root. [AGENTS.md](AGENTS.md) has the layout and rules. `fixtures/` holds test vectors with throwaway keys and fictitious numbers.

## Acknowledgments

- [Baileys](https://github.com/WhiskeySockets/Baileys) (WhiskeySockets). The WhatsApp connector is a port of its receive path, and its packages produced our test vectors.
- [whatsapp-rust](https://github.com/oxidezap/whatsapp-rust) (João Lucas de Oliveira Lopes and contributors). The protocol core that Baileys wraps, and our main porting source.
- [curve25519-dalek](https://github.com/dalek-cryptography/curve25519-dalek), by way of whatsapp-rust.
- [TDLib](https://github.com/tdlib/td) (Aliaksei Levin, Arseny Smirnov and contributors). The Telegram API schema.
- [mtcute](https://github.com/mtcute/mtcute) (alina sireneva). The Telegram cryptography and MTProto packages are ported from it, and its packages and tests produced our Telegram test vectors.
- [Telethon](https://github.com/LonamiWebs/Telethon) (LonamiWebs). mtcute's key exchange is heavily based on it.
- [israeli-bank-scrapers](https://github.com/eshaham/israeli-bank-scrapers) (Elad Shaham and contributors). The bank connectors are a port of its scrapers, and the bank transaction model follows it.
- [Blood](https://github.com/anomalyco/blood) (Anomaly).

Licences are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

[MIT](LICENSE)
