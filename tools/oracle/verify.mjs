// Re-checks every fixture against the oracle packages and against independent code where that is
// possible. Prints a summary and exits non-zero on any failure.
//
// Run:  node verify.mjs            (reads FIXTURES_DIR, default ../../fixtures)

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { createHash, createHmac, createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman } from "node:crypto";
import { FIXTURES, seedRandom, loadOracle, hex, unhex } from "./lib.mjs";

// Nothing here draws randomness, but seed anyway so the core is never unseeded.
seedRandom("00".repeat(32), "verify");
const o = await loadOracle();
const { core, baileys, libsignal: L, proto } = o;

const load = (p) => JSON.parse(readFileSync(join(FIXTURES, p), "utf8"));
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

const checks = [];
let failures = 0;
const check = (group, name, ok, detail = "") => {
  checks.push({ group, name, ok });
  if (!ok) {
    failures++;
    console.error(`FAIL [${group}] ${name} ${detail}`);
  }
};
// A recorded oracle divergence is a passing check that is reported separately.
const known = (group, name) => checks.push({ group, name, ok: true, known: true });

// Canonical node shape shared by every fixture (see README).
const canonFromTs = (n) => {
  const out = { tag: n.tag, attrs: {} };
  for (const [k, v] of Object.entries(n.attrs ?? {})) out.attrs[k] = String(v);
  const c = n.content;
  if (c === undefined || c === null) return out;
  if (Array.isArray(c)) out.content = c.map(canonFromTs);
  else if (typeof c === "string") out.content = { string: c };
  else out.content = { bytes: hex(c) };
  return out;
};
const toEncodeNode = (n) => {
  const out = { tag: n.tag, attrs: n.attrs };
  const c = n.content;
  if (c === undefined) return out;
  if (Array.isArray(c)) out.content = c.map(toEncodeNode);
  else if ("bytes" in c) out.content = unhex(c.bytes);
  else out.content = c.string;
  return out;
};

// ================================================================== wabinary

