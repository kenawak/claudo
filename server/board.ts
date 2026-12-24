// Turns the raw sources into the one snapshot the page renders. Nothing here is
// stored: it is recomputed on every refresh, which is what keeps the store
// small and keeps the board from ever showing a stale fact it saved earlier.

import { isUnfinished, resumeCommand, sessionName, spendSince, whyLabel } from '../shared/sessions'
import { addDays, dayOf } from '../shared/time'
import { byOrder, countStates } from '../shared/features'
import { type Progress, sessionOutcomes, sessionProgress, sessionWork, typicalWork } from '../shared/progress'
import type { Feature, FeatureState, ProjectPrefs, Todo } from '../shared/types'
import { type GitInfo, type LiveSession, type SessionSummary, displayName, projectRoot } from './sources'
import type { ProjectStatus } from '../shared/types'

const DAY_MS = 86_400_000
const STALE_DAYS = 21

/** A session open right now, joined to what the transcript knows about it. */
export type LiveNow = LiveSession & { branch?: string; title?: string }

export type ProjectCard = {
  root: string
  slug: string
  name: string
  status: ProjectStatus
  why: string
  pinned: boolean
  archived: boolean
  tags: string[]
  note?: string
  isPinnedStatus: boolean
  lastActive?: number
  live: LiveNow[]
  /** The branch the working session is on — not the repo's checked-out one. */
  sessionBranch?: string
  working: number
  unfinished: number
  sessions7d: number
  sessions30d: number
  spend: { today: number; week: number; month: number }
  todos: { open: number; overdue: number; next?: Pick<Todo, 'id' | 'text' | 'due'> }
  features: Record<FeatureState, number>
  git?: GitInfo
}

export type Snapshot = {
  generatedAt: number
  /** When the daemon started. A change means new code is being served. */
  serverStartedAt: number
  tz: number
  today: string
  scan: { status: 'ready' | 'failed'; at?: number; error?: string; days: number }
  liveError?: string
  totals: {
    today: number
    week: number
    live: number
    working: number
    unfinished: number
    due: number
    projects: number
  }
  projects: ProjectCard[]
}

export type SessionCard = {
  id: string
  name: string
  state: SessionSummary['state']
  why?: string
  start?: string
  end?: string
  prompts: number
  costUSD?: number
  lastPrompt?: string
  branch?: string
  resume: string
  /** The session's own last words, and what it touched. */
  recap?: string
  files: string[]
  edits: number
  commands: number
  isUnfinished: boolean
  isLive: boolean
  /** How far it got, and what that reading is standing on. */
  progress: Progress
  liveStatus?: string
  liveKind?: LiveSession['kind']
  liveId?: string
}

export type ProjectDetail = {
  card: ProjectCard
  sessions: SessionCard[]
  todos: Todo[]
  features: Feature[]
  spendByDay: { day: string; usd: number }[]
}

