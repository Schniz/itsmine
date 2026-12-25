// Writes the wire vectors that the wa_proto tests check against, using the official protobufjs
// encoder (protococktail, generated from WAProto.proto). Run with `npm run generate` from this
// directory; it writes ../vectors_tests.blood. Pass `--dump` to print each vector's decoded object.
//
// Every vector is encoded by protobufjs, then decoded back by protobufjs, so a vector that the
// official codec cannot round-trip never reaches the Blood tests.
import { writeFileSync } from 'node:fs'
import { proto } from 'protococktail'

const out = process.argv.find((a, i) => i >= 2 && !a.startsWith('--')) ?? '../vectors_tests.blood'
const dump = process.argv.includes('--dump')

/** Deterministic bytes: `n` bytes, pattern derived from `seed`. */
const bytes = (n, seed) => Uint8Array.from({ length: n }, (_, i) => (seed * 31 + i * 7 + 3) & 0xff)
const hex = (u8) => Buffer.from(u8).toString('hex')

const JID = '15551234567@s.whatsapp.net'
const LID = '100000012345678@lid'
const messageKey = { remoteJid: JID, fromMe: false, id: '3EB0C767D0D0A4E3B1C2', participant: '15557654321@s.whatsapp.net' }

/** @type {Array<{name: string, encoded: Uint8Array, dump?: unknown}>} */
const vectors = []
const add = (name, codec, value) => {
  const encoded = codec.encode(value).finish()
  // The vector must round-trip through the official decoder before it is written.
  codec.decode(encoded)
  vectors.push({ name, encoded, dump: codec.toObject(codec.decode(encoded), { defaults: false, bytes: String }) })
}

// ---- Noise handshake ------------------------------------------------------------------------
add('hs_server_hello', proto.HandshakeMessage, {
  serverHello: { ephemeral: bytes(32, 1), static: bytes(48, 2), payload: bytes(100, 3) },
})
add('hs_client_hello', proto.HandshakeMessage, {
  clientHello: { ephemeral: bytes(32, 4), useExtended: true, pqMode: 2, sendServerHelloPaddedBytes: false },
})
add('hs_client_finish', proto.HandshakeMessage, {
  clientFinish: { static: bytes(48, 5), payload: bytes(64, 6), simulateXxkemFs: false },
})

// ---- Certificate chain ----------------------------------------------------------------------
const details = (serial, issuer, seed) =>
  proto.CertChain.NoiseCertificate.Details.encode({
    serial,
    issuerSerial: issuer,
    key: bytes(32, seed),
    notBefore: 1700000000,
    notAfter: 4102444800,
  }).finish()
add('cert_chain', proto.CertChain, {
  leaf: { details: details(7, 6, 8), signature: bytes(64, 9) },
  intermediate: { details: details(6, 0, 10), signature: bytes(64, 11) },
})

// ---- ADV device identity --------------------------------------------------------------------
const deviceIdentity = proto.ADVDeviceIdentity.encode({
  rawId: 1234,
  timestamp: 1700000000,
  keyIndex: 7,
  accountType: 2,
  deviceType: 1,
}).finish()
add('adv_device_identity', proto.ADVDeviceIdentity, {
  rawId: 1234,
  timestamp: 1700000000,
  keyIndex: 7,
  accountType: 2,
  deviceType: 1,
})
add('adv_signed_device_identity', proto.ADVSignedDeviceIdentity, {
  details: deviceIdentity,
  accountSignatureKey: bytes(32, 12),
  accountSignature: bytes(64, 13),
  deviceSignature: bytes(64, 14),
})
// Baileys' encodeSignedDeviceIdentity(account, false): the key is dropped, not sent empty.
add('adv_signed_device_identity_no_key', proto.ADVSignedDeviceIdentity, {
  details: deviceIdentity,
  accountSignature: bytes(64, 13),
  deviceSignature: bytes(64, 14),
})
add('adv_signed_device_identity_hmac', proto.ADVSignedDeviceIdentityHMAC, {
  details: deviceIdentity,
  hmac: bytes(32, 15),
  accountType: 1,
})
add('adv_key_index_list', proto.ADVKeyIndexList, {
  rawId: 9,
  timestamp: 1700000000000,
  currentIndex: 5,
  validIndexes: [1, 2, 300],
  accountType: 1,
})

