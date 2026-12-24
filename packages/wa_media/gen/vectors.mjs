// Emits packages/wa_media/media_vectors_tests.blood: encrypted WhatsApp media, one or more
// vectors per media type, made by Baileys 7.3.0 itself.
//
// Each vector is made twice, and both must agree byte for byte:
//   1. node:crypto, written from Baileys' Utils/messages-media.ts (getMediaKeys, encryptedStream):
//      HKDF-SHA256(mediaKey, 112, info) -> iv | cipherKey | macKey, AES-256-CBC with PKCS#7,
//      MAC = first 10 bytes of HMAC-SHA256(macKey, iv || ciphertext), file = ciphertext || MAC,
//      fileEncSha256 = SHA-256(file), fileSha256 = SHA-256(plaintext).
//   2. Baileys: getMediaKeys and encryptedStream, loaded from the oracle install.
//
// Usage:
//   node packages/wa_media/gen/vectors.mjs
//
// ORACLE_DIR overrides the oracle install (default: the main checkout's .tmp.dontcommit/oracle).
// Baileys writes its encrypted file under os.tmpdir(); set TMPDIR to a scratch directory.
// Every key and plaintext is derived from a fixed label, so the output is reproducible.
// All keys are test keys.

import { createCipheriv, createHash, createHmac, hkdfSync } from "node:crypto";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const PKG = resolve(here, "..");
const OUT = join(PKG, "media_vectors_tests.blood");
const ORACLE_DIR =
  process.env.ORACLE_DIR ??
  new URL("../../../.tmp.dontcommit/oracle", import.meta.url).pathname;
const pkgUrl = (rel) => pathToFileURL(join(ORACLE_DIR, "node_modules", rel)).href;

const media = await import(pkgUrl("baileys/lib/Utils/messages-media.js"));
const defaults = await import(pkgUrl("baileys/lib/Defaults/index.js"));
const { MEDIA_HKDF_KEY_MAPPING, MEDIA_HKDF_INFO_OVERRIDES } = defaults;

// Blood enum variant for each Baileys media type. The generator stops if the sets differ.
const VARIANT = {
  audio: "Audio",
  document: "Document",
  gif: "Gif",
  image: "Image",
  ppic: "Ppic",
  product: "Product",
  ptt: "Ptt",
  sticker: "Sticker",
  video: "Video",
  "thumbnail-document": "ThumbnailDocument",
  "thumbnail-image": "ThumbnailImage",
  "thumbnail-video": "ThumbnailVideo",
  "thumbnail-link": "ThumbnailLink",
  "md-msg-hist": "MdMsgHist",
  "md-app-state": "MdAppState",
  "product-catalog-image": "ProductCatalogImage",
  "payment-bg-image": "PaymentBgImage",
  ptv: "Ptv",
  "biz-cover-photo": "BizCoverPhoto",
  "group-history": "GroupHistory",
  "sticker-pack": "StickerPack",
  "thumbnail-sticker-pack": "ThumbnailStickerPack",
  "chat-wallpaper-image": "ChatWallpaperImage",
};

// Types in baileys' source tree (src/Defaults/index.ts, the checkout in .tmp.dontcommit) that the
// npm 7.3.0 release does not have yet. They are checked with node:crypto only, and labelled so.
const SOURCE_ONLY = { "chat-wallpaper-image": "Chat Wallpaper" };

const KEY_MAPPING = { ...MEDIA_HKDF_KEY_MAPPING, ...SOURCE_ONLY };
const oracleTypes = Object.keys(KEY_MAPPING).sort();
const knownTypes = Object.keys(VARIANT).sort();
if (JSON.stringify(oracleTypes) !== JSON.stringify(knownTypes)) {
  throw new Error(`media types differ: mapping=${oracleTypes} blood=${knownTypes}`);
}

const sha256 = (data) => createHash("sha256").update(data).digest();

// HKDF info, written from the key mapping and the info overrides.
const hkdfInfo = (type) =>
  MEDIA_HKDF_INFO_OVERRIDES[type] ?? `WhatsApp ${KEY_MAPPING[type]} Keys`;

