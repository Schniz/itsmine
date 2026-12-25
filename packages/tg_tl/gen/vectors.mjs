// Writes fixtures/telegram/tl/*.tsv. Run from this directory: npm ci && node vectors.mjs
//
// constructors.tsv: two values of every constructor, one with every optional field and one with
// none. Each line is: name, serialized hex, FNV-1a 64 of the canonical dump of the value.
// requests.tsv: one call of every method that tg_tl encodes. Each line is: name, serialized hex.
//
// `node vectors.mjs --dump <name>` prints the dumps of one constructor, to compare with a failure.

import { mkdirSync, writeFileSync } from 'node:fs'
import { camel, entries, hex, idMismatches, Long, serialize } from './mtcute.mjs'

if (idMismatches.length) console.warn(`ids that differ from their CRC32: ${idMismatches.join(' ')}`)

const types = entries.filter((e) => e.kind === 'class')
const byName = new Map(types.map((e) => [e.name, e]))
const unions = new Map()
for (const e of types) unions.set(e.type, [...(unions.get(e.type) ?? []), e])

// The number of nested objects that the smallest value of a constructor needs.
const cost = new Map()
const unionCost = (type) => Math.min(...unions.get(type).map((e) => cost.get(e.name) ?? Infinity))
for (let changed = true; changed;) {
  changed = false
  for (const e of types) {
    let total = 1
    for (const a of e.arguments) {
      const m = a.typeModifiers
      if (a.type === '#' || m?.predicate || m?.isVector || m?.isBareVector) continue
      if (byName.has(a.type)) total += cost.get(a.type) ?? Infinity
      else if (unions.has(a.type)) total += unionCost(a.type)
    }
    if (total < (cost.get(e.name) ?? Infinity)) {
      cost.set(e.name, total)
      changed = true
    }
  }
}
const smallest = (type) => unions.get(type).reduce((a, b) => (cost.get(a.name) <= cost.get(b.name) ? a : b))

// A fixed sequence, so that a second run writes the same files.
let state = 0x2545f4914f6cdd1dn
const next = () => {
  state ^= (state << 13n) & 0xffffffffffffffffn
  state ^= state >> 7n
  state ^= (state << 17n) & 0xffffffffffffffffn
  return state
}
const random = (n) => Number(next() % BigInt(n))
const bytes = (n) => Uint8Array.from({ length: n }, () => random(256))

// Lengths around the one-byte / four-byte header and the padding.
const stringLengths = [0, 1, 2, 3, 4, 5, 7, 11]
const texts = ['', 'a', 'שלום', 'hi 👋', 'tab\there', 'nul\u0000', 'é', '"q"\n']

function scalar(type, big) {
  switch (type) {
    case 'int':
      return [0, 1, -1, 2147483647, -2147483648, random(1000000)][random(6)]
    case 'long':
      return [Long.ZERO, Long.ONE, Long.NEG_ONE, Long.MAX_VALUE, Long.MIN_VALUE, Long.fromString(String(next() >> 2n))][random(6)]
    case 'double':
      return [0, -1.5, 32.0853, 1e300][random(4)]
    case 'string':
      return big ? 'x'.repeat(254 + random(40)) : texts[random(texts.length)]
    case 'bytes':
      return bytes(big ? 254 + random(40) : stringLengths[random(stringLengths.length)])
    case 'int128':
      return bytes(16)
    case 'int256':
      return bytes(32)
    case 'Bool':
      return random(2) === 1
    default:
      return undefined
  }
}

// One value of `type`, which is a primitive, a type or a bare constructor.
function value(type, big) {
  const primitive = scalar(type, big)
  if (primitive !== undefined) return primitive
  const entry = byName.get(type) ?? smallest(type)
  return object(entry, false, false)
}

function object(entry, full, top) {
  const out = { _: entry.name }
  for (const a of entry.arguments) {
    const m = a.typeModifiers
    if (a.type === '#') continue
    if (m?.predicate && !full) continue
    const name = camel(a.name)
    if (a.type === 'true') {
      out[name] = true
    } else if (m?.isVector || m?.isBareVector) {
      // An optional vector that is empty would clear its flag.
      const length = m.predicate ? 1 + random(2) : top ? 2 : 0
      out[name] = Array.from({ length }, () => value(a.type, false))
    } else {
      // One long string now and then covers the four-byte header.
      out[name] = value(a.type, top && random(40) === 0)
    }
  }
  return out
}

