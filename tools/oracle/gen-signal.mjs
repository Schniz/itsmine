// Generates fixtures/signal/: a Signal 1:1 session transcript (pkmsg, msg, out-of-order,
// ratchets in both directions, error cases) and a sender-key group transcript.
//
// Oracle: libsignal 7.0.1 (JS API over baileys-core WASM). Alice is the sender, Bob is the
// recipient ("the Blood side"). Every Bob encrypt event records Bob's ratchet state before
// and after the call, plus the ratchet private key, so the port can replay it and check
// the ciphertext byte for byte.
//
// Run:  node gen-signal.mjs <seedHex>

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { FIXTURES, seedRandom, loadOracle, hex, unhex, writeJson, readPkgJson, drbgBytes } from "./lib.mjs";

const seed = process.argv[2];
if (!seed || !/^[0-9a-f]{64}$/.test(seed)) throw new Error("usage: gen-signal.mjs <64 hex chars>");
seedRandom(seed, "signal");
const o = await loadOracle();
const L = o.libsignal;
const OUT = "signal";
mkdirSync(join(FIXTURES, OUT), { recursive: true });

const b64hex = (s) => Buffer.from(s, "base64").toString("hex");
const u8 = (x) => (x instanceof Uint8Array ? x : Buffer.from(x));

// ------------------------------------------------------------------ stores

// In-memory SessionStore + SenderKeyStore. Keeps the legacy JSON row per address, the way a
// host would persist it, so the transcript can read the ratchet state back out.
function makeStore({ identity, registrationId, preKeys = new Map(), signedPreKeys = new Map() }) {
  const sessions = new Map();
  const identities = new Map();
  const senderKeys = new Map();
  const store = {
    sessions,
    identities,
    senderKeys,
    preKeys,
    getLocalIdentity: () => ({ identityKeyPair: identity, registrationId }),
    loadSession: (addr) => sessions.get(addr) ?? null,
    loadIdentity: (addr) => identities.get(addr) ?? null,
    loadPreKey: (id) => preKeys.get(id) ?? null,
    loadSignedPreKey: (id) => signedPreKeys.get(id) ?? null,
    loadSenderKey: (id) => senderKeys.get(id) ?? null,
    commit(w) {
      for (const [addr, row] of Object.entries(w.sessions ?? {})) {
        if (row === null) sessions.delete(addr);
        else sessions.set(addr, row);
      }
      for (const [addr, key] of Object.entries(w.identities ?? {})) identities.set(addr, u8(key));
      for (const id of Object.keys(w.preKeys ?? {})) preKeys.delete(Number(id));
      for (const [id, rec] of Object.entries(w.senderKeys ?? {})) senderKeys.set(id, u8(rec));
    },
  };
  return store;
}

// ------------------------------------------------------------------ legacy record readers

// The legacy row has base64 strings. This reads the open session entry, which holds the
// current ratchet and the chains (chainType 1 = sending, 2 = receiving).
function openEntry(row) {
  for (const [baseKey, entry] of Object.entries(row?._sessions ?? {})) {
    if (entry && entry.indexInfo?.closed === -1) return { baseKey, entry };
  }
  throw new Error("no open session in row");
}

function ratchetState(row) {
  const { entry } = openEntry(row);
  const r = entry.currentRatchet;
  const chains = Object.entries(entry._chains ?? {});
  const sendingEntry = chains.find(([, c]) => c.chainType === 1);
  const receivingEntries = chains.filter(([, c]) => c.chainType === 2);
  return {
    root_key: b64hex(r.rootKey),
    ratchet_private: b64hex(r.ephemeralKeyPair.privKey),
    ratchet_public: b64hex(r.ephemeralKeyPair.pubKey),
    last_remote_ratchet_public: b64hex(r.lastRemoteEphemeralKey),
    previous_counter: r.previousCounter,
    sending_chain: sendingEntry
      ? {
          ratchet_public: b64hex(sendingEntry[0]),
          chain_key: b64hex(sendingEntry[1].chainKey.key),
          counter: sendingEntry[1].chainKey.counter,
        }
      : null,
    receiving_chains: receivingEntries.map(([k, c]) => ({
      ratchet_public: b64hex(k),
      chain_key: b64hex(c.chainKey.key),
      counter: c.chainKey.counter,
      skipped_message_keys: Object.keys(c.messageKeys ?? {}).length,
    })),
    base_key: b64hex(entry.indexInfo.baseKey),
    remote_identity_key: b64hex(entry.indexInfo.remoteIdentityKey),
  };
}