const slugOf = (root: string) => root.replace(/^\/+/, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase()

/** How a project is going, from the signals rather than from anything you typed. */
function health(c: {
  live: LiveNow[]
  /** The branch the working session is on — not the repo's checked-out one. */
  sessionBranch?: string
  working: number
  blocked: number
  unfinishedRecent: number
  unfinished: number
  lastActive?: number
  commits7d: number
  openTodos: number
  overdue: number
  building: number
  now: number
  dirty: number
  ahead: number
}): { status: ProjectStatus; why: string } {
  const quietDays = c.lastActive === undefined ? Infinity : Math.floor((c.now - c.lastActive) / DAY_MS)
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

  if (c.working > 0) {
    const extra = c.live.length - c.working
    // Say which one: "2 sessions working" is useless when you have five open.
    const names = c.live
      .filter(l => l.status === 'busy' || l.status === 'running')
      .map(l => l.name ?? l.id ?? 'unnamed')
    return {
      status: 'live',
      why: `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''} working now${
        extra > 0 ? ` · ${extra} idle` : ''
      }`,
    }
  }
  if (c.blocked > 0) {
    return { status: 'blocked', why: `${plural(c.blocked, 'background agent')} waiting on you` }
  }
  if (c.unfinishedRecent > 0) {
    return {
      status: 'blocked',
      why: `${plural(c.unfinishedRecent, 'session')} cut off in the last few days${c.overdue ? ` · ${plural(c.overdue, 'overdue todo')}` : ''}`,
    }
  }
  if (quietDays <= 3 || c.commits7d >= 3) {
    const bits = [
      c.commits7d ? `${plural(c.commits7d, 'commit')} this week` : '',
      c.dirty ? `${plural(c.dirty, 'file')} uncommitted` : '',
      c.ahead ? `${c.ahead} unpushed` : '',
      c.live.length ? `${plural(c.live.length, 'session')} open` : '',
    ].filter(Boolean)
    return { status: 'shipping', why: bits.join(' · ') || 'active today' }
  }
  const quiet = [
    `quiet ${plural(quietDays, 'day')}`,
    c.commits7d ? `${plural(c.commits7d, 'commit')} this week` : '',
    c.dirty ? `${plural(c.dirty, 'file')} uncommitted` : '',
  ]
  if (quietDays <= STALE_DAYS && (c.openTodos > 0 || c.building > 0)) {
    return {
      status: 'stalled',
      why: [
        ...quiet.slice(0, 2),
        c.building ? `${plural(c.building, 'feature')} mid-build` : '',
        c.overdue ? plural(c.overdue, 'overdue todo') : c.openTodos ? plural(c.openTodos, 'open todo') : '',
      ]
        .filter(Boolean)
        .join(' · '),
    }
  }
  if (quietDays === Infinity) return { status: 'idle', why: 'no sessions in the window' }
  return { status: 'idle', why: quiet.filter(Boolean).join(' · ') }
}

const ORDER: Record<ProjectStatus, number> = { live: 0, blocked: 1, shipping: 2, stalled: 3, idle: 4 }

export function buildSnapshot(input: {
  now: number
  serverStartedAt: number
  tz: number
  sessions: SessionSummary[]
  live: LiveSession[]
  prefs: Record<string, ProjectPrefs>
  todos: Todo[]
  features: Feature[]
  gits: Map<string, GitInfo | undefined>
  roots: string[]
  scan: Snapshot['scan']
  liveError?: string
}): Snapshot {
  const { now, serverStartedAt, tz, sessions, live, prefs, todos, features, gits, roots, scan, liveError } = input
  const today = dayOf(now, tz)
  const week = addDays(today, -6)
  const month = addDays(today, -29)

  const byRoot = new Map<string, { sessions: SessionSummary[]; live: LiveNow[] }>()
  const bucket = (root: string) => {
    let b = byRoot.get(root)
    if (!b) byRoot.set(root, (b = { sessions: [], live: [] }))
    return b
  }
  for (const root of roots) bucket(root)
  for (const s of sessions) if (s.cwd) bucket(projectRoot(s.cwd)).sessions.push(s)
  const scanned = new Map(sessions.map(s => [s.id, s]))
  for (const l of live) {
    const known = scanned.get(l.sessionId)
    bucket(projectRoot(l.cwd)).live.push({ ...l, branch: known?.branch, title: known?.title })
  }

  // Todos carry a project name, not a path; match on the folder name.
  const todosByName = new Map<string, Todo[]>()
  for (const t of todos) {
    const key = t.project ?? ''
    const list = todosByName.get(key)
    if (list) list.push(t)
    else todosByName.set(key, [t])
  }

  // `~/Work` is where some sessions ran, but it is a drawer holding projects,
  // not a project. Those stay off the board unless you say otherwise.
  const allRoots = [...byRoot.keys()]
  const NOT_PROJECTS = /^(Desktop|Downloads|Documents|Movies|Music|Pictures|tmp|scratchpad)$/i
  const isContainer = (root: string) =>
    gits.get(root) === undefined &&
    (allRoots.some(other => other !== root && other.startsWith(`${root}/`)) ||
      NOT_PROJECTS.test(displayName(root)) ||
      root.startsWith('/tmp') ||
      root.startsWith('/private/tmp'))

  const projects: ProjectCard[] = []
  for (const [root, b] of byRoot) {
    const pref = prefs[root] ?? {}
    const name = pref.name ?? displayName(root)
    const git = gits.get(root)
    const open = (todosByName.get(name) ?? []).filter(t => !t.isDone)
    const overdue = open.filter(t => t.due < today)
    const next = [...overdue, ...open.filter(t => t.due === today), ...open]
      .sort((a, b) => a.due.localeCompare(b.due))
      .at(0)
    const counts = countStates(features.filter(f => f.root === root))

    const working = b.live.filter(l => l.status === 'busy' || l.status === 'running').length
    const sessionBranch = b.live.find(l => (l.status === 'busy' || l.status === 'running') && l.branch)?.branch
    const blocked = b.live.filter(l => l.status === 'blocked').length
    // A session you still have open is not a session that was cut off, even
    // when its last transcript entry is a prompt with no reply yet — that is
    // just you sitting at the prompt.
    const liveIds = new Set(b.live.map(l => l.sessionId))
    const unfinishedList = b.sessions.filter(s => !liveIds.has(s.id) && isUnfinished(s, []))
    const recent = unfinishedList.filter(s => s.end && Date.parse(s.end) > now - 3 * DAY_MS)
    const lastEnd = b.sessions.reduce<number | undefined>((max, s) => {
      const at = s.end ? Date.parse(s.end) : undefined
      return at && (max === undefined || at > max) ? at : max
    }, undefined)
    const lastActive = [lastEnd, git?.lastCommit?.at, ...b.live.map(l => l.startedAt)]
      .filter((n): n is number => typeof n === 'number')
      .reduce<number | undefined>((max, n) => (max === undefined || n > max ? n : max), undefined)

    const derived = health({
      live: b.live,
      ...(sessionBranch ? { sessionBranch } : {}),
      working,
      blocked,
      unfinishedRecent: recent.length,
      unfinished: unfinishedList.length,
      lastActive,
      commits7d: git?.commits7d ?? 0,
      openTodos: open.length,
      overdue: overdue.length,
      building: counts.building,
      dirty: git?.dirty ?? 0,
      ahead: git?.ahead ?? 0,
      now,
    })

    projects.push({
      root,
      slug: slugOf(root),
      name,
      status: pref.statusPin ?? derived.status,
      why: derived.why,
      isPinnedStatus: pref.statusPin !== undefined,
      pinned: pref.pinned === true,
      archived: pref.archived ?? isContainer(root),
      tags: pref.tags ?? [],
      note: pref.note,
      lastActive,
      live: b.live,
      ...(sessionBranch ? { sessionBranch } : {}),
      working,
      unfinished: unfinishedList.length,
      sessions7d: b.sessions.filter(s => s.end && dayOf(Date.parse(s.end), tz) >= week).length,
      sessions30d: b.sessions.length,
      spend: {
        today: spendSince(b.sessions, today, today, tz).usd,
        week: spendSince(b.sessions, week, today, tz).usd,
        month: spendSince(b.sessions, month, today, tz).usd,
      },
      todos: {
        open: open.length,
        overdue: overdue.length,
        ...(next ? { next: { id: next.id, text: next.text, due: next.due } } : {}),
      },
      features: counts,
      git,
    })
  }

  projects.sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      Number(a.archived) - Number(b.archived) ||
      ORDER[a.status] - ORDER[b.status] ||
      (b.lastActive ?? 0) - (a.lastActive ?? 0),
  )

  const visible = projects.filter(p => !p.archived)
  return {
    generatedAt: now,
    serverStartedAt,
    tz,
    today,
    scan,
    liveError,
    totals: {
      today: spendSince(sessions, today, today, tz).usd,
      week: spendSince(sessions, week, today, tz).usd,
      live: live.length,
      working: visible.reduce((n, p) => n + p.working, 0),
      unfinished: visible.reduce((n, p) => n + p.unfinished, 0),
      due: todos.filter(t => !t.isDone && t.due <= today).length,
      projects: visible.length,
    },
    projects,
  }
}

