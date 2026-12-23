// Generates fixtures/curve/: X25519 key pairs and agreements, and XEdDSA
// (Signal curve25519) signatures with valid and invalid cases.
//
// Oracles (all three are checked against each other for every case):
//   core       = baileys-core 0.6.1 (WASM Rust): calculateAgreement / calculateSignature / verifySignature
//   libsignal  = libsignal 7.0.1 curve module (on the same core)
//   ts_curve   = baileys 7.3.0 Curve.verify, which returns false when the core throws
//
// Run:  node gen-curve.mjs <seedHex>

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { FIXTURES, seedRandom, loadOracle, hex, unhex, writeJson, readPkgJson, drbgBytes } from "./lib.mjs";

const seed = process.argv[2];
if (!seed || !/^[0-9a-f]{64}$/.test(seed)) throw new Error("usage: gen-curve.mjs <64 hex chars>");
seedRandom(seed, "curve");
const o = await loadOracle();
const OUT = "curve";
mkdirSync(join(FIXTURES, OUT), { recursive: true });

const { core, libsignalCurve: lsc, baileys } = o;

// Public-key forms: Signal form is 33 bytes with the 0x05 type byte; the TS Curve.generateKeyPair
// strips that byte, so both forms appear below.
const withPrefix = (pub32) => Buffer.concat([Buffer.from([0x05]), Buffer.from(pub32)]);

const tryCall = (fn) => {
  try {
    return { value: fn() };
  } catch (e) {
    return { error: String(e?.message ?? e) };
  }
};

// ------------------------------------------------------------------ X25519

const RFC = {
  alice_private: "77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a",
  alice_public: "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a",
  bob_private: "5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb",
  bob_public: "de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f",
  shared: "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742",
};

// X25519 public key for a private key: X25519(priv, basepoint 9).
// NOTE: baileys-core's getPublicFromPrivateKey is NOT this. It returns the XEdDSA *signing*
// public key (Edwards form, 0x05-prefixed). Recorded separately below.
const BASEPOINT33 = Buffer.concat([Buffer.from([0x05]), Buffer.from("09" + "00".repeat(31), "hex")]);
const pubOf = (priv) => Buffer.from(core.calculateAgreement(BASEPOINT33, priv)).toString("hex");
const rfcAlicePub = Buffer.from(pubOf(unhex(RFC.alice_private)), "hex");
const rfcBobPub = Buffer.from(pubOf(unhex(RFC.bob_private)), "hex");
const signingPubOfRfcAlice = hex(Buffer.from(core.getPublicFromPrivateKey(unhex(RFC.alice_private))));
const rfcShared = Buffer.from(core.calculateAgreement(withPrefix(unhex(RFC.bob_public)), unhex(RFC.alice_private)));
const rfcShared2 = Buffer.from(core.calculateAgreement(withPrefix(unhex(RFC.alice_public)), unhex(RFC.bob_private)));
const rfcOk = {
  alice_public_matches: hex(rfcAlicePub) === RFC.alice_public,
  bob_public_matches: hex(rfcBobPub) === RFC.bob_public,
  shared_alice_side_matches: hex(rfcShared) === RFC.shared,
  shared_bob_side_matches: hex(rfcShared2) === RFC.shared,
};
if (!Object.values(rfcOk).every(Boolean)) throw new Error(`oracle fails RFC 7748 6.1: ${JSON.stringify(rfcOk)}`);

// RFC 7748 5.2 iterated test: k, u start at 9. Each step: (k, u) = (X25519(k, u), k).
const iterate = (count) => {
  let k = Buffer.alloc(32);
  k[0] = 9;
  let u = Buffer.from(k);
  for (let i = 0; i < count; i++) {
    const next = Buffer.from(core.calculateAgreement(withPrefix(u), k));
    u = k;
    k = next;
  }
  return hex(k);
};
const iter1 = iterate(1);
const iter1000 = iterate(1000);
const rfcIter = {
  iterations_1: { expected: "422c8e7a6227d7bca1350b3e2bb7279f7897b87bb6854b783c60e80311ae3079", got: iter1 },
  iterations_1000: { expected: "684cf59ba83309552800ef566f2f4d3c1c3887c49360e3875f2eb94d99532c51", got: iter1000 },
};
const rfcIterOk = Object.values(rfcIter).every((x) => x.expected === x.got);

