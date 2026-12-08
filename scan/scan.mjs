#!/usr/bin/env node
// Reads Claude Code session transcripts under ~/.claude/projects and returns a
// JSON summary per session: how it ended, what it cost, how many tokens.
// Summaries are cached by file size and mtime, so only changed files are read.
//
// Two ways in, because it has two callers. The plugin runs it as a script with
// whatever node it can find; the board imports `scan` from it, so the whole
// scanner lands inside the compiled daemon instead of being a file on disk
// that a downloaded app would have to go looking for.
//
//   node scan.mjs [--days 14] [--exclude <sessionId>]

import { createReadStream } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'

const CACHE_VERSION = 4
const LIVE_MS = 3 * 60 * 1000

const claudeDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')
const projectsDir = join(claudeDir, 'projects')
const cacheFile = join(claudeDir, 'claudo', 'scan-cache.json')

const textOf = content => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(b => b && b.type === 'text')
    .map(b => b.text)
    .join('\n')
}

// Tools that change the repo, so the recap can say what a session touched.
const EDIT_TOOLS = /^(Edit|Write|MultiEdit|NotebookEdit|str_replace|create_file)/i

const isToolResult = content =>
  Array.isArray(content) && content.some(b => b && b.type === 'tool_result')

// A prompt the person typed, not a command wrapper, reminder or tool result.
const promptText = entry => {
  if (entry.isMeta || entry.isSidechain) return undefined
  const content = entry.message?.content
  if (isToolResult(content)) return undefined
  const text = textOf(content).trim()
  if (!text || text.startsWith('<') || text.startsWith('[Request interrupted'))
    return undefined
  return text
}

const classifyError = (text, status) => {
  if (status === 429 || /session limit|usage limit|hit your .*limit|rate limit/i.test(text))
    return 'limit'
  if (/connection|ECONN|network|offline|socket|timed? ?out|fetch failed|ENOTFOUND|asleep/i.test(text))
    return 'network'
  return 'error'
}

async function summarize(path) {
  const s = {
    id: basename(path, '.jsonl'),
    cwd: undefined,
    branch: undefined,
    title: undefined,
    firstPrompt: undefined,
    lastPrompt: undefined,
    start: undefined,
    end: undefined,
    prompts: 0,
    state: 'empty',
    reason: undefined,
    costUSD: undefined,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    models: [],
    recap: undefined,
    files: [],
    edits: 0,
    commands: 0,
    toolCalls: 0,
  }
  const seen = new Set()
  const models = new Set()
  const files = new Set()
  let ledger

  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity })
  for await (const line of lines) {
    if (!line) continue
    let e
    try {
      e = JSON.parse(line)
    } catch {
      continue
    }
    if (e.timestamp) {
      s.start ??= e.timestamp
      s.end = e.timestamp
    }
    if (e.cwd) s.cwd = e.cwd
    if (e.gitBranch && e.gitBranch !== 'HEAD') s.branch = e.gitBranch
    if (e.sessionId && !e.isSidechain && e.type !== 'cost-state') s.id = e.sessionId

    switch (e.type) {
      case 'ai-title':
        s.title = e.aiTitle
        break
      case 'summary':
        s.title ??= e.summary
        break
      case 'custom-title':
        s.title = e.customTitle ?? s.title
        break
      case 'cost-state':
        ledger = e
        break
      case 'user': {
        if (e.isSidechain) break
        const content = e.message?.content
        const text = textOf(content)
        if (text.startsWith('[Request interrupted')) {
          s.state = 'interrupted'
          s.reason = 'You stopped it mid-turn'
          break
        }
        const prompt = promptText(e)
        if (prompt) {
          s.prompts += 1
          s.firstPrompt ??= prompt
          s.lastPrompt = prompt
          s.state = 'waiting'
          s.reason = undefined
        } else if (isToolResult(content)) {
          s.state = 'working'
        }
        break
      }
      case 'assistant': {
        if (e.isSidechain) break
        const m = e.message ?? {}
        if (e.isApiErrorMessage || m.model === '<synthetic>') {
          if (e.isApiErrorMessage) {
            const text = textOf(m.content).trim()
            s.state = classifyError(text, e.apiErrorStatus)
            s.reason = text.replace(/^API Error:\s*/, '').slice(0, 160)
          }
          break
        }
        if (m.model) models.add(m.model)
        // What the session actually did: its last words, and what it touched.
        const said = textOf(m.content).trim()
        if (said) s.recap = said
        for (const block of Array.isArray(m.content) ? m.content : []) {
          if (!block || block.type !== 'tool_use') continue
          s.toolCalls += 1
          const input = block.input ?? {}
          if (EDIT_TOOLS.test(block.name ?? '')) {
            s.edits += 1
            if (typeof input.file_path === 'string') files.add(input.file_path)
          } else if (block.name === 'Bash') {
            s.commands += 1
          }
        }
        if (m.usage && m.id && !seen.has(m.id)) {
          seen.add(m.id)
          s.tokens.input += m.usage.input_tokens ?? 0
          s.tokens.output += m.usage.output_tokens ?? 0
          s.tokens.cacheRead += m.usage.cache_read_input_tokens ?? 0
          s.tokens.cacheWrite += m.usage.cache_creation_input_tokens ?? 0
        }
        if (m.stop_reason === 'end_turn' || m.stop_reason === 'stop_sequence') {
          s.state = 'done'
          s.reason = undefined
        } else if (m.stop_reason) {
          s.state = 'working'
        }
        break
      }
    }
  }

  // The engine's own ledger, as /cost totals it, includes subagents and
  // side calls; prefer it over the main thread's sum when it has counted.
  if (ledger && ledger.totalCostUSD > 0) {
    s.costUSD = ledger.totalCostUSD
    const t = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    for (const [model, u] of Object.entries(ledger.modelUsage ?? {})) {
      models.add(model)
      t.input += u.inputTokens ?? 0
      t.output += u.outputTokens ?? 0
      t.cacheRead += u.cacheReadInputTokens ?? 0
      t.cacheWrite += u.cacheCreationInputTokens ?? 0
    }
    if (t.input + t.output + t.cacheRead + t.cacheWrite > 0) s.tokens = t
  }
  s.models = [...models]
  // Keep the recap short: the board shows it, it does not replay the session.
  if (s.recap && s.recap.length > 700) s.recap = `${s.recap.slice(0, 699).trimEnd()}…`
  s.files = [...files].slice(-12)
  return s
}

