// Writes fixtures/telegram/events/scenarios.tsv: API responses and updates that mtcute serializes.
// Every name, number and id is invented.
//
// Run: (cd ../../tg_tl/gen && npm ci) && node scenarios.mjs

import { mkdirSync, writeFileSync } from 'node:fs'
import { hex, Long, serialize, serializeVector } from '../../tg_tl/gen/mtcute.mjs'

const L = (v) => Long.fromString(String(v))
const ref = (n) => Uint8Array.from({ length: 8 }, (_, i) => n + i)

const SELF = 1000
const ADA = 2001
const BO = 2002
const MIN = 2003
const GROUP = 3001
const NEWS = 4001
const SUPER = 4002
const DATE = 1750000000

const user = (id, extra) => ({ _: 'user', id: L(id), accessHash: L(id * 7), ...extra })
const users = [
  user(SELF, { self: true, firstName: 'Sam', lastName: 'Self', username: 'sam_self' }),
  user(ADA, { contact: true, firstName: 'Ada', lastName: 'Book' }),
  user(BO, { firstName: 'Bo', username: 'bo_b' }),
  user(MIN, { min: true, firstName: 'Mina' }),
]

const photoChat = { _: 'chatPhotoEmpty' }
const chats = [
  { _: 'chat', id: L(GROUP), title: 'Hiking', photo: photoChat, participantsCount: 3, date: DATE, version: 1 },
  { _: 'channel', broadcast: true, id: L(NEWS), accessHash: L(91), title: 'Daily News', photo: photoChat, date: DATE, username: 'daily_news' },
  { _: 'channel', megagroup: true, id: L(SUPER), accessHash: L(92), title: 'Builders', photo: photoChat, date: DATE },
]

const peerUser = (id) => ({ _: 'peerUser', userId: L(id) })
const peerChat = (id) => ({ _: 'peerChat', chatId: L(id) })
const peerChannel = (id) => ({ _: 'peerChannel', channelId: L(id) })

const msg = (id, peerId, message, extra) => ({ _: 'message', id, peerId, date: DATE + id, message, ...extra })
const service = (id, peerId, action, extra) => ({ _: 'messageService', id, peerId, date: DATE + id, action, ...extra })
const replyTo = (replyToMsgId, extra) => ({ _: 'messageReplyHeader', replyToMsgId, ...extra })

const photo = (id, extra) => ({
  _: 'photo',
  id: L(id),
  accessHash: L(id + 1),
  fileReference: ref(10),
  date: DATE,
  dcId: 2,
  sizes: [
    { _: 'photoStrippedSize', type: 'i', bytes: ref(1) },
    { _: 'photoSize', type: 'm', w: 320, h: 240, size: 9000 },
    { _: 'photoSizeProgressive', type: 'y', w: 1280, h: 960, sizes: [1000, 50000, 120000] },
    { _: 'photoSize', type: 'x', w: 800, h: 600, size: 70000 },
  ],
  ...extra,
})
const media = (p, extra) => ({ _: 'messageMediaPhoto', photo: p, ...extra })
const document = (id, mimeType, size, attributes) => ({
  _: 'messageMediaDocument',
  document: { _: 'document', id: L(id), accessHash: L(id + 1), fileReference: ref(20), date: DATE, mimeType, size: L(size), dcId: 4, attributes },
})
const filename = (fileName) => ({ _: 'documentAttributeFilename', fileName })
const text = (t) => ({ _: 'textWithEntities', text: t, entities: [] })
const geo = { _: 'geoPoint', long: 34.7818, lat: 32.0853, accessHash: L(5) }
const emoji = (emoticon) => ({ _: 'reactionEmoji', emoticon })
const count = (reaction, n, chosenOrder) => ({ _: 'reactionCount', reaction, count: n, chosenOrder })
const peerReaction = (from, reaction, extra) => ({ _: 'messagePeerReaction', peerId: peerUser(from), date: DATE + 500, reaction, ...extra })

