# Docker

An Ubuntu image, configured like the linuxserver.io images: `PUID`, `PGID`, `UMASK` and `TZ` are environment variables, and the state lives in three volumes.

## Published image

`ghcr.io/schniz/itsmine` holds `linux/amd64` and `linux/arm64`. A git tag `vX.Y.Z` publishes `X.Y.Z`, `X.Y` and `latest`. A prerelease tag, such as `vX.Y.Z-rc1`, publishes only `X.Y.Z-rc1`. A push to `main` publishes `main`, `edge` and `sha-<commit>`.

To run the published image, set `image:` and drop `build:` in the compose file:

```yaml
services:
  itsmine:
    image: ghcr.io/schniz/itsmine:latest
    # the rest as below
```

```sh
docker pull ghcr.io/schniz/itsmine:latest
```

| Volume | Holds |
|---|---|
| `/config` | `itsmine.toml`, written on first start and never overwritten. `itsmine.schema.json`, rewritten on every start so it matches the binary. |
| `/data` | Archive databases and media. |
| `/state` | WhatsApp session state. It holds keys, so it is owner-only. |

`compose.yaml` in this repository:

```yaml
services:
  itsmine:
    build: .
    image: itsmine:0.0.20
    container_name: itsmine
    environment:
      - PUID=911
      - PGID=911
      - UMASK=022
      - TZ=Etc/UTC
    volumes:
      - ./config:/config     # itsmine.toml and the schema
      - ./data:/data         # archive databases and media
      - ./state:/state       # WhatsApp login state (keys): owner-only
    ports:
      - 127.0.0.1:8765:8765
    restart: unless-stopped
    read_only: true
    tmpfs:
      - /tmp
    cap_drop:
      - ALL
    cap_add:
      - CHOWN
      - DAC_READ_SEARCH
      - FOWNER
      - SETUID
      - SETGID
      - SETPCAP
    security_opt:
      - no-new-privileges:true
```

```sh
docker compose up -d --build
docker compose logs -f itsmine    # the pairing QR prints here on first start
```

Without compose:

```sh
docker build -t itsmine:0.0.20 .
docker run -d --name=itsmine \
  -e PUID=911 -e PGID=911 -e UMASK=022 -e TZ=Etc/UTC \
  -v "$PWD/config:/config" -v "$PWD/data:/data" -v "$PWD/state:/state" \
  -p 127.0.0.1:8765:8765 \
  --restart unless-stopped \
  --read-only --tmpfs /tmp \
  --cap-drop ALL \
  --cap-add CHOWN --cap-add DAC_READ_SEARCH --cap-add FOWNER \
  --cap-add SETUID --cap-add SETGID --cap-add SETPCAP \
  --security-opt no-new-privileges:true \
  itsmine:0.0.20
```

### Parameters