const tryCall = async (fn) => {
  try {
    return { value: await fn() };
  } catch (e) {
    return { error: e?.code ?? String(e?.message ?? e) };
  }
};

// ------------------------------------------------------------------ identities and pre-keys

// Bob = the Blood side. Alice = the sender (oracle only).
const bobIdentity = L.generateIdentityKeyPair();
const aliceIdentity = L.generateIdentityKeyPair();
const bobRegId = L.generateRegistrationId();
const aliceRegId = L.generateRegistrationId();
const bobSpk = L.generateSignedPreKey(bobIdentity, 1);
const bobPk100 = L.generatePreKey(100);
const bobPk101 = L.generatePreKey(101); // never used: stays in the store
const aliceSpk = L.generateSignedPreKey(aliceIdentity, 1);

const bobAddr = L.createAddress("15550002222", 0);
const aliceAddr = L.createAddress("15550001111", 0);
const bobAddrStr = L.addressToString(bobAddr); // "15550002222.0"
const aliceAddrStr = L.addressToString(aliceAddr); // "15550001111.0"

const bobPreKeys = new Map([
  [100, bobPk100.keyPair],
  [101, bobPk101.keyPair],
]);
const bobSignedPreKeys = new Map([[1, { keyPair: bobSpk.keyPair, signature: bobSpk.signature }]]);

const aStore = makeStore({ identity: aliceIdentity, registrationId: aliceRegId });
const bStore = makeStore({ identity: bobIdentity, registrationId: bobRegId, preKeys: bobPreKeys, signedPreKeys: bobSignedPreKeys });

const bundle = {
  registrationId: bobRegId,
  identityKey: u8(bobIdentity.public),
  signedPreKey: { keyId: 1, publicKey: u8(bobSpk.keyPair.public), signature: u8(bobSpk.signature) },
  preKey: { keyId: 100, publicKey: u8(bobPk100.keyPair.public) },
};

// ------------------------------------------------------------------ transcript

const events = [];
let seq = 0;
const plain = (s) => (typeof s === "string" ? new TextEncoder().encode(s) : u8(s));

// Alice encrypts. Returns the event and the ciphertext.
async function aliceEncrypt(text, label) {
  const pt = plain(text);
  const enc = await L.encrypt(aStore, bobAddr, pt);
  const ev = {
    seq: seq++,
    op: "encrypt",
    actor: "alice",
    label,
    type: enc.type,
    plaintext: hex(pt),
    ciphertext: hex(enc.ciphertext),
  };
  events.push(ev);
  return { ev, ct: enc.ciphertext, type: enc.type, pt };
}

// Bob's ratchet state, or null before the first session exists (the pkmsg case).
const safeRatchetState = (row) => {
  try {
    return row ? ratchetState(row) : null;
  } catch {
    return null;
  }
};

// Bob decrypts a message Alice produced. A receive that carries a new remote ratchet key
// generates a new sending ratchet key pair (and resets the sending chain), so the decrypt
// event records the state before and after, the way the encrypt events do.
async function bobDecrypt(msg, { error = false } = {}) {
  const stateBefore = safeRatchetState(bStore.sessions.get(aliceAddrStr));
  const res = await tryCall(() => L.decrypt(bStore, aliceAddr, { type: msg.type, ciphertext: msg.ct }));
  const stateAfter = safeRatchetState(bStore.sessions.get(aliceAddrStr));
  const ev = {
    seq: seq++,
    op: "decrypt",
    actor: "bob",
    from_seq: msg.ev.seq,
    type: msg.type,
    ciphertext: hex(msg.ct),
    state_before: stateBefore,
    state_after: stateAfter,
  };
  if (res.error !== undefined) ev.error = res.error;
  else ev.plaintext = hex(res.value);
  if (!error && res.error !== undefined) throw new Error(`unexpected error on bob decrypt seq ${msg.ev.seq}: ${res.error}`);
  events.push(ev);
  return ev;
}

