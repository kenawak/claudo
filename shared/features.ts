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

/**
 * Grouped in reading order, within a state by the order you put them in.
 * Empty states are kept: an empty `next` column is itself worth seeing.
 */
export function groupFeatures(features: readonly Feature[]): { state: FeatureState; features: Feature[] }[] {
  return FEATURE_STATES.map(state => ({
    state,
    features: features.filter(f => f.state === state).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt),
  }))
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
