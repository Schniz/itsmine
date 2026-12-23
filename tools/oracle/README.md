# Oracle generators

Scripts that produce `fixtures/`. Format and meaning of every file: `fixtures/README.md`.

## Setup (once)

The oracle packages live outside the repo's tracked files:

```sh
mkdir -p .tmp.dontcommit/oracle && cd .tmp.dontcommit/oracle
npm install baileys@7.3.0 baileys-core@0.6.1 libsignal@7.0.1
```

`ORACLE_DIR` overrides the location. The scripts load the packages by absolute path, so there is no `node_modules` next to them.

## Run

```sh
node tools/oracle/run.mjs                 # fresh random seed, writes fixtures/
node tools/oracle/run.mjs --seed <hex64>  # reproduce a run from fixtures/manifest.json
node tools/oracle/run.mjs --check         # also regenerate into a scratch dir and compare
node tools/oracle/verify.mjs              # re-check fixtures/ only
```

Each generator takes one 64-hex seed and runs as its own process (see `run.mjs`).

## Files

| File | Does |
|---|---|
| `lib.mjs` | Loads the oracle packages. Seeded randomness shim for `globalThis.crypto.getRandomValues`. Paths. |
| `gen-wabinary.mjs` | Binary nodes, frames, token tables, zlib frame, 1 MiB BINARY_32 file, error and interop vectors |
| `gen-curve.mjs` | X25519 pairs and agreements (RFC 7748 checked), XEdDSA valid and invalid |
| `gen-signal.mjs` | Signal session transcript (sender Alice, recipient Bob) and sender-key group |
| `gen-noise.mjs` | Noise XX with the TS `makeNoiseHandler` as client and an independent responder |
| `verify.mjs` | Re-checks every fixture against the oracles and independent code. Exit 1 on any failure |
| `run.mjs` | Orchestrates generation, verification, reproducibility check, and `manifest.json` |

## Notes

- The seed comes from `crypto.randomBytes` by default. Each generator seeds once per process, because the WASM core keeps RNG state after its first draw.
- `FIXTURES_DIR` writes somewhere else. `BLOOD_REPO` overrides the repo root.