// Alice decrypts a message Bob produced.
async function aliceDecrypt(msg, { error = false } = {}) {
  const res = await tryCall(() => L.decrypt(aStore, bobAddr, { type: msg.type, ciphertext: msg.ct }));
  const ev = {
    seq: seq++,
    op: "decrypt",
    actor: "alice",
    from_seq: msg.ev.seq,
    type: msg.type,
    ciphertext: hex(msg.ct),
  };
  if (res.error !== undefined) ev.error = res.error;
  else ev.plaintext = hex(res.value);
  if (!error && res.error !== undefined) throw new Error(`unexpected error on alice decrypt seq ${msg.ev.seq}: ${res.error}`);
  events.push(ev);
  return ev;
}

// Bob encrypts, recording the state he encrypts from and the ratchet key he uses.
async function bobEncrypt(text, label) {
  const pt = plain(text);
  const rowBefore = bStore.sessions.get(aliceAddrStr);
  const stateBefore = ratchetState(rowBefore);
  const enc = await L.encrypt(bStore, aliceAddr, pt);
  const rowAfter = bStore.sessions.get(aliceAddrStr);
  const stateAfter = ratchetState(rowAfter);
  const ev = {
    seq: seq++,
    op: "encrypt",
    actor: "bob",
    label,
    type: enc.type,
    plaintext: hex(pt),
    ciphertext: hex(enc.ciphertext),
    // Everything the port needs to reproduce this ciphertext.
    // ratchet_private_used is what the header's ratchet key was derived from. It is the
    // private key Blood must inject when this message starts a new sending chain (DH step).
    state_before: stateBefore,
    state_after: stateAfter,
    ratchet_private_used: stateAfter.ratchet_private,
    dh_step: stateBefore.ratchet_public !== stateAfter.ratchet_public,
  };
  events.push(ev);
  return { ev, ct: enc.ciphertext, type: enc.type, pt };
}

// ---- 1. session setup and the pkmsg run
await L.processPreKeyBundle(aStore, bobAddr, bundle);
events.push({ seq: seq++, op: "process_bundle", actor: "alice", bundle_registration_id: bobRegId, prekey_id: 100, signed_prekey_id: 1 });

const A1 = await aliceEncrypt("hello bob", "first pkmsg");
const A2 = await aliceEncrypt("second message, still a pkmsg", "pkmsg");
const A3 = await aliceEncrypt("third message", "pkmsg");
const A4 = await aliceEncrypt("fourth message", "pkmsg");
// Bob receives the first message: this consumes one-time pre-key 100 and creates his session.
await bobDecrypt(A1);
// Out of order: A3 then A2, then A4.
await bobDecrypt(A3);
await bobDecrypt(A2);
await bobDecrypt(A4);

// ---- 2. Bob replies: first msg, DH ratchet step on Bob's send side
const R1 = await bobEncrypt("reply one", "first msg from blood side");
await aliceDecrypt(R1);

// ---- 3. Alice, now with a received message, sends msg (not pkmsg); out-of-order delivery
const A5 = await aliceEncrypt("five", "msg after reply");
const A6 = await aliceEncrypt("six", "msg");
const A7 = await aliceEncrypt("seven", "msg");
await bobDecrypt(A7);
await bobDecrypt(A5);
await bobDecrypt(A6);

// ---- 4. Bob sends twice on the same chain (no new ratchet), delivered out of order
const R2 = await bobEncrypt("reply two", "same chain");
const R3 = await bobEncrypt("reply three", "same chain");
await aliceDecrypt(R3);
await aliceDecrypt(R2);

