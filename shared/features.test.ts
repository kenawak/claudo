import { describe, expect, test } from 'bun:test'

import {
  FEATURE_STATES,
  countStates,
  featureLine,
  groupFeatures,
  isFeatureState,
  moveFeature,
  pushedTo,
  similarFeature,
} from './features'
import { rootCandidates } from './project'
import { makeStore } from './store'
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

describe('moving a card on the board', () => {
  const board = [
    f({ id: 'a', state: 'next', order: 0, updatedAt: 1 }),
    f({ id: 'b', state: 'next', order: 1, updatedAt: 1 }),
    f({ id: 'c', state: 'next', order: 2, updatedAt: 1 }),
    f({ id: 'z', state: 'idea', order: 7, updatedAt: 1 }),
  ]
  const column = (features: Feature[], state: Feature['state']) =>
    features
      .filter(x => x.state === state)
      .sort((x, y) => x.order - y.order)
      .map(x => `${x.id}${x.order}`)

  test('into another column, in front of a card, renumbering that column', () => {
    const moved = moveFeature(board, 'z', 'next', 'b', 9)
    expect(column(moved, 'next')).toEqual(['a0', 'z1', 'b2', 'c3'])
    expect(moved.find(x => x.id === 'z')?.updatedAt).toBe(9)
  })

  test('to the bottom when there is no card to go in front of', () => {
    expect(column(moveFeature(board, 'a', 'next', undefined, 9), 'next')).toEqual(['b0', 'c1', 'a2'])
    expect(column(moveFeature(board, 'a', 'next', 'not-here', 9), 'next')).toEqual(['b0', 'c1', 'a2'])
  })

  test('reordering is not an update, so it does not touch updatedAt', () => {
    const moved = moveFeature(board, 'c', 'next', 'a', 9)
    expect(column(moved, 'next')).toEqual(['c0', 'a1', 'b2'])
    expect(moved.every(x => x.updatedAt === 1)).toBe(true)
  })

  // Older boards numbered each project's column on its own, so orders collide
  // across projects. A move has to sort that out, not average two equal numbers.
  test('a column numbered per project comes out as one order', () => {
    const legacy = [
      f({ id: 'p0', root: '/p', state: 'done', order: 0, createdAt: 1 }),
      f({ id: 'q0', root: '/q', state: 'done', order: 0, createdAt: 2 }),
      f({ id: 'p1', root: '/p', state: 'done', order: 1, createdAt: 3 }),
    ]
    expect(column(moveFeature(legacy, 'p1', 'done', 'q0', 9), 'done')).toEqual(['p00', 'p11', 'q02'])
  })

  test('an unknown id leaves the board alone', () => {
    expect(moveFeature(board, 'nope', 'done', undefined, 9)).toEqual(board)
  })
})

describe('where the store puts a feature', () => {
  const memory = () => {
    const files = new Map<string, string>()
    return makeStore(
      {
        exists: async path => files.has(path),
        read: async path => files.get(path) ?? '',
        write: async (path, text) => void files.set(path, text),
      },
      '/store',
    )
  }

  test('a new one goes to the bottom of its column, whichever project it is in', async () => {
    const store = memory()
    await store.addFeature({ root: '/p', title: 'one' }, 1)
    await store.addFeature({ root: '/q', title: 'two' }, 2)
    const { features } = await store.features.read()
    expect(features.map(x => x.order)).toEqual([0, 1])
  })

  // Claude moving a feature to building, or anyone pushing it to done: what
  // just changed is what you look for, so it lands on top.
  test('a state change lands on top of its new column', async () => {
    const store = memory()
    const one = await store.addFeature({ root: '/p', title: 'one', state: 'done' }, 1)
    const two = await store.addFeature({ root: '/p', title: 'two' }, 2)
    await store.patchFeature(two?.id ?? '', { state: 'done' }, 3)
    const { features } = await store.features.read()
    const done = features.filter(x => x.state === 'done').sort((x, y) => x.order - y.order)
    expect(done.map(x => x.id)).toEqual([two?.id ?? '', one?.id ?? ''])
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
