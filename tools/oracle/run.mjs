// Regenerates every fixture, verifies it, and writes fixtures/manifest.json.
//
//   node run.mjs                       fresh random seed, writes ../../fixtures
//   node run.mjs --seed <64 hex>       reproduce an earlier run exactly
//   node run.mjs --out <dir>           write somewhere else
//   node run.mjs --check               also regenerate into a scratch dir and compare every file
//
// Each generator runs in its own node process: the WASM core's RNG state persists per process, so
// one seed per process is what makes a run reproducible.

import { spawnSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, rmSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { ORACLE_DIR, REPO, readPkgJson } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const argOf = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};
const seed = argOf("--seed") ?? randomBytes(32).toString("hex");
if (!/^[0-9a-f]{64}$/.test(seed)) throw new Error("--seed must be 64 lowercase hex chars");
const out = resolve(argOf("--out") ?? join(REPO, "fixtures"));
const check = args.includes("--check");

const GENERATORS = ["gen-wabinary.mjs", "gen-curve.mjs", "gen-signal.mjs", "gen-noise.mjs"];

function runNode(script, scriptArgs, env) {
  const r = spawnSync(process.execPath, [join(here, script), ...scriptArgs], {
    env: { ...process.env, ...env },
    stdio: "inherit",
  });
  if (r.status !== 0) throw new Error(`${script} exited with ${r.status}`);
}

function generateInto(dir, runSeed) {
  mkdirSync(dir, { recursive: true });
  for (const g of GENERATORS) runNode(g, [runSeed], { FIXTURES_DIR: dir });
}

function listFiles(dir) {
  const acc = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else acc.push(relative(dir, p));
    }
  };
  walk(dir);
  return acc.sort();
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
// Hand-written or derived files, not produced by the generators.
const NOT_GENERATED = new Set(["README.md", "manifest.json"]);
const generatedFiles = (dir) => listFiles(dir).filter((f) => !NOT_GENERATED.has(f));

console.log(`seed ${seed}`);
console.log(`oracle ${ORACLE_DIR}`);
console.log(`out ${out}`);

generateInto(out, seed);
runNode("verify.mjs", [], { FIXTURES_DIR: out });

if (check) {
  const scratch = mkdtempSync(join(tmpdir(), "blood-oracle-repro-"));
  try {
    generateInto(scratch, seed);
    const a = generatedFiles(out);
    const b = generatedFiles(scratch);
    if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error("file lists differ between runs");
    for (const f of a) {
      if (sha256(readFileSync(join(out, f))) !== sha256(readFileSync(join(scratch, f)))) {
        throw new Error(`not reproducible: ${f}`);
      }
    }
    console.log(`reproducible: ${a.length} files identical across two runs with seed ${seed}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const files = generatedFiles(out);
const manifest = {
  format: "blood-oracle/manifest/v1",
  seed,
  seed_note: "Test-only randomness. Every key in these fixtures is fresh from this seed. Do not reuse outside tests.",
  generators: GENERATORS,
  oracle: {
    baileys: readPkgJson("baileys").version,
    "baileys-core": readPkgJson("baileys-core").version,
    libsignal: readPkgJson("libsignal").version,
    protococktail: readPkgJson("protococktail").version,
    node: process.version,
  },
  upstream_sources: {
    baileys: "packages/baileys (TS), packages/core (Rust -> WASM), packages/libsignal",
    whatsapp_rust: "wacore/binary/src/tokens.json (copied to fixtures/wabinary/tokens.json)",
  },
  files: Object.fromEntries(files.map((f) => [f, { sha256: sha256(readFileSync(join(out, f))), bytes: statSync(join(out, f)).size }])),
};
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`manifest: ${files.length} files`);