const poll = {
  _: 'messageMediaPoll',
  poll: {
    _: 'poll',
    id: L(555),
    question: text('Where to?'),
    answers: [
      { _: 'pollAnswer', text: text('North'), option: Uint8Array.of(0) },
      { _: 'pollAnswer', text: text('South'), option: Uint8Array.of(1) },
    ],
    hash: L(0),
  },
  results: { _: 'pollResults' },
}

// A private chat with Ada, newest first as getHistory returns it.
const history = [
  msg(20, peerUser(ADA), 'see you', { out: true, reactions: { _: 'messageReactions', results: [count(emoji('👍'), 1)] } }),
  msg(19, peerUser(ADA), 'fixed typo', { editDate: DATE + 900, replyTo: replyTo(12) }),
  msg(18, peerUser(ADA), 'quiet change', { editDate: DATE + 901, editHide: true }),
  msg(17, peerUser(ADA), 'passing it on', { fwdFrom: { _: 'messageFwdHeader', fromId: peerChannel(NEWS), date: DATE, channelPost: 7 } }),
  msg(16, peerUser(ADA), 'one', { media: media(photo(700)), groupedId: L(9000) }),
  msg(15, peerUser(ADA), '', { media: media(photo(701)), groupedId: L(9000) }),
  msg(14, peerUser(ADA), '', { media: media(photo(702), { ttlSeconds: 2147483647 }) }),
  msg(13, peerUser(ADA), '', { media: { _: 'messageMediaPhoto', ttlSeconds: 2147483647 } }),
  msg(12, peerUser(ADA), 'the map', { media: document(800, 'application/pdf', 5000000000, [filename('map.pdf')]) }),
  msg(11, peerUser(ADA), '', { media: document(801, 'audio/ogg', 4000, [{ _: 'documentAttributeAudio', voice: true, duration: 3 }]) }),
  msg(10, peerUser(ADA), '', {
    media: document(802, 'image/webp', 2000, [{ _: 'documentAttributeImageSize', w: 512, h: 512 }, { _: 'documentAttributeSticker', alt: '🙂', stickerset: { _: 'inputStickerSetEmpty' } }]),
  }),
  msg(9, peerUser(ADA), '', { media: document(803, 'video/mp4', 90000, [{ _: 'documentAttributeVideo', roundMessage: true, duration: 2.5, w: 240, h: 240 }, filename('round.mp4')]) }),
  msg(8, peerUser(ADA), '', { media: poll }),
  msg(7, peerUser(ADA), '', { media: { _: 'messageMediaContact', phoneNumber: '+000555', firstName: 'Cy', lastName: 'Card', vcard: '', userId: L(0) } }),
  msg(6, peerUser(ADA), '', { media: { _: 'messageMediaGeo', geo } }),
  msg(5, peerUser(ADA), '', { media: { _: 'messageMediaVenue', geo, title: 'Cafe', address: '1 Main St', provider: '', venueId: '', venueType: '' } }),
  msg(4, peerUser(ADA), '', { media: { _: 'messageMediaDice', value: 4, emoticon: '🎲' } }),
  msg(3, peerUser(ADA), 'look https://example.org', { media: { _: 'messageMediaWebPage', webpage: { _: 'webPageEmpty', id: L(1) } } }),
  service(2, peerUser(ADA), { _: 'messageActionPinMessage' }, { out: true, replyTo: replyTo(1) }),
  msg(1, peerUser(ADA), 'hello'),
  { _: 'messageEmpty', id: 21, peerId: peerUser(ADA) },
]

const messages = (list) => ({ _: 'messages.messages', messages: list, topics: [], chats, users })

