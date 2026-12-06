import { describe, expect, test } from 'bun:test'

import { sessionOutcomes, sessionProgress, sessionWork, typicalWork } from './progress'
import type { Feature, SessionState, SessionSummary, Todo } from './types'

const s = (over: Partial<SessionSummary>): SessionSummary => ({
  id: 'a',
  project: 'p',
  prompts: 0,
  state: 'done',
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  models: [],
  ...over,
})

const base = { state: 'interrupted' as SessionState, work: 0, isLive: false, closed: 0, total: 0 }

describe('what a session did', () => {
  test('edits and commands, added', () => {
    expect(sessionWork(s({ edits: 4, commands: 7 }))).toBe(11)
  })

  // An older scan cache has neither field; prompts are better than zero.
  test('prompts stand in when a cached scan has neither', () => {
    expect(sessionWork(s({ prompts: 5 }))).toBe(5)
  })

  test('median of the finished sessions, ignoring the unfinished ones', () => {
    expect(
      typicalWork([
        s({ state: 'done', commands: 10 }),
        s({ state: 'done', commands: 30 }),
        s({ state: 'done', commands: 50 }),
        s({ state: 'limit', commands: 9000 }),
      ]),
    ).toBe(30)
  })

  test('an even count averages the middle two', () => {
    expect(typicalWork([s({ state: 'done', commands: 10 }), s({ state: 'done', commands: 20 })])).toBe(15)
  })

  test('no finished session, no baseline', () => {
    expect(typicalWork([s({ state: 'limit', commands: 40 })])).toBeUndefined()
  })
})

describe('what a session left behind', () => {
  const todos = [
    { sessionId: 'a', isDone: true },
    { sessionId: 'a', isDone: false },
    { sessionId: 'b', isDone: false },
  ] as Todo[]
  const features = [
    { sessions: ['a'], state: 'done' },
    { sessions: ['c'], state: 'building' },
  ] as Feature[]

  test('only its own todos and the features it touched', () => {
    expect(sessionOutcomes('a', todos, features)).toEqual({ closed: 2, total: 3 })
  })

  test('a session that left nothing', () => {
    expect(sessionOutcomes('z', todos, features)).toEqual({ closed: 0, total: 0 })
  })
})

describe('the bar', () => {
  test('a finished session fills it', () => {
    expect(sessionProgress({ ...base, state: 'done' }).done).toBe(1)
  })

  // The follow-ups it filed are the next session's work, not a hole in this
  // one — reported beside the bar rather than taken out of it.
  test('a finished session that left follow-ups is still finished', () => {
    const p = sessionProgress({ ...base, state: 'done', closed: 0, total: 4 })
    expect([p.basis, p.done, p.label]).toEqual(['ended', 1, 'ended clean · 4 left open'])
  })

  test('an unfinished session is measured by what it closed', () => {
    const p = sessionProgress({ ...base, state: 'limit', closed: 1, total: 4 })
    expect([p.basis, p.done, p.label]).toEqual(['closed', 0.25, '1 of 4 closed'])
  })

  test('outcomes beat status for a live session mid-list', () => {
    const p = sessionProgress({ ...base, state: 'live', isLive: true, liveStatus: 'busy', closed: 2, total: 3 })
    expect([p.basis, p.label]).toEqual(['closed', '2 of 3 closed'])
  })

  test('a live session with nothing behind it stays indeterminate', () => {
    const p = sessionProgress({ ...base, state: 'live', isLive: true, liveStatus: 'busy' })
    expect([p.basis, p.done]).toEqual(['running', undefined])
  })

  test('cut off, measured against what finishing takes here', () => {
    const p = sessionProgress({ ...base, state: 'limit', work: 35, typical: 70 })
    expect([p.basis, p.done]).toEqual(['effort', 0.5])
  })

  // Being cut off is not finishing, whatever the numbers say.
  test('nothing but a clean end ever fills the bar', () => {
    expect(sessionProgress({ ...base, state: 'limit', work: 500, typical: 50 }).done).toBe(0.9)
    expect(sessionProgress({ ...base, state: 'limit', closed: 3, total: 3 }).done).toBe(0.9)
  })

  test('the effort label reports the real ratio, uncapped', () => {
    expect(sessionProgress({ ...base, state: 'limit', work: 500, typical: 50 }).label).toBe(
      '~1000% of a typical session here',
    )
  })

  test('cut off with nothing to compare against', () => {
    const p = sessionProgress({ ...base, state: 'error', work: 12 })
    expect([p.basis, p.done, p.label]).toEqual(['unknown', undefined, 'cut off'])
  })
})