{
  const G = "wabinary";
  const cases = load("wabinary/cases.json");
  const div = load("wabinary/divergence-summary.json");

  for (const c of cases.cases) {
    if (c.group === "errors") {
      const frame = unhex(c.frame);
      const tsRejects = await baileys.decodeBinaryNode(Buffer.from(frame)).then(() => false, () => true);
      check(G, `${c.name}: ts rejects`, tsRejects === (c.expect === "error"));
      let wasmRejects = false;
      try {
        core.decodeNode(frame);
      } catch {
        wasmRejects = true;
      }
      check(G, `${c.name}: wasm rejects`, wasmRejects === (c.expect === "error"));
      continue;
    }

    if (c.decode_only) {
      const frame = unhex(c.frame);
      const tsDec = await baileys.decodeBinaryNode(Buffer.from(frame)).then(canonFromTs, (e) => ({ error: String(e?.message ?? e) }));
      check(G, `${c.name}: ts decode equals recorded`, eq(tsDec, c.decoded), JSON.stringify(tsDec).slice(0, 160));
      let wasmDec;
      try {
        wasmDec = canonFromTs(core.decodeNode(frame));
      } catch (e) {
        wasmDec = { error: String(e?.message ?? e) };
      }
      check(G, `${c.name}: wasm decode equals recorded`, eq(wasmDec, c.wasm_decoded), JSON.stringify(wasmDec).slice(0, 160));
      if (!c.wasm_matches_ts) known(G, `${c.name}: wasm decoder differs from ts`);
      continue;
    }

    if (c.frame_file) {
      const frame = unhex(readFileSync(join(FIXTURES, "wabinary", c.frame_file), "utf8").trim());
      check(G, `${c.name}: sha256 of frame file`, sha256(frame) === c.frame_sha256);
      check(G, `${c.name}: frame length`, frame.length === c.frame_length);
      const content = Uint8Array.from({ length: c.node.content.length }, (_, i) => (i * 17 + (i >> 8)) & 0xff);
      const rebuilt = Buffer.from(baileys.encodeBinaryNode({ tag: "big", attrs: {}, content }));
      check(G, `${c.name}: ts encode of the pattern equals the file`, rebuilt.equals(frame));
      const dec = await baileys.decodeBinaryNode(frame);
      check(G, `${c.name}: ts decode returns the pattern`, Buffer.from(dec.content).equals(Buffer.from(content)));
      check(G, `${c.name}: wasm encode equals the file`, Buffer.from(core.encodeNode({ tag: "big", attrs: {}, content })).equals(frame) === c.wasm_encoder_matches);
      continue;
    }

    const frame = unhex(c.frame);
    if (c.plain_frame !== undefined) {
      const plain = unhex(c.plain_frame);
      check(G, `${c.name}: ts encode equals plain_frame`, Buffer.from(baileys.encodeBinaryNode(toEncodeNode(c.node))).equals(plain));
      check(G, `${c.name}: zlib body inflates to the plain body`, inflateSync(frame.subarray(1)).equals(plain.subarray(1)));
      check(G, `${c.name}: flag byte is 0x02`, frame[0] === 0x02);
    } else {
      const tsEnc = Buffer.from(baileys.encodeBinaryNode(toEncodeNode(c.node)));
      check(G, `${c.name}: ts encode equals frame`, tsEnc.equals(frame), `${hex(tsEnc)} vs ${c.frame}`);
    }

    const wasmEnc = Buffer.from(core.encodeNode(toEncodeNode(c.node)));
    if (c.wasm_encoded_frame !== undefined) {
      check(G, `${c.name}: wasm encode equals recorded divergent bytes`, wasmEnc.equals(unhex(c.wasm_encoded_frame)));
      check(G, `${c.name}: recorded encode divergence is real`, !unhex(c.wasm_encoded_frame).equals(frame));
      known(G, `${c.name}: wasm encoder differs from ts`);
    } else if (c.plain_frame === undefined) {
      check(G, `${c.name}: wasm encode equals frame`, wasmEnc.equals(frame));
    }

    const tsDec = canonFromTs(await baileys.decodeBinaryNode(Buffer.from(frame)));
    check(G, `${c.name}: ts decode equals recorded`, eq(tsDec, c.decoded), JSON.stringify(tsDec).slice(0, 160));
    let wasmDec;
    try {
      wasmDec = canonFromTs(core.decodeNode(frame));
    } catch (e) {
      wasmDec = { error: String(e?.message ?? e) };
    }
    if (c.wasm_decoded !== undefined) {
      check(G, `${c.name}: wasm decode equals recorded divergent value`, eq(wasmDec, c.wasm_decoded) || (c.wasm_decoded.error !== undefined && wasmDec.error !== undefined), JSON.stringify(wasmDec).slice(0, 160));
      check(G, `${c.name}: recorded decode divergence is real`, !eq(c.wasm_decoded, c.decoded));
      known(G, `${c.name}: wasm decoder differs from ts`);
    } else {
      check(G, `${c.name}: wasm decode equals recorded`, eq(wasmDec, c.decoded), JSON.stringify(wasmDec).slice(0, 160));
    }
  }
  check(G, "token tables: wacore and protococktail identical", div.token_tables_identical === true);
  const tokens = load("wabinary/tokens.json");
  check(G, "tokens.json: 236 single, 4x256 double", tokens.single_byte.length === 236 && tokens.double_byte.length === 4 && tokens.double_byte.every((d) => d.length === 256));
}

// ================================================================== curve

