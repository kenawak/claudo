import { dayOf } from './time'
import type { SessionSummary, Tokens } from './types'

export const UNFINISHED = new Set(['waiting', 'working', 'interrupted', 'limit', 'network', 'error'])

export function isUnfinished(s: SessionSummary, dismissed: readonly string[], currentId?: string) {
  if (!UNFINISHED.has(s.state) || s.id === currentId || dismissed.includes(s.id)) return false
  // A one-line prompt that never got anything back is noise, unless a limit stopped it.
  return s.state === 'limit' || s.tokens.output > 0 || s.prompts > 1
}

export function whyLabel(s: SessionSummary) {
  switch (s.state) {
    case 'waiting':
      return 'your last prompt never got a reply'
    case 'working':
      return 'cut off mid-task'
    case 'interrupted':
      return 'you stopped it mid-turn'
    case 'limit':
      return `hit a limit${s.reason ? `: ${s.reason}` : ''}`
    case 'network':
      return `connection lost${s.reason ? `: ${s.reason}` : ''}`
    case 'error':
      return `API error${s.reason ? `: ${s.reason}` : ''}`
    default:
      return s.state
  }
}

export const sessionName = (s: SessionSummary) =>
  s.title ?? (s.firstPrompt ?? s.id).replace(/\s+/g, ' ').slice(0, 60)

export const resumeCommand = (s: SessionSummary) =>
  s.cwd ? `cd '${s.cwd.replace(/'/g, `'\\''`)}' && claude --resume ${s.id}` : `claude --resume ${s.id}`

export type Spend = { usd: number; isPartial: boolean; tokens: Tokens; out: number; sessions: number }

/** A session counts toward the day it was last active. */
export function spendSince(
  sessions: readonly SessionSummary[],
  fromDay: string,
  toDay: string,
  tz: number,
): Spend {
  const spend: Spend = {
    usd: 0,
    isPartial: false,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    out: 0,
    sessions: 0,
  }
  for (const s of sessions) {
    if (!s.end) continue
    const day = dayOf(Date.parse(s.end), tz)
    if (day < fromDay || day > toDay) continue
    spend.sessions += 1
    if (s.costUSD === undefined) spend.isPartial = true
    spend.usd += s.costUSD ?? 0
    spend.tokens.input += s.tokens.input
    spend.tokens.output += s.tokens.output
    spend.tokens.cacheRead += s.tokens.cacheRead
    spend.tokens.cacheWrite += s.tokens.cacheWrite
  }
  spend.out = spend.tokens.output
  return spend
}