const notify = { _: 'peerNotifySettings' }
const dialog = (peer, topMessage, extra) => ({
  _: 'dialog',
  peer,
  topMessage,
  readInboxMaxId: 0,
  readOutboxMaxId: 0,
  unreadCount: 0,
  unreadMentionsCount: 0,
  unreadReactionsCount: 0,
  unreadPollVotesCount: 0,
  notifySettings: notify,
  ...extra,
})

const dialogs = {
  _: 'messages.dialogsSlice',
  count: 40,
  dialogs: [
    dialog(peerUser(SELF), 3),
    dialog(peerChat(GROUP), 4),
    dialog(peerChannel(SUPER), 5, { pts: 77, folderId: 1 }),
  ],
  messages: [
    msg(3, peerUser(SELF), 'note to self'),
    msg(4, peerChat(GROUP), 'who is in', { fromId: peerUser(MIN) }),
    service(5, peerChannel(SUPER), { _: 'messageActionChatEditTitle', title: 'Builders' }, { fromId: peerUser(BO) }),
  ],
  chats,
  users,
}

const reactionList = {
  _: 'messageReactions',
  canSeeList: true,
  results: [count(emoji('🔥'), 2, 0), count({ _: 'reactionCustomEmoji', documentId: L(42) }, 1), count({ _: 'reactionPaid' }, 5)],
  recentReactions: [
    peerReaction(SELF, emoji('🔥'), { my: true }),
    peerReaction(BO, emoji('🔥')),
    peerReaction(ADA, { _: 'reactionCustomEmoji', documentId: L(42) }),
  ],
}

const post = (id, message, extra) => msg(id, peerChannel(SUPER), message, { fromId: peerUser(BO), ...extra })

const updates = {
  _: 'updates',
  updates: [
    { _: 'updateNewChannelMessage', message: post(30, 'new here', { replyTo: replyTo(29, { replyToTopId: 2, forumTopic: true }) }), pts: 101, ptsCount: 1 },
    { _: 'updateNewChannelMessage', message: post(31, 'in a topic', { replyTo: replyTo(2, { forumTopic: true }) }), pts: 102, ptsCount: 1 },
    { _: 'updateEditChannelMessage', message: post(30, 'new here!', { editDate: DATE + 950, media: media(photo(703)) }), pts: 103, ptsCount: 1 },
    { _: 'updateDeleteChannelMessages', channelId: L(SUPER), messages: [28, 29], pts: 105, ptsCount: 2 },
    { _: 'updateDeleteMessages', messages: [4, 5], pts: 900, ptsCount: 2 },
    { _: 'updateNewMessage', message: msg(40, peerChat(GROUP), 'trail at 9', { fromId: peerUser(ADA) }), pts: 901, ptsCount: 1 },
    { _: 'updateMessageReactions', peer: peerChannel(SUPER), msgId: 30, reactions: reactionList },
    { _: 'updateChannelTooLong', channelId: L(NEWS), pts: 12 },
    { _: 'updateUserName', userId: L(BO), firstName: 'Bo', lastName: 'Renamed', usernames: [] },
    { _: 'updateReadHistoryInbox', peer: peerUser(ADA), maxId: 5, stillUnreadCount: 0, pts: 902, ptsCount: 1 },
  ],
  users,
  chats,
  date: DATE + 1000,
  seq: 5,
}

const shortMessage = { _: 'updateShortMessage', out: true, id: 50, userId: L(BO), message: 'short one', pts: 903, ptsCount: 1, date: DATE + 50 }
const shortChat = { _: 'updateShortChatMessage', id: 51, fromId: L(ADA), chatId: L(GROUP), message: 'short two', pts: 904, ptsCount: 1, date: DATE + 51, replyTo: replyTo(40) }

