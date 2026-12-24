// Everything the board knows that it did not decide itself: which projects
// exist, which Claude sessions are running right now, what the transcripts say
// happened, and what git says about the working tree.

import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'

export const HOME = homedir()
export const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR ?? join(HOME, '.claude')
// Overridable so a checkout can run the board against a copy of the store
// rather than the one every session is writing to.
export const CLAUDO_DIR = process.env.CLAUDO_DIR ?? join(CLAUDE_DIR, 'claudo')

const SCAN_DAYS = Number(process.env.CLAUDO_SCAN_DAYS ?? 30)

/**
 * Whether this is the compiled daemon rather than `bun run server/server.ts`.
 * A compiled binary has no checkout behind it: every file it needs is inside
 * it, and `import.meta.dir` points at the virtual filesystem that holds them.
 */
export const COMPILED = import.meta.dir.startsWith('/$bunfs')

export type { SessionSummary, Tokens } from '../shared/types'
import { ROOT_MARKER, rootCandidates } from '../shared/project'
import type { SessionSummary } from '../shared/types'

/** A session that is open right now, as the CLI itself reports it. */
export type LiveSession = {
  id?: string
  sessionId: string
  pid?: number
  cwd: string
  kind: 'interactive' | 'background'
  name?: string
  startedAt: number
  /** interactive: idle | busy. background: running | blocked | done | … */
  status: string
}

export type GitInfo = {
  branch?: string
  dirty: number
  ahead: number
  behind: number
  commits7d: number
  lastCommit?: { hash: string; subject: string; at: number }
}

