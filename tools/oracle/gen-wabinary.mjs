// Generates fixtures/wabinary/: binary XML nodes, their frames, decoded forms,
// the token tables, and a zlib-compressed frame.
//
// Oracles:
//   TS   = baileys 7.3.0 encodeBinaryNode / decodeBinaryNode (the code Baileys runs)
//   WASM = baileys-core 0.6.1 encodeNode / decodeNode (the Rust wacore-binary)
// Expected bytes and decoded nodes come from TS. Where WASM disagrees, both are
// recorded in the case and listed in the divergence report.
//
// Run:  node gen-wabinary.mjs <seedHex>   (one process per generator; see run.mjs)

import { readFileSync, copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { join } from "node:path";
import { FIXTURES, REPO, seedRandom, loadOracle, hex, unhex, writeJson, readPkgJson, ORACLE_DIR } from "./lib.mjs";

const seed = process.argv[2];
if (!seed || !/^[0-9a-f]{64}$/.test(seed)) throw new Error("usage: gen-wabinary.mjs <64 hex chars>");
seedRandom(seed, "wabinary");
const o = await loadOracle();

const OUT = "wabinary";
mkdirSync(join(FIXTURES, OUT), { recursive: true });

// ------------------------------------------------------------------ tokens

const WACORE_TOKENS_PATH = join(REPO, ".tmp.dontcommit/whatsapp-rust/wacore/binary/src/tokens.json");
const wacoreTokens = JSON.parse(readFileSync(WACORE_TOKENS_PATH, "utf8"));
copyFileSync(WACORE_TOKENS_PATH, join(FIXTURES, OUT, "tokens.json"));

const pc = JSON.parse(readFileSync(join(ORACLE_DIR, "node_modules/protococktail/data/binary.json"), "utf8"));
// Compare the two dictionaries. wacore index 0 is "" and index i is the i-th token;
// protococktail singleByteTokens has 235 entries for indices 1..235.
const tokenCheck = {
  wacore_single_count: wacoreTokens.single_byte.length,
  protococktail_single_count: pc.singleByteTokens.length,
  single_mismatches: [],
  double_mismatches: [],
};
for (let i = 1; i <= 235; i++) {
  const a = wacoreTokens.single_byte[i];
  const b = pc.singleByteTokens[i - 1];
  if (a !== b) tokenCheck.single_mismatches.push({ index: i, wacore: a, protococktail: b });
}
for (let d = 0; d < 4; d++) {
  for (let i = 0; i < 256; i++) {
    const a = wacoreTokens.double_byte[d][i];
    const b = pc.doubleByteTokens[d][i];
    if (a !== b) tokenCheck.double_mismatches.push({ dict: d, index: i, wacore: a, protococktail: b });
  }
}
tokenCheck.dictionaries_identical = tokenCheck.single_mismatches.length === 0 && tokenCheck.double_mismatches.length === 0;
tokenCheck.protococktail_dict_version = pc.dictVersion;
tokenCheck.baileys_dict_version = o.protoBinary.dictVersion;
writeJson(`${OUT}/tokens-protococktail-check.json`, tokenCheck);

// Index-aligned copy of the TS dictionary, same layout as wacore tokens.json, for
// oracles that read the TS table.
writeJson(`${OUT}/tokens-ts-layout.json`, {
  single_byte: ["", ...pc.singleByteTokens],
  double_byte: pc.doubleByteTokens,
});

const SINGLE = wacoreTokens.single_byte; // index -> string, index 0 is ""
const DOUBLE = wacoreTokens.double_byte; // dict -> index -> string

// ------------------------------------------------------------------ helpers

// Canonical node shape used in every fixture:
//   { tag, attrs: {k: v}, content?: [child...] | {string: s} | {bytes: hex} }
// `content: []` means an explicit empty child list.
const N = (tag, attrs = {}, content) => (content === undefined ? { tag, attrs } : { tag, attrs, content });
const bytes = (u8) => ({ bytes: hex(u8) });
const str = (s) => ({ string: s });

// Input nodes go through the TS encoder with JS values (Uint8Array for bytes).
const toEncodeNode = (n) => {
  const out = { tag: n.tag, attrs: n.attrs };
  const c = n.content;
  if (c === undefined) return out;
  if (Array.isArray(c)) out.content = c.map(toEncodeNode);
  else if (typeof c === "object" && c !== null && "bytes" in c) out.content = unhex(c.bytes);
  else if (typeof c === "object" && c !== null && "string" in c) out.content = c.string;
  else out.content = c;
  return out;
};
const encodeTs = (node) => o.baileys.encodeBinaryNode(toEncodeNode(node));
const encodeWasm = (node) => o.core.encodeNode(toEncodeNode(node));

// Canonicalize a decoded node (TS or WASM) into the fixture shape.
const canonDecoded = (n) => {
  const out = { tag: n.tag, attrs: {} };
  for (const [k, v] of Object.entries(n.attrs ?? {})) out.attrs[k] = String(v);
  const c = n.content;
  if (c === undefined || c === null) return out;
  if (Array.isArray(c)) out.content = c.map(canonDecoded);
  else if (typeof c === "string") out.content = str(c);
  else if (c instanceof Uint8Array || (c && c.type === "Buffer" && Array.isArray(c.data))) {
    out.content = bytes(c instanceof Uint8Array ? c : Buffer.from(c.data));
  } else if (typeof c === "object" && "0" in c) {
    out.content = bytes(Uint8Array.from(Object.values(c)));
  } else out.content = { unknown: String(c) };
  return out;
};

const decodeTs = async (frame) => canonDecoded(await o.baileys.decodeBinaryNode(Buffer.from(frame)));
// The WASM InternalBinaryNode exposes typed getters (Uint8Array / string / array / undefined),
// so read those directly instead of going through toJSON, which turns bytes into {"0": ...}.
const decodeWasm = (frame) => canonDecoded(o.core.decodeNode(frame));

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ------------------------------------------------------------------ cases

const cases = [];
const add = (group, name, node, opts = {}) => cases.push({ group, name, node, ...opts });

// A. minimal shapes
add("shape", "tag_only", N("iq"));
add("shape", "tag_and_empty_attrs", N("ack", {}));
add("shape", "empty_child_list", N("iq", { id: "1" }, []));
add("shape", "one_child", N("iq", { id: "1" }, [N("count")]));
add("shape", "nested_depth_4", N("a", { x: "1" }, [N("b", {}, [N("c", {}, [N("d", { y: "2" }, [N("e")])])])]));

// B. single-byte tokens in tags, attribute keys and attribute values
add("tokens", "attrs_are_tokens", N("message", { type: "text", to: "15550001111@s.whatsapp.net", id: "3EB0C0FFEE" }));
add("tokens", "value_is_token_not_key", N("iq", { type: "get", xmlns: "encrypt" }));
add("tokens", "near_miss_not_tokens", N("message_", { Type: "text", "text ": "x", messages: "messages" }));

// C. every single-byte token as a child tag, and every double-byte token as a child tag
const singleChildren = [];
for (let i = 1; i < SINGLE.length; i++) singleChildren.push(N(SINGLE[i]));
add("tokens", "all_single_byte_tokens_as_tags", N("sweep", {}, singleChildren));
for (let d = 0; d < 4; d++) {
  const kids = [];
  for (let i = 0; i < 256; i++) {
    if (DOUBLE[d][i]) kids.push(N(DOUBLE[d][i]));
  }
  add("tokens", `all_double_byte_dict${d}_as_tags`, N("sweep", {}, kids));
}

// D. JIDs: user, device (AD_JID), LID, hosted, group, broadcast, newsletter, interop-ish strings
add("jid", "user_pn", N("message", { to: "15550001111@s.whatsapp.net" }));
add("jid", "pn_device_2", N("message", { to: "15550001111:2@s.whatsapp.net" }));
add("jid", "pn_device_255", N("message", { to: "15550001111:255@s.whatsapp.net" }));
add("jid", "pn_device_0_decodes_without_suffix", N("message", { to: "15550001111:0@s.whatsapp.net" }));
add("jid", "lid_user", N("message", { to: "123456789012345@lid" }));
add("jid", "lid_device_7", N("message", { to: "123456789012345:7@lid" }));
add("jid", "hosted_device_3", N("message", { to: "15550001111:3@hosted" }));
add("jid", "hosted_lid_user", N("message", { to: "123456789012345@hosted.lid" }));
add("jid", "hosted_lid_device_4", N("message", { to: "123456789012345:4@hosted.lid" }));
add("jid", "group", N("message", { to: "120363000000000001@g.us", participant: "15550001111@s.whatsapp.net" }));
add("jid", "broadcast_status", N("status", { to: "status@broadcast" }));
add("jid", "newsletter", N("message", { to: "120363000000000002@newsletter" }));
add("jid", "empty_user_pair", N("presence", { to: "@s.whatsapp.net" }));
add("jid", "legacy_c_us_spelling", N("message", { to: "15550001111@c.us" }));
add("jid", "unknown_server_kept_verbatim", N("message", { to: "x1@foo.example" }));
add("jid", "lid_in_participant_and_to", N("receipt", { to: "123456789012345:2@lid", participant: "123456789012346@lid" }));

// E. packed nibble and hex strings (length boundaries: 127 packed, 128 raw)
add("packed", "nibble_even_12", N("x", { v: "123456789012" }));
add("packed", "nibble_odd_9", N("x", { v: "123456789" }));
add("packed", "nibble_dash_dot", N("x", { v: "-1.5" }));
add("packed", "nibble_127_chars", N("x", { v: "1234567890".repeat(12) + "1234567" }));
add("packed", "nibble_128_chars_raw", N("x", { v: "1234567890".repeat(12) + "12345678" }));
add("packed", "hex_even", N("x", { v: "ABCDEF0123" }));
add("packed", "hex_odd", N("x", { v: "ABC" }));
add("packed", "hex_127_chars", N("x", { v: "0ABCDEF0123456789".repeat(7) + "ABCDEF0" }));
add("packed", "hex_lowercase_is_raw", N("x", { v: "abcdef" }));
add("packed", "hex_mixed_with_nonhex_raw", N("x", { v: "ABCDEFG" }));
add("packed", "nibble_inside_jid_user", N("message", { to: "15550001111@s.whatsapp.net" }, [N("participant", { jid: "15550001112:12@s.whatsapp.net" })]));

// F. raw binary strings at the length boundaries
add("binary", "attr_empty_string", N("x", { v: "" }));
add("binary", "attr_utf8_multibyte", N("x", { v: "héllo wörld 🌍" }));
add("binary", "attr_len_127_raw", N("x", { v: "a".repeat(127) }));
add("binary", "attr_len_128_raw", N("x", { v: "b".repeat(128) }));
add("binary", "attr_len_255_raw", N("x", { v: "c".repeat(255) }));
add("binary", "attr_len_256_binary20", N("x", { v: "d".repeat(256) }));
add("binary", "attr_len_70000_binary20", N("x", { v: "e".repeat(70000) }));
add("binary", "content_bytes_empty", N("x", {}, bytes(new Uint8Array(0))));
add("binary", "content_bytes_1", N("x", {}, bytes(Uint8Array.from([0x42]))));
add("binary", "content_bytes_255", N("x", {}, bytes(Uint8Array.from({ length: 255 }, (_, i) => i))));
add("binary", "content_bytes_256_binary20", N("x", {}, bytes(Uint8Array.from({ length: 256 }, (_, i) => (i * 7) & 0xff))));
add("binary", "content_bytes_65536", N("x", {}, bytes(Uint8Array.from({ length: 65536 }, (_, i) => (i * 31 + 7) & 0xff))));
// The wire does not tell raw UTF-8 text from bytes: both are BINARY_*. Raw content is
// therefore expected back as bytes. Only a token-valued content decodes as a string.
add("binary", "content_raw_text_is_bytes", N("x", {}, bytes(Buffer.from("hello from a raw child"))));
add("binary", "content_token_text", N("x", {}, str("text")));

// G. attribute and child counts across LIST_8 / LIST_16
const attrs127 = {};
for (let i = 0; i < 127; i++) attrs127[`k${i}`] = `v${i}`;
add("lists", "attrs_127_list8", N("x", attrs127));
const attrs128 = {};
for (let i = 0; i < 128; i++) attrs128[`k${i}`] = `v${i}`;
add("lists", "attrs_128_list16", N("x", attrs128));
const kids = (n) => Array.from({ length: n }, (_, i) => N("item", { i: String(i) }));
add("lists", "children_255_list8", N("list", {}, kids(255)));
add("lists", "children_256_list16", N("list", {}, kids(256)));
add("lists", "children_300_list16", N("list", {}, kids(300)));

// H. zlib-compressed frame (flag 0x02, zlib stream) for a big node
const big = N("compressed", { id: "ZLIB0001" }, kids(400));
add("frames", "zlib_compressed_400_children", big, { compressed: true });
add("frames", "zlib_compressed_small", N("iq", { id: "9", type: "result" }), { compressed: true });

// I. a realistic receive-side stanza, with participant and enc child
add(
  "stanza",
  "encrypted_message_stanza",
  N(
    "message",
    { id: "3EB0A1B2C3D4E5F60718", type: "text", from: "15550001111@s.whatsapp.net", t: "1767000000", notify: "Alice" },
    [
      N("enc", { v: "2", type: "pkmsg", count: "0" }, bytes(Uint8Array.from({ length: 180 }, (_, i) => (i * 13 + 3) & 0xff))),
      N("meta", { polltype: "creation" }),
    ]
  )
);
add(
  "stanza",
  "group_sender_key_stanza",
  N(
    "message",
    { id: "3EB0FFEE01", type: "text", from: "120363000000000001@g.us", participant: "15550001111:4@s.whatsapp.net" },
    [N("enc", { v: "2", type: "skmsg" }, bytes(Uint8Array.from({ length: 64 }, (_, i) => i)))]
  )
);

// J. shapes the TS encoder and the WASM encoder treat differently on purpose or by accident.
// Recorded with both outputs; expected = TS.
add("divergence", "attr_whitespace_only_value", N("x", { v: "   " }));

// ------------------------------------------------------------------ build fixtures

const report = { encoder_divergence: [], decoder_divergence: [], notes: [] };
const outCases = [];

for (const c of cases) {
  const node = c.node;
  let plain;
  let tsFrame;
  try {
    tsFrame = Buffer.from(encodeTs(node));
    plain = tsFrame;
  } catch (e) {
    throw new Error(`TS encode failed for ${c.name}: ${e.message}`);
  }
  const wasmFrame = Buffer.from(encodeWasm(node));

  let frame = plain;
  let compressedFrame;
  if (c.compressed) {
    // plain = [0x00] + list. The frame is [0x02] + zlib(list). Default zlib level.
    const body = plain.subarray(1);
    compressedFrame = Buffer.concat([Buffer.from([0x02]), deflateSync(body)]);
    frame = compressedFrame;
  }

  const decodedTs = await decodeTs(frame);
  const decodedWasm = (() => {
    try {
      return decodeWasm(frame);
    } catch (e) {
      return { error: String(e?.message ?? e) };
    }
  })();

  const canonInput = node;
  const rec = {
    name: c.name,
    group: c.group,
    node: canonInput,
    frame: hex(frame),
    decoded: decodedTs,
  };
  if (c.compressed) rec.plain_frame = hex(plain);
  if (!sameJson(canonInput, decodedTs)) rec.decoded_differs_from_input = true;
  if (!sameJson(decodedWasm, decodedTs)) {
    rec.wasm_decoded = decodedWasm;
    report.decoder_divergence.push(c.name);
  }
  if (!wasmFrame.equals(tsFrame)) {
    rec.wasm_encoded_frame = hex(wasmFrame);
    report.encoder_divergence.push(c.name);
  }
  outCases.push(rec);
}

// BINARY_32 (length >= 1 << 20): too big for JSON, so it goes in its own hex file.
{
  const len = 1 << 20;
  const content = Uint8Array.from({ length: len }, (_, i) => (i * 17 + (i >> 8)) & 0xff);
  const node = N("big", {}, bytes(content));
  const frame = Buffer.from(encodeTs(node));
  const b32 = hex(frame);
  writeFileSync(join(FIXTURES, OUT, "binary32-1mib.hex"), b32 + "\n");
  const decodedTs = await decodeTs(frame);
  const wasmOk = Buffer.from(encodeWasm(node)).equals(frame);
  outCases.push({
    name: "content_bytes_1mib_binary32",
    group: "binary",
    node: { tag: "big", attrs: {}, content: { length: len, pattern: "byte i = (i*17 + (i>>8)) & 0xff, i from 0" } },
    frame_file: "binary32-1mib.hex",
    frame_sha256: hexSha(frame),
    frame_length: frame.length,
    decoded_sha256: hexSha(Buffer.from(decodedTs.content.bytes, "hex")),
    wasm_encoder_matches: wasmOk,
  });
  if (!wasmOk) report.encoder_divergence.push("content_bytes_1mib_binary32");
}

const outCasesDecodeOnly = [];
// Decode-only vectors: INTEROP_JID (245) and FB_JID (246). No encoder in either oracle writes these
// (the TS encoder never emits them; the WASM encoder takes only strings), so the frames are built by
// hand from the token table. Expected = TS decode; WASM recorded beside it.
//   message to=<value>, list size 3 (tag, key, value):  f8 03 13 11 <value>
{
  const user = Buffer.from("u1");
  const raw = (b) => Buffer.concat([Buffer.from([0xfc, b.length]), b]);
  const u16 = (v) => Buffer.from([(v >> 8) & 0xff, v & 0xff]);
  const head = Buffer.from([0x00, 0xf8, 0x03, 0x13, 0x11]);
  const interopWithServer = Buffer.concat([head, Buffer.from([0xf5]), raw(user), u16(5), u16(7), raw(Buffer.from("interop"))]);
  const interopNoServer = Buffer.concat([head, Buffer.from([0xf5]), raw(user), u16(5), u16(7)]);
  const messenger = Buffer.concat([head, Buffer.from([0xf6]), raw(user), u16(5), raw(Buffer.from("msgr"))]);
  const decodeOnly = [
    { name: "interop_jid_with_server", frame: interopWithServer, note: "INTEROP_JID: user, u16 device, u16 integrator, server 'interop' (the form the Rust decoder reads)" },
    { name: "interop_jid_without_server", frame: interopNoServer, note: "INTEROP_JID without the trailing server (the form the Rust writer emits)" },
    { name: "fb_jid_messenger", frame: messenger, note: "FB_JID (246): user, u16 device, server 'msgr'" },
  ];
  for (const d of decodeOnly) {
    let tsDecoded;
    try {
      tsDecoded = canonDecoded(await o.baileys.decodeBinaryNode(d.frame));
    } catch (e) {
      tsDecoded = { error: String(e?.message ?? e) };
    }
    let wasmDecoded;
    try {
      wasmDecoded = decodeWasm(d.frame);
    } catch (e) {
      wasmDecoded = { error: String(e?.message ?? e) };
    }
    const wasmMatches = sameJson(wasmDecoded, tsDecoded);
    if (!wasmMatches) report.decoder_divergence.push(d.name);
    outCasesDecodeOnly.push({
      name: d.name,
      group: "interop",
      decode_only: true,
      note: d.note,
      frame: hex(d.frame),
      decoded: tsDecoded,
      wasm_decoded: wasmDecoded,
      wasm_matches_ts: wasmMatches,
    });
  }
}

// Error vectors: the TS decoder's verdict is the expectation.
const errorInputs = [
  { name: "err_truncated_message", frame: encodeTs(N("message", { to: "15550001111@s.whatsapp.net" })).subarray(0, -1) },
  { name: "err_zlib_garbage", frame: Buffer.from([0x02, 0xde, 0xad, 0xbe, 0xef]) },
  { name: "err_unknown_single_token_0xf0", frame: Buffer.from([0x00, 0xf8, 0x01, 0xf0]) },
  { name: "err_empty_frame", frame: Buffer.alloc(0) },
];
for (const e of errorInputs) {
  let tsResult;
  try {
    tsResult = { ok: await decodeTs(e.frame) };
  } catch (err) {
    tsResult = { error: String(err?.message ?? err) };
  }
  let wasmResult;
  try {
    wasmResult = { ok: decodeWasm(e.frame) };
  } catch (err) {
    wasmResult = { error: String(err?.message ?? err) };
  }
  outCases.push({
    name: e.name,
    group: "errors",
    frame: hex(e.frame),
    expect: tsResult.error !== undefined ? "error" : "ok",
    ts: tsResult,
    wasm: wasmResult,
  });
}

outCases.push(...outCasesDecodeOnly);

writeJson(`${OUT}/cases.json`, {
  format: "blood-oracle/wabinary/v1",
  dict_version: o.protoBinary.dictVersion ?? 3,
  oracle: {
    baileys: readPkgJson("baileys").version,
    "baileys-core": readPkgJson("baileys-core").version,
    protococktail: readPkgJson("protococktail").version,
    node: process.version,
  },
  seed_label: "wabinary",
  token_tables: "tokens.json (wacore) is authoritative for the WASM oracle; tokens-protococktail-check.json says whether TS agrees",
  divergence: report,
  cases: outCases,
});

writeJson(`${OUT}/divergence-summary.json`, {
  encoder_divergence: [...new Set(report.encoder_divergence)],
  decoder_divergence: [...new Set(report.decoder_divergence)],
  token_tables_identical: tokenCheck.dictionaries_identical,
});

console.log(
  `wabinary: ${outCases.length} cases, encoder divergence ${new Set(report.encoder_divergence).size}, decoder divergence ${new Set(report.decoder_divergence).size}, tokens identical=${tokenCheck.dictionaries_identical}`
);

function hexSha(buf) {
  return createHash("sha256").update(buf).digest("hex");
}
