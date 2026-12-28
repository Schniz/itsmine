# connector

Source-agnostic contract between chat connectors, storage and readers. It defines `Event` values, the `Sink` write service, the `Catalog` read service and the paged `Browser` read service for the web UI. It does not open sockets, write files, run SQL or implement storage.

## Where it fits

`package.blood` lists no dependencies.

- `archive` implements `Sink`, `Catalog` and `Browser`.
- `mcp` reads `Catalog`; `web` reads `Catalog` and `Browser`.
- `wa_events`, `tg_events`, `wa_inbound`, `whatsapp`, `telegram`, `archive`, `mcp` and `app` list `connector` as a dependency.
- Connectors produce `Event` values. `app` wires a connector sink to `archive.Writer` and a `Catalog` reader to `mcp`.

## Main API

`Sink.append` writes one batch in one transaction. `Catalog` reads one source by name. `Browser` returns keyset-paginated pages with counts, previews, media metadata and message detail for the web UI, plus `changes` for incremental sync. Cursors are opaque strings and invalid cursors fail `CatalogError` with a message starting with `invalid cursor`.

```blood
let batch = [
    connector.Event.Chat(connector.Chat { id: "c1", name: "Family", is_group: true, last_message_s: 0 }),
    connector.Event.Message(connector.Message {
        id: "m1", chat_id: "c1", sender_id: "u1", from_me: false, timestamp_s: 100,
        kind: "text", text: "hello", target_id: "", raw: [],
    }),
]
let added = connector.Sink.append(batch)?

let query = connector.MessageQuery {
    chat_id: "", contains: "hello", since_s: 0, until_s: 0, limit: 50,
}
let rows = connector.Catalog.messages("wa-main", query)?
```

The example follows the append tests in `archive` and the reader tests in `mcp`.

## Rules and limits

- Keep this package free of I/O. Other packages implement the services.
- `Sink.append` is idempotent: a redelivered message with the same `chat_id` and `id` is ignored. It returns the number of new messages.
- An empty `Chat.name`, `Contact.name` or `Contact.push_name` means unknown. It must not overwrite a known value.
- `timestamp_s`, `last_message_s`, `since_s` and `until_s` use Unix seconds. The time bounds in `MessageQuery` use inclusive `since_s` and exclusive `until_s`; `0` means no bound.
- Readers clamp `Catalog` and `MessageQuery` limits to `1..=500`, and `Browser` limits to `1..=1000`. `Browser` message order is newest first (`timestamp_s DESC, rowid ASC`).
- An unknown source returns `CatalogError`.
- Change this contract only with the principal engineer (see [AGENTS.md](../../AGENTS.md)).

## Tests

The package has no `*_tests.blood` files and no vectors. `blood test packages/connector` finds no tests. Its types and services are exercised by tests in `archive`, `mcp`, `wa_events`, `tg_events` and `app`. No test needs network, a real account or Chrome.

## Origin

Original code in this repository under the MIT License (see [LICENSE](../../LICENSE)). No code or vectors are ported from another project. See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) for third-party notices.
