# tg_tl

The Telegram TL codec for API layer 236. It decodes one serialized object into a `Doc` tree and
encodes requests for a receive-only client. It has no sockets, keys, clock or randomness.

## Where it fits

`package.blood` has no package deps; it uses only `std`. `tg_events` and `telegram` depend on it.
`tg_events` reads `Doc` values; `telegram` decodes answers and sends encoded requests.

## Main API

`decode` takes a `Vec<u8>` and returns a `Doc` or `TlError`. `Doc.root` gives the top `Ref`.
Accessors use `tg_tl.field` constants: `Doc.get`, `Doc.has`, `Doc.int`, `Doc.long`, `Doc.str`,
`Doc.bytes`, `Doc.bool`, `Doc.items`, `Doc.elements`, `Doc.raw`, `Doc.id` and `Doc.name`. Requests
are bytes from encoders; `invoke_with_layer`, `invoke_without_updates` and `init_connection` wrap them.

```blood
let d = decode(move bytes)? // bytes: Vec<u8>; fails { TlError }
let m = d.root()
assert d.id(m) == ctor.MESSAGE
let text = d.str(m, field.MESSAGE)

let query = messages_get_history(HistoryQuery {
    peer: .Myself, offset_id: 0, offset_date: 0, add_offset: 0,
    limit: 100, max_id: 0, min_id: 0, hash: 0,
})
```

This matches `doc_tests.blood` and `methods.blood`.

## Package structure

- `tg_tl.blood`: decoder, `Doc`, `Ref`, `TlError`, `MAX_INPUT` and `MAX_DEPTH`.
- `encode.blood`: input types `InputPeer`, `InputUser`, `InputChannel`, `FileLocation` and writers.
- `methods.blood`: 20 typed request encoders and query structs.
- Generated files hold most public items: `schema_generated.blood` has `LAYER` 236 and the tables;
  the others have 1,784 `tg_tl.ctor`, 1,916 `tg_tl.field` and 34 `tg_tl.method` constants. Do not edit.

## Schema and generation

`gen/telegram_api.tl` is the unmodified TDLib `td/generate/scheme/telegram_api.tl` at commit
`c6174a257e2032d142c62eab429847989078ecca` (layer 236). `gen/gen_schema.py` checks its SHA-256 and
generates four `.blood` files. Every schema constructor decodes. Only methods in `METHODS` and
input constructors in `INPUTS` get encoders; pinned parameter changes stop the generator.

The subset is receive-only: connection wrappers, login and password, chat lists, history, message
lookups, contacts, update state and difference, and file download. Do not add a method that sends a
message, marks a chat read or changes the account. To move to a new layer: replace
`gen/telegram_api.tl`, update `COMMIT`, `SHA256` and `LAYER` in `gen/gen_schema.py`, then run
`python3 -I packages/tg_tl/gen/gen_schema.py` from the repo root. To add an encoder, add its name
and exact parameters to `METHODS` or `INPUTS`, regenerate, add the coder in `methods.blood` or
`encode.blood`, and add a vector in `gen/vectors.mjs`. To add a TDLib constructor, update the
schema file and regenerate; do not hand-write a variant.

## Rules and limits

- Sans-I/O and pure. Untrusted input never traps. `MAX_INPUT` is 67,108,864 bytes and `MAX_DEPTH`
  is 128. Memory is proportional to input length.
- An id outside the schema is `TlError.UnknownConstructor`: TL objects have no length to skip it.
  Trailing bytes fail `TlError.Trailing`; errors carry an offset and no content.
- Request strings and bytes are cut at 2^24 - 1 bytes. No encoder reaches that limit.
- It does not encode responses, arbitrary constructors or send methods.

## Tests

Run `blood test packages/tg_tl` from the repository root. Tests read
`fixtures/telegram/tl/constructors.tsv` (2,334 values) and `fixtures/telegram/tl/requests.tsv`
(27 requests). They prove decoding, typed errors for truncation, request bytes, accessors, bounds,
and no traps on mutated or random bytes.
Regenerate vectors with `cd packages/tg_tl/gen && npm ci && node vectors.mjs`; they come from mtcute
(`@mtcute/tl-utils`, `@mtcute/tl-runtime`) via `gen/mtcute.mjs` over the same schema. No test needs
network, a real account or Chrome.

## Origin

`packages/tg_tl/gen/telegram_api.tl` is TDLib's schema, unmodified, and the generated tables of
`packages/tg_tl` come from it (BSL-1.0; `gen/LICENSE-TDLib.txt`). Vectors are from mtcute's
`@mtcute/tl-utils` and `@mtcute/tl-runtime` packages (MIT). See
[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