// ---- 5. Ping-pong: each direction ratchets
for (let i = 0; i < 3; i++) {
  const a = await aliceEncrypt(`ping ${i}`, "ping");
  await bobDecrypt(a);
  const b = await bobEncrypt(`pong ${i}`, "pong");
  await aliceDecrypt(b);
}

// ---- 6. Plaintext edges, alternating direction
const edges = [
  "",
  "\x00",
  "a",
  "0123456789abcde", // 15 bytes
  "0123456789abcdef", // 16 bytes
  "0123456789abcdef!", // 17 bytes
  "x".repeat(31),
  "x".repeat(32),
  "x".repeat(33),
  "héllo wörld 🌍",
  "y".repeat(255),
  "z".repeat(256),
];
let dir = 0;
for (const t of edges) {
  if (dir % 2 === 0) {
    const a = await aliceEncrypt(t, "edge");
    await bobDecrypt(a);
  } else {
    const b = await bobEncrypt(t, "edge");
    await aliceDecrypt(b);
  }
  dir++;
}
// binary plaintext and a 4096-byte plaintext
{
  const bin = drbgBytes(4096);
  const a = await aliceEncrypt(bin, "binary 4096");
  await bobDecrypt(a);
  const b = await bobEncrypt(Uint8Array.from(bin).reverse(), "binary 4096 reversed");
  await aliceDecrypt(b);
}

// ---- 7. Error cases
// 7a. Replay: Bob decrypts A5 again. The message key was used, so this is a duplicate.
{
  const replay = { ev: events.find((e) => e.seq === A5.ev.seq), ct: A5.ct, type: A5.type };
  await bobDecrypt(replay, { error: true });
}
// 7b. Tampered: flip the last byte of a Bob reply. The MAC fails. The state must not change.
{
  const tampered = Buffer.from(R1.ct);
  tampered[tampered.length - 1] ^= 0x01;
  await aliceDecrypt({ ev: R1.ev, ct: tampered, type: R1.type }, { error: true });
}
// 7c. After the failed decrypt, a fresh message still decrypts (atomic writes).
{
  const a = await aliceEncrypt("after tamper", "after failed decrypt");
  await bobDecrypt(a);
}

// ---- 8. One more reply, so the final state carries both directions
const Rlast = await bobEncrypt("final reply", "final");
await aliceDecrypt(Rlast);

// Final ratchet states, for a whole-session check.
const finalBob = ratchetState(bStore.sessions.get(aliceAddrStr));
const finalAlice = ratchetState(aStore.sessions.get(bobAddrStr));

// Remaining one-time pre-key: 101 must still be in Bob's store, 100 must be gone.
const prekeyCheck = {
  "100_consumed": !bStore.preKeys.has(100),
  "101_present": bStore.preKeys.has(101),
};

// ------------------------------------------------------------------ keys file

