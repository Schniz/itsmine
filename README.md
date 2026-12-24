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

The image runs itsmine as uid 10001 on distroless `cc` (glibc, CA certificates, the binary, no shell). Config and data live in `/data`.

```sh
docker compose up -d --build
docker compose logs -f itsmine                        # the pairing QR prints here
```

`compose.yaml`:

- publishes the endpoint on `127.0.0.1:8765` only;
- mounts `docker/itsmine.docker.toml` read-only at `/data/itsmine.toml`. Relative paths in it resolve against `/data`, so `personal.db` is `/data/personal.db`;
- keeps the archive, WhatsApp session and media in the named volume `itsmine-data`;
- runs read-only, with all capabilities dropped and `no-new-privileges`.

The image holds no config and no secret. Inside the container the server listens on `0.0.0.0`, so it prints the non-loopback warning at start-up. The host publishes the port on loopback only, which is the setting that matters. Read [Security](#security) before you publish it any wider.

**Pairing.** On first start, itsmine prints a QR code to stdout. It shows in `docker compose logs` and `docker logs`. Scan the last block in WhatsApp, under Linked devices. The code refreshes while it waits for a scan, so older blocks have expired.

**Stop.** `docker compose stop` sends SIGTERM. itsmine is PID 1, handles the signal, and exits 0. No `init:` is needed.

**Data.** The volume is owned by uid 10001, the image's user. To keep data in a host directory instead, mount it at `/data` and make it writable by uid 10001. On Linux, that means `sudo chown -R 10001:10001 ./data`. Mount the config at `/data/itsmine.toml` as well. On macOS (OrbStack), a plain host directory worked as is.

Without compose:

```sh
docker build -t itsmine:0.0.20 .
docker run -d --name itsmine \
  -p 127.0.0.1:8765:8765 \
  -v itsmine-data:/data \
  -v "$PWD/docker/itsmine.docker.toml:/data/itsmine.toml:ro" \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  itsmine:0.0.20
```

Platforms: `linux/arm64` and `linux/amd64`, selected with `docker build --platform ...`. A multi-platform build with `docker buildx build --platform linux/amd64,linux/arm64 .` needs a registry to push to. See "Limits of what was checked" below for what was verified.

**Layers.** `toolchain` (Debian trixie, Clang, Blood `0.0.20`, installed by `tools/install/install.sh` after a SHA-256 check) and `deps` (`blood pkg fetch` on the manifests and `package.lock` only) change rarely. Source edits rebuild from `build` onward. Base images and the installer checksum are pinned in the `Dockerfile`: bump `BLOOD_VERSION` and `BLOOD_INSTALL_SHA256` together.

**CPU target.** The build sets `BLOOD_CPU=generic`. Blood's default is `x86-64-v3` (AVX2) on amd64 and `armv8.2-a` with dot product on arm64. Those fail on older CPUs and under emulators without AVX, such as Rosetta. `generic` gives SSE2 on amd64 and ARMv8.0 on arm64, which runs on every CPU of its architecture. Checked with `objdump`:

- amd64: no AVX, no ymm/zmm registers. The AES-NI, PCLMUL and SHA-NI code is reached only after `cpuid` says the CPU has it.
- arm64: the LSE atomics are compiler-rt helpers that check `__aarch64_have_lse_atomics`. The crypto kernels run only when `getauxval` reports the matching HWCAP.

**Limits of what was checked.** On an arm64 Mac, the arm64 image was built, run, queried and stopped as described above. The amd64 binary was cross-compiled from the arm64 builder and run in the amd64 runtime image under emulation. A full amd64 build did not finish here: Rosetta cannot load Blood's compiler binary. A full amd64 build through QEMU is untested.

The runtime image has no shell. Use `docker logs`, or a debugging container that mounts the volume.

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
