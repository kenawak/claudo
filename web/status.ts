import type { ProgressBasis } from '../shared/progress'
import type { ProjectStatus, SessionState } from '../shared/types'
import type { IconName } from './icons'

export type Tone = 'accent' | 'danger' | 'warn' | 'info' | 'dim'

export const TONE: Record<Tone, { text: string; chip: string; dot: string }> = {
  accent: { text: 'text-accent', chip: 'bg-accent/12 text-accent', dot: 'bg-accent' },
  danger: { text: 'text-danger', chip: 'bg-danger/12 text-danger', dot: 'bg-danger' },
  warn: { text: 'text-warn', chip: 'bg-warn/12 text-warn', dot: 'bg-warn' },
  info: { text: 'text-info', chip: 'bg-info/12 text-info', dot: 'bg-info' },
  dim: { text: 'text-dim', chip: 'bg-muted text-dim', dot: 'bg-dim' },
}

type StatusMeta = { label: string; tone: Tone; icon: IconName }

const STATUS: Record<ProjectStatus, StatusMeta> = {
  live: { label: 'live', tone: 'accent', icon: 'zap' },
  blocked: { label: 'blocked', tone: 'danger', icon: 'alert' },
  shipping: { label: 'shipping', tone: 'info', icon: 'ship' },
  stalled: { label: 'stalled', tone: 'warn', icon: 'pause' },
  idle: { label: 'idle', tone: 'dim', icon: 'clock' },
}

const FALLBACK: StatusMeta = { label: 'unknown', tone: 'dim', icon: 'clock' }

export const statusOf = (status: ProjectStatus): StatusMeta => STATUS[status] ?? FALLBACK

const SESSION_TONE: Record<SessionState, Tone> = {
  done: 'dim',
  live: 'accent',
  working: 'accent',
  waiting: 'info',
  interrupted: 'warn',
  limit: 'danger',
  network: 'danger',
  error: 'danger',
  empty: 'dim',
}

export const sessionTone = (state: SessionState): Tone => SESSION_TONE[state] ?? 'dim'

export const toneOf = (tone: Tone) => TONE[tone] ?? TONE.dim

// Green stays reserved for something that is running, so a closed-out session
// reads as shipped (blue) and one cut off partway reads as stalled (amber).
const PROGRESS_TONE: Record<ProgressBasis, Tone> = {
  closed: 'info',
  running: 'accent',
  ended: 'dim',
  effort: 'warn',
  unknown: 'dim',
}

export const progressTone = (basis: ProgressBasis): Tone => PROGRESS_TONE[basis] ?? 'dim'
