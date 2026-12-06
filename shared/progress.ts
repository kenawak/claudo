import type { Feature, SessionState, SessionSummary, Todo } from './types'

// "How far did this session get?" has no honest single answer, because a
// transcript records what a session did, not what it set out to do. So the bar
// stands on the best thing available for that session, and says which:
//
//   ended    it finished on its own terms — the only reading that fills the bar
//   closed   it did not finish, but it left todos or features behind, and some
//            are closed: real distance to done, measured in outcomes
//   running  it is open right now and has left nothing yet
//   effort   it was cut off with nothing on the board, so: how much it did
//            against what finishing usually takes in this project
//   unknown  not even that — the project has no finished session to compare to
//
// A session that ended cleanly is finished even if it left follow-ups behind;
// those are the next session's work, not a hole in this one. And nothing but
// `ended` ever fills the bar: being cut off is not finishing, however much
// work it got through.

export type ProgressBasis = 'closed' | 'running' | 'ended' | 'effort' | 'unknown'

export type Progress = {
  /** 0..1, or absent when the bar has to stay indeterminate. */
  done?: number
  basis: ProgressBasis
  /** The short line beside the bar. */
  label: string
  /** The longer one, on hover, where the basis is spelled out. */
  title: string
}

/** The most an unfinished session may ever show: it did not finish. */
const UNFINISHED_CEILING = 0.9

const capped = (share: number) => Math.min(share, UNFINISHED_CEILING)

/** What a session actually did. Prompts stand in for an older cached scan. */
export const sessionWork = (s: Pick<SessionSummary, 'prompts' | 'edits' | 'commands'>): number =>
  (s.edits ?? 0) + (s.commands ?? 0) || s.prompts

/** What finishing takes here: the median of the project's finished sessions. */
export function typicalWork(sessions: readonly Pick<SessionSummary, 'state' | 'prompts' | 'edits' | 'commands'>[]) {
  const work = sessions
    .filter(s => s.state === 'done')
    .map(sessionWork)
    .filter(n => n > 0)
    .sort((a, b) => a - b)
  if (work.length === 0) return undefined
  const mid = Math.floor(work.length / 2)
  return work.length % 2 === 1 ? work[mid] : ((work[mid - 1] ?? 0) + (work[mid] ?? 0)) / 2
}

/** What a session put on the board, and how much of it is closed. */
export function sessionOutcomes(id: string, todos: readonly Todo[], features: readonly Feature[]) {
  const mine = todos.filter(t => t.sessionId === id)
  const touched = features.filter(f => f.sessions.includes(id))
  return {
    closed: mine.filter(t => t.isDone).length + touched.filter(f => f.state === 'done').length,
    total: mine.length + touched.length,
  }
}

export function sessionProgress(input: {
  state: SessionState
  work: number
  isLive: boolean
  liveStatus?: string
  closed: number
  total: number
  /** The project's median finished session, from `typicalWork`. */
  typical?: number
}): Progress {
  const { state, work, isLive, liveStatus, closed, total, typical } = input
  const open = total - closed

  // A session that ended is finished. What it left on the board is the next
  // session's work, so it is reported beside the bar, not taken out of it.
  if (!isLive && state === 'done') {
    return {
      done: 1,
      basis: 'ended',
      label: open > 0 ? `ended clean · ${open} left open` : 'ended clean',
      title:
        open > 0
          ? `This session ended on its own terms, leaving ${open} of the ${total} things it put on the board open.`
          : 'This session ended on its own terms.',
    }
  }

  // It did not finish, so what it closed of what it started is the honest
  // reading — better than "working now" for a live session mid-list.
  if (total > 0) {
    return {
      done: capped(closed / total),
      basis: 'closed',
      label: `${closed} of ${total} closed`,
      title: `${closed} of the ${total} todos and features this session put on the board are closed.`,
    }
  }

  if (isLive) {
    const isWorking = liveStatus === 'busy' || liveStatus === 'running'
    return {
      basis: 'running',
      label: isWorking ? 'working now' : 'open, idle',
      title: isWorking
        ? 'Open and working. Nothing to measure until it leaves something behind.'
        : 'Open, waiting on you.',
    }
  }

  if (typical !== undefined && typical > 0) {
    return {
      done: capped(work / typical),
      basis: 'effort',
      label: `~${Math.round((work / typical) * 100)}% of a typical session here`,
      title:
        `This session was cut off. It got through ${work} edits and commands, against ${typical} for the ` +
        'median session that finished in this project. That measures how much it did, not how close it came — ' +
        'a session can do a lot and still achieve nothing.',
    }
  }

  return {
    basis: 'unknown',
    label: 'cut off',
    title: 'Cut off, and this project has no finished session to compare it against.',
  }
}
