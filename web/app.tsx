import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { type ProjectCard, type Snapshot, type View, api, useBoard, useDetail, useFeatureBoard, useRoute } from './api'
import { DetailPanel } from './detail'
import { Kanban } from './features'
import { Icon, type IconName } from './icons'
import { money } from '../shared/format'
import { ProjectTable } from './table'
import type { ProjectStatus } from '../shared/types'
import { statusOf, toneOf } from './status'
import { IconButton, Kpi, Toast, useStored } from './ui'

type Filter = 'active' | 'all' | ProjectStatus

const VIEWS: { id: View; label: string; icon: IconName }[] = [
  { id: 'projects', label: 'Projects', icon: 'rows' },
  { id: 'features', label: 'Features', icon: 'kanban' },
]

/** Features still to do on a project: all but done and parked. */
const featuresLeft = (p: ProjectCard) => p.features.idea + p.features.next + p.features.building + p.features.broken
const featuresAll = (p: ProjectCard) => Object.values(p.features).reduce((sum, n) => sum + n, 0)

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
  view,
  slug,
  go,
  counts,
  filter,
  setFilter,
  archived,
  setArchived,
  snapshot,
  onFold,
  onRefresh,
  isRefreshing,
}: {
  view: View
  slug?: string
  go: (view: View, slug?: string) => void
  counts: Record<Filter, number>
  filter: Filter
  setFilter: (f: Filter) => void
  archived: boolean
  setArchived: (v: boolean) => void
  snapshot: Snapshot
  onFold: () => void
  onRefresh: () => void
  isRefreshing: boolean
}) {
  return (
    <nav aria-label="Views" className="flex h-full min-h-0 flex-col border-r border-line bg-bg">
      <div className="flex items-center gap-2 py-4 pl-4 pr-2">
        <span className="grid size-7 place-items-center rounded-md bg-accent text-on-accent">
          <Icon name="activity" className="!size-[15px] !stroke-[2.4]" />
        </span>
        <span className="flex-1 text-[14px] font-semibold tracking-tight">
          claudo <span className="text-dim">board</span>
        </span>
        <button
          type="button"
          title="Hide the sidebar ( [ )"
          aria-label="Hide the sidebar"
          onClick={onFold}
          className="grid size-7 place-items-center rounded-md text-dim transition-colors hover:bg-card hover:text-fg"
        >
          <Icon name="panel" className="!size-[15px]" />
        </button>
      </div>

      <ul className="flex flex-col gap-0.5 px-2 pb-3">
        {VIEWS.map(v => {
          const isOn = v.id === view
          const count =
            v.id === 'projects' ? counts.all : snapshot.projects.filter(p => !p.archived).reduce((n, p) => n + featuresLeft(p), 0)
          return (
            <li key={v.id}>
              <button
                type="button"
                aria-current={isOn ? 'page' : undefined}
                onClick={() => go(v.id)}
                className={`flex min-h-9 w-full items-center gap-2 rounded-base px-2.5 text-[13px] transition-colors duration-150 ${
                  isOn ? 'bg-card font-medium text-fg' : 'text-dim hover:bg-card/60 hover:text-fg'
                }`}
              >
                <Icon name={v.icon} className="!size-[14px]" />
                <span className="flex-1 text-left">{v.label}</span>
                <span className="mono text-[11px] text-dim" title={v.id === 'features' ? 'features left to build' : undefined}>
                  {count}
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      <p className="label border-t border-line px-4 pb-1.5 pt-3">{view === 'projects' ? 'status' : 'board for'}</p>
      {view === 'projects' ? (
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
      ) : (
        <BoardList projects={snapshot.projects} slug={slug} go={go} />
      )}

      <div className="mt-auto flex flex-col gap-2 px-4 py-4">
        {view === 'projects' && (
          <button
            type="button"
            onClick={() => setArchived(!archived)}
            className={`mono text-left text-[11px] transition-colors ${archived ? 'text-accent' : 'text-dim hover:text-fg'}`}
          >
            {archived ? '← back to active' : `archived (${snapshot.projects.filter(p => p.archived).length})`}
          </button>
        )}
        <p className="mono text-[10px] leading-relaxed text-dim">
          {snapshot.scan.error ? (
            <span className="text-danger">scan failed</span>
          ) : (
            <>last {snapshot.scan.days}d · {snapshot.totals.unfinished} cut off</>
          )}
          <br />
          <span className="opacity-70">/ search · r refresh · [ sidebar{view === 'projects' ? ' · esc close' : ''}</span>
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

/**
 * The project list, kept beside the board so switching boards is one click.
 * Projects with features come first; the rest are there to start one on.
 */
function BoardList({ projects, slug, go }: { projects: ProjectCard[]; slug?: string; go: (view: View, slug?: string) => void }) {
  const listed = projects
    .filter(p => !p.archived)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name))
  const started = listed.filter(p => featuresAll(p) > 0)
  const blank = listed.filter(p => featuresAll(p) === 0)
  const row = (p: ProjectCard | undefined) => {
    const isOn = p ? p.slug === slug : slug === undefined
    const left = p ? featuresLeft(p) : started.reduce((n, x) => n + featuresLeft(x), 0)
    return (
      <li key={p?.slug ?? '*'}>
        <button
          type="button"
          aria-current={isOn ? 'page' : undefined}
          onClick={() => go('features', p?.slug)}
          className={`flex min-h-8 w-full items-center gap-2 rounded-base px-2.5 text-[12.5px] transition-colors duration-150 ${
            isOn ? 'bg-card font-medium text-fg' : p && featuresAll(p) === 0 ? 'text-dim/70 hover:bg-card/60 hover:text-fg' : 'text-dim hover:bg-card/60 hover:text-fg'
          }`}
        >
          {p ? (
            <span
              className={`size-1.5 shrink-0 rounded-full ${p.working > 0 ? 'bg-accent' : p.features.broken > 0 ? 'bg-danger' : 'bg-line-strong'}`}
            />
          ) : (
            <Icon name="layers" className="!size-[13px]" />
          )}
          <span className="min-w-0 flex-1 truncate text-left">{p?.name ?? 'Every project'}</span>
          {left > 0 ? (
            <span className="mono text-[11px] text-dim">{left}</span>
          ) : (
            p && featuresAll(p) > 0 && <Icon name="check" className="!size-[12px] text-info" />
          )}
        </button>
      </li>
    )
  }
  return (
    <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2">
      {row(undefined)}
      {started.map(row)}
      {blank.length > 0 && <li className="label px-2.5 pb-1 pt-3">no features yet</li>}
      {blank.map(row)}
    </ul>
  )
}

function App() {
  const { snapshot, isConnected } = useBoard()
  const { view, slug, go } = useRoute()
  const detail = useDetail(view === 'projects' ? slug : undefined, snapshot?.generatedAt)
  const features = useFeatureBoard(view === 'features' ? snapshot?.generatedAt : undefined)
  const [filter, setFilter] = useState<Filter>('active')
  const [archived, setArchived] = useState(false)
  const [query, setQuery] = useState('')
  const [toast, setToast] = useState<string | undefined>()
  const [isRefreshing, setRefreshing] = useState(false)
  const [isRailOpen, setRailOpen] = useStored('claudo.rail', true)
  const search = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(undefined), 2400)
    return () => clearTimeout(timer)
  }, [toast])

  // The search box means a different list on each view; carrying a project
  // filter over onto the board would hide cards for no visible reason.
  useEffect(() => setQuery(''), [view])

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
      const typing = el !== null && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)
      if (e.key === 'Escape') {
        if (typing) el?.blur()
        else if (view === 'projects' && slug && !document.querySelector('dialog[open]')) go('projects')
        return
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return
      if (e.key === '/') {
        e.preventDefault()
        search.current?.focus()
      }
      if (e.key === 'r') void refresh()
      if (e.key === '[') setRailOpen(v => !v)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [view, slug, go, refresh, setRailOpen])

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
  const boardProject = view === 'features' && slug ? snapshot.projects.find(p => p.slug === slug) : undefined

  return (
    <div
      className={`grid h-dvh overflow-hidden max-md:grid-cols-1 ${isRailOpen ? 'grid-cols-[var(--sidebar-w)_1fr]' : 'grid-cols-1'}`}
    >
      {isRailOpen && (
        <div className="min-h-0 max-md:hidden">
          <Sidebar
            view={view}
            slug={slug}
            go={go}
            counts={counts}
            filter={filter}
            setFilter={setFilter}
            archived={archived}
            setArchived={setArchived}
            snapshot={snapshot}
            onFold={() => setRailOpen(false)}
            onRefresh={() => void refresh()}
            isRefreshing={isRefreshing}
          />
        </div>
      )}

      <div className="grid min-w-0 grid-rows-[auto_1fr] overflow-hidden">
        <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          {!isRailOpen && (
            <IconButton icon="panel" title="Show the sidebar ( [ )" className="max-md:hidden" onClick={() => setRailOpen(true)} />
          )}
          {/* On a phone the sidebar is gone, so the two views are a switch up here. */}
          <span className="inline-flex rounded-base border border-line bg-card p-0.5 md:hidden">
            {VIEWS.map(v => (
              <button
                key={v.id}
                type="button"
                title={v.label}
                aria-label={v.label}
                aria-pressed={v.id === view}
                onClick={() => go(v.id)}
                className={`grid size-9 place-items-center rounded-md ${v.id === view ? 'bg-muted text-fg' : 'text-dim'}`}
              >
                <Icon name={v.icon} className="!size-[15px]" />
              </button>
            ))}
          </span>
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
              placeholder={view === 'features' ? 'filter features  /' : 'find a project  /'}
              aria-label={view === 'features' ? 'Filter features' : 'Find a project'}
              className="min-h-9 min-w-0 flex-1 bg-transparent text-[13px] outline-none"
            />
          </label>

          <span className="mono ml-auto hidden text-[11.5px] text-dim sm:inline">
            {money(snapshot.totals.today)} today · {money(snapshot.totals.week)} week
          </span>
          {!isConnected && <span className="mono text-[11px] text-danger">offline</span>}
          <IconButton icon="refresh" title="Rescan (r)" onClick={() => void refresh()} className={isRefreshing ? 'animate-spin' : ''} />
        </header>

        {view === 'features' ? (
          <main className="min-h-0 min-w-0 overflow-hidden">
            <Kanban
              board={features.board}
              projects={snapshot.projects}
              project={boardProject}
              query={query}
              generatedAt={snapshot.generatedAt}
              onMove={features.move}
              onPatch={features.patch}
              onRemove={features.remove}
              onAdd={features.add}
              onPickProject={next => go('features', next)}
              onOpenProject={next => go('projects', next)}
              onCopy={copy}
              notify={setToast}
            />
          </main>
        ) : (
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
                <ProjectTable projects={shown} today={snapshot.today} selected={slug} onSelect={next => go('projects', next)} />
              )}
            </main>

            {slug && detail && (
              <div className="min-h-0 max-xl:fixed max-xl:inset-0 max-xl:z-50 max-xl:bg-bg">
                <DetailPanel
                  detail={detail}
                  today={snapshot.today}
                  onClose={() => go('projects')}
                  onBoard={() => go('features', slug)}
                  onCopy={copy}
                  onChanged={() => void api.refresh().catch(() => undefined)}
                />
              </div>
            )}
          </div>
        )}
      </div>

      <Toast message={toast} />
    </div>
  )
}

const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