{
  const G = "curve";
  const x = load("curve/x25519.json");
  const basepoint = Buffer.concat([Buffer.from([5]), Buffer.from("09" + "00".repeat(31), "hex")]);
  const pubOf = (priv) => hex(core.calculateAgreement(basepoint, unhex(priv)));

  check(G, "rfc7748 6.1: alice public", pubOf(x.rfc7748_6_1.alice_private) === x.rfc7748_6_1.alice_public);
  check(G, "rfc7748 6.1: bob public", pubOf(x.rfc7748_6_1.bob_private) === x.rfc7748_6_1.bob_public);
  check(G, "rfc7748 6.1: shared (alice side)", hex(core.calculateAgreement(Buffer.concat([Buffer.from([5]), unhex(x.rfc7748_6_1.bob_public)]), unhex(x.rfc7748_6_1.alice_private))) === x.rfc7748_6_1.shared);
  check(G, "rfc7748 6.1: shared (bob side)", hex(core.calculateAgreement(Buffer.concat([Buffer.from([5]), unhex(x.rfc7748_6_1.alice_public)]), unhex(x.rfc7748_6_1.bob_private))) === x.rfc7748_6_1.shared);
  check(G, "rfc7748 5.2: 1 iteration", x.rfc7748_5_2.iterations_1.got === x.rfc7748_5_2.iterations_1.expected);
  check(G, "rfc7748 5.2: 1000 iterations", x.rfc7748_5_2.iterations_1000.got === x.rfc7748_5_2.iterations_1000.expected);

  const byName = Object.fromEntries(x.keypairs.map((k) => [k.name, k]));
  for (const k of x.keypairs) {
    check(G, `${k.name}: public32 = X25519(priv, 9)`, pubOf(k.private) === k.public32);
    check(G, `${k.name}: public is 0x05 || public32`, k.public === "05" + k.public32);
  }
  for (const a of x.agreements) {
    const ka = byName[a.a];
    const kb = byName[a.b];
    const ab = hex(core.calculateAgreement(unhex(kb.public), unhex(ka.private)));
    const ba = hex(core.calculateAgreement(unhex(ka.public), unhex(kb.private)));
    check(G, `agreement ${a.name}: both directions equal recorded`, ab === a.shared && ba === a.shared);
  }

  const s = load("curve/xeddsa.json");
  for (const v of s.valid) {
    check(G, `valid ${v.name}: verifies`, core.verifySignature(unhex(v.public), unhex(v.message), unhex(v.signature)) === true);
  }
  for (const i of s.invalid) {
    const got = (() => {
      try {
        return { returns: core.verifySignature(unhex(i.public), unhex(i.message), unhex(i.signature)) };
      } catch (e) {
        return { throws: String(e?.message ?? e) };
      }
    })();
    check(G, `invalid ${i.name}: oracle verdict as recorded`, eq(got, i.core), JSON.stringify(got));
    if (i.core.returns === true) known(G, `invalid ${i.name}: oracle accepts, spec expects reject`);
  }
  // A signature that verifies under the wrong key must fail.
  const v0 = s.valid[0];
  const other = x.keypairs.find((k) => k.public !== v0.public);
  check(G, "wrong key rejects a valid signature", core.verifySignature(unhex(other.public), unhex(v0.message), unhex(v0.signature)) === false);
}

// ================================================================== signal