const state = { _: 'updates.state', pts: 904, qts: 0, date: DATE + 2000, seq: 6, unreadCount: 3 }
const difference = {
  _: 'updates.differenceSlice',
  newMessages: [msg(52, peerUser(ADA), 'while away')],
  newEncryptedMessages: [],
  otherUpdates: [{ _: 'updateEditMessage', message: msg(1, peerUser(ADA), 'hello there', { editDate: DATE + 960 }), pts: 905, ptsCount: 1 }],
  chats,
  users,
  intermediateState: state,
}
const channelDifference = {
  _: 'updates.channelDifference',
  final: true,
  pts: 110,
  newMessages: [post(32, 'caught up')],
  otherUpdates: [{ _: 'updateDeleteChannelMessages', channelId: L(SUPER), messages: [31], pts: 110, ptsCount: 1 }],
  chats,
  users,
}
const channelTooLong = {
  _: 'updates.channelDifferenceTooLong',
  final: true,
  dialog: dialog(peerChannel(SUPER), 90, { pts: 500 }),
  messages: [post(90, 'latest')],
  chats,
  users,
}

// The same id in three kinds of chat must give three chats; ids past the ranges must not be stored.
const collide = messages([
  msg(1, peerUser(5), 'user five'),
  msg(1, peerChat(5), 'group five', { fromId: peerUser(5) }),
  msg(1, peerChannel(5), 'channel five', { post: true }),
  msg(2, peerChat('1000000000005'), 'out of range'),
  msg(3, peerUser(-1), 'negative'),
])

// A `min` reaction list does not mark the account's own reaction; a channel update can carry a
// message without a chat.
const unmarked = {
  _: 'updates',
  updates: [
    { _: 'updateMessageReactions', peer: peerUser(ADA), msgId: 1, reactions: { _: 'messageReactions', min: true, results: [count(emoji('👍'), 1)] } },
    { _: 'updateNewChannelMessage', message: { _: 'messageEmpty', id: 60 }, pts: 7, ptsCount: 1 },
    { _: 'updateDeleteChannelMessages', channelId: L(0), messages: [1], pts: 8, ptsCount: 1 },
  ],
  users,
  chats,
  date: DATE,
  seq: 0,
}

const scenarios = [
  ['unmarked', serialize(unmarked)],
  ['history', serialize(messages(history))],
  ['dialogs', serialize(dialogs)],
  ['updates', serialize(updates)],
  ['short_message', serialize(shortMessage)],
  ['short_chat', serialize(shortChat)],
  ['state', serialize(state)],
  ['difference', serialize(difference)],
  ['difference_empty', serialize({ _: 'updates.differenceEmpty', date: DATE, seq: 9 })],
  ['difference_too_long', serialize({ _: 'updates.differenceTooLong', pts: 5000 })],
  ['channel_difference', serialize(channelDifference)],
  ['channel_difference_empty', serialize({ _: 'updates.channelDifferenceEmpty', pts: 110 })],
  ['channel_too_long', serialize(channelTooLong)],
  ['updates_too_long', serialize({ _: 'updatesTooLong' })],
  ['update_short', serialize({ _: 'updateShort', update: { _: 'updateDeleteMessages', messages: [6], pts: 906, ptsCount: 1 }, date: DATE + 3000 })],
  ['contacts', serialize({ _: 'contacts.contacts', contacts: [{ _: 'contact', userId: L(ADA), mutual: true }], savedCount: 1, users })],
  ['users', serializeVector(users)],
  ['authorization', serialize({ _: 'auth.authorization', user: users[0] })],
  ['channel_messages', serialize({ _: 'messages.channelMessages', pts: 9, count: 100, messages: [post(33, 'page')], topics: [], chats, users })],
  ['collide', serialize(collide)],
  ['unrelated', serialize({ _: 'upload.file', type: { _: 'storage.fileUnknown' }, mtime: 0, bytes: ref(1) })],
]

const out = new URL('../../../fixtures/telegram/events/', import.meta.url)
mkdirSync(out, { recursive: true })
writeFileSync(new URL('scenarios.tsv', out), `${scenarios.map(([name, bytes]) => `${name}\t${hex(bytes)}`).join('\n')}\n`)
console.log(`${scenarios.length} scenarios`)
