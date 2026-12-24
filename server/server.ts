// claudod — the board's one process.
//
//   bun run board          start it (http://127.0.0.1:4747)
//   bun run dev            same, with hot reload of the page
//
// It binds to loopback only and has no auth, because it hands out everything
// the person running it can already read. Nothing in here is reachable from
// another machine.

import { watch } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { cli as scanCli } from '../scan/scan.mjs'
import index from '../web/index.html'
import { isFeatureState } from '../shared/features'
import { makeStore } from '../shared/store'
import { parseWhen } from '../shared/time'
import type { Feature, FeatureState, ProjectPrefs } from '../shared/types'
import { type ProjectCard, type Snapshot, buildDetail, buildFeatureBoard, buildSnapshot } from './board'
import {
  CLAUDO_DIR,
  COMPILED,
  type GitInfo,
  type LiveSession,
  type SessionSummary,
  gitInfo,
  liveSessions,
  projectRoot,
  registryRoots,
  scanSessions,
} from './sources'

// Reading every transcript happens in a second copy of this process, and this
// is that copy: it prints the scan and exits, so nothing below here runs. The
// scanner is compiled into the daemon rather than read off disk, which is how
// a downloaded app scans without a checkout to find `scan/scan.mjs` in.
if (process.argv.includes('--scan')) {
  await scanCli(process.argv.slice(2))
  process.exit(process.exitCode ?? 0)
}

const PORT = Number(process.env.CLAUDO_PORT ?? 4747)
const LIVE_MS = 5_000
const SCAN_MS = 60_000

/** The checkout, when there is one. A compiled daemon is not run from one. */
const ROOT = COMPILED ? undefined : dirname(import.meta.dir)

const store = makeStore(
  {
    exists: path => Bun.file(path).exists(),
    read: path => Bun.file(path).text(),
    write: async (path, text) => {
      await mkdir(dirname(path), { recursive: true })
      await Bun.write(path, text)
    },
  },
  CLAUDO_DIR,
)

type State = {
  snapshot?: Snapshot
  sessions: SessionSummary[]
  live: LiveSession[]
  tz: number
  scan: Snapshot['scan']
  liveError?: string
  scannedAt: number
}

const state: State = {
  sessions: [],
  live: [],
  tz: new Date().getTimezoneOffset(),
  scan: { status: 'ready', days: Number(process.env.CLAUDO_SCAN_DAYS ?? 30) },
  scannedAt: 0,
}

// Runs the same work for many projects without opening 30 git processes at once.
async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await work(items[i] as T)
      }
    }),
  )
  return out
}

let refreshing: Promise<void> | undefined

function refresh(opts: { rescan?: boolean } = {}) {
  // One refresh at a time; a second caller waits for the one in flight.
  refreshing ??= (async () => {
    try {
      const now = Date.now()
      const wantsScan = opts.rescan === true || now - state.scannedAt > SCAN_MS

      const [live, scanned] = await Promise.all([
        liveSessions().then(
          l => {
            state.liveError = undefined
            return l
          },
          (err: unknown) => {
            state.liveError = err instanceof Error ? err.message : String(err)
            return state.live
          },
        ),
        wantsScan
          ? scanSessions().then(
              out => out,
              (err: unknown) => {
                state.scan = {
                  ...state.scan,
                  status: 'failed',
                  error: err instanceof Error ? err.message : String(err),
                }
                return undefined
              },
            )
          : undefined,
      ])

      state.live = live
      if (scanned) {
        state.sessions = scanned.sessions
        state.tz = scanned.tzOffsetMin
        state.scannedAt = now
        state.scan = { ...state.scan, status: 'ready', at: now, error: undefined }
      }

      const [{ projects: prefs }, { todos }, { features }] = await Promise.all([
        store.board.read(),
        store.todos.read(),
        store.features.read(),
      ])

      const roots = new Set<string>()
      for (const r of await registryRoots()) roots.add(projectRoot(r))
      for (const s of state.sessions) if (s.cwd) roots.add(projectRoot(s.cwd))
      for (const l of state.live) roots.add(projectRoot(l.cwd))
      for (const r of Object.keys(prefs)) roots.add(r)
      for (const f of features) roots.add(f.root)

      const list = [...roots]
      const infos = await mapLimit(list, 8, root => gitInfo(root).catch(() => undefined))
      const gits = new Map<string, GitInfo | undefined>(list.map((root, i) => [root, infos[i]]))

      state.snapshot = buildSnapshot({
        now,
        serverStartedAt: startedAt,
        tz: state.tz,
        sessions: state.sessions,
        live: state.live,
        prefs,
        todos,
        features,
        gits,
        roots: list,
        scan: state.scan,
        liveError: state.liveError,
      })
      broadcast()
    } finally {
      refreshing = undefined
    }
  })()
  return refreshing
}