{
  const G = "signal";
  const keys = load("signal/keys.json");
  const sess = load("signal/sessions.json");
  const grp = load("signal/group.json");
  const bob = keys.bob;
  const basepoint = Buffer.concat([Buffer.from([5]), Buffer.from("09" + "00".repeat(31), "hex")]);
  const pubOf = (priv) => Buffer.concat([Buffer.from([5]), Buffer.from(core.calculateAgreement(basepoint, unhex(priv)))]);

  check(G, "bob identity pair", hex(pubOf(bob.identity.private)) === bob.identity.public);
  check(G, "bob signed prekey pair", hex(pubOf(bob.signed_prekey.private)) === bob.signed_prekey.public);
  check(G, "bob prekey 100 pair", hex(pubOf(bob.one_time_prekeys[0].private)) === bob.one_time_prekeys[0].public);
  check(G, "bob prekey 101 pair", hex(pubOf(bob.one_time_prekeys[1].private)) === bob.one_time_prekeys[1].public);
  check(G, "signed prekey signature verifies under bob identity", core.verifySignature(unhex(bob.identity.public), unhex(bob.signed_prekey.public), unhex(bob.signed_prekey.signature)) === true);
  check(G, "bundle identity key = bob identity", keys.bundle_sent_to_alice.identity_key === bob.identity.public);

  // Rebuild Bob's store from the fixture private keys only. Replay the Alice->Bob decrypts before
  // Bob's first encrypt. Those depend only on Bob's static keys, so they prove the keys are right.
  {
    const preKeys = new Map(bob.one_time_prekeys.map((p) => [p.id, { public: unhex(p.public), private: unhex(p.private) }]));
    const spk = { keyPair: { public: unhex(bob.signed_prekey.public), private: unhex(bob.signed_prekey.private) }, signature: unhex(bob.signed_prekey.signature) };
    const sessions = new Map();
    const store = {
      getLocalIdentity: () => ({ identityKeyPair: { public: unhex(bob.identity.public), private: unhex(bob.identity.private) }, registrationId: bob.registration_id }),
      loadSession: (a) => sessions.get(a) ?? null,
      loadIdentity: () => null,
      loadPreKey: (id) => preKeys.get(id) ?? null,
      loadSignedPreKey: (id) => (id === 1 ? spk : null),
      commit(w) {
        for (const [a, v] of Object.entries(w.sessions ?? {})) (v === null ? sessions.delete(a) : sessions.set(a, v));
        for (const id of Object.keys(w.preKeys ?? {})) preKeys.delete(Number(id));
      },
    };
    const alice = L.createAddress(keys.alice.address.name, keys.alice.address.device_id);
    const firstBobEncrypt = sess.events.findIndex((e) => e.actor === "bob" && e.op === "encrypt");
    let replayed = 0;
    for (const e of sess.events.slice(0, firstBobEncrypt)) {
      if (e.op !== "decrypt" || e.actor !== "bob") continue;
      const r = await L.decrypt(store, alice, { type: e.type, ciphertext: unhex(e.ciphertext) }).then(
        (pt) => ({ plaintext: hex(pt) }),
        (err) => ({ error: err.code })
      );
      check(G, `replay bob decrypt seq ${e.seq}`, eq(r, e.error ? { error: e.error } : { plaintext: e.plaintext }), JSON.stringify(r));
      replayed++;
    }
    check(G, "replayed bob decrypts before his first encrypt", replayed === 4, `replayed ${replayed}`);
  }

  // Wire format: read the protobuf fields with an independent reader.
  const pb = (buf) => {
    const out = [];
    let i = 0;
    const varint = () => {
      let v = 0n;
      let shift = 0n;
      for (;;) {
        const b = buf[i++];
        v |= BigInt(b & 0x7f) << shift;
        if (!(b & 0x80)) return Number(v);
        shift += 7n;
      }
    };
    while (i < buf.length) {
      const key = varint();
      const field = key >> 3;
      const wire = key & 7;
      if (wire === 0) out.push([field, varint()]);
      else if (wire === 2) {
        const len = varint();
        out.push([field, buf.subarray(i, i + len)]);
        i += len;
      } else throw new Error(`unsupported wire type ${wire}`);
    }
    return out;
  };
  const field = (fields, n) => fields.find(([k]) => k === n)?.[1];

  for (const e of sess.events.filter((x) => x.op === "encrypt")) {
    const ct = unhex(e.ciphertext);
    check(G, `seq ${e.seq}: version byte 0x33`, ct[0] === 0x33);
    const f = pb(ct.subarray(1, ct.length - (e.type === "msg" ? 8 : 0)));
    if (e.type === "pkmsg") {
      check(G, `seq ${e.seq}: pkmsg preKeyId=100, signedPreKeyId=1`, field(f, 1) === 100 && field(f, 6) === 1);
      check(G, `seq ${e.seq}: pkmsg baseKey and identityKey are 33 bytes`, field(f, 2)?.length === 33 && hex(field(f, 3)) === keys.alice.identity.public);
      check(G, `seq ${e.seq}: pkmsg registrationId = alice`, field(f, 5) === keys.alice.registration_id);
      const inner = field(f, 4);
      check(G, `seq ${e.seq}: pkmsg inner WhisperMessage starts with 0x33 and has 8-byte MAC`, inner?.[0] === 0x33 && inner.length > 9);
    } else {
      check(G, `seq ${e.seq}: msg ratchetKey is 33 bytes, counter and previousCounter present`, field(f, 1)?.length === 33 && field(f, 2) !== undefined && field(f, 3) !== undefined);
      check(G, `seq ${e.seq}: msg has an 8-byte MAC trailer`, ct.length > 9);
    }
  }
  check(G, "prekey 100 consumed, 101 present", sess.prekey_check["100_consumed"] === true && sess.prekey_check["101_present"] === true);
  for (const e of sess.events.filter((x) => x.op === "decrypt")) {
    check(G, `seq ${e.seq}: decrypt has exactly one of plaintext or error`, (e.plaintext !== undefined) !== (e.error !== undefined));
  }
  for (const e of sess.events.filter((x) => x.op === "encrypt" && x.actor === "bob")) {
    check(G, `seq ${e.seq}: bob encrypt has state_before and state_after`, !!e.state_before && !!e.state_after);
    const f = pb(unhex(e.ciphertext).subarray(1, unhex(e.ciphertext).length - 8));
    check(G, `seq ${e.seq}: header ratchet key = state_after.ratchet_public`, hex(field(f, 1)) === e.state_after.ratchet_public);
  }
  // Ratchet state continuity: Bob's state after one of his events is the state before the next one.
  // Only Bob changes Bob's state, so consecutive Bob events must chain exactly.
  {
    const bobEvents = sess.events.filter((x) => (x.actor === "bob" && (x.op === "encrypt" || x.op === "decrypt")) && (x.state_after !== undefined || x.state_before !== undefined));
    let pairs = 0;
    for (let i = 0; i + 1 < bobEvents.length; i++) {
      const cur = bobEvents[i];
      const nxt = bobEvents[i + 1];
      if (cur.state_after === null || nxt.state_before === null || cur.state_after === undefined || nxt.state_before === undefined) continue;
      if (cur.op === "decrypt" && cur.error) continue; // failed decrypts must not change state
      pairs++;
      check(G, `bob state continuity: seq ${cur.seq} -> seq ${nxt.seq}`, eq(cur.state_after, nxt.state_before));
    }
    check(G, "bob state continuity covers many pairs", pairs >= 10, `pairs ${pairs}`);
    // Failed decrypts leave Bob's state exactly as it was.
    for (const e of sess.events.filter((x) => x.op === "decrypt" && x.actor === "bob" && x.error)) {
      check(G, `seq ${e.seq}: failed bob decrypt leaves state unchanged`, eq(e.state_before, e.state_after));
    }
  }
  const errors = sess.events.filter((e) => e.error);
  check(G, "error events are present (replay, tamper)", errors.length >= 2, `got ${errors.length}`);

  // Group.
  const skdmA = unhex(grp.events.find((e) => e.op === "alice_creates_distribution").skdm);
  check(G, "skdm: version byte 0x33", skdmA[0] === 0x33);
  const skdmAf = pb(skdmA.subarray(1));
  check(G, "skdm: id, iteration, chainKey(32), signingKey(33)", field(skdmAf, 1) !== undefined && field(skdmAf, 2) !== undefined && field(skdmAf, 3)?.length === 32 && field(skdmAf, 4)?.length === 33);
  const signingA = field(skdmAf, 4);
  const skdmAid = field(skdmAf, 1);
  for (const e of grp.events.filter((x) => x.op === "alice_encrypts")) {
    const ct = unhex(e.ciphertext);
    check(G, `skmsg seq ${e.seq}: version byte 0x33`, ct[0] === 0x33);
    const body = pb(ct.subarray(1, ct.length - 64));
    check(G, `skmsg seq ${e.seq}: senderKeyId = skdm id, iteration present, ciphertext is whole AES blocks`, field(body, 1) === skdmAid && field(body, 2) !== undefined && field(body, 3)?.length % 16 === 0);
    check(G, `skmsg seq ${e.seq}: XEdDSA trailer verifies under alice signing key`, core.verifySignature(signingA, ct.subarray(0, ct.length - 64), ct.subarray(ct.length - 64)) === true);
  }
  const skdmB = unhex(grp.events.find((e) => e.op === "bob_creates_distribution").skdm);
  const signingB = field(pb(skdmB.subarray(1)), 4);
  for (const e of grp.events.filter((x) => x.op === "bob_encrypts")) {
    const ct = unhex(e.ciphertext);
    check(G, `bob skmsg seq ${e.seq}: XEdDSA trailer verifies under bob signing key`, core.verifySignature(signingB, ct.subarray(0, ct.length - 64), ct.subarray(ct.length - 64)) === true);
  }
  for (const e of grp.events.filter((x) => x.op === "bob_decrypts")) {
    const src = grp.events.find((x) => x.seq === e.from_seq);
    check(G, `group: bob decrypts seq ${e.seq} to alice's plaintext`, e.plaintext === src.plaintext);
  }
  for (const e of grp.events.filter((x) => x.op === "alice_decrypts")) {
    const src = grp.events.find((x) => x.seq === e.from_seq);
    check(G, `group: alice decrypts seq ${e.seq} to bob's plaintext`, e.plaintext === src.plaintext);
  }
  check(G, "group: replay gives DUPLICATE_MESSAGE", grp.events.find((e) => e.op === "bob_decrypts_replay")?.error === "DUPLICATE_MESSAGE");
  check(G, "group: unknown sender gives NO_SESSION", grp.events.find((e) => e.op === "bob_decrypts_unknown_sender")?.error === "NO_SESSION");
}