const keys = {
  format: "blood-oracle/signal/keys/v1",
  notes: [
    "All keys are fresh test keys generated from the run seed. Do not reuse outside tests.",
    "public keys are 33 bytes: 0x05 || 32-byte X25519 u-coordinate (Signal DJB form).",
    "private keys are 32 bytes exactly as generated (X25519 clamps internally).",
    "Blood side = bob. Its private keys are needed to replay the transcript.",
  ],
  oracle: { libsignal: readPkgJson("libsignal").version, "baileys-core": readPkgJson("baileys-core").version },
  bob: {
    address: { name: bobAddr.name, device_id: bobAddr.deviceId, string: bobAddrStr },
    registration_id: bobRegId,
    identity: { public: hex(bobIdentity.public), private: hex(bobIdentity.private) },
    signed_prekey: {
      id: 1,
      public: hex(bobSpk.keyPair.public),
      private: hex(bobSpk.keyPair.private),
      signature: hex(bobSpk.signature),
      signature_over: "public (33 bytes), signed by bob identity",
    },
    one_time_prekeys: [
      { id: 100, public: hex(bobPk100.keyPair.public), private: hex(bobPk100.keyPair.private), consumed_by_transcript: true },
      { id: 101, public: hex(bobPk101.keyPair.public), private: hex(bobPk101.keyPair.private), consumed_by_transcript: false },
    ],
  },
  alice: {
    address: { name: aliceAddr.name, device_id: aliceAddr.deviceId, string: aliceAddrStr },
    registration_id: aliceRegId,
    identity: { public: hex(aliceIdentity.public), private: hex(aliceIdentity.private) },
    signed_prekey: { id: 1, public: hex(aliceSpk.keyPair.public), private: hex(aliceSpk.keyPair.private), signature: hex(aliceSpk.signature) },
  },
  bundle_sent_to_alice: {
    registration_id: bobRegId,
    identity_key: hex(bundle.identityKey),
    signed_prekey: { key_id: 1, public: hex(bundle.signedPreKey.publicKey), signature: hex(bundle.signedPreKey.signature) },
    prekey: { key_id: 100, public: hex(bundle.preKey.publicKey) },
  },
};
writeJson(`${OUT}/keys.json`, keys);

writeJson(`${OUT}/sessions.json`, {
  format: "blood-oracle/signal/sessions/v1",
  notes: [
    "events run in order. Replay them against a Blood session for bob.",
    "encrypt/actor=alice: ciphertext is an input (Alice's state is not reproduced).",
    "decrypt/actor=bob: must decrypt to plaintext, or fail with error code.",
    "encrypt/actor=bob: must reproduce ciphertext exactly, starting from state_before.",
    "Ratchet injection: libsignal ratchets on RECEIVE when a message carries a new remote ratchet key. That generates a new sending ratchet key pair, so decrypt/actor=bob events carry state_before and state_after. Any new ratchet key the port generates must be replaced by state_after.ratchet_private.",
    "encrypt/actor=bob with dh_step=true: the ratchet key is also generated during encrypt. Inject ratchet_private_used.",
    "decrypt/actor=alice: Alice is the oracle side, so only the plaintext is checked here.",
    "error codes are libsignal SignalError codes (see libsignal errors.d.ts).",
    "message type: pkmsg = PreKeySignalMessage (wire version 3), msg = SignalMessage (wire version 3).",
  ],
  oracle: { libsignal: readPkgJson("libsignal").version },
  address_bob: bobAddrStr,
  address_alice: aliceAddrStr,
  events,
  final_state: { bob: finalBob, alice: finalAlice },
  prekey_check: prekeyCheck,
});

// ------------------------------------------------------------------ group

const GROUP = "120363000000000001@g.us";
const gEvents = [];
let gseq = 0;

const skdmA = await L.createSenderKeyDistribution(aStore, GROUP, aliceAddr);
const skdmAHex = hex(skdmA);
gEvents.push({ seq: gseq++, op: "alice_creates_distribution", skdm: skdmAHex });
await L.processSenderKeyDistribution(bStore, GROUP, aliceAddr, skdmA);
gEvents.push({ seq: gseq++, op: "bob_processes_distribution", from: aliceAddrStr, group: GROUP });

const gMsgs = [];
for (const t of ["group one", "group two", "group three", "group four"]) {
  const r = await L.groupEncrypt(aStore, GROUP, aliceAddr, plain(t));
  const ev = { seq: gseq++, op: "alice_encrypts", plaintext: hex(plain(t)), ciphertext: hex(r.ciphertext), skdm_attached: hex(r.senderKeyDistributionMessage) === skdmAHex };
  gEvents.push(ev);
  gMsgs.push({ ev, ct: r.ciphertext, pt: t });
}
// Out-of-order delivery: 3, 1, 2, 4
for (const i of [2, 0, 1, 3]) {
  const m = gMsgs[i];
  const pt = await L.groupDecrypt(bStore, GROUP, aliceAddr, m.ct);
  gEvents.push({ seq: gseq++, op: "bob_decrypts", from_seq: m.ev.seq, ciphertext: hex(m.ct), plaintext: hex(pt) });
}

