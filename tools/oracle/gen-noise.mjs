// Generates fixtures/noise/: a Noise_XX_25519_AESGCM_SHA256 handshake with fixed-by-seed keys,
// and the first transport frames in both directions.
//
// Client   = baileys 7.3.0 makeNoiseHandler (the TS code Baileys runs; NoiseSession is WASM).
// Server   = an independent Noise XX responder written here on node:crypto. It is the only
//            party that holds the server keys, and it checks everything the client sends.
// Certs    = a test root -> intermediate -> leaf chain, passed to the handler through its
//            certificateRoot option (the same override Baileys offers for test servers).
//
// Run:  node gen-noise.mjs <seedHex>

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createHash, createHmac, createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman } from "node:crypto";
import { FIXTURES, seedRandom, loadOracle, hex, unhex, writeJson, readPkgJson } from "./lib.mjs";

const seed = process.argv[2];
if (!seed || !/^[0-9a-f]{64}$/.test(seed)) throw new Error("usage: gen-noise.mjs <64 hex chars>");
seedRandom(seed, "noise");
const o = await loadOracle();
const OUT = "noise";
mkdirSync(join(FIXTURES, OUT), { recursive: true });

const { core, baileys, proto } = o;

// WA_CONN_HEADER: "WA", magic 6, dictionary version 3. This is also the Noise prologue.
const PROLOGUE = Buffer.from([0x57, 0x41, 0x06, 0x03]);
const PROTOCOL_NAME = Buffer.from("Noise_XX_25519_AESGCM_SHA256\0\0\0\0", "latin1"); // 32 bytes, zero-padded

// ------------------------------------------------------------------ keys

// Curve.generateKeyPair in Baileys strips the 0x05 type byte: public keys on this wire are 32 bytes.
const kp = () => {
  const { pubKey, privKey } = core.generateKeyPair();
  return { private: Buffer.from(privKey), public32: Buffer.from(pubKey.subarray(1)) };
};
const clientEph = kp();
const clientStatic = kp();
const serverEph = kp();
const serverStatic = kp();
const rootKp = kp();
const interKp = kp();

// X25519 via node:crypto, used only by the responder. Ground truth for the DH values is the
// oracle's calculateAgreement, cross-checked below.
const x25519Priv = (raw) =>
  createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b656e04220420", "hex"), raw]), format: "der", type: "pkcs8" });
const x25519Pub = (raw32) =>
  createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b656e032100", "hex"), raw32]), format: "der", type: "spki" });
const dh = (priv, pub32) => diffieHellman({ privateKey: x25519Priv(priv), publicKey: x25519Pub(pub32) });

// Cross-check node's DH against the oracle's calculateAgreement.
{
  const a = dh(clientEph.private, serverEph.public32);
  const b = Buffer.from(core.calculateAgreement(Buffer.concat([Buffer.from([5]), serverEph.public32]), clientEph.private));
  if (!a.equals(b)) throw new Error("node DH disagrees with oracle calculateAgreement");
}

// ------------------------------------------------------------------ certificate chain

const CERT = { rootSerial: 1, intermediateSerial: 2, leafSerial: 3 };

const detailsBytes = (serial, issuerSerial, key) =>
  Buffer.from(proto.CertChain.NoiseCertificate.Details.encode({ serial, issuerSerial, key }).finish());

const interDetails = detailsBytes(CERT.intermediateSerial, CERT.rootSerial, interKp.public32);
const interSig = Buffer.from(core.calculateSignature(rootKp.private, interDetails));
const leafDetails = detailsBytes(CERT.leafSerial, CERT.intermediateSerial, serverStatic.public32);
const leafSig = Buffer.from(core.calculateSignature(interKp.private, leafDetails));

const certChainBytes = Buffer.from(
  proto.CertChain.encode({
    intermediate: { details: interDetails, signature: interSig },
    leaf: { details: leafDetails, signature: leafSig },
  }).finish()
);

// Sanity: the oracle's own verifier accepts this chain against our root.
{
  const { verifyNoiseCertificateChain } = o.baileys;
  verifyNoiseCertificateChain(certChainBytes, serverStatic.public32, { publicKey: rootKp.public32, serial: CERT.rootSerial });
}

// ------------------------------------------------------------------ responder (Noise XX)

