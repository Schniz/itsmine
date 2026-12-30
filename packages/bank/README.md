# bank

Israeli bank and credit card connectors: Hapoalim, Leumi, Max and Isracard. The package logs in with a browser, reads accounts, cards, balances and transactions, and returns `ledger.Snapshot` values and failures. Bank Hapoalim can ask for a one-time code, which the web app hands in through `ledger.LedgerSync`. The package does not implement SQLite storage or serve MCP.

> Not verified with a real bank. A wrong login can lock an account. The code is a port of a scraper, and a site change can break it.

## Where it fits

`package.blood` depends on `ledger`, `cdp` and `http`.

- `app` depends on `bank`. It parses `[[bank]]` tables, builds one `bank.Desk` from the configured bank source names, provides its `ledger.LedgerSync` to the web app, provides `bank.Scraper.Live` with `ledger_archive.Writer`, and calls `bank.run` with a handle of the same desk.
- `ledger` defines the `Snapshot`, the `LedgerSink` and `LedgerCatalog` services, and the `LedgerSync` service (`SyncStatus`, `SyncState`, `SyncError`).
- `cdp` runs the browser and drives its pages. The bank package adds the login forms, page steps and parsers.
- `app` provides `ledger_archive.Reader` to MCP, so the stored snapshots are served as a ledger source.

## Main API

- `Desk.new(sources)` builds the shared in-memory desk from the bank source names in configuration order. `Desk.share(desk)` gives another task a handle; `Desk.release(move desk)` ends one handle. `Desk.new_with_code_deadline(sources, seconds)` changes the code wait for tests. An empty list has no statuses.
- `Desk.Sync(move desk)` is the `ledger.LedgerSync` layer: `statuses()`, `sync_now(source)` and `submit_code(source, code)`. It needs `std.sys.Clock`.
- `run(move desk, name, company, credentials, schedule, state_path, cancel)` scrapes until `cancel`, stores snapshots, logs to stderr, and keeps the status of `name` in `desk`. A `sync_now` wakes a sleeping `run` within about a second.
- `Scraper.Live(institution, credentials, browser, move desk, source)` provides the `Scraper` service. Each scrape starts a browser and stops it, or connects to a running browser and closes only its own pages. A one-time code comes from `desk`.
- `bank_scrape(institution, credentials, window)` does one scrape in a provided `cdp.Browser`. A one-time-code page is `CodeRequired`: use `run` with a desk to hand in a code.
- `companies`, `company_named`, `Credentials`, `Schedule`, `bank_config_keys` and `browser_source` hold the configuration contract.
- `hapoalim_scrape`, `leumi_snapshot`, `leumi_savings`, `leumi_fetch_savings`, `leumi_forex_snapshot`, `max_scrape` and `isracard_scrape` are the institution parsers.

```blood
let names: Vec<str> = [] // the name of each [[bank]] table, in configuration order
let desk: bank.Desk = bank.Desk.new(names)
defer bank.Desk.release(move desk)

// One provide around the web server and the connector tasks gives the web task ledger.LedgerSync:
provide { bank.Desk.Sync(bank.Desk.share(desk)) } {
    scope {
        // Each bank source task takes a handle of the same desk.
        let task_desk: bank.Desk = bank.Desk.share(desk)
        defer bank.Desk.release(move task_desk)
        provide { ledger_archive.Writer(config.database), bank.Scraper.Live(config.company.id, config.credentials, config.browser, bank.Desk.share(task_desk), config.name.clone()) } {
            bank.run(bank.Desk.share(task_desk), config.name, config.company, config.credentials, config.schedule, bank.login_state_path(config.database), std.tasks.scope_token())?
        }
    }
}
```

Here `config` is the app's `BankConfig`. `Desk` holds a `Shared<Mutex<...>>`, so tasks on any thread share one desk with `Desk.share` and release each handle.

### One-time codes

