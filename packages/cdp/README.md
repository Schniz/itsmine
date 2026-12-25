# cdp

Chrome DevTools Protocol client at the level of a page. It starts or connects to a browser and drives pages: navigation, frames, scripts, input, cookies, requests and responses. It does not know about banks or itsmine data, and it does not send messages or manage accounts.

## Where it fits

- Uses the `http` package (`http.WsConn`) for the DevTools WebSocket. `package.blood` grants `.Clock`, `.Fs`, `.Net`, `.Process`, `.Random` and `.Scheduler`.
- `bank` depends on `cdp` for browser login, page reads and the requests from the page. `app` also depends on `cdp` for the browser configuration of `[[bank]]` tables.
- It is written for ports of the israeli-bank-scrapers scrapers.

## Main API

Use `Browser.Live(config)` in a `provide` block, then call the functions in `api.blood`. Each needs `Browser` and fails `Error`.

```blood
fn sign_in() needs { Browser } fails { Error } {
    let page: Page = new_page()?
    let main: Frame = page.main_frame()
    let _ = page.goto("https://bank.example/login")?
    main.wait_for_selector("#user", .Visible)?
    main.type_text("#user", "user")?
    let since: Mark = mark()?
    main.click("#enter")?
    let _ = page.wait_for_navigation(since)?
    page.close()?
}

provide { Browser.Live(Config { source: Source.Launch { options: LaunchOptions {} } }) } {
    sign_in()?
}
```

- `new_page`, `mark`, `idle` and the methods on `Page` and `Frame` cover the common actions. `Frame.eval_on`, `Frame.eval_all` and `Frame.evaluate` run scripts.
- For a browser that runs already, use `Source.Connect { endpoint }`. For a container sidecar, see [docs/docker.md](../../docs/docker.md#browser-sidecar-optional). The endpoint is `http://chrome-gate:9222`.
- A fake browser is a `Browser` layer with one `match` on `Action` that returns `Reply` values, as in `fake_tests.blood`. Call the API functions, not `Browser.perform`.

## Rules and limits

- No I/O in `codec.blood`, `model.blood`, `json.blood`, and the parsing parts of `endpoint.blood` and `launch.blood`. These take bytes or JSON and return values. `Conn`, `ops.blood` and `service.blood` need `Net`, `Clock`, `Poll` and `Random`; `Browser.Live` also needs `TlsRoots`, `Dns`, `Process` and `Fs`.
- Bounds: one message is at most `MAX_MESSAGE_BYTES` (32 MiB). At most `MAX_PENDING` (1024) commands wait for a reply. The model keeps `MAX_EXCHANGES` (2000) exchanges and 512 frames. A request body is kept up to 1 MiB. Headers are kept up to 256. The `/json/version` answer is at most 64 KiB. A failure message keeps its first line and 200 bytes.
- Untrusted input: `decode` refuses non-JSON, non-object and too deep values. `Model.apply` ignores events of unknown sessions and fields of the wrong type. A reply of the wrong `Reply` variant is `Error.Protocol`, not a trap.
- Script input: scripts are fixed text. Caller selectors, values and arguments go as arguments of `Runtime.callFunctionOn` and are never put into script text. `Error.Script` keeps the message for matching, but `Show` prints only the exception kind. Navigation errors keep the URL scheme and host only (`redact_url`).
- Time: a `timeout_ms` of 0 uses the page default (`PageOptions.timeout_ms`, default 30000 ms). `idle` lets the browser work and answers paused requests; do not sleep in its place. One command timeout is clamped to one day.
- Life: `Browser.Live` opens its browser when the block starts. On every exit, including failure or cancellation, it closes pages, stops a browser it started, and removes the private profile. A page with `isolated: false` uses the default context and stays open in a browser that stays.

## Known gaps

- Local Chrome listens on a loopback DevTools port with no authentication. Other local processes can connect and read its cookies and input. The sidecar has the same port on its Docker network. See [docs/docker.md](../../docs/docker.md#browser-sidecar-optional).
- The sidecar's Chrome has a route out. It can open an MCP port published on a host address other than loopback, and MCP has no authentication.
- No popups or new tabs, downloads, request rewriting, or worker traffic. The model detaches targets that are not iframes, and request rules only abort or allow a request.
- JavaScript dialogs close at once. Only `beforeunload` is accepted.
- `click` does not check whether another element covers the target.
- A page with `isolated: false` outlives a killed client in a browser that stays.
- Not verified: real bank sites and their detection of headless Chrome, `wss://`, headful mode, and Linux x86_64. `sidecar/test.sh` ran on arm64 only.

## Tests

Run `blood test packages/cdp` from the repository root.

- `codec_tests.blood`, `model_tests.blood`, `endpoint_tests.blood` and `fake_tests.blood` need no Chrome and no network.
- `chrome_tests.blood` and most of `lifecycle_tests.blood` need an installed Chrome or Chromium and a loopback test site from `site_tests.blood`. They return early and print a line when `find_chrome()` finds no browser. They need no real account.
- `sidecar_tests.blood` needs Docker and the environment of `sidecar/test.sh`; that script runs them with `docker/compose.browser.yaml`. Without `CDP_SIDECAR` they do nothing.
- Test vectors are in the test files and the local site in `site_tests.blood`.
- CI does not run these tests. [.github/workflows/image.yml](../../.github/workflows/image.yml) only builds and smoke-tests the image.

## Origin

The repository licence is MIT ([LICENSE](../../LICENSE)). [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) records two upstream sources for this package:

- israeli-bank-scrapers (MIT): `packages/cdp` is written for the ports of its scrapers. `Page.mask_headless_user_agent` is ported from `src/helpers/browser.ts`.
- Puppeteer (Apache-2.0): the script behind `Frame.select` in `scripts.blood` follows `ElementHandle.select` in `packages/puppeteer-core/src/api/ElementHandle.ts`, rewritten.