// The node:crypto side, following messages-media.ts line for line.
function encryptLikeBaileys(plain, mediaKey, type) {
  const expanded = Buffer.from(
    hkdfSync("sha256", mediaKey, Buffer.alloc(0), Buffer.from(hkdfInfo(type)), 112),
  );
  const iv = expanded.subarray(0, 16);
  const cipherKey = expanded.subarray(16, 48);
  const macKey = expanded.subarray(48, 80);
  const cipher = createCipheriv("aes-256-cbc", cipherKey, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const mac = createHmac("sha256", macKey).update(iv).update(ciphertext).digest().subarray(0, 10);
  const file = Buffer.concat([ciphertext, mac]);
  return {
    iv,
    cipherKey,
    macKey,
    file,
    fileEncSha256: sha256(file),
    fileSha256: sha256(plain),
  };
}

// Labelled, reproducible bytes.
function labelled(label, n) {
  let out = Buffer.alloc(0);
  let block = sha256(Buffer.from(label));
  while (out.length < n) {
    out = Buffer.concat([out, block]);
    block = sha256(block);
  }
  return out.subarray(0, n);
}

const SIZES = [0, 16, 37]; // empty, one full block (full padding block), unaligned

const vectors = [];
for (const type of oracleTypes) {
  for (const [i, size] of SIZES.entries()) {
    const mediaKey = labelled(`wa_media vector key ${type} ${i}`, 32);
    const plain = labelled(`wa_media vector plain ${type} ${i} ${size}`, size);
    const ours = encryptLikeBaileys(plain, mediaKey, type);

    // Baileys' own key derivation and encryption must match the node side.
    if (!(type in SOURCE_ONLY)) {
      const oracleKeys = await media.getMediaKeys(mediaKey, type);
      for (const [name, value] of [
        ["iv", ours.iv],
        ["cipherKey", ours.cipherKey],
        ["macKey", ours.macKey],
      ]) {
        if (!Buffer.from(oracleKeys[name]).equals(value)) {
          throw new Error(`${type}: getMediaKeys.${name} differs from node:crypto`);
        }
      }

      const enc = await media.encryptedStream(plain, type, { mediaKey });
      const file = readFileSync(enc.encFilePath);
      unlinkSync(enc.encFilePath);
      if (!file.equals(ours.file)) {
        throw new Error(`${type} size ${size}: encryptedStream file differs from node:crypto`);
      }
      if (!Buffer.from(enc.fileEncSha256).equals(ours.fileEncSha256)) {
        throw new Error(`${type} size ${size}: fileEncSha256 differs`);
      }
      if (!Buffer.from(enc.fileSha256).equals(ours.fileSha256)) {
        throw new Error(`${type} size ${size}: fileSha256 differs`);
      }
    }

    vectors.push({
      type,
      size,
      key: mediaKey,
      plain,
      file: ours.file,
      fileEncSha256: ours.fileEncSha256,
      fileSha256: ours.fileSha256,
    });
  }
}

// One sample for the negative tests in decrypt_tests.blood.
const sampleKey = labelled("wa_media negative sample key", 32);
const samplePlain = Buffer.from("wa_media negative sample");
const sample = encryptLikeBaileys(samplePlain, sampleKey, "image");
const sampleEnc = await media.encryptedStream(samplePlain, "image", { mediaKey: sampleKey });
const sampleFile = readFileSync(sampleEnc.encFilePath);
unlinkSync(sampleEnc.encFilePath);
if (!sampleFile.equals(sample.file)) {
  throw new Error("negative sample: encryptedStream file differs from node:crypto");
}

const hex = (b) => Buffer.from(b).toString("hex");
const bloodString = (s) => `"${s}"`;

const lines = [];
lines.push(
  "// GENERATED by packages/wa_media/gen/vectors.mjs from Baileys 7.3.0 (getMediaKeys, encryptedStream).",
  "// chat-wallpaper-image is not in 7.3.0; its vectors come from node:crypto and Baileys' source.",
  "// Do not edit. Every value is a test key; see the generator for how each one is derived.",
  "namespace wa_media;",
  "",
);

lines.push(
  "priv fn media_sample_key() -> str {",
  `    ${bloodString(hex(sampleKey))}`,
  "}",
  "",
  "priv fn media_sample_file() -> str {",
  `    ${bloodString(hex(sample.file))}`,
  "}",
  "",
  "priv fn media_sample_enc_sha256() -> str {",
  `    ${bloodString(hex(sample.fileEncSha256))}`,
  "}",
  "",
  "priv fn media_sample_plain_sha256() -> str {",
  `    ${bloodString(hex(sample.fileSha256))}`,
  "}",
  "",
  "priv fn media_sample_plain() -> str {",
  `    ${bloodString(hex(samplePlain))}`,
  "}",
  "",
);

for (const type of oracleTypes) {
  const group = vectors.filter((v) => v.type === type);
  const origin = type in SOURCE_ONLY ? "Baileys source, node:crypto only" : "Baileys 7.3.0";
  lines.push(`test "${origin} media vectors: ${type}" {`);
  for (const v of group) {
    lines.push(
      `    check_media_vector(MediaType.${VARIANT[type]}, ${bloodString(hex(v.key))}, ${bloodString(hex(v.file))}, ${bloodString(hex(v.fileEncSha256))}, ${bloodString(hex(v.fileSha256))}, ${bloodString(hex(v.plain))})`,
    );
  }
  lines.push("}", "");
}

writeFileSync(OUT, lines.join("\n"));
console.log(`wrote ${OUT}: ${vectors.length} vectors over ${oracleTypes.length} media types`);
console.log(`oracle ${ORACLE_DIR} baileys 7.3.0`);
