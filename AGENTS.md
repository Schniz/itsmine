# itsmine

Archives your own chat data into SQLite and serves it over MCP. Written in Blood.
SPEC.md is the source of truth for scope and status. Update it when behaviour changes.
Read `.agents/skills/blood/SKILL.md` (and `references/traps.md`) before writing Blood.
`export PATH="$HOME/.blood/bin:$PATH"`

## Layout

| Path | Owns |
|---|---|
| `packages/connector` | Contract: events, `Sink`, `Catalog`. No I/O. Change only with the principal engineer. |
| `packages/archive` | SQLite implementation of `Sink` and `Catalog` |
| `packages/ledger` | Contract for bank and card data: money, snapshots, `LedgerSink`, `LedgerCatalog`. No I/O. |
| `packages/ledger_archive` | SQLite implementation of `LedgerSink` and `LedgerCatalog` |
| `packages/mcp` | Remote MCP server (Streamable HTTP) over `Catalog` and `LedgerCatalog` |
| `packages/web` | Combined HTTP app: embedded web UI, read-only JSON API, `/mcp` routing |
| `packages/wa_binary` | WhatsApp binary XML nodes, tokens, JIDs |
| `packages/wa_proto` | Hand-written protobuf codecs for the WAProto subset we use |
| `packages/wa_noise` | Noise XX handshake and framing. Sans-I/O. |
| `packages/wa_signal` | Curve25519/XEdDSA, Signal sessions, sender keys. Sans-I/O. |
| `packages/qr` | QR code encoder and terminal renderer |
| `packages/cdp` | Chrome DevTools Protocol client at the level of a page. Knows nothing about banks. |
| `packages/bank` | Israeli bank and card connectors over `cdp`: browser logins, parsers, login safety. A port of `israeli-bank-scrapers`. |
| `packages/wa_events` | Decrypted payloads to `connector.Event`. Pure. |
| `packages/wa_media` | Media download and decrypt |
| `packages/wa_store` | Session state (keys, Signal sessions) in its own SQLite file |
| `packages/wa_inbound` | `<message>` stanza to events, state changes and replies. Never writes. |
| `packages/whatsapp` | The connector: socket loop, pairing, login, history |
| `packages/tg_tl` | Telegram TL codec: schema tables, decoder, request encoders |
| `packages/tg_events` | Telegram API values to `connector.Event`. Pure. |
| `packages/tg_crypto` | MTProto 2.0 cryptography and the SRP proof. Sans-I/O. |
| `packages/tg_mtproto` | MTProto key exchange, transport and encrypted session. Sans-I/O. |
| `packages/tg_live` | Manual check of `tg_mtproto` against a Telegram test server |
| `packages/tg_store` | Telegram session state (keys, update positions, backfill, media jobs) in its own SQLite file |
| `packages/telegram` | The Telegram connector: QR login, history, updates, media |
| `app` | TOML config, connector wiring, `main` |

`tools/embed_web.ts` (bun) gzips `web/dist/index.html` into `packages/web/embedded_html.blood`.
`web/` is the frontend source. `just web` builds and embeds it.

The connectors are receive-only: they never send user messages.

## Upstream references (read-only, not in git)

Clone into `.tmp.dontcommit/`:

- `baileys`: https://github.com/WhiskeySockets/Baileys
- `whatsapp-rust`: https://github.com/oxidezap/whatsapp-rust at `ec30606e790b56e357213901eab07a3e2ebf18f4`
- `blood-src`: https://github.com/anomalyco/blood
- `tdlib`: https://github.com/tdlib/td at `c6174a257e2032d142c62eab429847989078ecca` (`packages/tg_tl/gen/telegram_api.tl` is its schema)
- `mtcute`: https://github.com/mtcute/mtcute at `caa94e8379d9fb15ac5f02603b6c12cc00cae829` (the vector generators use its npm packages; `packages/tg_crypto` and `packages/tg_mtproto` are ported from it)

Test vectors are in `fixtures/`.

## Rules

- Keep protocol code sans-I/O: bytes in, bytes and events out. Services for clock and randomness.
- Untrusted input never traps. Check lengths and fail with a typed error. Bound allocations and recursion.
- Tests go in `*_tests.blood`. Verify against upstream vectors, not only against your own encoder.
- No `unsafe`, no FFI.
- Do not edit `workspace.blood`, `package.lock` or another package. Ask.
- Done means: `blood test packages/<pkg>`, `blood check` and `blood lint` are clean. Paste the output.

## Product decisions

- There is no required pairing step. When the server runs and a connector has no session, or WhatsApp or Telegram logs it out, it prints a QR code to stdout and keeps serving (MCP and other connectors).
- A database is pinned to the first account that pairs. A different account is refused.