// ================================================================== noise

await (async () => {
  const G = "noise";
  const n = load("noise/handshake.json");
  const k = n.keys;
  const root = n.test_certificate_authority.root;
  const prologue = unhex(n.prologue);

  baileys.verifyNoiseCertificateChain(unhex(n.cert_chain), unhex(k.server_static.public), { publicKey: unhex(root.public), serial: root.serial });
  check(G, "cert chain verifies against the test root", true);

  // Replay the whole client side with the TS handler, from the fixture keys. Every byte must match.
  const silent = { level: "silent", child() { return this; }, trace() {}, debug() {}, info() {}, warn() {}, error() {} };
  const handler = baileys.makeNoiseHandler({
    keyPair: { private: unhex(k.client_ephemeral.private), public: unhex(k.client_ephemeral.public) },
    NOISE_HEADER: prologue,
    logger: silent,
    certificateRoot: { publicKey: unhex(root.public), serial: root.serial },
  });
  const chMsg = proto.HandshakeMessage.encode({ clientHello: { ephemeral: unhex(k.client_ephemeral.public) } }).finish();
  check(G, "client hello frame replays", hex(handler.encodeFrame(chMsg)) === n.wire.client_hello_frame);

  const shFrame = unhex(n.wire.server_hello_frame);
  const got = [];
  await handler.decodeFrame(shFrame, (raw) => got.push(raw));
  check(G, "server hello frame unwraps to the recorded handshake message", got.length === 1 && hex(got[0]) === n.wire.server_hello_handshake_message);
  const keyEnc = handler.processHandshake(proto.HandshakeMessage.decode(shFrame.subarray(3)), { private: unhex(k.client_static.private), public: unhex(k.client_static.public) });
  check(G, "client static (encrypted) replays", hex(keyEnc) === n.wire.client_static_encrypted);
  const payloadEnc = handler.encrypt(unhex(n.wire.client_payload_plaintext));
  check(G, "client payload (encrypted) replays", hex(payloadEnc) === n.wire.client_payload_encrypted);
  const cfMsg = proto.HandshakeMessage.encode({ clientFinish: { static: keyEnc, payload: payloadEnc } }).finish();
  check(G, "client finish frame replays", hex(handler.encodeFrame(cfMsg)) === n.wire.client_finish_frame);
  handler.finishInit();

  // Server -> client frames: decoded by the TS handler to the recorded nodes.
  const decoded = [];
  for (const f of n.transport.server_to_client.frames) {
    await handler.decodeFrame(unhex(f.frame), (node) => decoded.push(canonFromTs(node)));
  }
  check(G, "server->client: decoded nodes equal recorded", eq(decoded, n.transport.server_to_client.frames.map((f) => f.node)), JSON.stringify(decoded).slice(0, 200));

  // Client -> server frames: encoded by the TS handler, byte for byte.
  for (const f of n.transport.client_to_server.frames) {
    check(G, `client->server ${f.node.tag}: frame replays`, hex(handler.encodeFrame(unhex(f.plaintext))) === f.frame);
  }

  // Independent responder: derive the transport keys from the fixture keys with node:crypto alone.
  // Then open the recorded client frames and seal the recorded server frames. This does not use the
  // TS handler or the WASM core.
  const sha = (...parts) => createHash("sha256").update(Buffer.concat(parts)).digest();
  const hm = (key, d) => createHmac("sha256", key).update(d).digest();
  const hk2 = (ck, ikm) => {
    const t = hm(ck, ikm);
    const o1 = hm(t, Buffer.from([1]));
    return [o1, hm(t, Buffer.concat([o1, Buffer.from([2])]))];
  };
  const x25519 = (privHex, pubHex) =>
    diffieHellman({
      privateKey: createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b656e04220420", "hex"), unhex(privHex)]), format: "der", type: "pkcs8" }),
      publicKey: createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b656e032100", "hex"), unhex(pubHex)]), format: "der", type: "spki" }),
    });
  const nonceOf = (c) => {
    const iv = Buffer.alloc(12);
    iv.writeBigUInt64BE(BigInt(c), 4);
    return iv;
  };
  const seal = (key, c, ad, pt) => {
    const ci = createCipheriv("aes-256-gcm", key, nonceOf(c));
    ci.setAAD(ad);
    return Buffer.concat([ci.update(pt), ci.final(), ci.getAuthTag()]);
  };
  const open = (key, c, ad, ct) => {
    const d = createDecipheriv("aes-256-gcm", key, nonceOf(c));
    d.setAAD(ad);
    d.setAuthTag(ct.subarray(ct.length - 16));
    return Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  };
  const PROTOCOL = Buffer.from("Noise_XX_25519_AESGCM_SHA256\0\0\0\0", "latin1");
  let h = Buffer.from(PROTOCOL);
  let ck = Buffer.from(PROTOCOL);
  const mixHash = (d) => {
    h = sha(h, d);
  };
  let key = null;
  let nonce = 0;
  const mixKey = (ikm) => {
    const [a, b] = hk2(ck, ikm);
    ck = a;
    key = b;
    nonce = 0;
  };
  const encAndHash = (pt) => {
    const ct = key ? seal(key, nonce++, h, pt) : Buffer.from(pt);
    mixHash(ct);
    return ct;
  };
  const decAndHash = (ct) => {
    const pt = key ? open(key, nonce++, h, ct) : Buffer.from(ct);
    mixHash(ct);
    return pt;
  };
  mixHash(prologue);
  mixHash(unhex(k.client_ephemeral.public));
  mixHash(unhex(k.server_ephemeral.public));
  mixKey(x25519(k.server_ephemeral.private, k.client_ephemeral.public));
  const serverStaticEnc = encAndHash(unhex(k.server_static.public));
  mixKey(x25519(k.server_static.private, k.client_ephemeral.public));
  const serverPayloadEnc = encAndHash(unhex(n.cert_chain));
  const serverHelloFields = proto.HandshakeMessage.decode(unhex(n.wire.server_hello_handshake_message)).serverHello;
  check(G, "independent responder reproduces ServerHello static field", hex(serverStaticEnc) === hex(serverHelloFields.static));
  check(G, "independent responder reproduces ServerHello payload field", hex(serverPayloadEnc) === hex(serverHelloFields.payload));
  check(G, "ServerHello ephemeral is the fixture server ephemeral", hex(serverHelloFields.ephemeral) === k.server_ephemeral.public);
  // Open the client static field and the payload the way the server does.
  const clientStaticPub = decAndHash(unhex(n.wire.client_static_encrypted));
  check(G, "responder opens client static to the fixture key", hex(clientStaticPub) === k.client_static.public);
  mixKey(x25519(k.server_ephemeral.private, k.client_static.public));
  const clientPayload = decAndHash(unhex(n.wire.client_payload_encrypted));
  check(G, "responder opens client payload to the recorded plaintext", hex(clientPayload) === n.wire.client_payload_plaintext);
  const finalHash = hex(h);
  check(G, "responder handshake hash equals recorded final hash", finalHash === n.handshake_hashes.final);
  const [initiatorSend, responderSend] = hk2(ck, Buffer.alloc(0));
  for (const [i, f] of n.transport.client_to_server.frames.entries()) {
    const body = unhex(f.frame).subarray(3);
    const pt = open(initiatorSend, i, Buffer.alloc(0), body);
    check(G, `independent responder opens client frame ${i} (${f.node.tag})`, hex(pt) === f.plaintext);
  }
  for (const [i, f] of n.transport.server_to_client.frames.entries()) {
    const body = unhex(f.frame).subarray(3);
    const sealed = seal(responderSend, i, Buffer.alloc(0), unhex(f.plaintext));
    check(G, `independent responder seals server frame ${i} (${f.node.tag})`, sealed.equals(body));
  }
})().catch((e) => check("noise", `replay threw: ${e?.message ?? e}`, false));

// ================================================================== report

const byGroup = {};
for (const c of checks) {
  byGroup[c.group] ??= { pass: 0, fail: 0, known: 0 };
  if (c.known) byGroup[c.group].known++;
  else if (c.ok) byGroup[c.group].pass++;
  else byGroup[c.group].fail++;
}
const knownList = checks.filter((c) => c.known).map((c) => c.name);
console.log(JSON.stringify({ failures, total: checks.length, groups: byGroup, known_divergences: knownList }, null, 2));
if (failures > 0) process.exit(1);