// ---- ClientPayload (what the client sends) --------------------------------------------------
const userAgent = {
  appVersion: { primary: 2, secondary: 3000, tertiary: 1038141400 },
  platform: 14,
  releaseChannel: 0,
  osVersion: '0.1',
  device: 'Desktop',
  osBuildNumber: '0.1',
  localeLanguageIso6391: 'en',
  mnc: '000',
  mcc: '000',
  localeCountryIso31661Alpha2: 'US',
}
add('client_payload_login', proto.ClientPayload, {
  connectType: 1,
  connectReason: 1,
  userAgent,
  webInfo: { webSubPlatform: 0 },
  pushName: 'Gal',
  passive: true,
  pull: true,
  username: 15551234567,
  device: 0,
  lidDbMigrated: false,
})
const registrationDeviceProps = {
  os: 'Chrome',
  version: { primary: 10, secondary: 15, tertiary: 7 },
  platformType: 7,
  requireFullSync: false,
  historySyncConfig: {
    storageQuotaMb: 10240,
    inlineInitialPayloadInE2EeMsg: true,
    supportCallLogHistory: false,
    supportBotUserAgentChatHistory: true,
    supportCagReactionsAndPolls: true,
    supportBizHostedMsg: true,
    supportRecentSyncChunkMessageCountTuning: true,
    supportHostedGroupMsg: true,
    supportFbidBotChatHistory: true,
    supportMessageAssociation: true,
    supportGroupHistory: true,
  },
}
add('device_props_registration', proto.DeviceProps, registrationDeviceProps)
add('client_payload_registration', proto.ClientPayload, {
  connectType: 1,
  connectReason: 1,
  userAgent,
  webInfo: { webSubPlatform: 5 },
  passive: false,
  pull: false,
  devicePairingData: {
    buildHash: bytes(16, 16),
    deviceProps: proto.DeviceProps.encode(registrationDeviceProps).finish(),
    eRegid: bytes(4, 17),
    eKeytype: Uint8Array.of(5),
    eIdent: bytes(32, 18),
    eSkeyId: bytes(3, 19),
    eSkeyVal: bytes(32, 20),
    eSkeySig: bytes(64, 21),
  },
})
add('device_props', proto.DeviceProps, {
  os: 'Chrome',
  version: { primary: 10, secondary: 15, tertiary: 7 },
  platformType: 7,
  requireFullSync: true,
  historySyncConfig: { storageQuotaMb: 10240, recentSyncDaysLimit: 0, supportDraftSync: true },
  deviceName: 'laptop',
})

// ---- Message --------------------------------------------------------------------------------
const ctx = { stanzaId: '3EB0QUOTED', participant: '15557654321@s.whatsapp.net', quotedMessage: { conversation: 'original' }, remoteJid: JID, mentionedJid: [JID, LID], forwardingScore: 2, isForwarded: true, expiration: 604800 }

