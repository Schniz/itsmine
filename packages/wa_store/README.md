# wa_store

Persistent state for one linked WhatsApp device: credentials, Signal sessions and identities, sender keys, app state keys, LID mappings, history markers and the job queue. It has two layers over one `Store` service. `Store.Sqlite` keeps state in one SQLite file. `Store.Memory` keeps state in process memory for tests. Signal records are opaque bytes here; this package checks their size and never decodes them. It does not do network I/O or crypto.

## Where it fits

`package.blood` depends on Blood `sql` (with `.Clock`) and `sql.sqlite` (with `.Clock`, `.Fs`, `.Stdio`).

- `wa_inbound` reads and changes device state through `Store.lookup`, `Store.credentials` and returns a `Commit`.
- `whatsapp` provides `Store.Sqlite` or tests provide `Store.Memory`, commits outcomes, claims jobs and settles them.
- The account pin and the migration list are in this package. A file pins to the first account that pairs.

## Main API

- `Store` is the service. It has `credentials`, `pinned_account`, `lookup`, `commit`, `reset_after_logout`, `claim`, `settle`, `requeue_claimed` and `requeue_failed`.
- `Store.Sqlite(path)` creates an owner-only file and applies the migrations. `Store.Memory` is for tests.
- `Commit` holds one transaction of changes. `Lookup` lists what one read fetches, and `Found` holds the rows.
- `ClaimRequest`, `Job`, `JobSpec`, `JobKind`, `Lane`, `Settle`, `JobProgress` and `JobPayload` drive the job queue.
- `Credentials`, `PreKey`, `SenderKey`, `LidMapping`, `AppStateKey` and `AddressRecord` hold stored records.

```blood
provide { Store.Memory } {
    Store.commit(Commit { history_markers: ["sync"] })?
    let found: Found = Store.lookup(Lookup { history_markers: ["sync"] })?
    assert found.history_markers.len() == 1
}
```

The order is the same in the WhatsApp inbound path: `Store.lookup` before a change, then `Store.commit`.

## Rules and limits

- Bounds: `MAX_RECORD_BYTES` is 1 MiB, `MAX_ID_BYTES` is 512, `MAX_BATCH` is 1000 items per list, and `MAX_PAYLOAD_BYTES` is 64 MiB.
- The first commit with a non-empty `own_jid` pins the file to that account. Another account fails with `AccountMismatch` before any write.
- `reset_after_logout` clears credentials, Signal state, app state keys and history markers. It keeps the account pin.
- A key that is both removed and put in one `Commit` ends with the put value. Removals run first.
- `commit` writes in one transaction and returns after it is durable. `lookup` opens the SQLite file once for all listed keys.
- A stored job key is taken for good. A second job with the same key is ignored, even after the first finished.
- A claim holds a lease. `settle` needs the claim token. A stale claim returns false and changes nothing.
- A failed attempt counts toward `attempts`. A refusal counts toward both `attempts` and `refusals`. A lease that runs out counts as a failed attempt.
- `Store.Sqlite` uses owner-only files (0600) for the database, `-wal` and `-shm`. Each call opens and closes the file. A process gate serializes calls. The commit and reset writes set SQLite synchronous mode to `FULL`.
- `StoreError` carries no key material, account number or path.

## Tests

Run `blood test packages/wa_store`. The tests are offline.

- `store_tests.blood` and `jobs_tests.blood` run the same cases against `Store.Memory` and `Store.Sqlite`. They use temporary files through the host services.
- `sqlite_tests.blood`, `jobs_sqlite_tests.blood` and `bench_tests.blood` also use temporary files and the host clock.
- No network, Chrome or account is needed.

WhatsApp pairing and everything after it are not verified against a real account. See [SPEC.md](../../SPEC.md).

## Origin

Original code for this project. It uses Blood's `sql` and `sql.sqlite` packages. The repository is MIT licensed; see [LICENSE](../../LICENSE).