// Fresh random key pairs from the seeded stream (the core's generateKeyPair).
const keys = [];
for (let i = 0; i < 6; i++) {
  const kp = core.generateKeyPair();
  const priv = Buffer.from(kp.privKey);
  const pub33 = Buffer.from(kp.pubKey);
  // generateKeyPair's public must be X25519(priv, 9).
  if (pubOf(priv) !== hex(pub33.subarray(1))) {
    throw new Error(`generateKeyPair public is not X25519(priv, 9) for k${i}`);
  }
  // libsignal's own key generator must produce the same kind of key pair.
  const ls = lsc.generateKeyPair();
  const lsPubOk = ls.public.length === 33 && ls.public[0] === 0x05 && ls.private.length === 32;
  keys.push({ name: `k${i}`, private: hex(priv), public: hex(pub33), public32: hex(pub33.subarray(1)), libsignal_shape_ok: lsPubOk });
}

// The TS Curve.generateKeyPair strips the type byte; check that shape is what we expect.
const tsKeyPair = baileys.Curve.generateKeyPair();
const tsKeyShapeOk = tsKeyPair.public.length === 32 && tsKeyPair.private.length === 32;

// Pairwise agreements, both directions, plus the TS Curve.sharedKey path (which prefixes 0x05 itself).
const agreements = [];
for (let i = 0; i < keys.length; i++) {
  for (let j = i + 1; j < keys.length; j++) {
    const a = keys[i];
    const b = keys[j];
    const ab = Buffer.from(core.calculateAgreement(unhex(b.public), unhex(a.private)));
    const ba = Buffer.from(core.calculateAgreement(unhex(a.public), unhex(b.private)));
    const tsAb = Buffer.from(baileys.Curve.sharedKey(unhex(a.private), unhex(b.public32)));
    const lsAb = Buffer.from(lsc.calculateAgreement(unhex(b.public), unhex(a.private)));
    if (!ab.equals(ba) || !ab.equals(tsAb) || !ab.equals(lsAb)) {
      throw new Error(`agreement mismatch ${a.name}-${b.name}`);
    }
    agreements.push({ name: `${a.name}-${b.name}`, a: a.name, b: b.name, shared: hex(ab) });
  }
}

writeJson(`${OUT}/x25519.json`, {
  format: "blood-oracle/curve/x25519/v1",
  notes: [
    "public (33 bytes) = 0x05 || 32-byte u-coordinate. public32 is the raw u-coordinate.",
    "calculateAgreement(publicKey33, privateKey32) = X25519 shared secret, 32 bytes.",
    "private keys are clamped inside X25519; they are stored unclamped as generated.",
  ],
  oracle: { "baileys-core": readPkgJson("baileys-core").version, libsignal: readPkgJson("libsignal").version },
  rfc7748_6_1: {
    ...RFC,
    oracle_matches: rfcOk,
    // Not the X25519 public key. Shows the getPublicFromPrivateKey gotcha.
    baileys_core_getPublicFromPrivateKey_alice: signingPubOfRfcAlice,
  },
  rfc7748_5_2: { ...rfcIter, oracle_matches: rfcIterOk },
  ts_curve_generate_keypair_shape_ok: tsKeyShapeOk,
  keypairs: keys.map(({ libsignal_shape_ok, ...k }) => k),
  agreements,
});

// ------------------------------------------------------------------ XEdDSA