async function loadCache() {
  try {
    const cache = JSON.parse(await readFile(cacheFile, 'utf8'))
    return cache.version === CACHE_VERSION ? cache.files : {}
  } catch {
    return {}
  }
}

/** Every session from the last `days` days, newest first. */
export async function scan({ days = 14, exclude } = {}) {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
  const cached = await loadCache()
  const nextCache = {}
  const sessions = []

  let projects = []
  try {
    projects = await readdir(projectsDir, { withFileTypes: true })
  } catch {}

  for (const project of projects) {
    if (!project.isDirectory()) continue
    const dir = join(projectsDir, project.name)
    let files = []
    try {
      files = await readdir(dir)
    } catch {
      continue
    }
    for (const name of files) {
      if (!name.endsWith('.jsonl')) continue
      const path = join(dir, name)
      let info
      try {
        info = await stat(path)
      } catch {
        continue
      }
      if (info.mtimeMs < cutoff) continue

      const hit = cached[path]
      let summary
      if (hit && hit.size === info.size && hit.mtimeMs === info.mtimeMs) {
        summary = hit.summary
      } else {
        try {
          summary = await summarize(path)
        } catch {
          continue
        }
      }
      nextCache[path] = { size: info.size, mtimeMs: info.mtimeMs, summary }

      if (summary.prompts === 0 || summary.id === exclude) continue
      const isLive = Date.now() - info.mtimeMs < LIVE_MS && summary.state !== 'done'
      sessions.push({
        ...summary,
        project: summary.cwd ? basename(summary.cwd) : project.name,
        state: isLive ? 'live' : summary.state,
      })
    }
  }

  await mkdir(join(claudeDir, 'claudo'), { recursive: true })
  await writeFile(cacheFile, JSON.stringify({ version: CACHE_VERSION, files: nextCache }))

  sessions.sort((a, b) => (b.end ?? '').localeCompare(a.end ?? ''))
  return {
    generatedAt: new Date().toISOString(),
    tzOffsetMin: new Date().getTimezoneOffset(),
    days,
    sessions,
  }
}

/**
 * Run as a command: read the flags, print the JSON, set the exit code. The
 * write is awaited because the caller exits the moment this resolves, and a
 * write to a pipe that nobody waited for arrives truncated or not at all.
 */
export async function cli(args) {
  const flag = name => {
    const i = args.indexOf(name)
    return i === -1 ? undefined : args[i + 1]
  }
  try {
    const out = await scan({ days: Number(flag('--days') ?? 14), exclude: flag('--exclude') })
    await new Promise(done => process.stdout.write(JSON.stringify(out), done))
  } catch (err) {
    await new Promise(done => process.stderr.write(String(err?.stack ?? err), done))
    process.exitCode = 1
  }
}

// Run as a script, print it. Imported — by the board, or by the daemon that
// re-runs itself to do the scanning — argv is someone else's, so stay quiet.
//
// Not the usual `import.meta.url === argv[1]` check: bundled into the daemon
// every module shares the bundle's own `import.meta`, which makes that check
// true for all of them, and the scan would print itself over the daemon's
// stdout at startup. The name of the file node was handed is what survives.
if (/(^|\/)scan\.mjs$/.test(process.argv[1] ?? '')) await cli(process.argv.slice(2))
