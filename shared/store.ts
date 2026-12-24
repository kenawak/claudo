import { moveFeature, patchFeature } from './features'
import { newId } from './todos'
import type { BoardFile, Feature, FeatureState, FeaturesFile, ProjectPrefs, Todo, TodosFile } from './types'

// One store, two runtimes. The plugin runs inside Claude Code and only has
// `$.fs`; the board daemon has Bun's. Both get the same behaviour by handing
// this module the three calls it needs, so neither side can drift from the
// other's idea of what a file holds.
export type StoreFs = {
  exists(path: string): Promise<boolean>
  read(path: string): Promise<string>
  write(path: string, text: string): Promise<void>
}

// Every write reads the file again first: two sessions and the board all write
// here, and the last one to arrive must not drop what the others just saved.
function jsonFile<T extends object>(fs: StoreFs, path: string, empty: () => T) {
  const read = async (): Promise<T> => {
    if (!(await fs.exists(path))) return empty()
    try {
      return { ...empty(), ...(JSON.parse(await fs.read(path)) as Partial<T>) }
    } catch {
      // A half-written or hand-edited file must not take the board down.
      return empty()
    }
  }
  const write = (data: T) => fs.write(path, `${JSON.stringify(data, null, 2)}\n`)
  return {
    path,
    read,
    write,
    async change<R>(apply: (data: T) => { next: T; result: R } | T): Promise<R | undefined> {
      const applied = apply(await read())
      const isWrapped = 'next' in applied && 'result' in applied
      const next = (isWrapped ? (applied as { next: T }).next : applied) as T
      await write(next)
      return isWrapped ? (applied as { result: R }).result : undefined
    },
  }
}

export function makeStore(fs: StoreFs, dir: string) {
  const todos = jsonFile<TodosFile>(fs, `${dir}/todos.json`, () => ({ version: 1, todos: [], dismissed: [] }))
  const board = jsonFile<BoardFile>(fs, `${dir}/board.json`, () => ({ version: 1, projects: {} }))
  const features = jsonFile<FeaturesFile>(fs, `${dir}/features.json`, () => ({ version: 1, features: [] }))

  return {
    dir,
    todos,
    board,
    features,

    /** Files worth watching for changes; the daemon pushes when one moves. */
    watched: [todos.path, board.path, features.path],

    setPrefs: (root: string, patch: ProjectPrefs) =>
      board.change(data => ({
        ...data,
        projects: { ...data.projects, [root]: { ...data.projects[root], ...patch } },
      })),

    addTodo: (fields: Pick<Todo, 'text' | 'due' | 'by'> & Partial<Todo>, now: number) =>
      todos.change(data => {
        const todo: Todo = { id: newId(now), createdAt: now, isDone: false, postponed: 0, ...fields }
        return { next: { ...data, todos: [...data.todos, todo] }, result: todo }
      }),

    patchTodo: (id: string, patch: Partial<Todo>) =>
      todos.change(data => ({
        ...data,
        todos: data.todos.map(t => (t.id === id ? { ...t, ...patch } : t)),
      })),

    removeTodo: (id: string) =>
      todos.change(data => ({ ...data, todos: data.todos.filter(t => t.id !== id) })),

    addFeature: (fields: Pick<Feature, 'root' | 'title'> & Partial<Feature>, now: number) =>
      features.change(data => {
        // The bottom of its column, counted across every project, since that
        // is what a column is (see moveFeature).
        const column = data.features.filter(f => f.state === (fields.state ?? 'idea'))
        const feature: Feature = {
          id: newId(now),
          state: 'idea',
          sessions: [],
          todos: [],
          createdAt: now,
          updatedAt: now,
          order: Math.max(-1, ...column.map(f => f.order)) + 1,
          ...fields,
        }
        return { next: { ...data, features: [...data.features, feature] }, result: feature }
      }),

    patchFeature: (id: string, patch: Partial<Feature>, now: number) =>
      features.change(data => ({ ...data, features: patchFeature(data.features, id, patch, now) })),

    /** A drop on the board: a state and a place in its column, in one write. */
    moveFeature: (id: string, state: FeatureState | undefined, before: string | undefined, now: number) =>
      features.change(data => {
        const current = data.features.find(f => f.id === id)
        if (!current) return data
        return { ...data, features: moveFeature(data.features, id, state ?? current.state, before, now) }
      }),

    removeFeature: (id: string) =>
      features.change(data => ({ ...data, features: data.features.filter(f => f.id !== id) })),

    /** Records that a session worked on a feature, without duplicating it. */
    stampFeatureSession: (id: string, sessionId: string, now: number) =>
      features.change(data => ({
        ...data,
        features: data.features.map(f =>
          f.id !== id || f.sessions.includes(sessionId)
            ? f
            : { ...f, sessions: [...f.sessions, sessionId], updatedAt: now },
        ),
      })),
  }
}

export type Store = ReturnType<typeof makeStore>
