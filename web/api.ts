import { useCallback, useEffect, useRef, useState } from 'react'

import type { ProjectDetail, Snapshot } from '../server/board'
import type { Feature, FeatureState } from '../shared/types'

// Types only: nothing from the server ships to the browser, but the page and
// the daemon can never disagree about the shape of what they pass.
export type { ProjectCard, ProjectDetail, SessionCard, Snapshot } from '../server/board'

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

/** The open project, kept in the URL so a reload and the back button work. */
export function useRoute() {
  const read = () => {
    const match = /^#\/p\/([^/?]+)/.exec(location.hash)
    return match?.[1] ? decodeURIComponent(match[1]) : undefined
  }
  const [slug, setSlug] = useState(read)
  useEffect(() => {
    const onHash = () => setSlug(read())
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])
  const open = useCallback((next?: string) => {
    location.hash = next ? `#/p/${encodeURIComponent(next)}` : ''
  }, [])
  return { slug, open }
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
