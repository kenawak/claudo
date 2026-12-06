import { describe, expect, test } from 'bun:test'

import {
  FEATURE_STATES,
  countStates,
  featureLine,
  groupFeatures,
  isFeatureState,
  pushedTo,
  similarFeature,
} from './features'
import { rootCandidates } from './project'
import type { Feature } from './types'

const f = (over: Partial<Feature>): Feature => ({
  id: 'x',
  root: '/r',
  title: 't',
  state: 'idea',
  sessions: [],
  todos: [],
  createdAt: 0,
  updatedAt: 0,
  order: 0,
  ...over,
})

describe('which folder a session counts toward', () => {
  test('walks up to, but not into, HOME', () => {
    expect(rootCandidates('/Users/ken/Work/Projects/claudo/web', '/Users/ken')).toEqual([
      '/Users/ken/Work/Projects/claudo/web',
      '/Users/ken/Work/Projects/claudo',
      '/Users/ken/Work/Projects',
      '/Users/ken/Work',
    ])
  })

  test('HOME itself is not a project', () => {
    expect(rootCandidates('/Users/ken', '/Users/ken')).toEqual([])
  })

  // The daemon used to compare path lengths, so a repo outside HOME — /opt,
  // /Volumes, a mounted checkout — could never find its own root.
  test('a path outside HOME still walks, and still terminates', () => {
    expect(rootCandidates('/opt/work/thing', '/Users/ken')).toEqual(['/opt/work/thing', '/opt/work', '/opt'])
  })
})

describe('the pipeline', () => {
  test('pushing along it, and back in from the two ways out', () => {
    expect(FEATURE_STATES.map(pushedTo)).toEqual(['next', 'building', 'done', 'done', 'building', 'next'])
  })

  test('only the six states are states', () => {
    expect([isFeatureState('building'), isFeatureState('shipped'), isFeatureState(3)]).toEqual([true, false, false])
  })

  test('counts carry every state, zeros included', () => {
    expect(countStates([f({ state: 'done' }), f({ state: 'done' }), f({ state: 'building' })])).toEqual({
      idea: 0,
      next: 0,
      building: 1,
      done: 2,
      broken: 0,
      parked: 0,
    })
  })

  test('grouping reads in pipeline order, and is stable within a state', () => {
    const board = [
      f({ id: 'c', state: 'next', order: 1 }),
      f({ id: 'a', state: 'done' }),
      f({ id: 'b', state: 'next', order: 0 }),
    ]
    expect(groupFeatures(board).map(g => [g.state, g.features.map(x => x.id)])).toEqual([
      ['idea', []],
      ['next', ['b', 'c']],
      ['building', []],
      ['done', ['a']],
      ['broken', []],
      ['parked', []],
    ])
  })
})

describe('the same feature, described twice', () => {
  const board = [f({ id: 'k', title: 'Launch sessions from the page', state: 'next' })]

  test('caught even when worded differently', () => {
    expect(similarFeature(board, '/r', 'launch a session from the page')?.id).toBe('k')
  })

  test('another project keeps its own board', () => {
    expect(similarFeature(board, '/other', 'Launch sessions from the page')).toBeUndefined()
  })

  test('a genuinely different feature gets through', () => {
    expect(similarFeature(board, '/r', 'Notarise the desktop app')).toBeUndefined()
  })
})

test('a line Claude can act on carries the id', () => {
  expect(featureLine(f({ id: 'z9', title: 'Dark mode', state: 'next', why: 'eyes' }))).toBe(
    '- [id z9] Dark mode — next (eyes)',
  )
})