add('message_conversation', proto.Message, { conversation: 'hello 👋' })
add('message_extended_text_reply', proto.Message, { extendedTextMessage: { text: 'yes', contextInfo: ctx } })
add('message_image', proto.Message, {
  imageMessage: {
    url: 'https://mmg.whatsapp.net/v/t62.7118-24/abc.enc',
    mimetype: 'image/jpeg',
    caption: 'sunset',
    fileSha256: bytes(32, 30),
    fileLength: 5000000000,
    height: 1080,
    width: 1920,
    mediaKey: bytes(32, 31),
    fileEncSha256: bytes(32, 32),
    directPath: '/v/t62.7118-24/abc.enc?ccb=11-4',
    mediaKeyTimestamp: 1700000000,
    jpegThumbnail: bytes(20, 33),
    contextInfo: { stanzaId: 'STANZA-IMG' },
    viewOnce: true,
  },
})
add('message_video', proto.Message, {
  videoMessage: {
    url: 'https://mmg.whatsapp.net/v/t62.7161-24/vid.enc',
    mimetype: 'video/mp4',
    fileSha256: bytes(32, 40),
    fileLength: 12345678,
    seconds: 14,
    mediaKey: bytes(32, 41),
    caption: 'clip',
    gifPlayback: false,
    height: 720,
    width: 1280,
    fileEncSha256: bytes(32, 42),
    directPath: '/v/t62.7161-24/vid.enc',
    mediaKeyTimestamp: 1700000001,
  },
})
add('message_audio', proto.Message, {
  audioMessage: {
    url: 'https://mmg.whatsapp.net/v/t62.7117-24/aud.enc',
    mimetype: 'audio/ogg; codecs=opus',
    fileSha256: bytes(32, 50),
    fileLength: 4242,
    seconds: 9,
    ptt: true,
    mediaKey: bytes(32, 51),
    fileEncSha256: bytes(32, 52),
    directPath: '/v/t62.7117-24/aud.enc',
    mediaKeyTimestamp: 1700000002,
    waveform: bytes(64, 53),
    viewOnce: false,
  },
})
add('message_document', proto.Message, {
  documentMessage: {
    url: 'https://mmg.whatsapp.net/v/t62.7119-24/doc.enc',
    mimetype: 'application/pdf',
    title: 'Invoice',
    fileSha256: bytes(32, 60),
    fileLength: 98765,
    pageCount: 3,
    mediaKey: bytes(32, 61),
    fileName: 'invoice-2026.pdf',
    fileEncSha256: bytes(32, 62),
    directPath: '/v/t62.7119-24/doc.enc',
    mediaKeyTimestamp: 1700000003,
    caption: 'see attached',
  },
})
add('message_sticker', proto.Message, {
  stickerMessage: {
    url: 'https://mmg.whatsapp.net/v/t62.7118-24/stk.enc',
    fileSha256: bytes(32, 70),
    fileEncSha256: bytes(32, 71),
    mediaKey: bytes(32, 72),
    mimetype: 'image/webp',
    height: 512,
    width: 512,
    directPath: '/v/t62.7118-24/stk.enc',
    fileLength: 2048,
    mediaKeyTimestamp: 1700000004,
    isAnimated: true,
  },
})
add('message_reaction', proto.Message, {
  reactionMessage: { key: messageKey, text: '👍', senderTimestampMs: 1700000000123 },
})
add('message_protocol_revoke', proto.Message, {
  protocolMessage: { key: messageKey, type: 0 },
})
add('message_protocol_edit', proto.Message, {
  protocolMessage: { key: messageKey, type: 14, editedMessage: { conversation: 'edited text' }, timestampMs: 1700000005000 },
})
add('message_protocol_history_sync', proto.Message, {
  protocolMessage: {
    type: 5,
    historySyncNotification: {
      fileSha256: bytes(32, 80),
      fileLength: 777777,
      mediaKey: bytes(32, 81),
      fileEncSha256: bytes(32, 82),
      directPath: '/v/t62.7119-24/hist.enc',
      syncType: 3,
      chunkOrder: 2,
      progress: 40,
      oldestMsgInChunkTimestampSec: 1690000000,
      initialHistBootstrapInlinePayload: bytes(12, 83),
      peerDataRequestSessionId: 'peer-session-1',
    },
  },
})
add('message_protocol_app_state_key_share', proto.Message, {
  protocolMessage: {
    type: 6,
    appStateSyncKeyShare: {
      keys: [
        {
          keyId: { keyId: bytes(6, 90) },
          keyData: { keyData: bytes(32, 91), fingerprint: { rawId: 3, currentIndex: 4, deviceIndexes: [0, 1, 2] }, timestamp: 1700000006 },
        },
        { keyId: { keyId: bytes(6, 92) }, keyData: { keyData: bytes(32, 93), timestamp: 1700000007 } },
      ],
    },
  },
})
add('message_sender_key_distribution', proto.Message, {
  senderKeyDistributionMessage: { groupId: JID, axolotlSenderKeyDistributionMessage: bytes(40, 100) },
})
add('message_device_sent', proto.Message, {
  deviceSentMessage: { destinationJid: JID, message: { conversation: 'sent from my phone' }, phash: '2:abc==' },
})
add('message_ephemeral', proto.Message, { ephemeralMessage: { message: { conversation: 'disappears' } } })
add('message_view_once_v2', proto.Message, {
  viewOnceMessageV2: { message: { imageMessage: { url: 'https://mmg.whatsapp.net/v/x', mimetype: 'image/jpeg', viewOnce: true } } },
})
add('message_contact', proto.Message, {
  contactMessage: { displayName: 'Ada', vcard: 'BEGIN:VCARD\nVERSION:3.0\nEND:VCARD', isSelfContact: false },
})
add('message_contacts_array', proto.Message, {
  contactsArrayMessage: {
    displayName: 'Two people',
    contacts: [{ displayName: 'Ada', vcard: 'BEGIN:VCARD' }, { displayName: 'Lin', vcard: 'BEGIN:VCARD 2' }],
  },
})
add('message_location', proto.Message, {
  locationMessage: {
    degreesLatitude: 37.7749,
    degreesLongitude: -122.4194,
    name: 'Ferry Building',
    address: 'San Francisco',
    isLive: false,
    accuracyInMeters: 5,
    speedInMps: 1.5,
    degreesClockwiseFromMagneticNorth: 270,
    comment: 'meet here',
  },
})
add('message_live_location', proto.Message, {
  liveLocationMessage: {
    degreesLatitude: -33.8688,
    degreesLongitude: 151.2093,
    accuracyInMeters: 12,
    speedInMps: 0.25,
    caption: 'on my way',
    sequenceNumber: 42,
    timeOffset: 60,
  },
})
add('message_poll_creation', proto.Message, {
  pollCreationMessage: {
    encKey: bytes(32, 110),
    name: 'Lunch?',
    options: [{ optionName: 'pizza', optionHash: 'h1' }, { optionName: 'sushi', optionHash: 'h2', optionDatetime: 5 }],
    selectableOptionsCount: 1,
    pollType: 1,
    endTime: 1700086400,
    hideParticipantName: true,
  },
})
// Field 900 (varint), 901 (length-delimited), 902 (fixed64), 903 (fixed32) are unknown to the
// codec and must be skipped. Appended by hand because protobufjs drops unknown fields on encode.
{
  const known = proto.Message.encode({ conversation: 'with unknown fields' }).finish()
  const unknown = Uint8Array.from([
    0xa0, 0x38, 0x2a, // 900 varint 42 (0xa0 0x38 = key 7200 = 900<<3|0)
    0xaa, 0x38, 0x03, 0x61, 0x62, 0x63, // 901 length-delimited "abc" (key 7210 = 901<<3|2)
    0xb1, 0x38, 0x01, 0, 0, 0, 0, 0, 0, 0, // 902 fixed64 1 (key 7217 = 902<<3|1)
    0xbd, 0x38, 0x02, 0, 0, 0, // 903 fixed32 2 (key 7224 = 903<<3|5)
  ])
  const merged = new Uint8Array(known.length + unknown.length)
  merged.set(known, 0)
  merged.set(unknown, known.length)
  vectors.push({ name: 'message_unknown_fields', encoded: merged, dump: proto.Message.toObject(proto.Message.decode(merged), { defaults: false }) })
}