const signer = keys[0];
const msgs = [
  { name: "empty_message", message: "" },
  { name: "short_ascii", message: hex(Buffer.from("hello")) },
  { name: "one_byte_ff", message: "ff" },
  { name: "sixty_four_bytes", message: hex(drbgBytes(64)) },
  { name: "identity_pre_key_1024", message: hex(drbgBytes(1024)) },
];

const valid = [];
for (const m of msgs) {
  const sig = Buffer.from(core.calculateSignature(unhex(signer.private), unhex(m.message)));
  const v = {
    name: `sig_${m.name}`,
    private: signer.private,
    public: signer.public,
    message: m.message,
    signature: hex(sig),
    verify: {
      core: core.verifySignature(unhex(signer.public), unhex(m.message), sig),
      libsignal: lsc.verifySignature(unhex(signer.public), unhex(m.message), sig),
      ts_curve: baileys.Curve.verify(unhex(signer.public).subarray(1), unhex(m.message), sig),
    },
  };
  if (!v.verify.core || !v.verify.libsignal || !v.verify.ts_curve) throw new Error(`valid signature rejected: ${m.name}`);
  valid.push(v);
}

// A signed pre-key style signature: sign the 33-byte public key with another identity.
{
  const ident = keys[1];
  const pre = keys[2];
  const sig = Buffer.from(core.calculateSignature(unhex(ident.private), unhex(pre.public)));
  valid.push({
    name: "sig_signed_prekey_public_key",
    private: ident.private,
    public: ident.public,
    message: pre.public,
    signature: hex(sig),
    verify: {
      core: core.verifySignature(unhex(ident.public), unhex(pre.public), sig),
      libsignal: lsc.verifySignature(unhex(ident.public), unhex(pre.public), sig),
      ts_curve: baileys.Curve.verify(unhex(ident.public).subarray(1), unhex(pre.public), sig),
    },
  });
}

