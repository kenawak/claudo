import { useCallback, useEffect, useRef, useState } from 'react'

import type { FeatureBoard, ProjectDetail, Snapshot } from '../server/board'
import { moveFeature, patchFeature } from '../shared/features'
import type { Feature, FeatureState } from '../shared/types'

// Types only: nothing from the server ships to the browser, but the page and
// the daemon can never disagree about the shape of what they pass.
export type { FeatureBoard, ProjectCard, ProjectDetail, SessionCard, Snapshot } from '../server/board'

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!res.ok) {
    const problem = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(problem.error ?? `${method} ${path} failed (${res.status})`)
  }
  return (await res.json()) as T
}

export const api = {
  refresh: () => send<Snapshot>('POST', '/api/refresh'),
  detail: (slug: string) => send<ProjectDetail>('GET', `/api/project/${slug}`),
  setPrefs: (slug: string, patch: Record<string, unknown>) => send('PATCH', `/api/project/${slug}`, patch),
  addTodo: (input: { text: string; when?: string; project?: string; feature?: string }) =>
    send('POST', '/api/todos', input),
  patchTodo: (id: string, patch: Record<string, unknown>) => send('PATCH', `/api/todos/${id}`, patch),
  addFeature: (input: { root: string; title: string; state?: FeatureState; why?: string }) =>
    send<Feature>('POST', '/api/features', input),
  patchFeature: (id: string, patch: Record<string, unknown>) => send('PATCH', `/api/features/${id}`, patch),
  features: () => send<FeatureBoard>('GET', '/api/features'),
  /** `before` is the card it lands in front of; none means the bottom. */
  moveFeature: (id: string, state: FeatureState, before?: string) =>
    send('PATCH', `/api/features/${id}`, { state, before: before ?? null }),
}

/**
 * The board is pushed, not polled: the daemon sends a new snapshot whenever a
 * session starts or stops, or whenever anything writes to the store — which is
 * how a todo typed in a terminal lands here a moment later.
 */
export function useBoard() {
  const [snapshot, setSnapshot] = useState<Snapshot | undefined>()
  const [isConnected, setConnected] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const servedBy = useRef<number | undefined>(undefined)

  useEffect(() => {
    const source = new EventSource('/api/events')
    source.addEventListener('board', event => {
      const next = JSON.parse((event as MessageEvent<string>).data) as Snapshot
      // The daemon restarting means it is serving a newer page than the one
      // running here. An open board would otherwise keep the old code for
      // hours, which looks exactly like a feature that was never shipped.
      if (servedBy.current !== undefined && servedBy.current !== next.serverStartedAt) {
        location.reload()
        return
      }
      servedBy.current = next.serverStartedAt
      setSnapshot(next)
      setConnected(true)
      setError(undefined)
    })
    source.onopen = () => setConnected(true)
    source.onerror = () => {
      setConnected(false)
      setError('lost the daemon — retrying')
    }
    return () => source.close()
  }, [])

  return { snapshot, isConnected, error }
}

export type View = 'projects' | 'features'

/**
 * Which view, and which project, kept in the URL so a reload and the back
 * button work: `#/p/<slug>` is the table with a project open, `#/features` the
 * board for every project and `#/features/<slug>` the board for one.
 */
export function useRoute() {
  const read = (): { view: View; slug?: string } => {
    const match = /^#\/(p|features)(?:\/([^/?]+))?/.exec(location.hash)
    const view = match?.[1] === 'features' ? 'features' : 'projects'
    return match?.[2] ? { view, slug: decodeURIComponent(match[2]) } : { view }
  }
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const onHash = () => setRoute(read())
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])
  const go = useCallback((view: View, slug?: string) => {
    const base = view === 'features' ? '#/features' : slug ? '#/p' : ''
    location.hash = slug ? `${base}/${encodeURIComponent(slug)}` : base
  }, [])
  return { ...route, go }
}

/**
 * Every feature board, refetched whenever the board moves. A drop shows at
 * once — the page runs the same move the store will — and any read already in
 * flight is ignored, since it was taken before the drop and would undo it.
 */
export function useFeatureBoard(generatedAt: number | undefined) {
  const [board, setBoard] = useState<FeatureBoard | undefined>()
  const latest = useRef(0)

  const load = useCallback(() => {
    const ticket = ++latest.current
    api
      .features()
      .then(next => {
        if (ticket === latest.current) setBoard(next)
      })
      .catch(() => undefined)
  }, [])

  // Read only while the board is on screen; the table has no use for it.
  useEffect(() => {
    if (generatedAt !== undefined) load()
  }, [load, generatedAt])

  const move = useCallback(
    async (id: string, state: FeatureState, before?: string) => {
      latest.current += 1
      setBoard(b => b && { ...b, features: moveFeature(b.features, id, state, before, Date.now()) })
      try {
        await api.moveFeature(id, state, before)
      } finally {
        load()
      }
    },
    [load],
  )

  const patch = useCallback(
    async (id: string, change: Partial<Feature>) => {
      latest.current += 1
      setBoard(b => b && { ...b, features: patchFeature(b.features, id, change, Date.now()) })
      try {
        await api.patchFeature(id, change)
      } finally {
        load()
      }
    },
    [load],
  )

  const remove = useCallback(
    async (id: string) => {
      latest.current += 1
      setBoard(b => b && { ...b, features: b.features.filter(f => f.id !== id) })
      try {
        await api.patchFeature(id, { remove: true })
      } finally {
        load()
      }
    },
    [load],
  )

  const add = useCallback(
    async (root: string, title: string, state: FeatureState) => {
      try {
        return await api.addFeature({ root, title, state })
      } finally {
        load()
      }
    },
    [load],
  )

  return { board, move, patch, remove, add }
}

/** Detail for one project, refetched whenever the board moves. */
export function useDetail(slug: string | undefined, generatedAt: number | undefined) {
  const [detail, setDetail] = useState<ProjectDetail | undefined>()
  const current = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (!slug) {
      setDetail(undefined)
      current.current = undefined
      return
    }
    if (current.current !== slug) setDetail(undefined)
    current.current = slug
    let live = true
    api
      .detail(slug)
      .then(next => {
        if (live && current.current === slug) setDetail(next)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [slug, generatedAt])

  return detail
}
