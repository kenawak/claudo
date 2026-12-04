// One source of truth for every shape the plugin, the daemon and the page
// share. Nothing here depends on a runtime, so all three can import it.

export type Todo = {
  id: string
  text: string
  /** Local day it is for, YYYY-MM-DD. */
  due: string
  isDone: boolean
  doneAt?: number
  createdAt: number
  by: 'you' | 'claude'
  note?: string
  project?: string
  sessionId?: string
  /** How many times it was pushed to a later day. */
  postponed: number
  /** The feature it belongs to, when it has one. */
  feature?: string
}

export type SessionState =
  | 'done'
  | 'live'
  | 'waiting'
  | 'working'
  | 'interrupted'
  | 'limit'
  | 'network'
  | 'error'
  | 'empty'

export type Tokens = { input: number; output: number; cacheRead: number; cacheWrite: number }

export type SessionSummary = {
  id: string
  cwd?: string
  branch?: string
  project: string
  title?: string
  firstPrompt?: string
  lastPrompt?: string
  start?: string
  end?: string
  prompts: number
  state: SessionState
  reason?: string
  costUSD?: number
  tokens: Tokens
  models: string[]
  /** What the session said last — its own account of where it got to. */
  recap?: string
  /** Absolute paths it edited or wrote, most recent last. */
  files?: string[]
  edits?: number
  commands?: number
  toolCalls?: number
}

export type Scan = {
  status: 'idle' | 'scanning' | 'ready' | 'failed'
  error?: string
  scannedAt?: number
  sessions: SessionSummary[]
}

export type Tab = 'today' | 'unfinished' | 'spend'

export type ProjectStatus = 'live' | 'shipping' | 'blocked' | 'stalled' | 'idle'

export type FeatureState = 'idea' | 'next' | 'building' | 'done' | 'broken' | 'parked'

/** What you decided about a project, keyed by its absolute root path. */
export type ProjectPrefs = {
  name?: string
  pinned?: boolean
  archived?: boolean
  tags?: string[]
  /** A status you set by hand; it wins over the derived one. */
  statusPin?: ProjectStatus
  note?: string
}

export type Feature = {
  id: string
  root: string
  title: string
  state: FeatureState
  why?: string
  notes?: string
  sessions: string[]
  todos: string[]
  createdAt: number
  updatedAt: number
  order: number
}

export type TodosFile = { version: 1; todos: Todo[]; dismissed: string[] }
export type BoardFile = { version: 1; projects: Record<string, ProjectPrefs> }
export type FeaturesFile = { version: 1; features: Feature[] }
