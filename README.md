# itsmine

Archives your own chat data into SQLite and serves it over MCP. Written in Blood.

## Run

```sh
cp itsmine.example.toml itsmine.toml
blood build app -o build/itsmine
./build/itsmine --config itsmine.toml
```

`--config` defaults to `./itsmine.toml`. `-h` or `--help` prints usage. `itsmine schema` prints the JSON Schema of the config file (see [Config](#config)).

At start-up it creates each connector's directories, creates and migrates each archive, then serves.
Stop it with Ctrl-C (SIGINT) or SIGTERM. It stops the MCP server and every connector, then exits 0.
A fatal error (bad config, a fatal start-up error, or the MCP server failing) prints `itsmine: ...` on stderr and exits 1.
A bad command line exits 2.

## Docker

A Debian slim image, configured like the linuxserver.io images: `PUID`, `PGID`, `UMASK` and `TZ` are environment variables, and the state lives in three volumes.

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
| `-p 127.0.0.1:8765:8765` | The MCP endpoint. Keep it on loopback: it has no authentication. See [Security](#security). |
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

**Layers.** `toolchain` (Debian trixie, Clang, Blood `0.0.20`, installed by `tools/install/install.sh` after a SHA-256 check) and `deps` (`blood pkg fetch` on the manifests and `package.lock` only) change rarely. Source edits rebuild from `build` onward. The build fails if the committed `itsmine.schema.json` differs from what `itsmine schema` prints. `runtime` is Debian slim with `tzdata`, `ca-certificates`, the binary and the entrypoint. Base images and the installer checksum are pinned in the `Dockerfile`: bump `BLOOD_VERSION` and `BLOOD_INSTALL_SHA256` together.

**Platforms.** `linux/arm64` and `linux/amd64`, selected with `docker build --platform ...`. A multi-platform build with `docker buildx build --platform linux/amd64,linux/arm64 .` needs a registry to push to.

**CPU target.** The build sets `BLOOD_CPU=generic`. Blood's default is `x86-64-v3` (AVX2) on amd64 and `armv8.2-a` with dot product on arm64. Those fail on older CPUs and under emulators without AVX, such as Rosetta. `generic` gives SSE2 on amd64 and ARMv8.0 on arm64, which runs on every CPU of its architecture. Checked with `objdump`:

- amd64: no AVX, no ymm/zmm registers. The AES-NI, PCLMUL and SHA-NI code is reached only after `cpuid` says the CPU has it.
- arm64: the LSE atomics are compiler-rt helpers that check `__aarch64_have_lse_atomics`. The crypto kernels run only when `getauxval` reports the matching HWCAP.

### What was checked

On an arm64 Mac, with named volumes (a Linux filesystem in the Docker VM):

- First start: the three volumes are owned by `911:911`, `/state` is `700`, the session files are `0600`, the config is seeded, and the schema matches `itsmine schema`.
- The QR code in the logs decodes. The MCP endpoint answers `list_sources` without credentials.
- `docker stop` exits 0. After `docker start`, the config, the session and the archive are byte-identical, and the files written into all three volumes are still there.
- `PUID=1234 PGID=2345`: all three volumes and the files in them are re-owned, including a media folder two levels below `/data` with a foreign owner. The session files stay `0600`. A new file written into that media folder as `1234` succeeds.
- A restart with the same ids does not walk the volumes.
- PID 1 is `/usr/local/bin/itsmine`. Its effective capability set is empty and `NoNewPrivs` is `1`.

On macOS, bind mounts (the default compose file) start and serve, but the container sees every entry as `root`. Docker Desktop and OrbStack do not carry the ownership of a bind mount into the container, so the ownership behaviour above is not confirmed for bind mounts on a Mac. On a Linux host, a bind mount is a direct host directory, and the entrypoint's `chown` applies to it. That is not tested here. To use a bind mount with a non-default `PUID`, make the host directory owned by `PUID:PGID` first.

A full amd64 build did not finish here: Rosetta cannot load Blood's compiler binary. The amd64 runtime was not run from a full build. A full amd64 build through QEMU is untested.

The runtime image has no shell beyond `sh` for the entrypoint. Use `docker logs`, or a debugging container that mounts the volumes.

## Config

The config file is checked against [`itsmine.schema.json`](itsmine.schema.json), which `itsmine schema` prints. Both come from the same definitions in `app/spec.blood`, so the schema and the parser cannot drift: a test fails when the committed schema is stale. The example files start with a `#:schema` line, so Taplo and Even Better TOML check them as you type.

See `itsmine.example.toml`. Every key is checked: an unknown key is an error, and every error names the key at fault.

| Key | Where | Required | Rule |
|---|---|---|---|
| `listen` | `[mcp]` | no (`127.0.0.1:8765`) | IPv4 address and port 1–65535 |
| `allowed_origins` | `[mcp]` | no (`[]`) | `http://` or `https://` origins, no path, no duplicates |
| `name` | `[[whatsapp]]` | yes | `a-z`, `0-9`, `_`, `-`; unique across connectors |
| `database` | `[[whatsapp]]` | yes | archive file |
| `session` | `[[whatsapp]]` | no | defaults to `database` with `.session.db` for `.db` |
| `media_dir` | `[[whatsapp]]` | no | defaults to `database` with `.media` for `.db` |
| `media_workers` | `[[whatsapp]]` | no (`4`) | whole number from 2 to 16 |

`[mcp]` may be left out; the defaults apply. `token` and `token_env` were removed: an old config that still sets one is refused as an unknown key.

The schema cannot tell a TOML float from an integer, so it accepts `media_workers = 4.0`. The parser refuses it.

Rules across connectors (the schema cannot state these, so the parser checks them):

- Names are unique.
- Database, session and media paths are unique. A session may not equal its own database.
- A media directory may not equal any database or session path.
- Media directories may not nest: none may sit inside another.

Relative paths resolve against the config file's directory. Paths are normalized before the checks.

## MCP endpoint

`POST /mcp`, JSON-RPC 2.0, MCP protocol version `2025-06-18`, Streamable HTTP without SSE.

No credentials are needed. The endpoint checks, in this order:

1. The method must be `POST`. Otherwise `405`.
2. The `Host` header, when the server binds loopback: `localhost` or an IPv4 address in `127.0.0.0/8`, with or without the server's port. Another name gets `403`; no `Host` gets `400`. A server on another address does not check `Host`.
3. The `Origin` header, when one is sent: it must be in `allowed_origins`, exactly. Otherwise `403`. A request with no `Origin` (a client program) passes.
4. Authentication: the `mcp.Auth` service. `Auth.Open` admits every request. A layer that refuses gets `401`, before any body is read.
5. The protocol version header, the `application/json` media type, and the body size (`413`).

Tools: `list_sources`, `list_chats`, `list_contacts`, `search_messages`. Message text and names are third-party data.

```sh
curl -sS http://127.0.0.1:8765/mcp \
  -H "Host: 127.0.0.1:8765" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## Security

- **There is no authentication.** `Auth.Open` admits every request. Any client that can open a connection to the listen address reads every archived message. Only loopback is safe with it. A non-loopback `listen` prints a `WARNING` at start-up.
- **Loopback is the default**, and it is the boundary. Any process on the machine, under any user account, can reach it.
- **The `Origin` and `Host` checks are what stop a browser page.** A page on another site cannot read responses from a loopback server, but it can send a request. `Origin` refuses a foreign page, and `Host` refuses DNS rebinding, where a foreign name resolves to 127.0.0.1. Neither check stops a local program.
- **To require credentials**, write a layer for `mcp.Auth` that reads the `AuthRequest` and fails with `Unauthorized` when the request is not admitted, then provide it in `app/main.blood` in place of `mcp.Auth.Open`. The `Origin` and `Host` checks run before the layer, so it cannot skip them.

## Limits

- WhatsApp is receive-only and has not been verified against a paired account yet. It prints a QR code on stdout when it needs pairing. Contacts and labels sync is not implemented.
- Path checks compare normalized strings. Symlinks and case-insensitive file systems are not resolved, so two spellings of one file can pass.
- The `Host` check is exact: `LOCALHOST` is refused, and so is `[::1]`, because the server binds IPv4 only.