// ── live push ──────────────────────────────────────────────────────────────
const clients = new Set<(text: string) => void>()
let lastSent = ''

function broadcast() {
  if (!state.snapshot) return
  const text = JSON.stringify(state.snapshot)
  if (text === lastSent) return
  lastSent = text
  const frame = `event: board\ndata: ${text}\n\n`
  for (const send of clients) {
    try {
      send(frame)
    } catch {
      clients.delete(send)
    }
  }
}

function events() {
  const encoder = new TextEncoder()
  let keepAlive: ReturnType<typeof setInterval> | undefined
  const stream = new ReadableStream({
    start(controller) {
      const send = (text: string) => controller.enqueue(encoder.encode(text))
      clients.add(send)
      if (state.snapshot) send(`event: board\ndata: ${JSON.stringify(state.snapshot)}\n\n`)
      keepAlive = setInterval(() => {
        try {
          send(': ping\n\n')
        } catch {
          clients.delete(send)
        }
      }, 25_000)
      ;(controller as unknown as { _claudoSend: typeof send })._claudoSend = send
    },
    cancel(reason) {
      if (keepAlive) clearInterval(keepAlive)
      void reason
      // The send closure is dropped with the stream; stale ones are pruned on write.
    },
  })
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    },
  })
}

// ── helpers ────────────────────────────────────────────────────────────────
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })

const fail = (message: string, status = 400) => json({ error: message }, status)

const cardOf = (slug: string): ProjectCard | undefined => state.snapshot?.projects.find(p => p.slug === slug)

const body = async <T>(req: Request): Promise<T> => {
  try {
    return (await req.json()) as T
  } catch {
    return {} as T
  }
}

async function after<T>(work: Promise<T>) {
  const out = await work
  await refresh()
  return out
}