export function buildDetail(input: {
  card: ProjectCard
  sessions: SessionSummary[]
  live: LiveNow[]
  todos: Todo[]
  features: Feature[]
  tz: number
}): ProjectDetail {
  const { card, sessions, live, todos, features, tz } = input
  const liveBySession = new Map(live.map(l => [l.sessionId, l]))
  // What finishing takes in this project, for the sessions that did not.
  const typical = typicalWork(sessions)
  const cards: SessionCard[] = sessions
    .slice()
    .sort((a, b) => (b.end ?? '').localeCompare(a.end ?? ''))
    .slice(0, 40)
    .map(s => {
      const l = liveBySession.get(s.id)
      return {
        id: s.id,
        name: l?.name ?? sessionName(s),
        state: s.state,
        why: s.state === 'done' ? undefined : whyLabel(s),
        start: s.start,
        end: s.end,
        prompts: s.prompts,
        costUSD: s.costUSD,
        lastPrompt: s.lastPrompt,
        branch: s.branch,
        resume: resumeCommand(s),
        recap: s.recap,
        files: s.files ?? [],
        edits: s.edits ?? 0,
        commands: s.commands ?? 0,
        isUnfinished: l === undefined && isUnfinished(s, []),
        isLive: l !== undefined,
        progress: sessionProgress({
          state: s.state,
          work: sessionWork(s),
          isLive: l !== undefined,
          ...(l?.status ? { liveStatus: l.status } : {}),
          ...sessionOutcomes(s.id, todos, features),
          ...(typical === undefined ? {} : { typical }),
        }),
        liveStatus: l?.status,
        liveKind: l?.kind,
        liveId: l?.id,
      }
    })

  // A session that started since the last scan has no transcript summary yet,
  // but it is the one you most want to see. Show it from what the CLI reports.
  const known = new Set(cards.map(c => c.id))
  for (const l of live) {
    if (known.has(l.sessionId)) continue
    cards.unshift({
      id: l.sessionId,
      name: l.name ?? 'new session',
      state: 'live',
      start: new Date(l.startedAt).toISOString(),
      prompts: 0,
      resume: `cd '${l.cwd.replace(/'/g, "'\\''")}' && claude --resume ${l.sessionId}`,
      files: [],
      edits: 0,
      commands: 0,
      isUnfinished: false,
      isLive: true,
      progress: sessionProgress({
        state: 'live',
        work: 0,
        isLive: true,
        liveStatus: l.status,
        ...sessionOutcomes(l.sessionId, todos, features),
      }),
      liveStatus: l.status,
      liveKind: l.kind,
      ...(l.id ? { liveId: l.id } : {}),
      ...(l.branch ? { branch: l.branch } : {}),
    })
  }

  const days = new Map<string, number>()
  for (const s of sessions) {
    if (!s.end || s.costUSD === undefined) continue
    const day = dayOf(Date.parse(s.end), tz)
    days.set(day, (days.get(day) ?? 0) + s.costUSD)
  }

  return {
    card,
    sessions: cards,
    todos: todos.slice().sort((a, b) => Number(a.isDone) - Number(b.isDone) || a.due.localeCompare(b.due)),
    features: features.slice().sort((a, b) => a.order - b.order),
    spendByDay: [...days.entries()].map(([day, usd]) => ({ day, usd })).sort((a, b) => a.day.localeCompare(b.day)),
  }
}

/**
 * Every feature on every board, with the todos filed under each. One read
 * serves the per-project board and the all-projects one alike. Todos go by the
 * feature they name, not by project: one filed from a card carries no project.
 */
export type FeatureBoard = {
  features: Feature[]
  todos: Record<string, Todo[]>
}

export function buildFeatureBoard(features: Feature[], todos: Todo[]): FeatureBoard {
  const byFeature: FeatureBoard['todos'] = {}
  for (const t of todos) if (t.feature) (byFeature[t.feature] ??= []).push(t)
  for (const list of Object.values(byFeature)) list.sort((a, b) => Number(a.isDone) - Number(b.isDone) || a.createdAt - b.createdAt)
  return { features: features.slice().sort(byOrder), todos: byFeature }
}
