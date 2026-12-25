# bank

Israeli bank and credit card connectors: Hapoalim, Leumi, Max and Isracard. The package logs in with a browser, reads accounts, cards, balances and transactions, and returns `ledger.Snapshot` values and failures. It does not implement SQLite storage, serve MCP or enter one-time codes.

> Not verified with a real bank. A wrong login can lock an account. The code is a port of a scraper, and a site change can break it.

## Where it fits

`package.blood` depends on `ledger`, `cdp` and `http`.

- `app` depends on `bank`. It parses `[[bank]]` tables, provides `bank.Scraper.Live` with `ledger_archive.Writer`, and calls `bank.run`.
- `ledger` defines the `Snapshot` and the `LedgerSink` and `LedgerCatalog` services.
- `cdp` runs the browser and drives its pages. The bank package adds the login forms, page steps and parsers.
- `app` provides `ledger_archive.Reader` to MCP, so the stored snapshots are served as a ledger source.

## Main API

- `run(name, company, credentials, schedule, state_path, cancel)` scrapes until `cancel`, stores snapshots and logs to stderr.
- `Scraper.Live(institution, credentials, browser)` provides the `Scraper` service. Each scrape starts a browser and stops it, or connects to a running browser and closes only its own pages.
- `bank_scrape(institution, credentials, window)` does one scrape in a provided `cdp.Browser`.
- `companies`, `company_named`, `Credentials`, `Schedule`, `bank_config_keys` and `browser_source` hold the configuration contract.
- `hapoalim_scrape`, `leumi_snapshot`, `leumi_savings`, `leumi_fetch_savings`, `leumi_forex_snapshot`, `max_scrape` and `isracard_scrape` are the institution parsers.

```blood
provide { ledger_archive.Writer(config.database), bank.Scraper.Live(config.company.id, config.credentials, config.browser) } {
    scope {
        bank.run(config.name, config.company, config.credentials, config.schedule, bank.login_state_path(config.database), std.tasks.scope_token())?
    }
}
```

Here `config` is the app's `BankConfig`. This is the wiring in `app/connectors.blood`.

## Rules and limits

- Login waits and holds are in [docs/config.md](../../docs/config.md#banks). A refused password waits for new credentials. A block, a refused browser or a code request waits 24 hours, unless the credentials change. An unknown answer waits 24 hours in every case. A failure before the password is sent waits one hour, or five minutes when no browser is available; it does not end an earlier hold.
- The login state is `<database>.login` and `<database>.login.lock`, mode 0600. It holds times, a refusal reason and a salted argon2id digest, never a credential.
- If a bank leaves out part of the transaction history, the package stores what it got and reports a `ChangedPage` failure. The next scrapes use a short window, and the full window runs again after 7 days, until nothing is missing. A scrape that fails completely with `ChangedPage` after the login is confirmed also opens the gap. Its short window starts at the last scrape that stored data, or at the failed scrape when nothing was stored. An empty ledger also uses the short window between long reads. Another history failure, such as `Http` or `Timeout`, keeps the full window. See [SPEC.md](../../SPEC.md).
- The configured interval is 60 to 43200 minutes, default 360. `lookback_days` is 1 to 3650, default 45. The first scrape and a ledger with no account read as far as the institution allows: Hapoalim 364 days, Leumi 1095, Max 1460, Isracard 365.
- A data answer is at most 16 MiB. A data request is sent at most 3 times when the network fails. A request with a password or a code is sent one time.
- Hapoalim splits a full transaction page of 1000 rows into date ranges, with at most 16 requests per account in one scrape, not counting network retries. A full single day, or the request limit, marks the account incomplete and reports a failure.
- Max logs off. Hapoalim, Leumi and Isracard close the page context, because upstream has no logout.
- No one-time codes, loans, mortgages or investments. Isracard transaction categories are not read. Max does not use the website login from upstream pull request 1274.
- Every input is untrusted. An unknown shape of a transaction list is `ChangedPage`, not a shorter list. Failures of Max home page cards, Max categories, Isracard balances and Leumi savings are fixed failures. They do not make a snapshot incomplete or change the long window. A failure carries fixed names, never account data or credentials.

## Tests

Run `blood test packages/bank` from the repository root.

- The parser tests, `guard_tests.blood` and `web_tests.blood` use made-up answers, fake transports, a fake clock and a fake browser. They need no Chrome and no network.
- `fake_site_tests.blood` checks the browser steps in an installed Chrome or Chromium. It returns early and prints a line when `find_chrome()` finds none. It uses made-up loopback sites only and never contacts a real bank.
- CI does not run these tests. [.github/workflows/image.yml](../../.github/workflows/image.yml) only builds and smoke-tests the image.

## Origin

Ported from `israeli-bank-scrapers` (MIT): the Hapoalim, Leumi, Max and Isracard scrapers under `src/scrapers`, the `src/helpers` they use, and `src/definitions.ts`. The data of its tests is made up. See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
