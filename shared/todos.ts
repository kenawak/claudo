import { addDays, dayOf, parseWhen } from './time'
import type { Todo } from './types'

export const newId = (now: number) =>
  (now % 1_000_000_000).toString(36) + Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')

// A typed line, "tmr call the bank" or "fri ship it", split into day and text.
export function parseLine(line: string, today: string) {
  const text = line.trim()
  const [first = '', ...rest] = text.split(/\s+/)
  const due = rest.length > 0 ? parseWhen(first, today) : undefined
  return due ? { due, text: rest.join(' ') } : { due: today, text }
}

export function groupTodos(todos: readonly Todo[], today: string, tz: number) {
  const open = todos.filter(t => !t.isDone)
  const byDue = (a: Todo, b: Todo) => a.due.localeCompare(b.due) || a.createdAt - b.createdAt
  return {
    overdue: open.filter(t => t.due < today).sort(byDue),
    today: open.filter(t => t.due === today).sort(byDue),
    doneToday: todos.filter(t => t.isDone && t.doneAt !== undefined && dayOf(t.doneAt, tz) === today),
    tomorrow: open.filter(t => t.due === addDays(today, 1)).sort(byDue),
    later: open.filter(t => t.due > addDays(today, 1)).sort(byDue),
  }
}

// Words that carry no meaning of their own in a todo.
const STOP = new Set(
  'a an and as at be by do for from get i in into is it its me my of on or so than that the then this to u up us we with also just well need needs should can'.split(
    ' ',
  ),
)

// Lowercase words, light stemming, doubled letters collapsed ("controll" ~ "control").
export function words(text: string) {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(w => w.length > 1 && !STOP.has(w))
      .map(w => w.replace(/(ing|ed|es|s)$/, '').replace(/(.)\1+/g, '$1'))
      .filter(w => w.length > 1),
  )
}

// Verbs and nouns most todos share; they say what kind of task, not which one.
const GENERIC = new Set([
  ...words('add fix make write update change create remove delete check implement build deploy test tests page'),
])

const dice = (x: Set<string>, y: Set<string>) => {
  if (x.size === 0 || y.size === 0) return { shared: 0, score: 0 }
  const shared = [...x].filter(w => y.has(w)).length
  return { shared, score: (2 * shared) / (x.size + y.size) }
}

export function similarity(a: string, b: string) {
  const [x, y] = [words(a), words(b)]
  const content = (set: Set<string>) => new Set([...set].filter(w => !GENERIC.has(w)))
  const [cx, cy] = [content(x), content(y)]
  // Todos made only of generic words match only when they say exactly that.
  if (cx.size === 0 || cy.size === 0) return dice(x, y).score === 1 ? 1 : 0
  const { shared, score } = dice(cx, cy)
  // One phrased as a longer version of the other still counts.
  const overlap = Math.min(cx.size, cy.size) >= 2 ? shared / Math.min(cx.size, cy.size) : 0
  return Math.max(score, overlap)
}

/** The open todo that says the same thing, in the same project when both name one. */
export function findSimilar(todos: readonly Todo[], text: string, project?: string) {
  let best: { todo: Todo; score: number } | undefined
  for (const todo of todos) {
    if (todo.isDone || (project && todo.project && todo.project !== project)) continue
    const score = similarity(todo.text, text)
    if (score >= 0.7 && (!best || score > best.score)) best = { todo, score }
  }
  return best?.todo
}