| Parameter | Function |
|---|---|
| `-p 127.0.0.1:8765:8765` | The MCP endpoint. Keep it on loopback: it has no authentication. See [Security](../README.md#security). |
| `-v /config` | `itsmine.toml` and `itsmine.schema.json`. |
| `-v /data` | Archive databases and media. |
| `-v /state` | WhatsApp session state (keys). |
| `-e PUID=911` | The user id that owns the volumes and runs itsmine. Default `911`. |
| `-e PGID=911` | The group id that owns the volumes and runs itsmine. Default `911`. |
| `-e UMASK=022` | The umask for files itsmine creates. Session files are `0600` whatever the umask. |
| `-e TZ=Etc/UTC` | The time zone, an IANA name such as `Europe/Amsterdam`. |

### Behaviour

**Ownership.** The container starts as root. It sets the owner of `/config`, `/data` and `/state` to `PUID:PGID`, then drops to that user and `exec`s itsmine, which runs as PID 1 and receives SIGTERM directly. The owner it applied is kept in `/config/.owner`. When `PUID` or `PGID` changes, all three volumes are walked once, so the new user can write into the existing media folders. A normal start walks nothing, so a large library costs no time per start. The first start after a change can take a while on a large library.

**Another user.** If the container starts as a non-root user (`user:` in compose, or `--user`), the entrypoint changes no ownership and ignores `PUID` and `PGID`. The volumes must already be writable by that user. The capabilities are then not needed, so `cap_drop: ALL` with no `cap_add` works.

**Config.** Edit `config/itsmine.toml` on the host. Its paths are absolute and point into the volumes: `/data` for the archive and media, `/state` for the session. The first line, `#:schema ./itsmine.schema.json`, lets editors that support TOML schemas complete the keys.

**Pairing.** On first start, itsmine prints a QR code to stdout. It shows in `docker compose logs` and `docker logs`. Scan the last block in WhatsApp, under Linked devices. The code refreshes while it waits for a scan, so older blocks have expired.

**Stop.** `docker compose stop` sends SIGTERM. itsmine handles it and exits 0. No `init:` is needed.

**Capabilities.** The entrypoint needs these before it drops to `PUID:PGID`. itsmine itself runs with none, and `no-new-privileges` is set.

- `CHOWN`: change the owner of files in the volumes.
- `DAC_READ_SEARCH`: walk directories that the target user owns with mode `700` (`/state`), which root cannot otherwise search.
- `FOWNER`: change the mode and owner of files that root does not own.
- `SETUID`, `SETGID`: `setpriv` switches to `PUID:PGID`.
- `SETPCAP`: `setpriv` empties the bounding set before the `exec`.

**Read-only root.** The root filesystem is read-only. Writes go to the three volumes and to `/tmp`.

### Build

**Base.** `ubuntu:26.04`, pinned by the digest of its multi-arch index. The build and the runtime use this same image, so the glibc the binary links against is the glibc it runs on.

**Stages.** `toolchain` (Ubuntu 26.04, Clang, lld, Blood `0.0.20`, installed by `tools/install/install.sh` after a SHA-256 check), `deps` (`blood pkg fetch` on the manifests and `package.lock` only) and `rootfs` change rarely. They run on the build host (`$BUILDPLATFORM`). Source edits rebuild from `build` onward. `build` cross-compiles the binary for `$TARGETARCH` on the build host, against the cross glibc of the same Ubuntu release. `runtime` is Ubuntu with the binary, the entrypoint and the files `rootfs` copies in (`tzdata`, the CA bundle and the service names). Only `COPY` runs for the target platform, so an image for the other architecture needs no emulator to build. `binary` is an export helper: `docker buildx build --target binary -o type=local,dest=out .` writes the bare binary to `out/`. CI does not use it. Pins are in the `Dockerfile`: bump `BLOOD_VERSION` and `BLOOD_INSTALL_SHA256` together, and the Ubuntu digest when you move to a new release.

**Platforms.** `linux/amd64` and `linux/arm64`, selected with `docker build --platform ...`. A multi-platform build with `docker buildx build --platform linux/amd64,linux/arm64 .` needs `--push` or an output such as `--output type=oci,dest=image.tar`.

The committed `itsmine.schema.json` is checked against `itsmine schema` by `docker/smoke.sh`, on each architecture in CI, not during the build. The build cannot run the binary for a foreign architecture.

**CPU target.** The build sets `BLOOD_CPU=generic`. Blood's default is `x86-64-v3` (AVX2) on amd64 and `armv8.2-a` with dot product on arm64. Those fail on older CPUs and under emulators without AVX, such as Rosetta. `generic` gives SSE2 on amd64. Checked on the amd64 binary with `objdump`: no AVX, VEX or ymm/zmm instruction. The LSE atomic instructions in the arm64 binary are runtime-detected.

**Verified.** On an arm64 Mac (OrbStack), both platforms build on Ubuntu 26.04. `file` reports `x86-64` and `ARM aarch64` ELF binaries. The highest glibc symbol either binary uses is `GLIBC_2.38`, and the runtime's glibc is 2.43. Each image passes `docker/smoke.sh`: the arm64 image natively, the amd64 image under OrbStack's x86 emulation. The compressed images are about 45 MiB, of which the Ubuntu base is about 40 MiB.

## Browser sidecar (optional)

A headless Chrome in its own container, for bank connectors. Without it you get no Chrome. No connector uses it yet, and the app has no config key for it yet.

> **Warning.** Chrome DevTools has **no authentication**. Whoever can open port 9222 controls the browser, and can read its cookies and what is typed into it, passwords included. **Never publish the port**: add no `ports:` to `chrome` or `chrome-gate`. Containers on the same Docker network can connect. On a Linux host, local processes can reach container addresses without a published port.

```sh
docker compose -f compose.yaml -f docker/compose.browser.yaml up -d
```

The endpoint for the client is `http://chrome-gate:9222`.

`docker/compose.browser.yaml`:

```yaml
services:
  itsmine:
    networks:
      - default
      - browser-access

  # Forwards the app to Chrome. Chrome is not on a network of the app, so a page that takes over Chrome
  # cannot open the MCP port, which has no authentication. OrbStack does not keep networks apart, so
  # there it can. The keepalive closes the connection of an app that vanished, and Chrome then drops its
  # pages.
  chrome-gate:
    image: chromedp/headless-shell:160.0.8195.45@sha256:4e0b5aa7371da0f37d5aec4287254ee074753ad220a25206332a11459ae2e0b0
    entrypoint: ["socat"]
    command: ["TCP4-LISTEN:9222,fork,reuseaddr,keepalive,keepidle=30,keepintvl=10,keepcnt=3", "TCP4:chrome:9222"]
    user: "65534:65534"
    networks:
      - browser-access
      - browser
    restart: unless-stopped
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true

  # The image starts Chromium with --no-sandbox, so the container is the sandbox.
  chrome:
    image: chromedp/headless-shell:160.0.8195.45@sha256:4e0b5aa7371da0f37d5aec4287254ee074753ad220a25206332a11459ae2e0b0
    user: "65534:65534"
    environment:
      - HOME=/tmp
    init: true
    shm_size: 1g
    networks:
      - browser
    restart: unless-stopped
    read_only: true
    tmpfs:
      - /tmp
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true

networks:
  # The app and the gate only. No route out.
  browser-access:
    internal: true
  # The gate and Chrome. Chrome needs a route out to reach the banks.
  browser:
```

**Networks.** The app reaches `chrome-gate`, and `chrome-gate` reaches `chrome`. The app and `chrome` share no network. This matters because the MCP port has no authentication, and `chrome` runs without its own sandbox: a page that takes it over must not reach the archive.

> **OrbStack does not keep bridge networks apart.** There, `chrome` can open the MCP port of the app by its IP address. Docker Engine 29.10 blocks it. Docker Desktop is not tested.

**Image.** [`chromedp/headless-shell`](https://github.com/chromedp/docker-headless-shell), for `linux/amd64` and `linux/arm64`, pinned by the digest of its multi-arch index. The packaging is MIT (Kenneth Shaw). Inside are Chromium (BSD-3-Clause and the licences of its parts), socat (GPL-2.0) and Debian packages. This project does not redistribute the image. To update it, change the tag and digest in both services, and in `packages/cdp/sidecar/compose.test.yaml`.

`headless-shell` is Chrome's old headless mode, which is smaller than full Chromium. A site can detect it more easily. No bank site is tested.

**Sandbox.** The image starts Chromium with `--no-sandbox`, because Docker's default seccomp profile does not allow the Chrome sandbox. The container limits the damage: a user with no rights, no capabilities, no new privileges and a read-only root.

**Behaviour.**

- The client connects by address, because Chrome refuses a `Host` header that is a service name.
- At start, the client tries to connect until its time limit is over. `depends_on` is not needed.
- A restart of `chrome` fails the running operation with a lost connection. The next client connects.
- A client that is killed leaves no pages: Chrome drops the isolated context of a page when the connection closes. A page with `isolated: false` stays until `chrome` restarts.
- A client that vanishes without closing its connection is found by the keepalive of `chrome-gate`, in about a minute.
- Chrome keeps no profile across restarts.

**Test.** `packages/cdp/sidecar/test.sh` runs these services with a test client and a test web site, and checks each point above. It needs Docker. It was run on arm64 only.