- Bank Hapoalim can show a code form after the password. The selectors come from a third-party fork and are not verified against the real bank: form `form.auth-otp-login`, one `input[type="text"]` per digit, submit `.btn-red_1` inside the form, error `.errors-rb .error-message, .auth-otp-login .error`.
- When the form shows, the status becomes `NeedsCode` with a deadline 5 minutes away. The page stays open. `submit_code` takes 4 to 8 ASCII digits (else `BadCode`), and `NotWaiting` when no login waits. A refused code asks again with a short message; at most two codes in one login, within the same deadline. No code in time or two refused codes is `BankError.CodeRequired`.
- A code is kept in memory only, and is never logged, stored in a file, or put into a status or an error. The form uses a trusted click and real typing, and checks the page origin first.
- Other institutions keep `CodeRequired` with no code entry.

## Rules and limits

- Login waits and holds are in [docs/config.md](../../docs/config.md#banks). A refused password waits for new credentials. A block or a refused browser waits 24 hours, unless the credentials change. An unknown answer waits 24 hours in every case. A one-time-code request stops scheduled logins until a manual sync (`sync_now`); a manual sync waits at least five minutes after that attempt. A manual sync skips the configured interval but never goes below one hour between logins, and never skips a refusal hold or an unfinished attempt. New credentials behave as before. A failure before the password is sent waits one hour, or five minutes when no browser is available; it does not end an earlier hold.
- The login state is `<database>.login` and `<database>.login.lock`, mode 0600. It holds times, a refusal reason and a salted argon2id digest, never a credential.
- If a bank leaves out part of the transaction history, the package stores what it got and reports a `ChangedPage` failure. The next scrapes use a short window, and the full window runs again after 7 days, until nothing is missing. A scrape that fails completely with `ChangedPage` after the login is confirmed also opens the gap. Its short window starts at the last scrape that stored data, or at the failed scrape when nothing was stored. An empty ledger also uses the short window between long reads. Another history failure, such as `Http` or `Timeout`, keeps the full window. See [SPEC.md](../../SPEC.md).
- The configured interval is 60 to 43200 minutes, default 360. `lookback_days` is 1 to 3650, default 45. The first scrape reads as far as the institution allows: Hapoalim 364 days, Leumi 1095, Max 1460, Isracard 365.
- A data answer is at most 16 MiB. A data request is sent at most 3 times when the network fails. A request with a password or a code is sent one time.
- Hapoalim splits a full transaction page of 1000 rows into date ranges, with at most 16 requests per account in one scrape, not counting network retries. A full single day, or the request limit, marks the account incomplete and reports a failure.
- Max logs off. Hapoalim, Leumi and Isracard close the page context, because upstream has no logout.
- No loans, mortgages or investments. Isracard transaction categories are not read. Max does not use the website login from upstream pull request 1274.
- Every input is untrusted. An unknown shape of a transaction list is `ChangedPage`, not a shorter list. Failures of Max home page cards, Max categories, Isracard balances and Leumi savings are fixed failures. They do not make a snapshot incomplete or change the long window. A failure carries fixed names, never account data or credentials.

## Tests

Run `blood test packages/bank` from the repository root.

- The parser tests, `guard_tests.blood`, `desk_tests.blood` and `web_tests.blood` use made-up answers, fake transports, a fake clock and a fake browser. They need no Chrome and no network. `desk_tests.blood` drives the statuses, manual sync, code handoff and cancellation from another task.
- `fake_site_tests.blood` checks the browser steps in an installed Chrome or Chromium. It returns early and prints a line when `find_chrome()` finds none. It uses made-up loopback sites only and never contacts a real bank. Its Hapoalim code page matches the selectors above and has a good-code, a refused-then-good, a two-refused and a timeout case.
- CI does not run these tests. [.github/workflows/image.yml](../../.github/workflows/image.yml) only builds and smoke-tests the image.

## Origin

Ported from `israeli-bank-scrapers` (MIT): the Hapoalim, Leumi, Max and Isracard scrapers under `src/scrapers`, the `src/helpers` they use, and `src/definitions.ts`. The data of its tests is made up. See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