const signedLong = (v) => new Long(v.low, v.high, false).toString()
const doubleBits = (v) => {
  const view = new DataView(new ArrayBuffer(8))
  view.setFloat64(0, v, true)
  return view.getBigUint64(0, true).toString(16)
}

// The canonical form that the Blood test also builds from a decoded `Doc`.
function dumpValue(type, v) {
  switch (type) {
    case 'int':
      return String(v)
    case 'long':
      return signedLong(v)
    case 'double':
      return doubleBits(v)
    case 'string':
      return hex(Buffer.from(v, 'utf8'))
    case 'bytes':
    case 'int128':
    case 'int256':
      return hex(v)
    case 'Bool':
      return v ? 'boolTrue{}' : 'boolFalse{}'
    default:
      return dumpObject(v)
  }
}

function dumpObject(v) {
  const entry = byName.get(v._)
  let out = `${entry.name}{`
  const words = {}
  for (const a of entry.arguments) {
    const predicate = a.typeModifiers?.predicate
    if (!predicate || v[camel(a.name)] === undefined) continue
    const [word, bit] = predicate.split('.')
    words[word] = (words[word] ?? 0) | (1 << Number(bit))
  }
  for (const a of entry.arguments) {
    const m = a.typeModifiers
    if (a.type === '#') {
      out += `${a.name}=${(words[a.name] ?? 0) | 0};`
      continue
    }
    const field = v[camel(a.name)]
    if (field === undefined) continue
    if (a.type === 'true') out += `${a.name};`
    else if (m?.isVector || m?.isBareVector) out += `${a.name}=[${field.map((x) => `${dumpValue(a.type, x)},`).join('')}];`
    else out += `${a.name}=${dumpValue(a.type, field)};`
  }
  return `${out}}`
}

function fnv1a(text) {
  let h = 0xcbf29ce484222325n
  for (const b of Buffer.from(text, 'utf8')) {
    h ^= BigInt(b)
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn
  }
  return h.toString(16).padStart(16, '0')
}

const wanted = process.argv[2] === '--dump' ? process.argv[3] : undefined
const constructors = []
for (const entry of types) {
  if (entry.name === 'true') continue
  const hasOptional = entry.arguments.some((a) => a.typeModifiers?.predicate)
  for (const full of hasOptional ? [false, true] : [false]) {
    const v = object(entry, full, true)
    const dump = dumpObject(v)
    if (entry.name === wanted) console.log(dump)
    constructors.push(`${entry.name}\t${hex(serialize(v))}\t${fnv1a(dump)}`)
  }
}

// The methods, with the arguments that tg_tl's test passes to its encoders.
const functions = entries.filter((e) => e.kind === 'method')
if (!functions.length) throw new Error('no methods')
const long = (s) => Long.fromString(s)
const ref = Uint8Array.from([1, 2, 3, 4, 5])
const query = { _: 'help.getConfig' }
const channel = { _: 'inputChannel', channelId: long('1234567890123'), accessHash: long('-9000000000000000001') }
const peerChannel = { _: 'inputPeerChannel', channelId: channel.channelId, accessHash: channel.accessHash }
const peerUser = { _: 'inputPeerUser', userId: long('5000000001'), accessHash: long('77') }
const messageIds = [{ _: 'inputMessageID', id: 1 }, { _: 'inputMessageID', id: 2147483647 }]