// Bob's own sender key, distributed to Alice, then Bob sends 2 group messages.
const skdmB = await L.createSenderKeyDistribution(bStore, GROUP, bobAddr);
gEvents.push({ seq: gseq++, op: "bob_creates_distribution", skdm: hex(skdmB) });
await L.processSenderKeyDistribution(aStore, GROUP, bobAddr, skdmB);
gEvents.push({ seq: gseq++, op: "alice_processes_distribution", from: bobAddrStr, group: GROUP });

for (const t of ["from blood one", "from blood two"]) {
  const r = await L.groupEncrypt(bStore, GROUP, bobAddr, plain(t));
  const ev = { seq: gseq++, op: "bob_encrypts", plaintext: hex(plain(t)), ciphertext: hex(r.ciphertext), skdm_attached: hex(r.senderKeyDistributionMessage) === hex(skdmB) };
  gEvents.push(ev);
  const pt = await L.groupDecrypt(aStore, GROUP, bobAddr, r.ciphertext);
  gEvents.push({ seq: gseq++, op: "alice_decrypts", from_seq: ev.seq, plaintext: hex(pt) });
}

// Error: a second copy of group message 1 (replay).
{
  const m = gMsgs[0];
  const res = await tryCall(() => L.groupDecrypt(bStore, GROUP, aliceAddr, m.ct));
  gEvents.push({ seq: gseq++, op: "bob_decrypts_replay", from_seq: m.ev.seq, ciphertext: hex(m.ct), ...(res.error ? { error: res.error } : { plaintext: hex(res.value) }) });
}

// Error: a group message from a sender Bob has no distribution for.
{
  const carol = L.createAddress("15550004444", 0);
  const cStore = makeStore({ identity: L.generateIdentityKeyPair(), registrationId: 9 });
  await L.createSenderKeyDistribution(cStore, GROUP, carol);
  const r = await L.groupEncrypt(cStore, GROUP, carol, plain("from carol"));
  const res = await tryCall(() => L.groupDecrypt(bStore, GROUP, carol, r.ciphertext));
  gEvents.push({ seq: gseq++, op: "bob_decrypts_unknown_sender", from: L.addressToString(carol), ciphertext: hex(r.ciphertext), ...(res.error ? { error: res.error } : { plaintext: hex(res.value) }) });
}

// The sender key record Alice holds for Bob after the exchange, for the port's group state check.
const bobSenderRecordRow = aStore.senderKeys.get(L.senderKeyId(GROUP, bobAddr));
writeJson(`${OUT}/group.json`, {
  format: "blood-oracle/signal/group/v1",
  notes: [
    "skdm = SenderKeyDistributionMessage serialized bytes (libsignal 7 createSenderKeyDistribution).",
    "ciphertext = SenderKeyMessage (skmsg) bytes, signature trailer included.",
    "bob_encrypts ciphertexts carry a randomized XEdDSA signature. The port must match everything before the 64-byte trailer, then verify the trailer with the signing public key.",
    "replay and unknown-sender cases must fail. The error codes come from libsignal.",
  ],
  oracle: { libsignal: readPkgJson("libsignal").version },
  group_id: GROUP,
  alice_address: aliceAddrStr,
  bob_address: bobAddrStr,
  events: gEvents,
  sender_key_id_alice: L.senderKeyId(GROUP, aliceAddr),
  sender_key_id_bob: L.senderKeyId(GROUP, bobAddr),
  alice_stores_bob_record_bytes: bobSenderRecordRow ? hex(bobSenderRecordRow) : null,
});

console.log(
  `signal: ${events.length} session events (${events.filter((e) => e.op === "encrypt" && e.actor === "bob").length} bob encrypts), prekey 100 consumed=${prekeyCheck["100_consumed"]}, 101 present=${prekeyCheck["101_present"]}; group: ${gEvents.length} events`
);
