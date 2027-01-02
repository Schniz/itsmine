// Small promise caches for detail endpoints so opening a detail panel is instant after first load.
import { fetchMessage, fetchTransaction } from './api'
import type { MessageDetail, TxnDetail } from './types'

const messageCache = new Map<string, Promise<MessageDetail>>()
const txnCache = new Map<string, Promise<TxnDetail>>()

export function getMessageDetail(source: string, chatId: string, id: string, retry = false): Promise<MessageDetail> {
  const key = `${source}\x00${chatId}\x00${id}`
  let p = retry ? undefined : messageCache.get(key)
  if (!p) {
    p = fetchMessage(source, chatId, id)
    messageCache.set(key, p)
    p.catch(() => {
      if (messageCache.get(key) === p) messageCache.delete(key)
    })
  }
  return p
}

export function prefetchMessageDetail(source: string, chatId: string, id: string) {
  if (messageCache.has(`${source}\x00${chatId}\x00${id}`)) return
  void getMessageDetail(source, chatId, id).catch(() => {})
}

export function getTxnDetail(source: string, key: string, retry = false): Promise<TxnDetail> {
  const mapKey = `${source}\x00${key}`
  let p = retry ? undefined : txnCache.get(mapKey)
  if (!p) {
    p = fetchTransaction(source, key)
    txnCache.set(mapKey, p)
    p.catch(() => {
      if (txnCache.get(mapKey) === p) txnCache.delete(mapKey)
    })
  }
  return p
}

export function prefetchTxnDetail(source: string, key: string) {
  if (txnCache.has(`${source}\x00${key}`)) return
  void getTxnDetail(source, key).catch(() => {})
}

/** Drop every cached detail response (on sign-out or 401). */
export function clearDetailCaches() {
  messageCache.clear()
  txnCache.clear()
}