// ---- History sync ---------------------------------------------------------------------------
const webMessage = {
  key: messageKey,
  message: { conversation: 'from history' },
  messageTimestamp: 1700000010,
  status: 4,
  participant: '15557654321@s.whatsapp.net',
  pushName: 'Ada',
  messageC2STimestamp: 1700000011,
  ephemeralDuration: 86400,
  labels: ['work'],
}
add('history_sync_push_names', proto.HistorySync, {
  syncType: 4,
  pushnames: [{ id: JID, pushname: 'Gal' }, { id: LID, pushname: 'Ada' }],
})
add('history_sync_bootstrap', proto.HistorySync, {
  syncType: 0,
  chunkOrder: 1,
  progress: 50,
  conversations: [
    {
      id: JID,
      messages: [{ message: webMessage, msgOrderId: 1 }],
      unreadCount: 3,
      conversationTimestamp: 1700000012,
      name: 'Family',
      pHash: '2:hash',
      archived: true,
      pinned: 1,
      muteEndTime: 1800000000,
      displayName: 'Family group',
      pnJid: JID,
      lidJid: LID,
      username: 'family',
      endOfHistoryTransfer: false,
      ephemeralExpiration: 604800,
    },
    { id: LID, readOnly: true, lastMsgTimestamp: 1700000013 },
  ],
  statusV3Messages: [{ key: { remoteJid: 'status@broadcast', fromMe: true, id: 'STATUS1' }, message: { conversation: 'status' }, status: 2 }],
  pushnames: [{ id: JID, pushname: 'Gal' }],
})