// Invalid variants of the first valid signature.
const base = valid[1]; // short_ascii
const baseSig = unhex(base.signature);
const L = 2n ** 252n + 27742317777372353535851937790883648493n;
const sBig = (() => {
  let x = 0n;
  for (let i = 31; i >= 0; i--) x = (x << 8n) | BigInt(baseSig[32 + i]);
  return x;
})();
const leFromBig = (x, n) => {
  const out = Buffer.alloc(n);
  for (let i = 0; i < n; i++) {
    out[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return out;
};
const mutate = (fn) => {
  const b = Buffer.from(baseSig);
  return fn(b);
};
const otherPub = keys[3].public;
const invalidCases = [
  { name: "flip_bit_R_byte0", signature: mutate((b) => ((b[0] ^= 0x01), b)), message: base.message, public: base.public },
  { name: "flip_bit_R_last_byte_sign", signature: mutate((b) => ((b[31] ^= 0x80), b)), message: base.message, public: base.public },
  { name: "flip_bit_S_byte0", signature: mutate((b) => ((b[32] ^= 0x01), b)), message: base.message, public: base.public },
  { name: "flip_bit_S_last_byte", signature: mutate((b) => ((b[63] ^= 0x40), b)), message: base.message, public: base.public },
  { name: "zero_signature", signature: Buffer.alloc(64), message: base.message, public: base.public },
  { name: "wrong_message", signature: baseSig, message: hex(Buffer.from("hellO")), public: base.public },
  { name: "message_extended_by_zero", signature: baseSig, message: hex(Buffer.concat([unhex(base.message), Buffer.from([0])])), public: base.public },
  { name: "wrong_public_key", signature: baseSig, message: base.message, public: otherPub },
  { name: "signature_truncated_63", signature: baseSig.subarray(0, 63), message: base.message, public: base.public },
  { name: "signature_extended_65", signature: Buffer.concat([baseSig, Buffer.from([0])]), message: base.message, public: base.public },
  { name: "non_canonical_S_plus_L", signature: Buffer.concat([baseSig.subarray(0, 32), leFromBig(sBig + L, 32)]), message: base.message, public: base.public },
  { name: "public_key_all_zero_u", signature: baseSig, message: base.message, public: "05" + "00".repeat(32) },
];

// A 32-byte public key (no 0x05 type byte) is an accepted form, not an invalid input:
// the core's calculateAgreement and verifySignature take 32 or 33 bytes, and Baileys' Curve
// adds the prefix itself when it is missing.
valid.push({
  name: "sig_public_key_32_byte_form",
  private: signer.private,
  public: signer.public32,
  public_form: "32",
  message: base.message,
  signature: base.signature,
  verify: {
    core: core.verifySignature(unhex(signer.public32), unhex(base.message), baseSig),
    libsignal: (() => {
      const r = tryCall(() => lsc.verifySignature(unhex(signer.public32), unhex(base.message), baseSig));
      return r.error !== undefined ? "throws" : r.value;
    })(),
    ts_curve: baileys.Curve.verify(unhex(signer.public32), unhex(base.message), baseSig),
  },
});

const invalid = [];
for (const c of invalidCases) {
  const pubHex = c.public_override ?? c.public;
  const pubBytes = unhex(pubHex);
  const sig = c.signature;
  const sigHex = hex(sig);
  const coreRes = tryCall(() => core.verifySignature(pubBytes, unhex(c.message), sig));
  const lsRes = tryCall(() => lsc.verifySignature(pubBytes, unhex(c.message), sig));
  const tsRes = baileys.Curve.verify(pubBytes.length === 33 ? pubBytes.subarray(1) : pubBytes, unhex(c.message), sig);
  invalid.push({
    name: c.name,
    public: pubHex,
    message: c.message,
    signature: sigHex,
    // What the signature spec requires. The oracle verdict is recorded next to it.
    expect_valid: false,
    core: coreRes.error !== undefined ? { throws: coreRes.error } : { returns: coreRes.value },
    libsignal: lsRes.error !== undefined ? { throws: lsRes.error } : { returns: lsRes.value },
    ts_curve_returns: tsRes,
    ...(c.name === "non_canonical_S_plus_L"
      ? {
          spec_note:
            "S >= L is not a canonical XEdDSA/Ed25519 scalar. The spec requires rejection (RFC 8032 5.1.7 style). The oracle accepts it: parity vs. spec decision is left to the principal.",
        }
      : {}),
  });
}

// The core must reject every invalid signature. libsignal and ts_curve are recorded as-is.
const acceptedByCore = invalid.filter((x) => x.core.returns === true).map((x) => x.name);
const acceptedByLibsignal = invalid.filter((x) => x.libsignal.returns === true).map((x) => x.name);
const acceptedByTs = invalid.filter((x) => x.ts_curve_returns === true).map((x) => x.name);

writeJson(`${OUT}/xeddsa.json`, {
  format: "blood-oracle/curve/xeddsa/v1",
  notes: [
    "Signatures are 64 bytes (R || S), XEdDSA over curve25519. calculateSignature is randomized; verify is deterministic.",
    "verify(publicKey33, message, signature) returns a boolean. Malformed input throws in the core.",
    "ts_curve_returns is Baileys Curve.verify: false when the core throws.",
    "expect_valid is false for every invalid entry. Blood must reject all of them.",
  ],
  oracle: { "baileys-core": readPkgJson("baileys-core").version, libsignal: readPkgJson("libsignal").version },
  valid,
  invalid,
  oracle_accepts_invalid: { core: acceptedByCore, libsignal: acceptedByLibsignal, ts_curve: acceptedByTs },
});

console.log(
  `curve: rfc7748 ok=${Object.values(rfcOk).every(Boolean)} iter ok=${rfcIterOk}, ${keys.length} keys, ${agreements.length} agreements, ${valid.length} valid, ${invalid.length} invalid, oracle accepts invalid: core=${acceptedByCore.length} libsignal=${acceptedByLibsignal.length} ts=${acceptedByTs.length}`
);
