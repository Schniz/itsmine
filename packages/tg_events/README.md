# tg_events

Turns one decoded Telegram API value into `connector` events and the facts a client needs to go on.
It reads responses, updates, dialogs, peers, contacts, deletions, reactions, polls, media
descriptors and update state.

It is pure. It does not download media, write to a sink, keep session state or handle secret chats.

## Where it fits

`package.blood` depends on `connector` and `tg_tl`. The package uses `connector.Event`,
`connector.Message`, `connector.Chat`, `connector.Contact`, `connector.Media`, and `tg_tl.Doc`,
`tg_tl.Ref`, `tg_tl.FileLocation` and `tg_tl.LAYER`.

Used by `telegram`, which calls `collect` on API answers and updates and applies its `Output`.

## Main API

`collect(ctx, d)` takes a `Context` (the account `self_id`) and a `tg_tl.Doc`. It returns an
`Output` and never fails. `Output` has `events` for `connector.Sink`, `messages` for paging,
`media` for downloads, `peers`, `dialogs`, `deletions`, `pts`, `state`, `sequence`, `gaps`,
`channel_pts`, `more` and `faults`.

Helpers are `Deletion.event` for a deletion row, `pack_raw` and `unpack_raw` for the raw column
format, and the chat id functions `user_chat_id`, `group_chat_id`, `channel_chat_id` and
`parse_chat_id`.

```blood
let out = collect(Context { self_id: 1000 }, tg_tl.decode(move bytes)?) // bytes: Vec<u8>
let event = out.events[0]
let first = out.messages[0]
```

This matches `events_tests.blood`.

## Rules and limits

- Chat and sender ids are marked decimal text: a user is `id`, a basic group is `-id`, and a
  channel or supergroup is `-(1000000000000 + id)`. The ranges follow TDLib headers, so the three
  kinds cannot collide. Out-of-range ids are skipped as `Fault.BadPeer`.
- A message row has the message id as its id. Related rows append a suffix:
  `<id>:edit:<edit date>:<content hash>`, `<id>:del` and `<id>:react:<sender>:<reaction>`. A
  redelivery gives the same ids. An edit hash covers editable text, formatting and media kind, not
  counters or file references.
- Times are Unix seconds; `date_s` is 0 when unknown. `MediaRef.size` is bytes and 0 when unknown.
  `MediaRef.ttl_s` is seconds; 0 means the file stays. `grouped_id` is 0 when there is no album.
- An unknown response or update kind is `Fault.Unsupported { id }`. No fault is silent.
- Forward details are kept in `raw` only. `raw` packs `tg_tl.LAYER` and the TL value. Text inside
  rich messages is not extracted. A removed reaction cannot be detected from the server snapshot.
- Media extraction covers `messageMediaPhoto` and `messageMediaDocument`. Previews and files inside
  polls, stories, paid media and web previews are not downloaded. `MediaRef.location` holds a file
  reference that expires; the caller must refetch the message after `FILE_REFERENCE_EXPIRED`.
- Secret chats, scheduled messages and poll votes are out of scope. It does not persist update
  positions or media state; `telegram` does that.

## Tests

Run `blood test packages/tg_events` from the repository root. Tests read
`fixtures/telegram/events/scenarios.tsv` (invented data). The file is written by
`gen/scenarios.mjs` with mtcute's serializers (`packages/tg_tl/gen/mtcute.mjs`); from
`packages/tg_events/gen`, run `(cd ../../tg_tl/gen && npm ci) && node scenarios.mjs`.

Tests cover history rows, media, raw decoding, deterministic ids, chat lists, peers, live updates,
differences, gaps, contacts, chat id separation, faults, and that random and mutated responses never
trap. No test needs network, a real account or Chrome. The benchmarks are
`bench_telegram_decode` and `bench_telegram_collect`, run with `blood bench -k telegram`.

## Origin

The conversion code is original to this repository (MIT). The id ranges in `packages/tg_events`
follow TDLib headers (BSL-1.0). The test vectors in `fixtures/telegram/events/scenarios.tsv` were
produced with mtcute's `@mtcute/tl-utils` and `@mtcute/tl-runtime` packages (MIT). See
[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