// ---- Output ---------------------------------------------------------------------------------
if (dump) {
  for (const v of vectors) console.error(v.name, JSON.stringify(v.dump))
}

const lines = [
  '// Generated by vectors/gen_vectors.mjs from protococktail 3.1058448691.0 (WAProto.proto). Do not edit.',
  '// Each vector is protobufjs output; the Blood tests assert the decoder and encoder against these bytes.',
  '/// Generated WAProto test vectors and helpers from protococktail protobufjs output.',
  'namespace wa_proto;',
  '',
  'fn nibble(c: u8) -> u8 {',
  '    if c >= 48u8 && c <= 57u8 { c - 48u8 } else if c >= 97u8 && c <= 102u8 { c - 87u8 } else { 0u8 }',
  '}',
  '',
  '/// Decodes lowercase hex. Odd trailing nibble is ignored; vectors are always even length.',
  'pub fn unhex(s: str) -> Vec<u8> {',
  '    let out: Vec<u8> = []',
  '    let i: u64 = 0',
  '    while i + 1 < s.len() {',
  '        out.push(nibble(s.byte(i)) * 16u8 + nibble(s.byte(i + 1)))',
  '        i += 2',
  '    }',
  '    out',
  '}',
  '',
  '/// True when `got` is exactly the bytes of the hex string `want`.',
  'pub fn same_as_hex(got: [u8], want: str) -> bool {',
  '    let w: Vec<u8> = unhex(want)',
  '    if w.len() != got.len() { return false }',
  '    let i: u64 = 0',
  '    while i < got.len() {',
  '        if got[i] != w[i] { return false }',
  '        i += 1',
  '    }',
  '    true',
  '}',
  '',
  '/// The bytes `vectors/gen_vectors.mjs` fills in for `bytes(n, seed)`.',
  'pub fn pattern(n: u64, seed: u64) -> Vec<u8> {',
  '    let out: Vec<u8> = []',
  '    let i: u64 = 0',
  '    while i < n {',
  '        out.push(((seed * 31u64 + 3u64 + i * 7u64) & 255u64).to_u8())',
  '        i += 1',
  '    }',
  '    out',
  '}',
  '',
]
for (const v of vectors) {
  lines.push(`pub fn vector_${v.name}() -> str {`)
  lines.push(`    "${hex(v.encoded)}"`)
  lines.push('}')
  lines.push('')
}
writeFileSync(out, lines.join('\n'))
console.error(`wrote ${vectors.length} vectors to ${out}`)
