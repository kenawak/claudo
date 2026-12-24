import { similarity } from './todos'
import type { Feature, FeatureState } from './types'

// What a feature board is for: the gap between what you meant to build and
// what is actually built. Both sides write to it — you from the page, Claude
// from its tools — so the words have to mean the same thing in both places.
// That is all this file is: the one copy of the vocabulary.

/** Reading order everywhere: the pipeline first, then the two ways out of it. */
export const FEATURE_STATES = ['idea', 'next', 'building', 'done', 'broken', 'parked'] as const

/** The pipeline proper. `broken` and `parked` are where work leaves it. */
export const FEATURE_FLOW: readonly FeatureState[] = ['idea', 'next', 'building', 'done']

/** What each state claims. Shown on the board, and quoted to Claude verbatim. */
export const FEATURE_MEANS: Record<FeatureState, string> = {
  idea: 'wanted, not committed to',
  next: 'committed to, not started',
  building: 'being built right now',
  done: 'built and working',
  broken: 'was working, is not now',
  parked: 'set aside on purpose',
}

/** Where it goes when pushed along. Fixing a broken thing is building it. */
const PUSHED: Record<FeatureState, FeatureState> = {
  idea: 'next',
  next: 'building',
  building: 'done',
  done: 'done',
  broken: 'building',
  parked: 'next',
}

export const isFeatureState = (value: unknown): value is FeatureState =>
  typeof value === 'string' && (FEATURE_STATES as readonly string[]).includes(value)

export const pushedTo = (state: FeatureState): FeatureState => PUSHED[state] ?? 'next'

/** Counts in reading order, zeros included — the shape the board card holds. */
export function countStates(features: readonly Feature[]): Record<FeatureState, number> {
  const counts = Object.fromEntries(FEATURE_STATES.map(s => [s, 0])) as Record<FeatureState, number>
  for (const f of features) if (isFeatureState(f.state)) counts[f.state] += 1
  return counts
}

/** Where you put them in a column, then oldest first. */
export const byOrder = (a: Feature, b: Feature) => a.order - b.order || a.createdAt - b.createdAt

/**
 * Grouped in reading order, within a state by the order you put them in.
 * Empty states are kept: an empty `next` column is itself worth seeing.
 */
export function groupFeatures(features: readonly Feature[]): { state: FeatureState; features: Feature[] }[] {
  return FEATURE_STATES.map(state => ({
    state,
    features: features.filter(f => f.state === state).sort(byOrder),
  }))
}

/**
 * Puts a feature in `state`, in front of `before` — or at the bottom of the
 * column when `before` is not in it — and renumbers that column so `order` is
 * simply its position. A column is one state across every project: a single
 * project's board is the same order with the others left out, so a move made
 * on either reads right on both. Reordering is not an update; changing state is.
 */
export function moveFeature(
  features: readonly Feature[],
  id: string,
  state: FeatureState,
  before: string | undefined,
  now: number,
): Feature[] {
  const moving = features.find(f => f.id === id)
  if (!moving) return [...features]
  const column = features.filter(f => f.state === state && f.id !== id).sort(byOrder)
  const at = before === undefined ? -1 : column.findIndex(f => f.id === before)
  column.splice(at === -1 ? column.length : at, 0, moving)
  const position = new Map(column.map((f, i) => [f.id, i]))
  return features.map(f => {
    const order = position.get(f.id)
    if (order === undefined) return f
    if (f.id === id) return { ...f, state, order, updatedAt: f.state === state ? f.updatedAt : now }
    return f.order === order ? f : { ...f, order }
  })
}

/** The feature at the top of a column. */
export const topOf = (features: readonly Feature[], state: FeatureState): string | undefined =>
  features.filter(f => f.state === state).sort(byOrder)[0]?.id

/**
 * An edit to one feature. One that changes state goes to the top of its new
 * column — what just moved is what you look for there, and done reads newest
 * first — unless the edit says where it goes itself.
 */
export function patchFeature(features: readonly Feature[], id: string, patch: Partial<Feature>, now: number): Feature[] {
  const current = features.find(f => f.id === id)
  const to = current && patch.state !== current.state && patch.order === undefined ? patch.state : undefined
  const placed = to ? moveFeature(features, id, to, topOf(features, to), now) : features
  return placed.map(f => (f.id === id ? { ...f, ...patch, updatedAt: now } : f))
}

/** One line per feature, for Claude's system prompt and the tool replies. */
export const featureLine = (f: Feature): string =>
  `- [id ${f.id}] ${f.title} — ${f.state}${f.why ? ` (${f.why})` : ''}`

/**
 * The feature already on this project's board that says the same thing.
 * The same wording twice is nearly always one feature described twice —
 * including when it is already `done`, which is the most useful answer of all.
 */
export function similarFeature(features: readonly Feature[], root: string, title: string): Feature | undefined {
  let best: { feature: Feature; score: number } | undefined
  for (const feature of features) {
    if (feature.root !== root) continue
    const score = similarity(feature.title, title)
    if (score >= 0.7 && (!best || score > best.score)) best = { feature, score }
  }
  return best?.feature
}