const sha256 = (...parts) => createHash("sha256").update(Buffer.concat(parts)).digest();
const hmac = (key, data) => createHmac("sha256", key).update(data).digest();
const hkdf2 = (ck, ikm) => {
  const temp = hmac(ck, ikm);
  const o1 = hmac(temp, Buffer.from([1]));
  const o2 = hmac(temp, Buffer.concat([o1, Buffer.from([2])]));
  return [o1, o2];
};
const nonceOf = (n) => {
  const iv = Buffer.alloc(12);
  iv.writeBigUInt64BE(BigInt(n), 4);
  return iv;
};
const aesSeal = (key, n, ad, pt) => {
  const c = createCipheriv("aes-256-gcm", key, nonceOf(n));
  c.setAAD(ad);
  const body = Buffer.concat([c.update(pt), c.final()]);
  return Buffer.concat([body, c.getAuthTag()]);
};
const aesOpen = (key, n, ad, ct) => {
  if (ct.length < 16) throw new Error("ciphertext too short");
  const d = createDecipheriv("aes-256-gcm", key, nonceOf(n));
  d.setAAD(ad);
  d.setAuthTag(ct.subarray(ct.length - 16));
  return Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
};

class Symmetric {
  constructor(name) {
    this.h = name.length === 32 ? Buffer.from(name) : sha256(name);
    this.ck = Buffer.from(this.h);
    this.k = null;
    this.n = 0;
  }
  mixHash(data) {
    this.h = sha256(this.h, data);
  }
  mixKey(ikm) {
    const [ck, k] = hkdf2(this.ck, ikm);
    this.ck = ck;
    this.k = k;
    this.n = 0;
  }
  encryptAndHash(pt) {
    const ct = this.k ? aesSeal(this.k, this.n++, this.h, pt) : Buffer.from(pt);
    this.mixHash(ct);
    return ct;
  }
  decryptAndHash(ct) {
    const pt = this.k ? aesOpen(this.k, this.n++, this.h, ct) : Buffer.from(ct);
    this.mixHash(ct);
    return pt;
  }
  split() {
    const [c1, c2] = hkdf2(this.ck, Buffer.alloc(0));
    return { initiatorSend: c1, responderSend: c2 };
  }
}

// Responder side of the handshake. `clientEphemeral` is what the client put in ClientHello.
function respond(clientEphemeral32) {
  const s = new Symmetric(PROTOCOL_NAME);
  s.mixHash(PROLOGUE);
  s.mixHash(clientEphemeral32); // <- e (from the initiator)
  const hAfterMsg1 = Buffer.from(s.h);

  // <- e, ee, s, es, payload
  s.mixHash(serverEph.public32); // e
  const hAfterE = Buffer.from(s.h);
  s.mixKey(dh(serverEph.private, clientEphemeral32)); // ee
  const encStatic = s.encryptAndHash(serverStatic.public32); // s
  s.mixKey(dh(serverStatic.private, clientEphemeral32)); // es
  const encPayload = s.encryptAndHash(certChainBytes); // payload
  const hAfterMsg2 = Buffer.from(s.h);

  return { s, hAfterMsg1, hAfterE, hAfterMsg2, encStatic, encPayload };
}

// ------------------------------------------------------------------ framing helpers

