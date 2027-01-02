// Shapes of the HTTP API in .tmp.dontcommit/web-ui/BRIEF.md.

export type SourceKind = 'chat' | 'ledger'

export type Source = {
  name: string
  kind: SourceKind
  revision: string
}

export type ChatPreview = {
  text: string
  kind: string
  sender_name: string
  from_me: boolean
}

export type Chat = {
  id: string
  name: string
  is_group: boolean
  last_message_s: number
  message_count: number
  preview: ChatPreview | null
}

export type Contact = {
  id: string
  name: string
  push_name: string
}

export type MediaInfo = {
  mime: string
  file_name: string
  size: number
}

export type Message = {
  id: string
  chat_id: string
  chat_name: string
  sender_id: string
  sender_name: string
  from_me: boolean
  timestamp_s: number
  kind: string
  text: string
  target_id: string
  media: MediaInfo | null
}

export type MessageDetail = Message & { raw_base64: string }

export type Balance = {
  amount: string
  currency: string
  read_at_s: number
  stated_date: string | null
}

export type Account = {
  id: string
  institution: string
  currency: string
  balance: Balance | null
}

export type Installment = {
  number: number
  total: number
}

export type Txn = {
  key: string
  account_id: string
  institution: string
  date: string
  processed_date: string
  original_amount: string
  original_currency: string
  amount: string
  currency: string
  description: string
  memo: string
  status: 'completed' | 'pending'
  kind: 'normal' | 'installments'
  installment: Installment | null
  identifier: string
  category: string
}

export type TxnDetail = Txn & { raw: string }

export type MessagesResponse = {
  messages: Message[]
  next: string | null
  prev: string | null
}

export type ChangesResponse = {
  messages: Message[]
  cursor: string
  more: boolean
  reset: boolean
}

export type ApiErrorBody = { error: { code: string; message: string } }

export type SyncState = 'idle' | 'running' | 'needs_code'

export type SyncStatus = {
  source: string
  state: SyncState
  message: string
  code_deadline: number | null
  next_run: number | null
  last_success: number | null
}

export type SyncResponse = {
  sources: SyncStatus[]
}

export type McpToken = {
  id: string
  name: string
  sources: string[]
  created_s: number
}

export type McpSettings = {
  require_token: boolean
  tokens: McpToken[]
}

export type McpTokenCreated = {
  token: McpToken
  secret: string
}