const requests = [
  ['invoke_with_layer', { _: 'invokeWithLayer', layer: 236, query }],
  ['invoke_without_updates', { _: 'invokeWithoutUpdates', query }],
  ['init_connection', {
    _: 'initConnection',
    apiId: 12345,
    deviceModel: 'itsmine',
    systemVersion: 'Linux',
    appVersion: '0.1.0',
    systemLangCode: 'en',
    langPack: '',
    langCode: 'en',
    query,
  }],
  ['help_get_config', query],
  ['auth_export_login_token', { _: 'auth.exportLoginToken', apiId: 12345, apiHash: '0123456789abcdef0123456789abcdef', exceptIds: [long('1'), long('5000000001')] }],
  ['auth_import_login_token', { _: 'auth.importLoginToken', token: ref }],
  ['account_get_password', { _: 'account.getPassword' }],
  ['auth_check_password', { _: 'auth.checkPassword', password: { _: 'inputCheckPasswordSRP', srpId: long('-5'), A: bytes(256), M1: bytes(32) } }],
  ['auth_export_authorization', { _: 'auth.exportAuthorization', dcId: 4 }],
  ['auth_import_authorization', { _: 'auth.importAuthorization', id: long('99'), bytes: bytes(300) }],
  ['users_get_users', { _: 'users.getUsers', id: [{ _: 'inputUserSelf' }, { _: 'inputUser', userId: long('5000000001'), accessHash: long('77') }] }],
  ['dialogs_first', { _: 'messages.getDialogs', offsetDate: 0, offsetId: 0, offsetPeer: { _: 'inputPeerEmpty' }, limit: 100, hash: long('0') }],
  ['dialogs_next', { _: 'messages.getDialogs', excludePinned: true, folderId: 1, offsetDate: 1700000000, offsetId: 42, offsetPeer: peerChannel, limit: 20, hash: long('0') }],
  ['history_user', { _: 'messages.getHistory', peer: peerUser, offsetId: 100, offsetDate: 0, addOffset: 0, limit: 100, maxId: 0, minId: 0, hash: long('0') }],
  ['history_chat', { _: 'messages.getHistory', peer: { _: 'inputPeerChat', chatId: long('4242') }, offsetId: 0, offsetDate: 1700000000, addOffset: -1, limit: 50, maxId: 9, minId: 3, hash: long('123') }],
  ['history_self', { _: 'messages.getHistory', peer: { _: 'inputPeerSelf' }, offsetId: 0, offsetDate: 0, addOffset: 0, limit: 1, maxId: 0, minId: 0, hash: long('0') }],
  ['channels_get_messages', { _: 'channels.getMessages', channel, id: messageIds }],
  ['messages_get_messages', { _: 'messages.getMessages', id: messageIds }],
  ['contacts_get_contacts', { _: 'contacts.getContacts', hash: long('0') }],
  ['updates_get_state', { _: 'updates.getState' }],
  ['difference', { _: 'updates.getDifference', pts: 10, date: 1700000000, qts: 0 }],
  ['difference_limit', { _: 'updates.getDifference', pts: 10, ptsTotalLimit: 5000, date: 1700000000, qts: 2 }],
  ['channel_difference', { _: 'updates.getChannelDifference', channel, filter: { _: 'channelMessagesFilterEmpty' }, pts: 7, limit: 100 }],
  ['channel_difference_force', { _: 'updates.getChannelDifference', force: true, channel, filter: { _: 'channelMessagesFilterEmpty' }, pts: 7, limit: 100 }],
  ['file_photo', { _: 'upload.getFile', location: { _: 'inputPhotoFileLocation', id: long('11'), accessHash: long('-12'), fileReference: ref, thumbSize: 'y' }, offset: long('0'), limit: 524288 }],
  ['file_document', { _: 'upload.getFile', precise: true, location: { _: 'inputDocumentFileLocation', id: long('13'), accessHash: long('14'), fileReference: bytes(260), thumbSize: '' }, offset: long('1048576'), limit: 1048576 }],
  ['file_peer_photo', { _: 'upload.getFile', location: { _: 'inputPeerPhotoFileLocation', big: true, peer: peerUser, photoId: long('15') }, offset: long('0'), limit: 4096 }],
]

if (!wanted) {
  const out = new URL('../../../fixtures/telegram/tl/', import.meta.url)
  mkdirSync(out, { recursive: true })
  writeFileSync(new URL('constructors.tsv', out), `${constructors.join('\n')}\n`)
  writeFileSync(new URL('requests.tsv', out), `${requests.map(([name, v]) => `${name}\t${hex(serialize(v))}`).join('\n')}\n`)
  console.log(`${constructors.length} values, ${requests.length} requests`)
}
