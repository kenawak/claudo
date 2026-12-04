import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { type Snapshot, api, useBoard, useDetail, useRoute } from './api'
import { DetailPanel } from './detail'
import { Icon } from './icons'
import { money } from '../shared/format'
import { ProjectTable } from './table'
import type { ProjectStatus } from '../shared/types'
import { statusOf, toneOf } from './status'
import { IconButton, Kpi, Toast } from './ui'

type Filter = 'active' | 'all' | ProjectStatus

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'active', label: 'Needs you' },
  { id: 'live', label: 'Live' },
  { id: 'blocked', label: 'Blocked' },
  { id: 'shipping', label: 'Shipping' },
  { id: 'stalled', label: 'Stalled' },
  { id: 'idle', label: 'Idle' },
  { id: 'all', label: 'All' },
]

function Sidebar({
  counts,
  filter,
  setFilter,
  archived,
  setArchived,
  snapshot,
  onRefresh,
  isRefreshing,
}: {
  counts: Record<Filter, number>
  filter: Filter
  setFilter: (f: Filter) => void
  archived: boolean
  setArchived: (v: boolean) => void
  snapshot: Snapshot
  onRefresh: () => void
  isRefreshing: boolean
}) {
  return (
    <nav aria-label="Project status" className="flex h-full flex-col border-r border-line bg-bg">
      <div className="flex items-center gap-2 px-4 py-4">
        <span className="grid size-7 place-items-center rounded-md bg-accent text-on-accent">
          <Icon name="activity" className="!size-[15px] !stroke-[2.4]" />
        </span>
        <span className="text-[14px] font-semibold tracking-tight">
          claudo <span className="text-dim">board</span>
        </span>
      </div>

      <ul className="flex flex-col gap-0.5 px-2">
        {FILTERS.map(f => {
          const isOn = f.id === filter && !archived
          const meta = f.id === 'active' || f.id === 'all' ? undefined : statusOf(f.id)
          return (
            <li key={f.id}>
              <button
                type="button"
                aria-current={isOn ? 'page' : undefined}
                onClick={() => {
                  setArchived(false)
                  setFilter(f.id)
                }}
                className={`flex min-h-9 w-full items-center gap-2 rounded-base px-2.5 text-[13px] transition-colors duration-150 ${
                  isOn ? 'bg-card font-medium text-fg' : 'text-dim hover:bg-card/60 hover:text-fg'
                }`}
              >
                {meta ? (
                  <span className={`size-1.5 shrink-0 rounded-full ${toneOf(meta.tone).dot}`} />
                ) : (
                  <Icon name={f.id === 'active' ? 'zap' : 'layers'} className="!size-[13px]" />
                )}
                <span className="flex-1 text-left">{f.label}</span>
                <span className="mono text-[11px] text-dim">{counts[f.id]}</span>
              </button>
            </li>
          )
        })}
      </ul>

      <div className="mt-auto flex flex-col gap-2 px-4 py-4">
        <button
          type="button"
          onClick={() => setArchived(!archived)}
          className={`mono text-left text-[11px] transition-colors ${archived ? 'text-accent' : 'text-dim hover:text-fg'}`}
        >
          {archived ? '← back to active' : `archived (${counts.all === 0 ? 0 : snapshot.projects.filter(p => p.archived).length})`}
        </button>
        <p className="mono text-[10px] leading-relaxed text-dim">
          {snapshot.scan.error ? (
            <span className="text-danger">scan failed</span>
          ) : (
            <>last {snapshot.scan.days}d · {snapshot.totals.unfinished} cut off</>
          )}
          <br />
          <span className="opacity-70">/ search · r refresh · esc close</span>
        </p>
        <button
          type="button"
          onClick={onRefresh}
          className="mono flex items-center gap-1.5 text-left text-[11px] text-dim transition-colors hover:text-fg"
        >
          <Icon name="refresh" className={`!size-[12px] ${isRefreshing ? 'animate-spin' : ''}`} />
          rescan
        </button>
      </div>
    </nav>
  )
}