// ── routes ─────────────────────────────────────────────────────────────────
const server = Bun.serve({
  port: PORT,
  hostname: '127.0.0.1',
  idleTimeout: 0,
  // The compiled daemon serves the page that was bundled into it; hot reload
  // needs the source files, which only exist next to a checkout.
  development: !COMPILED && process.env.NODE_ENV !== 'production' ? { hmr: true } : false,

  routes: {
    '/api/health': () => json({ ok: true, port: PORT, startedAt, pid: process.pid }),

    '/api/board': async () => {
      if (!state.snapshot) await refresh()
      return json(state.snapshot)
    },

    '/api/events': () => events(),

    '/api/refresh': {
      POST: async () => {
        await refresh({ rescan: true })
        return json(state.snapshot)
      },
    },

    '/api/project/:slug': {
      GET: async req => {
        if (!state.snapshot) await refresh()
        const card = cardOf(req.params.slug)
        if (!card) return fail('no such project', 404)
        const [{ todos }, { features }] = await Promise.all([store.todos.read(), store.features.read()])
        return json(
          buildDetail({
            card,
            sessions: state.sessions.filter(s => s.cwd && projectRoot(s.cwd) === card.root),
            live: state.live.filter(l => projectRoot(l.cwd) === card.root),
            todos: todos.filter(t => t.project === card.name || t.project === card.root.split('/').pop()),
            features: features.filter(f => f.root === card.root),
            tz: state.tz,
          }),
        )
      },
      PATCH: async req => {
        const card = cardOf(req.params.slug)
        if (!card) return fail('no such project', 404)
        const patch = await body<ProjectPrefs>(req)
        const allowed: ProjectPrefs = {}
        if (typeof patch.pinned === 'boolean') allowed.pinned = patch.pinned
        if (typeof patch.archived === 'boolean') allowed.archived = patch.archived
        if (typeof patch.name === 'string') allowed.name = patch.name.trim() || undefined
        if (typeof patch.note === 'string') allowed.note = patch.note.trim() || undefined
        if (Array.isArray(patch.tags)) allowed.tags = patch.tags.filter(t => typeof t === 'string').slice(0, 8)
        if (patch.statusPin === undefined || typeof patch.statusPin === 'string') allowed.statusPin = patch.statusPin
        await after(store.setPrefs(card.root, allowed))
        return json({ ok: true })
      },
    },

    '/api/todos': {
      POST: async req => {
        const input = await body<{ text?: string; when?: string; project?: string; feature?: string }>(req)
        const text = input.text?.trim()
        if (!text) return fail('text is required')
        const due = parseWhen(input.when, state.snapshot?.today ?? new Date().toISOString().slice(0, 10))
        if (!due) return fail(`could not read when "${input.when}"`)
        const todo = await after(
          store.addTodo(
            {
              text,
              due,
              by: 'you',
              ...(input.project ? { project: input.project } : {}),
              ...(input.feature ? { feature: input.feature } : {}),
            },
            Date.now(),
          ),
        )
        return json(todo)
      },
    },

    '/api/todos/:id': {
      PATCH: async req => {
        const input = await body<{
          done?: boolean
          when?: string
          text?: string
          note?: string
          feature?: string
          remove?: boolean
        }>(req)
        if (input.remove === true) {
          await after(store.removeTodo(req.params.id))
          return json({ ok: true })
        }
        const patch: Record<string, unknown> = {}
        if (typeof input.done === 'boolean') {
          patch.isDone = input.done
          patch.doneAt = input.done ? Date.now() : undefined
        }
        if (typeof input.text === 'string' && input.text.trim()) patch.text = input.text.trim()
        if (typeof input.note === 'string') patch.note = input.note.trim() || undefined
        if (typeof input.feature === 'string') patch.feature = input.feature || undefined
        if (typeof input.when === 'string') {
          const due = parseWhen(input.when, state.snapshot?.today ?? '')
          if (!due) return fail(`could not read when "${input.when}"`)
          patch.due = due
        }
        await after(store.patchTodo(req.params.id, patch))
        return json({ ok: true })
      },
    },

    '/api/features': {
      GET: async () => {
        const [{ features }, { todos }] = await Promise.all([store.features.read(), store.todos.read()])
        return json(buildFeatureBoard(features, todos))
      },
      POST: async req => {
        const input = await body<{ root?: string; title?: string; state?: FeatureState; why?: string }>(req)
        const title = input.title?.trim()
        if (!input.root || !title) return fail('root and title are required')
        const feature = await after(
          store.addFeature(
            {
              root: input.root,
              title,
              ...(isFeatureState(input.state) ? { state: input.state } : {}),
              ...(input.why ? { why: input.why.trim() } : {}),
            },
            Date.now(),
          ),
        )
        return json(feature)
      },
    },

    '/api/features/:id': {
      PATCH: async req => {
        const input = await body<Partial<Feature> & { remove?: boolean; before?: string | null }>(req)
        if (input.remove === true) {
          await after(store.removeFeature(req.params.id))
          return json({ ok: true })
        }
        // A drop on the board names the card it landed in front of, or null
        // for the bottom of the column — never a number the page worked out.
        if (input.before !== undefined) {
          const state = isFeatureState(input.state) ? input.state : undefined
          await after(store.moveFeature(req.params.id, state, input.before ?? undefined, Date.now()))
          return json({ ok: true })
        }
        const patch: Partial<Feature> = {}
        if (typeof input.title === 'string' && input.title.trim()) patch.title = input.title.trim()
        if (isFeatureState(input.state)) patch.state = input.state
        if (typeof input.why === 'string') patch.why = input.why.trim() || undefined
        if (typeof input.notes === 'string') patch.notes = input.notes.trim() || undefined
        if (typeof input.order === 'number') patch.order = input.order
        await after(store.patchFeature(req.params.id, patch, Date.now()))
        return json({ ok: true })
      },
    },

    '/*': index,
  },

  error(err) {
    console.error('[claudod]', err)
    return json({ error: err.message }, 500)
  },
})

const startedAt = Date.now()
const url = `http://127.0.0.1:${server.port}`

// A note for the plugin and anything else that wants the board: where it is,
// and whether it is still up. `root` is only there when a checkout is what
// started it, so that a stale path never outlives the thing it described.
await store.board.change(data => data) // makes sure the store folder exists
await writeFile(
  join(CLAUDO_DIR, 'daemon.json'),
  `${JSON.stringify({ url, port: server.port, pid: process.pid, startedAt, ...(ROOT ? { root: ROOT } : {}) }, null, 2)}\n`,
)

// The plugin writes the same files from any terminal; watching the folder picks
// that up whatever editor or session made the change.
let debounce: ReturnType<typeof setTimeout> | undefined
try {
  watch(CLAUDO_DIR, () => {
    if (debounce) clearTimeout(debounce)
    debounce = setTimeout(() => void refresh().catch(() => undefined), 200)
  })
} catch {
  // Without fs events the polls below still keep the board current.
}

setInterval(() => void refresh().catch(() => undefined), LIVE_MS)
await refresh({ rescan: true })

console.log(`claudo board → ${url}`)
