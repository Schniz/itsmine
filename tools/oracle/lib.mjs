// Shared plumbing for the fixture generators.
//
// The oracle packages (baileys-core, libsignal, baileys, protococktail) are not
// installed in this directory. They live in ORACLE_DIR (default: the sibling
// .tmp.dontcommit/oracle of the repo root). Everything is loaded by absolute
// file URL so no node_modules is needed next to these scripts.
//
// Randomness: baileys-core (WASM) draws its entropy from
// globalThis.crypto.getRandomValues. We replace that function with a seeded
// HMAC-SHA256 DRBG so a run is reproducible from the seed recorded in
// fixtures/manifest.json. Each generator re-seeds with its own label, so
// generators do not depend on each other's order.

import { createHmac, createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

// The repo root is the first ancestor that has workspace.blood and .tmp.dontcommit. That works
// from tools/oracle/ and from the working copy in .tmp.dontcommit/oracle/scripts/ alike.
const findRepo = (start) => {
  for (let d = start; ; d = dirname(d)) {
    if (existsSync(join(d, "workspace.blood")) && existsSync(join(d, ".tmp.dontcommit"))) return d;
    if (dirname(d) === d) throw new Error(`repo root not found above ${start}`);
  }
};
export const REPO = process.env.BLOOD_REPO ? resolve(process.env.BLOOD_REPO) : findRepo(here);
// FIXTURES_DIR lets run.mjs write a second copy elsewhere for the reproducibility check.
export const FIXTURES = process.env.FIXTURES_DIR ? resolve(process.env.FIXTURES_DIR) : join(REPO, "fixtures");
export const ORACLE_DIR = process.env.ORACLE_DIR
  ? resolve(process.env.ORACLE_DIR)
  : join(REPO, ".tmp.dontcommit", "oracle");

const pkgUrl = (rel) => pathToFileURL(join(ORACLE_DIR, "node_modules", rel)).href;

export const readPkgJson = (name) =>
  JSON.parse(readFileSync(join(ORACLE_DIR, "node_modules", name, "package.json"), "utf8"));

// ---------------------------------------------------------------- DRBG

let drbgKey = null;
let drbgCounter = 0n;
let drbgBuf = Buffer.alloc(0);
let drbgLabel = "";
let installed = false;

/**
 * Seed the process-wide randomness source. Call once, before any oracle call.
 * The WASM core keeps its own RNG state after its first draw, so a second seed in
 * the same process would not reset it. Each generator therefore runs in its own
 * process (see run.mjs). Same seed + label + process start => same bytes.
 */
export function seedRandom(seedHex, label) {
  if (installed) throw new Error("seedRandom must be called once per process");
  drbgKey = createHmac("sha256", Buffer.from(seedHex, "hex")).update(`blood-oracle/v1/${label}`).digest();
  drbgCounter = 0n;
  drbgBuf = Buffer.alloc(0);
  drbgLabel = label;
  if (!installed) {
    installed = true;
    const fill = (view) => {
      const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
      let off = 0;
      while (off < bytes.length) {
        if (drbgBuf.length === 0) {
          const ctr = Buffer.alloc(8);
          ctr.writeBigUInt64BE(drbgCounter++);
          drbgBuf = createHmac("sha256", drbgKey).update(ctr).digest();
        }
        const take = Math.min(drbgBuf.length, bytes.length - off);
        bytes.set(drbgBuf.subarray(0, take), off);
        drbgBuf = drbgBuf.subarray(take);
        off += take;
      }
      return view;
    };
    Object.defineProperty(globalThis.crypto, "getRandomValues", {
      value: fill,
      configurable: true,
      writable: true,
    });
  }
  return drbgLabel;
}

/** Bytes straight from the seeded stream, for generator-side choices. */
export function drbgBytes(n) {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return Buffer.from(out);
}

// ---------------------------------------------------------------- oracle

let oracle = null;

/** Loads every oracle package once. The same instances back all generators. */
export async function loadOracle() {
  if (oracle) return oracle;
  const [core, libsignal, baileys, protococktail] = await Promise.all([
    import(pkgUrl("baileys-core/dist/index.js")),
    import(pkgUrl("libsignal/dist/esm/index.js")),
    import(pkgUrl("baileys/lib/index.js")),
    import(pkgUrl("protococktail/index.js")),
  ]);
  // The TS baileys and the libsignal package must sit on the same WASM instance as
  // our direct core import, otherwise the randomness shim would only cover one of them.
  const libsignalCurve = await import(pkgUrl("libsignal/dist/esm/curve.js"));
  const libsignalSession = await import(pkgUrl("libsignal/dist/esm/session.js"));
  const libsignalGroup = await import(pkgUrl("libsignal/dist/esm/group.js"));
  const libsignalKeys = await import(pkgUrl("libsignal/dist/esm/keys.js"));
  const protoBinary = await import(pkgUrl("protococktail/data/binary.js"));
  oracle = {
    core,
    libsignal,
    libsignalCurve,
    libsignalSession,
    libsignalGroup,
    libsignalKeys,
    baileys,
    proto: protococktail.proto,
    protoBinary,
    protococktail,
  };
  return oracle;
}

// ---------------------------------------------------------------- io

export const hex = (u8) => Buffer.from(u8).toString("hex");
export const unhex = (s) => Buffer.from(s, "hex");

export function writeJson(relPath, value) {
  const abs = join(FIXTURES, relPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, JSON.stringify(value, null, 2) + "\n");
  return abs;
}

export function readJson(relPath) {
  return JSON.parse(readFileSync(join(FIXTURES, relPath), "utf8"));
}

export const sha256Hex = (buf) => createHash("sha256").update(buf).digest("hex");

/** A deterministic 32-byte value derived from the run seed and a label. */
export function labelled(seedHex, label, n = 32) {
  return createHmac("sha256", Buffer.from(seedHex, "hex")).update(`label/${label}`).digest().subarray(0, n);
}