function App() {
  const { snapshot, isConnected } = useBoard()
  const { slug, open } = useRoute()
  const detail = useDetail(slug, snapshot?.generatedAt)
  const [filter, setFilter] = useState<Filter>('active')
  const [archived, setArchived] = useState(false)
  const [query, setQuery] = useState('')
  const [toast, setToast] = useState<string | undefined>()
  const [isRefreshing, setRefreshing] = useState(false)
  const search = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(undefined), 2400)
    return () => clearTimeout(timer)
  }, [toast])

  const copy = useCallback((text: string, what: string) => {
    navigator.clipboard.writeText(text).then(
      () => setToast(what),
      () => setToast('Could not reach the clipboard'),
    )
  }, [])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await api.refresh()
    } catch {
      setToast('Refresh failed')
    } finally {
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      const typing = el !== null && /^(INPUT|TEXTAREA)$/.test(el.tagName)
      if (e.key === 'Escape') {
        if (typing) el?.blur()
        else if (slug) open(undefined)
        return
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === '/') {
        e.preventDefault()
        search.current?.focus()
      }
      if (e.key === 'r') void refresh()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [slug, open, refresh])

  const counts = useMemo(() => {
    const out: Record<Filter, number> = { active: 0, all: 0, live: 0, blocked: 0, shipping: 0, stalled: 0, idle: 0 }
    for (const p of snapshot?.projects ?? []) {
      if (p.archived) continue
      out.all += 1
      out[p.status] += 1
      if (p.status !== 'idle') out.active += 1
    }
    return out
  }, [snapshot])

  if (!snapshot) {
    return (
      <div className="grid h-dvh place-items-center px-6 text-center">
        <div>
          <span className="dot-live" />
          <p className="mt-3 text-[15px] font-medium">Reading your sessions…</p>
          <p className="mono mt-1 text-[11px] text-dim">first run walks 30 days of transcripts, then it is cached</p>
        </div>
      </div>
    )
  }

  const shown = snapshot.projects.filter(p => {
    if (p.archived !== archived) return false
    if (!archived && (filter === 'active' ? p.status === 'idle' : filter !== 'all' && p.status !== filter)) return false
    const q = query.trim().toLowerCase()
    return q === '' || `${p.name} ${p.root} ${p.tags.join(' ')}`.toLowerCase().includes(q)
  })

  return (
    <div className="grid h-dvh grid-cols-[var(--sidebar-w)_1fr] overflow-hidden max-md:grid-cols-1">
      <div className="max-md:hidden">
        <Sidebar
          counts={counts}
          filter={filter}
          setFilter={setFilter}
          archived={archived}
          setArchived={setArchived}
          snapshot={snapshot}
          onRefresh={() => void refresh()}
          isRefreshing={isRefreshing}
        />
      </div>

      <div className="grid min-w-0 grid-rows-[auto_1fr] overflow-hidden">
        <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          <span className="mono hidden items-center gap-2 rounded-base border border-line bg-card px-2.5 py-1.5 text-[11.5px] md:inline-flex">
            {snapshot.totals.working > 0 ? <span className="dot-live" /> : <Icon name="pause" className="!size-[12px] text-dim" />}
            {snapshot.totals.working > 0 ? `${snapshot.totals.working} working` : 'nothing running'}
            <span className="text-dim">·</span>
            <span className="text-dim">{snapshot.totals.live} open</span>
          </span>

          <label className="flex min-w-[160px] flex-1 items-center gap-2 rounded-base border border-line bg-card px-2.5 md:max-w-[320px]">
            <Icon name="search" className="!size-[14px] text-dim" />
            <input
              ref={search}
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="find a project  /"
              aria-label="Find a project"
              className="min-h-9 min-w-0 flex-1 bg-transparent text-[13px] outline-none"
            />
          </label>

          <span className="mono ml-auto hidden text-[11.5px] text-dim sm:inline">
            {money(snapshot.totals.today)} today · {money(snapshot.totals.week)} week
          </span>
          {!isConnected && <span className="mono text-[11px] text-danger">offline</span>}
          <IconButton icon="refresh" title="Rescan (r)" onClick={() => void refresh()} className={isRefreshing ? 'animate-spin' : ''} />
        </header>

        <div
          className="grid min-h-0 overflow-hidden"
          style={{ gridTemplateColumns: slug && detail ? '1fr var(--panel-w)' : '1fr' }}
        >
          <main className="min-w-0 overflow-y-auto">
            <div className="grid grid-cols-2 gap-2 p-4 pb-2 lg:grid-cols-4">
              <Kpi
                label="working now"
                value={snapshot.totals.working}
                sub={`${snapshot.totals.live} sessions open`}
                tone={snapshot.totals.working > 0 ? 'accent' : 'dim'}
              />
              <Kpi
                label="waiting on you"
                value={counts.blocked}
                sub={`${snapshot.totals.unfinished} cut off in ${snapshot.scan.days}d`}
                tone={counts.blocked > 0 ? 'danger' : 'dim'}
              />
              <Kpi
                label="todos due"
                value={snapshot.totals.due}
                sub="today and overdue"
                tone={snapshot.totals.due > 0 ? 'warn' : 'dim'}
              />
              <Kpi label="spend today" value={money(snapshot.totals.today)} sub={`${money(snapshot.totals.week)} this week`} tone="info" />
            </div>

            <div className="md:hidden">
              <div className="flex gap-1.5 overflow-x-auto px-4 pb-2">
                {FILTERS.map(f => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={`mono min-h-9 whitespace-nowrap rounded-base border px-3 text-[12px] ${
                      f.id === filter ? 'border-accent/40 bg-accent/12 text-accent' : 'border-line bg-card text-dim'
                    }`}
                  >
                    {f.label} {counts[f.id]}
                  </button>
                ))}
              </div>
            </div>

            {shown.length === 0 ? (
              <p className="mx-4 mt-6 rounded-base border border-dashed border-line px-4 py-10 text-center text-[13px] text-dim">
                {archived
                  ? 'Nothing archived. Folders you only passed through land here automatically.'
                  : filter === 'active'
                    ? 'Nothing needs you right now — Idle has the rest.'
                    : 'No project matches that.'}
              </p>
            ) : (
              <ProjectTable projects={shown} today={snapshot.today} selected={slug} onSelect={open} />
            )}
          </main>

          {slug && detail && (
            <div className="min-h-0 max-xl:fixed max-xl:inset-0 max-xl:z-50 max-xl:bg-bg">
              <DetailPanel
                detail={detail}
                today={snapshot.today}
                onClose={() => open(undefined)}
                onCopy={copy}
                onChanged={() => void api.refresh().catch(() => undefined)}
              />
            </div>
          )}
        </div>
      </div>

      <Toast message={toast} />
    </div>
  )
}

const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