const run = async (cmd: string[], cwd?: string, timeoutMs = 15_000) => {
  const proc = Bun.spawn({ cmd, cwd, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
  const timer = setTimeout(() => proc.kill(), timeoutMs)
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    return { stdout, stderr, exitCode }
  } finally {
    clearTimeout(timer)
  }
}

// A daemon started from the plugin may not inherit a full PATH.
const BINS = (name: string) => [
  process.env[`CLAUDO_${name.toUpperCase()}_BIN`],
  name,
  `/opt/homebrew/bin/${name}`,
  `/usr/local/bin/${name}`,
  join(HOME, `.local/bin/${name}`),
  `/usr/bin/${name}`,
  // Where Claude Code's own installers put it, for a daemon the desktop app
  // started: a GUI process inherits almost no PATH, so `claude` alone misses.
  join(CLAUDE_DIR, `local/${name}`),
  join(HOME, `.bun/bin/${name}`),
].filter((p): p is string => Boolean(p))

const resolved = new Map<string, string>()

async function runTool(name: string, args: string[], cwd?: string, timeoutMs?: number) {
  const known = resolved.get(name)
  const candidates = known ? [known] : BINS(name)
  let last: unknown
  for (const bin of candidates) {
    if (bin.startsWith('/') && !existsSync(bin)) continue
    try {
      const out = await run([bin, ...args], cwd, timeoutMs)
      resolved.set(name, bin)
      return out
    } catch (err) {
      last = err
    }
  }
  throw new Error(`could not run ${name}: ${last instanceof Error ? last.message : String(last)}`)
}

export const gitVersionAvailable = () =>
  runTool('git', ['--version'])
    .then(r => r.exitCode === 0)
    .catch(() => false)

/** Sessions open right now. 0.2s, so the board can poll it. */
export async function liveSessions(): Promise<LiveSession[]> {
  const out = await runTool('claude', ['agents', '--json'], HOME, 20_000)
  if (out.exitCode !== 0) throw new Error(out.stderr.trim().split('\n').pop() || `claude agents exited ${out.exitCode}`)
  const list = JSON.parse(out.stdout) as Array<Record<string, unknown>>
  return list
    .filter(s => typeof s.cwd === 'string' && typeof s.sessionId === 'string')
    .map(s => {
      // A background session reports both: `status` is how its terminal looks
      // (idle), `state` is what it is actually doing (blocked on a permission).
      // For those, `state` is the one worth showing; interactive has only `status`.
      const kind = s.kind === 'background' ? ('background' as const) : ('interactive' as const)
      const status = kind === 'background' ? (s.state ?? s.status) : (s.status ?? s.state)
      return {
        id: typeof s.id === 'string' ? s.id : undefined,
        sessionId: s.sessionId as string,
        pid: typeof s.pid === 'number' ? s.pid : undefined,
        cwd: s.cwd as string,
        kind,
        name: typeof s.name === 'string' ? s.name : undefined,
        startedAt: typeof s.startedAt === 'number' ? s.startedAt : 0,
        status: String(status ?? 'unknown'),
      }
    })
}

/**
 * The transcripts, through the same scanner the plugin uses — but run by a
 * second copy of this process rather than as a file on disk, because a
 * compiled daemon has no `scan/scan.mjs` to point node at. Reading every
 * transcript is the one slow thing the board does, so it stays in a child
 * that can be killed on a timeout without taking the board with it.
 */
export async function scanSessions(): Promise<{ sessions: SessionSummary[]; tzOffsetMin: number }> {
  const self = COMPILED ? [process.execPath] : [process.execPath, join(import.meta.dir, 'server.ts')]
  const out = await run([...self, '--scan', '--days', String(SCAN_DAYS)], HOME, 180_000)
  if (out.exitCode !== 0) throw new Error(out.stderr.trim().split('\n').pop() || `scanner exited ${out.exitCode}`)
  const parsed = JSON.parse(out.stdout) as { sessions: SessionSummary[]; tzOffsetMin?: number }
  return { sessions: parsed.sessions, tzOffsetMin: parsed.tzOffsetMin ?? new Date().getTimezoneOffset() }
}

/**
 * A project is a repo, so a session run in a subfolder counts toward the same
 * project as one run at the top. Without a repo, the folder is the project.
 */
const rootCache = new Map<string, string>()

export function projectRoot(path: string): string {
  const hit = rootCache.get(path)
  if (hit) return hit
  const found = rootCandidates(path, HOME).find(dir => existsSync(join(dir, ROOT_MARKER))) ?? path
  rootCache.set(path, found)
  return found
}

type Registry = { roots: string[]; at: number; mtimeMs: number }
let registry: Registry | undefined

/** The folders Claude Code itself has been run in, from ~/.claude.json. */
export async function registryRoots(): Promise<string[]> {
  const file = join(HOME, '.claude.json')
  try {
    const info = await stat(file)
    if (registry && registry.mtimeMs === info.mtimeMs) return registry.roots
    const parsed = JSON.parse(await readFile(file, 'utf8')) as { projects?: Record<string, unknown> }
    const roots = Object.keys(parsed.projects ?? {}).filter(p => p.startsWith('/') && existsSync(p))
    registry = { roots, at: Date.now(), mtimeMs: info.mtimeMs }
    return roots
  } catch {
    return registry?.roots ?? []
  }
}

const GIT_TTL_MS = 15_000
const gitCache = new Map<string, { at: number; info: GitInfo }>()

export async function gitInfo(root: string): Promise<GitInfo | undefined> {
  if (!existsSync(join(root, '.git'))) return undefined
  const hit = gitCache.get(root)
  if (hit && Date.now() - hit.at < GIT_TTL_MS) return hit.info
  const info: GitInfo = { dirty: 0, ahead: 0, behind: 0, commits7d: 0 }
  try {
    const [status, last, count] = await Promise.all([
      runTool('git', ['-C', root, 'status', '-sb', '--porcelain=v1'], undefined, 10_000),
      runTool('git', ['-C', root, 'log', '-1', '--format=%h%x00%s%x00%ct'], undefined, 10_000),
      runTool('git', ['-C', root, 'rev-list', '--count', '--since=7.days', 'HEAD'], undefined, 10_000),
    ])
    if (status.exitCode === 0) {
      const lines = status.stdout.split('\n').filter(Boolean)
      const head = lines[0] ?? ''
      info.branch = /^## (?:No commits yet on )?([^.\s]+)/.exec(head)?.[1]
      info.ahead = Number(/ahead (\d+)/.exec(head)?.[1] ?? 0)
      info.behind = Number(/behind (\d+)/.exec(head)?.[1] ?? 0)
      info.dirty = lines.length - 1
    }
    if (last.exitCode === 0) {
      const [hash, subject, at] = last.stdout.trim().split('\0')
      if (hash && subject) info.lastCommit = { hash, subject, at: Number(at) * 1000 }
    }
    if (count.exitCode === 0) info.commits7d = Number(count.stdout.trim()) || 0
  } catch {
    // A repo mid-rebase or a missing git is not worth failing the board for.
  }
  gitCache.set(root, { at: Date.now(), info })
  return info
}

export const displayName = (root: string) => basename(root) || root
