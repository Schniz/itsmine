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

Keep your own copy of your chat and bank data. `itsmine` links to WhatsApp as a companion device and to Telegram as a user account, and can read Hapoalim, Leumi, Max and Isracard. It archives data into SQLite and serves it over [MCP](docs/mcp.md). It never sends messages.

## Quick start

You need macOS 15+ on Apple Silicon or Linux, Clang 16+, and [Blood](https://github.com/anomalyco/blood#get-started) 0.0.20.

```sh
git clone https://github.com/Schniz/itsmine && cd itsmine
cp itsmine.example.toml itsmine.toml
blood build app -o build/itsmine
./build/itsmine
```

Scan the QR code on your phone, in WhatsApp: **Linked devices → Link a device**.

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
| [docs/docker.md](docs/docker.md) | Docker |

## Security

- **There is no authentication.** `Auth.Open` admits every request. Everyone who can reach the MCP port can read all archived messages and bank data. Only loopback is safe with it. A non-loopback `listen` prints a `WARNING` at start-up.
- **Loopback is the default**, and it is the boundary. Any process on the machine, under any user account, can reach it.
- **The `Origin` and `Host` checks are what stop a browser page.** A page on another site cannot read responses from a loopback server, but it can send a request. `Origin` refuses a foreign page, and `Host` refuses DNS rebinding, where a foreign name resolves to 127.0.0.1. Neither check stops a local program.
- **To require credentials**, write a layer for `mcp.Auth` that reads the `AuthRequest` and fails with `Unauthorized` when the request is not admitted, then provide it in `app/main.blood` in place of `mcp.Auth.Open`. The `Origin` and `Host` checks run before the layer, so it cannot skip them.
- **The files are not encrypted.** A session database holds your login keys. Treat it like a logged-in WhatsApp Web or Telegram Desktop. The config file holds Telegram and bank credentials in plain text. The message database is currently readable by other users of the machine.

## Development

```sh
blood check
blood test app packages/*
blood lint
```

Run these from the repository root. [AGENTS.md](AGENTS.md) has the layout and rules. `fixtures/` holds test vectors with throwaway keys and fictitious numbers.

## Acknowledgments

- [Baileys](https://github.com/WhiskeySockets/Baileys) (WhiskeySockets). The WhatsApp connector is a port of its receive path, and its packages produced our test vectors.
- [whatsapp-rust](https://github.com/oxidezap/whatsapp-rust) (João Lucas de Oliveira Lopes and contributors). The protocol core that Baileys wraps, and our main porting source.
- [curve25519-dalek](https://github.com/dalek-cryptography/curve25519-dalek), by way of whatsapp-rust.
- [TDLib](https://github.com/tdlib/td) (Aliaksei Levin, Arseny Smirnov and contributors). The Telegram API schema.
- [mtcute](https://github.com/mtcute/mtcute) (alina sireneva). The Telegram cryptography and MTProto packages are ported from it, and its packages and tests produced our Telegram test vectors.
- [Telethon](https://github.com/LonamiWebs/Telethon) (LonamiWebs). mtcute's key exchange is heavily based on it.
- [israeli-bank-scrapers](https://github.com/eshaham/israeli-bank-scrapers) (Elad Shaham and contributors). The bank transaction model follows it.
- [Blood](https://github.com/anomalyco/blood) (Anomaly).

Licences are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

[MIT](LICENSE)
