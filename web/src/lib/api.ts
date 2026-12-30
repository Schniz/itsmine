// HTTP client for the read-only API in BRIEF.md. Same-origin only, GET only.
import type {
  Account,
  Balance,
  ChangesResponse,
  Chat,
  Contact,
  MessageDetail,
  MessagesResponse,
  Source,
  SyncResponse,
  SyncStatus,
  Txn,
  TxnDetail,
} from './types'

export class ApiHttpError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiHttpError'
    this.status = status
    this.code = code
  }
}

function qs(params: Record<string, string | number | null | undefined>): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  }
  const s = p.toString()
  return s ? '?' + s : ''
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { signal, headers: { accept: 'application/json' }, credentials: 'same-origin' })
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err
    throw new ApiHttpError(0, 'network', 'Cannot reach itsmine')
  }
  let body: unknown = null
  try {
    body = await res.json()
  } catch {
    body = null
  }
  if (!res.ok) {
    const e = (body as { error?: { code?: string; message?: string } } | null)?.error
    throw new ApiHttpError(res.status, e?.code ?? String(res.status), e?.message ?? res.statusText ?? 'Request failed')
  }
  return body as T
}

export async function apiPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method: 'POST',
      signal,
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    })
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err
    throw new ApiHttpError(0, 'network', 'Cannot reach itsmine')
  }
  let parsed: unknown = null
  try {
    parsed = await res.json()
  } catch {
    parsed = null
  }
  if (!res.ok) {
    const e = (parsed as { error?: { code?: string; message?: string } } | null)?.error
    throw new ApiHttpError(res.status, e?.code ?? String(res.status), e?.message ?? res.statusText ?? 'Request failed')
  }
  return parsed as T
}

export async function fetchSources(signal?: AbortSignal): Promise<Source[]> {
  const r = await apiGet<{ sources: Source[] }>('/api/sources', signal)
  return r.sources
}

/** Null when the server has no /api/sync (an older server). */
export async function fetchSyncStatus(signal?: AbortSignal): Promise<SyncStatus[] | null> {
  try {
    const r = await apiGet<SyncResponse>('/api/sync', signal)
    return Array.isArray(r?.sources) ? r.sources : []
  } catch (err) {
    if (err instanceof ApiHttpError && err.status === 404) return null
    throw err
  }
}

export async function requestSyncNow(source: string, signal?: AbortSignal): Promise<void> {
  await apiPost<unknown>('/api/sync', { source }, signal)
}

export async function submitSyncCode(source: string, code: string, signal?: AbortSignal): Promise<void> {
  await apiPost<unknown>('/api/sync/code', { source, code }, signal)
}

const PAGE = 1000

export async function fetchChats(source: string, signal?: AbortSignal): Promise<Chat[]> {
  const out: Chat[] = []
  let cursor: string | null = null
  for (let i = 0; i < 100; i++) {
    const r: { chats: Chat[]; next: string | null } = await apiGet<{ chats: Chat[]; next: string | null }>(`/api/chats${qs({ source, cursor, limit: PAGE })}`, signal)
    out.push(...r.chats)
    if (!r.next) break
    cursor = r.next
  }
  return out
}

export async function fetchContacts(source: string, signal?: AbortSignal): Promise<Contact[]> {
  const out: Contact[] = []
  let cursor: string | null = null
  for (let i = 0; i < 100; i++) {
    const r: { contacts: Contact[]; next: string | null } = await apiGet<{ contacts: Contact[]; next: string | null }>(`/api/contacts${qs({ source, cursor, limit: PAGE })}`, signal)
    out.push(...r.contacts)
    if (!r.next) break
    cursor = r.next
  }
  return out
}

export async function fetchAccounts(source: string, signal?: AbortSignal): Promise<Account[]> {
  const r = await apiGet<{ accounts: Account[] }>(`/api/accounts${qs({ source })}`, signal)
  return r.accounts
}

export async function fetchBalances(source: string, accountId: string, signal?: AbortSignal): Promise<Balance[]> {
  const r = await apiGet<{ balances: Balance[] }>(`/api/balances${qs({ source, account_id: accountId })}`, signal)
  return r.balances
}

export async function fetchTransactions(source: string, signal?: AbortSignal): Promise<Txn[]> {
  const out: Txn[] = []
  let cursor: string | null = null
  for (let i = 0; i < 200; i++) {
    const r: { transactions: Txn[]; next: string | null } = await apiGet<{ transactions: Txn[]; next: string | null }>(
      `/api/transactions${qs({ source, cursor, limit: PAGE })}`,
      signal
    )
    out.push(...r.transactions)
    if (!r.next) break
    cursor = r.next
  }
  return out
}

export type MessageQuery = {
  source: string
  chat_id?: string
  q?: string
  kind?: string
  sender_id?: string
  since?: number | string
  until?: number | string
  before?: string | null
  after?: string | null
  around?: string | null
  limit?: number
}

export async function fetchMessages(query: MessageQuery, signal?: AbortSignal): Promise<MessagesResponse> {
  return apiGet<MessagesResponse>(`/api/messages${qs({ ...query })}`, signal)
}

export async function fetchChanges(
  source: string,
  cursor: string | null,
  limit = 500,
  signal?: AbortSignal
): Promise<ChangesResponse> {
  return apiGet<ChangesResponse>(`/api/changes${qs({ source, cursor, limit })}`, signal)
}

export async function fetchMessage(source: string, chatId: string, id: string, signal?: AbortSignal): Promise<MessageDetail> {
  return apiGet<MessageDetail>(`/api/message${qs({ source, chat_id: chatId, id })}`, signal)
}

export async function fetchTransaction(source: string, key: string, signal?: AbortSignal): Promise<TxnDetail> {
  return apiGet<TxnDetail>(`/api/transaction${qs({ source, key })}`, signal)
}

export function mediaUrl(source: string, chatId: string, messageId: string): string {
  return `/api/media${qs({ source, chat_id: chatId, message_id: messageId })}`
}