const frame = (body) => {
  const len = body.length;
  return Buffer.concat([Buffer.from([(len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]), body]);
};
const unframe = (buf) => {
  const len = (buf[0] << 16) | (buf[1] << 8) | buf[2];
  return { body: buf.subarray(3, 3 + len), rest: buf.subarray(3 + len) };
};

// ------------------------------------------------------------------ run the handshake through the TS handler

const silent = {
  level: "silent",
  child() {
    return this;
  },
  trace() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
};

const keyPairForHandler = { private: clientEph.private, public: clientEph.public32 };
const handler = baileys.makeNoiseHandler({
  keyPair: keyPairForHandler,
  NOISE_HEADER: PROLOGUE,
  logger: silent,
  certificateRoot: { publicKey: rootKp.public32, serial: CERT.rootSerial },
});

// 1. ClientHello. Baileys builds the HandshakeMessage itself and sends it through encodeFrame.
const clientHelloMsg = proto.HandshakeMessage.encode({ clientHello: { ephemeral: clientEph.public32 } }).finish();
const clientHelloWire = Buffer.from(handler.encodeFrame(clientHelloMsg));
// The first frame starts with the WA header, then a 3-byte length, then the HandshakeMessage.
if (!clientHelloWire.subarray(0, 4).equals(PROLOGUE)) throw new Error("first frame does not start with WA header");
const chUnwrapped = unframe(clientHelloWire.subarray(4));
if (!chUnwrapped.body.equals(Buffer.from(clientHelloMsg))) throw new Error("ClientHello body mismatch");

// 2. The server reads ClientHello and answers with ServerHello.
const resp = respond(clientEph.public32);
const serverHelloMsg = proto.HandshakeMessage.encode({
  serverHello: { ephemeral: serverEph.public32, static: resp.encStatic, payload: resp.encPayload },
}).finish();
const serverHelloWire = frame(Buffer.from(serverHelloMsg));

// 3. The client feeds the ServerHello bytes into its own framing decoder.
const handshakeFrames = [];
await handler.decodeFrame(serverHelloWire, (raw) => handshakeFrames.push(raw));
if (handshakeFrames.length !== 1) throw new Error(`expected 1 handshake frame, got ${handshakeFrames.length}`);
const decodedServerHello = proto.HandshakeMessage.decode(handshakeFrames[0]);

// 4. processHandshake returns the encrypted client static key, which goes into ClientFinish.
const keyEnc = handler.processHandshake(decodedServerHello, { private: clientStatic.private, public: clientStatic.public32 });

// Responder: decrypt the client static key (after mixing ee, es), then mix se.
const respFinish = resp.s;
const clientStaticDec = respFinish.decryptAndHash(Buffer.from(keyEnc)); // s
respFinish.mixKey(dh(serverEph.private, clientStaticDec)); // se

// 5. ClientPayload, encrypted by the handler (it uses the current cipher state).
const clientPayloadMsg = proto.ClientPayload.encode({ username: 15550001111, device: 0, passive: false }).finish();
const payloadEnc = handler.encrypt(clientPayloadMsg);
const payloadDec = respFinish.decryptAndHash(Buffer.from(payloadEnc));
if (!Buffer.from(payloadDec).equals(Buffer.from(clientPayloadMsg))) throw new Error("responder could not open ClientPayload");

const clientFinishMsg = proto.HandshakeMessage.encode({ clientFinish: { static: keyEnc, payload: payloadEnc } }).finish();
const clientFinishWire = Buffer.from(handler.encodeFrame(clientFinishMsg));
const cfUnwrapped = unframe(clientFinishWire);
if (!cfUnwrapped.body.equals(Buffer.from(clientFinishMsg))) throw new Error("ClientFinish body mismatch");

// 6. finishInit: the client now holds the transport keys.
handler.finishInit();
const { initiatorSend: c1, responderSend: c2 } = respFinish.split();
const finalHash = Buffer.from(respFinish.h);

// ------------------------------------------------------------------ transport in both directions

// Server -> client: binary nodes, encrypted with c2. Each plaintext is a node frame (flag 0x00 + list).
const serverNodes = [
  { tag: "success", attrs: { t: "1767000000" } },
  { tag: "iq", attrs: { id: "1", type: "result", xmlns: "urn:xmpp:ping" } },
  { tag: "message", attrs: { id: "3EB0C0FFEE", from: "15550001111@s.whatsapp.net", type: "text" }, content: [{ tag: "enc", attrs: { v: "2", type: "pkmsg" }, content: Uint8Array.from([1, 2, 3, 4]) }] },
];
const serverFrames = [];
let nRecv = 0;
const decodedByClient = [];
for (const node of serverNodes) {
  const plainNode = Buffer.from(baileys.encodeBinaryNode(node));
  const wireBody = aesSeal(c2, nRecv++, Buffer.alloc(0), plainNode);
  const wire = frame(wireBody);
  serverFrames.push({ node: nodeJson(node), plaintext: hex(plainNode), frame: hex(wire) });
  // Feed the frame to the client. decodeFrame should emit the decoded BinaryNode.
  await handler.decodeFrame(wire, (n) => decodedByClient.push(n));
}
const clientReceived = decodedByClient.map((n) => nodeJson(n));
// Real check: what the TS client decoded must equal what the server sent.
if (JSON.stringify(clientReceived) !== JSON.stringify(serverNodes.map((n) => nodeJson(n)))) {
  throw new Error("client decoded server frames differently from what was sent");
}

// Client -> server: nodes encrypted by encodeFrame with c1 (the handler's own cipher state).
const clientNodes = [
  { tag: "ack", attrs: { id: "3EB0C0FFEE", class: "message", to: "15550001111@s.whatsapp.net" } },
  { tag: "receipt", attrs: { id: "3EB0C0FFEF", to: "15550001111@s.whatsapp.net", type: "read" } },
];
const clientFrames = [];
let nSend = 0;
for (const node of clientNodes) {
  const plainNode = Buffer.from(baileys.encodeBinaryNode(node));
  const wire = Buffer.from(handler.encodeFrame(plainNode));
  const unwrapped = unframe(wire);
  const opened = aesOpen(c1, nSend++, Buffer.alloc(0), unwrapped.body);
  if (!opened.equals(plainNode)) throw new Error("responder could not open client transport frame");
  clientFrames.push({ node: nodeJson(node), plaintext: hex(plainNode), frame: hex(wire) });
}

// ------------------------------------------------------------------ write

// Node JSON for the fixture uses the same canonical form as the wabinary fixtures.
function nodeJson(n) {
  const out = { tag: n.tag, attrs: {} };
  for (const [k, v] of Object.entries(n.attrs ?? {})) out.attrs[k] = String(v);
  if (n.content === undefined) return out;
  if (Array.isArray(n.content)) out.content = n.content.map(nodeJson);
  else if (typeof n.content === "string") out.content = { string: n.content };
  else out.content = { bytes: hex(Buffer.from(n.content)) };
  return out;
}

writeJson(`${OUT}/handshake.json`, {
  format: "blood-oracle/noise/handshake/v1",
  notes: [
    "Noise_XX_25519_AESGCM_SHA256, prologue = WA header 57 41 06 03 (also the first 4 bytes on the wire).",
    "All public keys in this transcript are 32 bytes (Baileys' Curve strips the 0x05 type byte). DH uses 0x05 || key internally.",
    "Frames: 3-byte big-endian length, then body. The first frame on the wire is prefixed by the 4-byte WA header.",
    "AES-256-GCM. Nonce = 4 zero bytes + 8-byte big-endian counter. Handshake AEAD uses the running hash h as AAD. Transport uses empty AAD.",
    "Split: (c1, c2) = HKDF(ck, empty). c1 = client->server, c2 = server->client. Counters start at 0 for each key.",
    "ServerHello and ClientFinish bodies are protobuf HandshakeMessage (protococktail proto). Their frames are plain (not AEAD-wrapped); their fields are AEAD-sealed.",
    "The first transport frame from the server is decrypted with c2, nonce 0.",
  ],
  oracle: {
    baileys: readPkgJson("baileys").version,
    "baileys-core": readPkgJson("baileys-core").version,
    protococktail: readPkgJson("protococktail").version,
  },
  prologue: hex(PROLOGUE),
  protocol_name_padded: hex(PROTOCOL_NAME),
  keys: {
    client_ephemeral: { private: hex(clientEph.private), public: hex(clientEph.public32) },
    client_static: { private: hex(clientStatic.private), public: hex(clientStatic.public32) },
    server_ephemeral: { private: hex(serverEph.private), public: hex(serverEph.public32) },
    server_static: { private: hex(serverStatic.private), public: hex(serverStatic.public32) },
  },
  test_certificate_authority: {
    note: "Test root only. Baileys uses WhatsApp's root by default. This fixture passes this root through the certificateRoot option.",
    root: { private: hex(rootKp.private), public: hex(rootKp.public32), serial: CERT.rootSerial },
    intermediate: { private: hex(interKp.private), public: hex(interKp.public32), serial: CERT.intermediateSerial },
    leaf_serial: CERT.leafSerial,
  },
  cert_chain: hex(certChainBytes),
  wire: {
    client_hello_frame: hex(clientHelloWire),
    client_hello_handshake_message: hex(clientHelloMsg),
    server_hello_frame: hex(serverHelloWire),
    server_hello_handshake_message: hex(serverHelloMsg),
    client_finish_frame: hex(clientFinishWire),
    client_finish_handshake_message: hex(clientFinishMsg),
    client_static_encrypted: hex(keyEnc),
    client_payload_plaintext: hex(clientPayloadMsg),
    client_payload_encrypted: hex(payloadEnc),
  },
  handshake_hashes: {
    after_client_hello: hex(resp.hAfterMsg1),
    after_server_ephemeral: hex(resp.hAfterE),
    after_server_hello: hex(resp.hAfterMsg2),
    final: hex(finalHash),
  },
  transport: {
    server_to_client: { key: "c2", frames: serverFrames, client_decodes_to: clientReceived },
    client_to_server: { key: "c1", frames: clientFrames },
  },
});

console.log(
  `noise: handshake ok (ClientHello ${clientHelloWire.length}B, ServerHello ${serverHelloWire.length}B, ClientFinish ${clientFinishWire.length}B), ${serverFrames.length} server frames, ${clientFrames.length} client frames`
);
