# itsmine

Archives your own chat data into SQLite and serves it over MCP. Written in Blood.

## Run

```sh
export ITSMINE_MCP_TOKEN="$(openssl rand -hex 16)"   # at least 32 bytes
cp itsmine.example.toml itsmine.toml
blood build app -o build/itsmine
./build/itsmine --config itsmine.toml
```

`--config` defaults to `./itsmine.toml`. `-h` or `--help` prints usage.

At start-up it creates each connector's directories, creates and migrates each archive, then serves.
Stop it with Ctrl-C (SIGINT) or SIGTERM. It stops the MCP server and every connector, then exits 0.
A fatal error (bad config, a fatal start-up error, or the MCP server failing) prints `itsmine: ...` on stderr and exits 1.
A bad command line exits 2.

## Docker

The image runs itsmine as uid 10001 on distroless `cc` (glibc, CA certificates, the binary, no shell). Config and data live in `/data`.

```sh
export ITSMINE_MCP_TOKEN="$(openssl rand -hex 16)"   # at least 32 bytes
docker compose up -d --build
docker compose logs -f itsmine                        # the pairing QR prints here
```

`compose.yaml`:

- publishes the endpoint on `127.0.0.1:8765` only;
- mounts `docker/itsmine.docker.toml` read-only at `/data/itsmine.toml`. Relative paths in it resolve against `/data`, so `personal.db` is `/data/personal.db`;
- keeps the archive, WhatsApp session and media in the named volume `itsmine-data`;
- reads `ITSMINE_MCP_TOKEN` from your shell and fails fast when it is unset;
- runs read-only, with all capabilities dropped and `no-new-privileges`.

The token is in the container's environment, so `docker inspect` shows it to anyone who can use Docker on that host. The image holds no token and no config.

**Pairing.** On first start, itsmine prints a QR code to stdout. It shows in `docker compose logs` and `docker logs`. Scan the last block in WhatsApp, under Linked devices. The code refreshes while it waits for a scan, so older blocks have expired.

**Stop.** `docker compose stop` sends SIGTERM. itsmine is PID 1, handles the signal, and exits 0. No `init:` is needed.

**Data.** The volume is owned by uid 10001, the image's user. To keep data in a host directory instead, mount it at `/data` and make it writable by uid 10001. On Linux, that means `sudo chown -R 10001:10001 ./data`. Mount the config at `/data/itsmine.toml` as well. On macOS (OrbStack), a plain host directory worked as is.

Without compose:

```sh
docker build -t itsmine:0.0.20 .
docker run -d --name itsmine \
  -e ITSMINE_MCP_TOKEN \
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

See `itsmine.example.toml`. Every key is checked: an unknown key is an error, and every error names the key at fault.

| Key | Where | Required | Rule |
|---|---|---|---|
| `listen` | `[mcp]` | no (`127.0.0.1:8765`) | IPv4 address and port 1–65535 |
| `token_env` | `[mcp]` | one of the two | name of an environment variable holding the token |
| `token` | `[mcp]` | one of the two | literal token; never printed |
| `allowed_origins` | `[mcp]` | no (`[]`) | `http://` or `https://` origins, no path, no duplicates |
| `name` | `[[whatsapp]]` | yes | `a-z`, `0-9`, `_`, `-`; unique across connectors |
| `database` | `[[whatsapp]]` | yes | archive file |
| `session` | `[[whatsapp]]` | no | defaults to `database` with `.session.db` for `.db` |
| `media_dir` | `[[whatsapp]]` | no | defaults to `database` with `.media` for `.db` |

Rules across connectors:

- Names are unique.
- Database, session and media paths are unique. A session may not equal its own database.
- A media directory may not equal any database or session path.
- Media directories may not nest: none may sit inside another.

Relative paths resolve against the config file's directory. Paths are normalized before the checks.

The token must be at least 32 bytes. Errors never print it.

## MCP endpoint

`POST /mcp`, JSON-RPC 2.0, MCP protocol version `2025-06-18`, Streamable HTTP without SSE.

Every request needs `Authorization: Bearer <token>` and `Content-Type: application/json`.

Tools: `list_sources`, `list_chats`, `list_contacts`, `search_messages`. Message text and names are third-party data.

```sh
curl -sS http://127.0.0.1:8765/mcp \
  -H "Authorization: Bearer $ITSMINE_MCP_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## Limits

- WhatsApp is receive-only and has not been verified against a paired account yet. It prints a QR code on stdout when it needs pairing. Contacts and labels sync is not implemented.
- No pairing step yet. The QR code is not printed.
- Path checks compare normalized strings. Symlinks and case-insensitive file systems are not resolved, so two spellings of one file can pass.
