import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import {
  FEATURE_MEANS,
  FEATURE_STATES,
  featureLine,
  groupFeatures,
  isFeatureState,
  similarFeature,
} from '../shared/features'
import { clip, fmtCost, fmtTokens, totalTokens } from '../shared/format'
import { ROOT_MARKER, rootCandidates } from '../shared/project'
import { makeStore } from '../shared/store'
import { isUnfinished, resumeCommand, sessionName, spendSince, whyLabel } from '../shared/sessions'
import { addDays, dayLabel, dayOf, parseWhen, timeOf } from '../shared/time'
import { findSimilar, groupTodos, newId, parseLine } from '../shared/todos'
import type { Feature, Scan, SessionSummary, Tab, Todo } from '../shared/types'

const PANE = 'claudo'
const TITLE = 'Todos'
const DAYS = 14
const RESCAN_MS = 5 * 60_000
const SYNC_MS = 30_000

// Bump a shape tag when that value's fields change: it declines what an
// earlier version stored, which outlives a reload.
const todosAtom = atom({ plugin: 'claudo', key: 'todos' } as const, [], { shape: 'todos-1' })
const scanAtom = atom({ plugin: 'claudo', key: 'scan' } as const, { status: 'idle', sessions: [] }, { shape: 'scan-1' })
const dismissedAtom = atom({ plugin: 'claudo', key: 'dismissed' } as const, [])
const tabAtom = atom({ plugin: 'claudo', key: 'tab' } as const, 'today')

const TOOL_ADD = 'mcp__claudo__todo_add'
const TOOL_LIST = 'mcp__claudo__todo_list'
const TOOL_UPDATE = 'mcp__claudo__todo_update'
const TOOL_FEATURE_ADD = 'mcp__claudo__feature_add'
const TOOL_FEATURE_LIST = 'mcp__claudo__feature_list'
const TOOL_FEATURE_UPDATE = 'mcp__claudo__feature_update'

type $ = EngineInterface

// Minutes UTC minus local, from the host once a scan has run. Module
// values start over on a reload; session.start sets them again.
let tz = new Date().getTimezoneOffset()
let scanning: Promise<void> | undefined
let currentId: string | undefined
// The project's open todos as the session started, for the system prompt. Kept
// fixed for the session: a changing system prompt would void the prompt cache.
let briefing: string | undefined
// What the user wants built here, same deal: fixed for the session.
let featureBriefing: string | undefined
// The todo the pane's focus ring last rested on, for the c key.
let focusedTodo: string | undefined

const today = async ($: $) => dayOf(await $.clock.now(), tz)

// Todos live in one file under the Claude config folder, so every session and
// every copy of this plugin shares them (a plugin's $.store is per copy).
// Read it fresh before each change so one session never writes over another's.
type Data = { version: 1; todos: Todo[]; dismissed: string[] }

async function claudoDir($: $) {
  const config = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${await $.env.get('HOME')}/.claude`
  return `${config}/claudo`
}

async function dataFile($: $) {
  return `${await claudoDir($)}/todos.json`
}

// Features are written from here and from the board, so this side uses the
// same store module rather than a second copy of the rules — it just hands it
// the filesystem it has.
async function featureStore($: $) {
  return makeStore(
    { exists: path => $.fs.exists(path), read: path => $.fs.read(path), write: (path, text) => $.fs.write(path, text) },
    await claudoDir($),
  )
}

/** The repo this session is in — the same fold the board groups projects by. */
async function sessionRoot($: $) {
  const cwd = await $.session.cwd()
  for (const dir of rootCandidates(cwd, (await $.env.get('HOME')) ?? '')) {
    if (await $.fs.exists(`${dir}/${ROOT_MARKER}`)) return dir
  }
  return cwd
}

async function myFeatures($: $) {
  const root = await sessionRoot($)
  const { features } = await (await featureStore($)).features.read()
  return { root, all: features, mine: features.filter(f => f.root === root) }
}

/** The board as text, grouped, with the ids a tool call needs. */
function featureText(features: readonly Feature[]) {
  return groupFeatures(features)
    .filter(g => g.features.length > 0)
    .map(g => [`${g.state} — ${FEATURE_MEANS[g.state]}`, ...g.features.map(featureLine)].join('\n'))
    .join('\n\n')
}

async function readData($: $): Promise<Data> {
  const file = await dataFile($)
  if (await $.fs.exists(file)) {
    const data = JSON.parse(await $.fs.read(file)) as Partial<Data>
    return { version: 1, todos: data.todos ?? [], dismissed: data.dismissed ?? [] }
  }
  // Before the shared file, todos were kept in the plugin's own store.
  const [todos, dismissed] = [await $.store.get('todos'), await $.store.get('dismissed')]
  return {
    version: 1,
    todos: Array.isArray(todos) ? (todos as Todo[]) : [],
    dismissed: Array.isArray(dismissed) ? (dismissed as string[]) : [],
  }
}

async function writeData($: $, data: Data) {
  await $.fs.write(await dataFile($), `${JSON.stringify(data, null, 2)}\n`)
}

async function syncTodos($: $) {
  const data = await readData($)
  await update($, todosAtom, held => (JSON.stringify(held) === JSON.stringify(data.todos) ? held : data.todos))
  await update($, dismissedAtom, held => (held.length === data.dismissed.length ? held : data.dismissed))
  return data.todos
}

async function changeTodos($: $, change: (todos: Todo[]) => Todo[]) {
  const data = await readData($)
  const next = change(data.todos)
  await writeData($, { ...data, todos: next })
  await update($, todosAtom, () => next)
  return next
}

async function dismiss($: $, id: string) {
  const data = await readData($)
  const next = [...new Set([...data.dismissed, id])].slice(-500)
  await writeData($, { ...data, dismissed: next })
  await update($, dismissedAtom, () => next)
}

async function addTodo($: $, fields: Pick<Todo, 'text' | 'due' | 'by'> & Partial<Todo>) {
  const now = await $.clock.now()
  const todo: Todo = { id: newId(now), createdAt: now, isDone: false, postponed: 0, ...fields }
  await changeTodos($, todos => [...todos, todo])
  return todo
}

async function setDone($: $, id: string, isDone: boolean) {
  const now = await $.clock.now()
  await changeTodos($, todos =>
    todos.map(t => (t.id === id ? { ...t, isDone, doneAt: isDone ? now : undefined } : t)),
  )
}

async function postpone($: $, id: string, due?: string) {
  const day = await today($)
  await changeTodos($, todos =>
    todos.map(t =>
      t.id === id
        ? { ...t, due: due ?? addDays(t.due > day ? t.due : day, 1), postponed: t.postponed + 1 }
        : t,
    ),
  )
}

const remove = ($: $, id: string) => changeTodos($, todos => todos.filter(t => t.id !== id))

async function sendFocused($: $) {
  const todo = (await readData($)).todos.find(t => t.id === focusedTodo && !t.isDone)
  if (todo) return toPrompt($, todo)
  $.ui.toast('Move the highlight onto a todo first (Tab or the arrows), then press c')
}

// Puts a todo in the prompt box, after whatever is typed there, ready to send.
// Its id lets the agent check it off with todo_update once the work is done.
async function toPrompt($: $, t: Todo) {
  const project = (await $.session.cwd()).split('/').pop()
  const lines = [
    `Let's work on this todo (claudo id ${t.id}): ${t.text}`,
    ...(t.note ? [`Notes: ${t.note}`] : []),
    ...(t.project && t.project !== project ? [`(It belongs to the ${t.project} project.)`] : []),
  ]
  const draft = (await $.prompt.read()).text
  const hasDraft = draft.trim() !== ''
  const { isFilled } = await $.prompt.fill({
    text: `${hasDraft ? '\n' : ''}${lines.join('\n')}`,
    mode: hasDraft ? 'append' : 'replace',
  })
  $.ui.toast(isFilled ? 'In your prompt: Esc to get there, then Enter to send' : 'The prompt box is not open right now')
}

// A session started from an app may not have node on its PATH — and a Mac
// with Claude Code on it may not have node anywhere at all. The scanner is
// plain ESM either way, so bun runs it just as well; whichever is there wins.
const RUNTIMES = async ($: $) => {
  const home = (await $.env.get('HOME')) ?? ''
  return [
    'node',
    '/opt/homebrew/bin/node',
    '/usr/local/bin/node',
    '/usr/bin/node',
    'bun',
    `${home}/.bun/bin/bun`,
    '/opt/homebrew/bin/bun',
    '/usr/local/bin/bun',
  ]
}

async function runScanner($: $) {
  let failure: unknown
  for (const runtime of await RUNTIMES($)) {
    if (runtime.startsWith('/') && !(await $.fs.exists(runtime))) continue
    try {
      return await $.process.run([runtime, `${$.plugin.root}/scan/scan.mjs`, '--days', String(DAYS)], {
        timeoutMs: 180_000,
      })
    } catch (err) {
      // Only a runtime that would not start is worth another try.
      if (err instanceof Error && /time|still running/i.test(err.message)) throw err
      failure = err
    }
  }
  throw new Error(
    `could not run the scanner with node or bun (${failure instanceof Error ? failure.message : String(failure)})`,
  )
}

function rescan($: $) {
  scanning ??= (async () => {
    await update($, scanAtom, (s): Scan => ({ ...s, status: 'scanning' }))
    try {
      const run = await runScanner($)
      if (run.exitCode !== 0) {
        throw new Error(run.stderr.trim().split('\n').pop() || `scanner exited ${run.exitCode}`)
      }
      const out = JSON.parse(run.stdout) as { tzOffsetMin?: number; sessions: SessionSummary[] }
      if (typeof out.tzOffsetMin === 'number') {
        tz = out.tzOffsetMin
        await $.store.set('tzOffsetMin', tz)
      }
      const scannedAt = await $.clock.now()
      await update($, scanAtom, (): Scan => ({ status: 'ready', scannedAt, sessions: out.sessions }))
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      await update($, scanAtom, (s): Scan => ({ ...s, status: 'failed', error }))
    } finally {
      scanning = undefined
    }
  })()
  return scanning
}

async function unfinished($: $) {
  const [scan, dismissed] = [await read($, scanAtom), await read($, dismissedAtom)]
  return scan.sessions.filter(s => isUnfinished(s, dismissed, currentId))
}

const open = ($: $, focus?: true) => $.ui.open({ id: PANE, title: TITLE, ...(focus ? { focus } : {}) })

// The plain-text summary the /todo list command and the list tool answer.
async function summary($: $, includeDone = false) {
  const day = await today($)
  const todos = await read($, todosAtom)
  const g = groupTodos(todos, day, tz)
  const line = (t: Todo) =>
    `- [${t.isDone ? 'x' : ' '}] ${t.text} (id ${t.id}${t.due !== day ? `, ${dayLabel(t.due, day)}` : ''}` +
    `${t.project ? `, ${t.project}` : ''}${t.postponed ? `, postponed ${t.postponed}x` : ''})` +
    `${t.note ? `\n  note: ${t.note}` : ''}`
  const block = (name: string, list: Todo[]) => (list.length ? [`${name}:`, ...list.map(line)] : [])
  const sessions = (await unfinished($)).slice(0, 8)
  const lines = [
    `Today is ${dayLabel(day, addDays(day, 7))} (${day}).`,
    ...block('Overdue', g.overdue),
    ...block('Today', g.today),
    ...(includeDone ? block('Done today', g.doneToday) : []),
    ...block('Tomorrow', g.tomorrow),
    ...block('Later', g.later),
  ]
  if (lines.length === 1) lines.push('No open todos.')
  if (sessions.length) {
    lines.push('Sessions left unfinished:')
    for (const s of sessions) {
      lines.push(
        `- ${sessionName(s)} (${s.project}, ${s.end ? dayLabel(dayOf(Date.parse(s.end), tz), day) : '?'}; ` +
          `${whyLabel(s)}; ${fmtCost(s.costUSD)}) resume: ${resumeCommand(s)}`,
      )
    }
  }
  return lines.join('\n')
}

async function runCommand($: $, raw: string) {
  const args = raw.trim()
  if (args === '' || args === 'open') {
    await syncTodos($)
    void rescan($)
    await open($, true)
    return { text: 'Opened your todos.' }
  }
  if (args === 'list') return { text: await summary($, true) }
  const day = await today($)
  const { due, text } = parseLine(args.replace(/^add\s+/, ''), day)
  if (!text) return { text: 'Nothing to add: /todo tmr <what to do>' }
  const project = (await $.session.cwd()).split('/').pop()
  await addTodo($, { text, due, by: 'you', project })
  await update($, tabAtom, () => 'today')
  return { text: `Added "${text}" for ${dayLabel(due, day)}.` }
}

function brief(todos: readonly Todo[], project: string | undefined, day: string) {
  const open = todos.filter(t => !t.isDone && t.project === project).slice(0, 15)
  if (!project || open.length === 0) return undefined
  return [
    "# The user's todo list (claudo)",
    `The user keeps a todo list shared across their Claude sessions. Open todos for this project (${project}) when this session started:`,
    ...open.map(t => `- [id ${t.id}] ${t.text} (${dayLabel(t.due, day)})${t.note ? ` note: ${clip(t.note.replace(/\s+/g, ' '), 200)}` : ''}`),
    'When your work in this session finishes one of these, call mcp__claudo__todo_update with its id and done: true, ' +
      'and tell the user you checked it off. When your work moves one forward without finishing it, call todo_update ' +
      'with a note saying what is left. The list may have changed since the session started: todo_list has it as it is now.',
  ].join('\n')
}

/**
 * What the user wants built here, for the system prompt. Only what is in
 * flight: a done pile reads as noise, and an idea nobody committed to is not
 * an instruction to start building it.
 */
function featureBrief(features: readonly Feature[], root: string) {
  const inFlight = features.filter(f => f.state === 'building' || f.state === 'next' || f.state === 'broken')
  if (inFlight.length === 0) return undefined
  return [
    '# The feature board (claudo)',
    `What the user wants built in ${root}, and where each one stands:`,
    featureText(inFlight),
    'Keep this honest as you work, without being asked: call mcp__claudo__feature_update with state "building" ' +
      'when you start one of these, "done" once it is built and you have verified it, and "broken" if you find ' +
      'something that used to work no longer does. Every update records this session on the feature, which is how ' +
      'the board shows where a feature was built — so update the one you are on rather than describing it only in ' +
      'chat. When the user asks for something that is not on this list, call mcp__claudo__feature_add so it is not ' +
      'lost; feature_list has the whole board, ideas and finished work included.',
  ].join('\n')
}

// A tool of ours that throws still answers the model, with what went wrong.
const failed = (_: unknown, e: { tool: string }) => ({
  result: `${e.tool.replace('mcp__claudo__', '')} failed; the todo list was not changed.`,
})

const featureFailed = (_: unknown, e: { tool: string }) => ({
  result: `${e.tool.replace('mcp__claudo__', '')} failed; the feature board was not changed.`,
})

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    const storedTz = await $.store.get('tzOffsetMin')
    if (typeof storedTz === 'number') tz = storedTz
    currentId = await $.session.id()
    const todos = await syncTodos($)
    briefing = brief(todos, (await $.session.cwd()).split('/').pop(), await today($))
    const { root, mine } = await myFeatures($)
    featureBriefing = featureBrief(mine, root)

    await $.command.register({
      name: 'todo',
      description: 'Your todos, unfinished sessions and spend (/todo tmr <text> adds one for tomorrow)',
      argumentHint: '[text | tmr text | list]',
    })
    await $.tool.register({
      name: 'todo_add',
      isDeferred: false,
      description:
        "Add a todo to the user's personal todo list (shared across all their Claude sessions). " +
        'Use it when the user asks you to remember, postpone or schedule something, and offer it when work ' +
        'is cut short (a usage or session limit, the user stopping for the day) so the rest is not forgotten. ' +
        'Write the text as a short actionable task; put details needed to pick it up again in note. ' +
        'If an open todo already says the same thing, that one is updated (note added, day moved) instead of adding a duplicate.',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'The task, short and actionable' },
          when: {
            type: 'string',
            description: 'today (default), tomorrow, a weekday (fri), +N days, or YYYY-MM-DD',
          },
          note: { type: 'string', description: 'Context for picking it up later: files, next steps, blockers' },
          force: {
            type: 'boolean',
            description: 'Add it even though a todo saying the same thing is open (only for a truly different task)',
          },
        },
        required: ['text'],
      },
    })
    await $.tool.register({
      name: 'todo_list',
      isDeferred: false,
      description:
        "List the user's open todos (overdue, today, tomorrow, later) with their ids, and the recent Claude " +
        'sessions that were left unfinished (cut off, limit hit, connection lost) with how to resume them.',
      inputSchema: {
        type: 'object',
        properties: { include_done: { type: 'boolean', description: 'Also list what was done today' } },
      },
    })
    await $.tool.register({
      name: 'todo_update',
      isDeferred: false,
      description:
        "Change one of the user's todos by id (from todo_list): mark it done or open again, move it to another " +
        'day, reword it, or remove it. Call it as soon as your work finishes a todo (done: true), and when your ' +
        'work moves one forward without finishing it (note: what is left).',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          done: { type: 'boolean' },
          when: { type: 'string', description: 'tomorrow, a weekday, +N days, or YYYY-MM-DD' },
          text: { type: 'string' },
          note: { type: 'string' },
          remove: { type: 'boolean' },
        },
        required: ['id'],
      },
    })

    await $.tool.register({
      name: 'feature_add',
      isDeferred: false,
      description:
        'Record something the user wants built in this project, on their feature board. Use it as soon as they ' +
        'describe a feature, a rewrite or a fix they want — including one they mention in passing and you are not ' +
        'about to start — so it is on the board instead of only in this conversation. A todo is a task for a day; ' +
        'a feature is a thing that either works or does not. Something already on the board is returned instead ' +
        'of added twice, so calling this is safe when you are unsure.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'The feature, named the way the user would name it' },
          why: { type: 'string', description: 'What it is for, or what goes wrong without it — one line' },
          state: {
            type: 'string',
            enum: [...FEATURE_STATES],
            description: `idea (default) ${FEATURE_STATES.map(s => `· ${s}: ${FEATURE_MEANS[s]}`).join(' ')}`,
          },
        },
        required: ['title'],
      },
    })
    await $.tool.register({
      name: 'feature_list',
      isDeferred: false,
      description:
        "The project's feature board: what the user wants built, what is being built, what is done, and what is " +
        'broken, with the id of each. Call it before starting work to see whether what you are about to build is ' +
        'already there, and to pick the id for feature_update.',
      inputSchema: { type: 'object', properties: {} },
    })
    await $.tool.register({
      name: 'feature_update',
      isDeferred: false,
      description:
        "Move a feature along its board, by id (from feature_list). Call it as you work rather than afterwards: " +
        '"building" when you start, "done" once it is built and you have verified it, "broken" when you find that ' +
        'something which used to work no longer does, "parked" when the user sets it aside. Every call records ' +
        'this session on the feature, which is how the board shows where each feature was built.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          state: { type: 'string', enum: [...FEATURE_STATES] },
          title: { type: 'string' },
          why: { type: 'string', description: 'What it is for — one line' },
          notes: { type: 'string', description: 'How it was built, or what is left: the detail the board shows' },
          remove: { type: 'boolean', description: 'Only when the user says it is not wanted at all' },
        },
        required: ['id'],
      },
    })

    // Background work: a failure here only waits for the next tick.
    const ignore = () => undefined
    $.clock.every(SYNC_MS, () => void syncTodos($).catch(ignore))
    $.clock.every(RESCAN_MS, () => void rescan($).catch(ignore))

    // Say once, quietly, what is waiting; the pane opens only when asked.
    void rescan($).then(async () => {
      const day = await today($)
      const g = groupTodos(await read($, todosAtom), day, tz)
      const due = g.overdue.length + g.today.length
      const recent = (await unfinished($)).filter(s => s.end && dayOf(Date.parse(s.end), tz) >= addDays(day, -2))
      const parts = [
        due ? `${due} todo${due === 1 ? '' : 's'} for today` : '',
        recent.length ? `${recent.length} session${recent.length === 1 ? '' : 's'} left unfinished` : '',
      ].filter(Boolean)
      if (parts.length) $.ui.toast(`${parts.join(' · ')} · /todo to see them`, { timeoutMs: 8000 })
    }).catch(ignore)

    return started
  })

  // Remember which todo the ring is on; the c key's own button keeps it.
  on('ui.focus', { component: 'Pane', requestId: PANE }, ($, e, next) => {
    const id = /^(?:done|ask|tmr|del)-(.+)$/.exec(e.element ?? '')?.[1]
    if (id) focusedTodo = id
    else if (e.element !== 'send') focusedTodo = undefined
    return next(e)
  })

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    const mine = [
      briefing ? { id: 'claudo:todos', text: briefing, scope: 'session' as const } : undefined,
      featureBriefing ? { id: 'claudo:features', text: featureBriefing, scope: 'session' as const } : undefined,
    ].filter(section => section !== undefined)
    return mine.length === 0 ? composed : { sections: [...composed.sections, ...mine] }
  })

  on('command.run', { command: 'todo' }, ($, e) => runCommand($, e.args))

  on('tool.call', { tool: TOOL_ADD }, async ($, e) => {
    const input = e as unknown as { text?: string; when?: string; note?: string; force?: boolean }
    const day = await today($)
    const text = input.text?.trim()
    const note = input.note?.trim() || undefined
    if (!text) return { result: 'text is required.' }
    const due = parseWhen(input.when, day)
    if (!due) return { result: `Could not read when "${input.when}"; use tomorrow, fri, +3 or YYYY-MM-DD.` }
    const project = (await $.session.cwd()).split('/').pop()

    // The same task again updates the one on the list rather than adding a twin.
    const same = input.force ? undefined : findSimilar(await syncTodos($), text, project)
    if (same) {
      const isMoved = input.when !== undefined && due !== same.due
      const notes = [same.note, note].filter(Boolean)
      await changeTodos($, list =>
        list.map(t =>
          t.id !== same.id
            ? t
            : {
                ...t,
                ...(note && !same.note?.includes(note) ? { note: notes.join('\n') } : {}),
                ...(isMoved ? { due, postponed: due > t.due ? t.postponed + 1 : t.postponed } : {}),
              },
        ),
      )
      const changes = [
        note && !same.note?.includes(note) ? 'added your note' : '',
        isMoved ? `moved it to ${dayLabel(due, day)}` : '',
      ].filter(Boolean)
      return {
        result:
          `Already on the list as "${same.text}" (id ${same.id}, ${dayLabel(same.due, day)}); ` +
          `${changes.length ? changes.join(' and ') : 'left it as it was'} instead of adding a duplicate. ` +
          'If this really is a different task, call todo_add again with force: true.',
      }
    }

    const todo = await addTodo($, { text, due, by: 'claude', note, project, sessionId: await $.session.id() })
    return { result: `Added "${todo.text}" for ${dayLabel(due, day)} (${due}), id ${todo.id}.` }
  }).catch(failed)

  on('tool.call', { tool: TOOL_LIST }, async ($, e) => {
    const input = e as unknown as { include_done?: boolean }
    await syncTodos($)
    if ((await read($, scanAtom)).status === 'idle') await rescan($)
    return { result: await summary($, input.include_done === true) }
  }).catch(failed)

  on('tool.call', { tool: TOOL_UPDATE }, async ($, e) => {
    const input = e as unknown as {
      id?: string
      done?: boolean
      when?: string
      text?: string
      note?: string
      remove?: boolean
    }
    const todos = await syncTodos($)
    const todo = todos.find(t => t.id === input.id)
    if (!todo) return { result: `No todo has id ${input.id}; call todo_list for the ids.` }
    if (input.remove) {
      await remove($, todo.id)
      return { result: `Removed "${todo.text}".` }
    }
    const day = await today($)
    const due = input.when === undefined ? undefined : parseWhen(input.when, day)
    if (input.when !== undefined && !due) return { result: `Could not read when "${input.when}".` }
    const now = await $.clock.now()
    await changeTodos($, list =>
      list.map(t =>
        t.id !== todo.id
          ? t
          : {
              ...t,
              ...(input.text ? { text: input.text.trim() } : {}),
              ...(input.note !== undefined ? { note: input.note.trim() || undefined } : {}),
              ...(due && due !== t.due ? { due, postponed: due > t.due ? t.postponed + 1 : t.postponed } : {}),
              ...(input.done !== undefined ? { isDone: input.done, doneAt: input.done ? now : undefined } : {}),
            },
      ),
    )
    return { result: `Updated "${input.text ?? todo.text}".` }
  }).catch(failed)

  on('tool.call', { tool: TOOL_FEATURE_ADD }, async ($, e) => {
    const input = e as unknown as { title?: string; why?: string; state?: string }
    const title = input.title?.trim()
    if (!title) return { result: 'title is required.' }
    if (input.state !== undefined && !isFeatureState(input.state)) {
      return { result: `state must be one of ${FEATURE_STATES.join(', ')}.` }
    }
    const { root, all } = await myFeatures($)

    // The same feature described twice is one feature. Saying so is more
    // useful than a second row — especially when the twin is already done.
    const same = similarFeature(all, root, title)
    if (same) {
      return {
        result:
          `Already on the board as "${same.title}" (id ${same.id}, ${same.state} — ${FEATURE_MEANS[same.state]}). ` +
          'Use feature_update on that id rather than adding it twice.',
      }
    }

    const store = await featureStore($)
    const feature = await store.addFeature(
      {
        root,
        title,
        ...(isFeatureState(input.state) ? { state: input.state } : {}),
        ...(input.why?.trim() ? { why: input.why.trim() } : {}),
      },
      await $.clock.now(),
    )
    if (!feature) return { result: 'Could not write to the feature board.' }
    return { result: `Added "${feature.title}" to ${root} as ${feature.state} (id ${feature.id}).` }
  }).catch(featureFailed)

  on('tool.call', { tool: TOOL_FEATURE_LIST }, async $ => {
    const { root, mine } = await myFeatures($)
    if (mine.length === 0) {
      return { result: `No features on the board for ${root} yet; feature_add puts one there.` }
    }
    return { result: `The feature board for ${root}:\n\n${featureText(mine)}` }
  }).catch(featureFailed)

  on('tool.call', { tool: TOOL_FEATURE_UPDATE }, async ($, e) => {
    const input = e as unknown as {
      id?: string
      state?: string
      title?: string
      why?: string
      notes?: string
      remove?: boolean
    }
    if (input.state !== undefined && !isFeatureState(input.state)) {
      return { result: `state must be one of ${FEATURE_STATES.join(', ')}.` }
    }
    const store = await featureStore($)
    const { features } = await store.features.read()
    const feature = features.find(f => f.id === input.id)
    if (!feature) return { result: `No feature has id ${input.id}; call feature_list for the ids.` }

    if (input.remove === true) {
      await store.removeFeature(feature.id)
      return { result: `Removed "${feature.title}" from the board.` }
    }

    const now = await $.clock.now()
    const to = isFeatureState(input.state) ? input.state : undefined
    await store.patchFeature(
      feature.id,
      {
        ...(to ? { state: to } : {}),
        ...(input.title?.trim() ? { title: input.title.trim() } : {}),
        ...(input.why !== undefined ? { why: input.why.trim() || undefined } : {}),
        ...(input.notes !== undefined ? { notes: input.notes.trim() || undefined } : {}),
      },
      now,
    )

    // Which sessions built it is the question the board exists to answer, so
    // every touch is recorded — the store keeps it to one entry per session.
    const sessionId = await $.session.id()
    if (sessionId) await store.stampFeatureSession(feature.id, sessionId, now)

    const title = input.title?.trim() ?? feature.title
    return {
      result:
        to && to !== feature.state
          ? `"${title}" is now ${to} — ${FEATURE_MEANS[to]}. This session is on it.`
          : `Updated "${title}" (still ${feature.state}). This session is on it.`,
    }
  }).catch(featureFailed)

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const table = $.ui.resolve(e)
    const { Box, Text, Button } = table
    const Input = 'Input' in table ? table.Input : undefined
    const width = Math.max(24, e.props.bodyColumns)

    const [tab, todos, scan, dismissed] = [
      await read($, tabAtom),
      await read($, todosAtom),
      await read($, scanAtom),
      await read($, dismissedAtom),
    ]
    const now = await $.clock.now()
    const day = dayOf(now, tz)
    const g = groupTodos(todos, day, tz)
    const left = scan.sessions.filter(s => isUnfinished(s, dismissed, currentId))
    const dueCount = g.overdue.length + g.today.length

    const tabButton = (id: Tab, label: string, hotkey: string) => (
      <Button
        key={`tab-${id}`}
        hotkey={hotkey}
        label={label}
        {...(tab === id ? { variant: 'primary' as const } : {})}
        onPress={() => update($, tabAtom, () => id)}
      />
    )

    const header = (
      <Box flexDirection="row" gap={1}>
        {tabButton('today', `Today ${dueCount || ''}`.trim(), 't')}
        {tabButton('unfinished', `Unfinished ${left.length || ''}`.trim(), 'u')}
        {tabButton('spend', 'Spend', 's')}
      </Box>
    )

    const todoRow = (t: Todo) => {
      const meta = [
        t.due < day ? `from ${dayLabel(t.due, day)}` : '',
        t.postponed ? `↻${t.postponed}` : '',
        t.by === 'claude' ? 'by claude' : '',
        t.project ?? '',
      ]
        .filter(Boolean)
        .join(' · ')
      return (
        <Box key={`row-${t.id}`} flexDirection="column">
          <Box flexDirection="row" gap={1}>
            <Button plain key={`done-${t.id}`} onPress={() => setDone($, t.id, !t.isDone)}>
              {t.isDone ? '✔' : '○'} <Text dimColor={t.isDone} strikethrough={t.isDone}>{t.text}</Text>
            </Button>
            {!t.isDone && <Button plain key={`ask-${t.id}`} label="↵" onPress={() => toPrompt($, t)} />}
            {!t.isDone && <Button plain key={`tmr-${t.id}`} label="→" onPress={() => postpone($, t.id)} />}
            <Button plain key={`del-${t.id}`} label="✕" onPress={() => remove($, t.id)} />
          </Box>
          {meta && <Text dimColor>  {meta}</Text>}
          {t.note && !t.isDone && <Text dimColor>  {clip(t.note, width * 2)}</Text>}
        </Box>
      )
    }

    const section = (name: string, list: Todo[], color?: string) =>
      list.length > 0 && (
        <Box flexDirection="column" marginTop={1}>
          <Text bold {...(color ? { color } : {})}>
            {name}
          </Text>
          {list.map(todoRow)}
        </Box>
      )

    const todayView = (
      <Box flexDirection="column">
        {section('Overdue', g.overdue, 'warning')}
        {section(`Today · ${dayLabel(day, addDays(day, 7))}`, [...g.today, ...g.doneToday])}
        {g.today.length + g.doneToday.length + g.overdue.length === 0 && (
          <Box marginTop={1}>
            <Text dimColor>Nothing for today.</Text>
          </Box>
        )}
        {section('Tomorrow', g.tomorrow)}
        {section('Later', g.later)}
        {Input && (
          <Box marginTop={1} flexDirection="column">
            <Input
              key="add"
              label="+ "
              placeholder="add a todo · start with tmr, fri or +3 to pick the day"
              submitLabel="add"
              value=""
              onSubmit={async value => {
                const { due, text } = parseLine(value, dayOf(await $.clock.now(), tz))
                if (text) await addTodo($, { text, due, by: 'you', project: (await $.session.cwd()).split('/').pop() })
              }}
            />
          </Box>
        )}
        <Box flexDirection="row" gap={1}>
          <Text dimColor>○ done · ↵ to prompt · → push a day · ✕ remove ·</Text>
          <Button plain key="send" hotkey="c" label="sends the highlighted one" onPress={() => sendFocused($)} />
        </Box>
      </Box>
    )

    const todoFor = (s: SessionSummary) => todos.find(t => t.sessionId === s.id && !t.isDone)

    const sessionRow = (s: SessionSummary) => {
      const when = s.end ? `${dayLabel(dayOf(Date.parse(s.end), tz), day)} ${timeOf(s.end, tz)}` : ''
      const planned = todoFor(s)
      return (
        <Box key={`s-${s.id}`} flexDirection="column" marginTop={1}>
          <Text bold>
            {clip(sessionName(s), width - 2)} <Text dimColor>· {s.project}</Text>
          </Text>
          <Text color={s.state === 'limit' || s.state === 'network' || s.state === 'error' ? 'warning' : undefined}>
            {clip(whyLabel(s), width * 2)}
          </Text>
          <Text dimColor>
            {when} · {fmtCost(s.costUSD)} · {fmtTokens(totalTokens(s.tokens))} tokens
          </Text>
          {s.lastPrompt && <Text dimColor>last: “{clip(s.lastPrompt.replace(/\s+/g, ' '), width * 2 - 8)}”</Text>}
          <Box flexDirection="row" gap={1}>
            <Button
              key={`copy-${s.id}`}
              label="copy resume"
              onPress={async () => {
                const { isCopied } = await $.ui.copy({ text: resumeCommand(s), surface: e.surface })
                $.ui.toast(isCopied ? 'Copied: paste it in a terminal to resume' : resumeCommand(s))
              }}
            />
            {planned ? (
              <Text dimColor>on your list {dayLabel(planned.due, day)}</Text>
            ) : (
              <Button
                key={`plan-${s.id}`}
                label="todo tmr"
                onPress={() =>
                  addTodo($, {
                    text: `Finish: ${clip(sessionName(s), 80)}`,
                    due: addDays(day, 1),
                    by: 'you',
                    project: s.project,
                    sessionId: s.id,
                    note: resumeCommand(s),
                  })
                }
              />
            )}
            <Button key={`dismiss-${s.id}`} label="dismiss" onPress={() => dismiss($, s.id)} />
          </Box>
        </Box>
      )
    }

    const scanLine = (
      <Box flexDirection="row" gap={1} marginTop={1}>
        <Text dimColor>
          {scan.status === 'scanning'
            ? 'Scanning sessions…'
            : scan.status === 'failed'
              ? `Scan failed: ${clip(scan.error ?? '', width)}`
              : scan.scannedAt
                ? `Last ${DAYS} days · scanned ${timeOf(new Date(scan.scannedAt).toISOString(), tz)}`
                : ''}
        </Text>
        <Button plain key="rescan" hotkey="r" label="refresh" onPress={() => rescan($)} />
      </Box>
    )

    const unfinishedView = (
      <Box flexDirection="column">
        {left.length === 0 && scan.status !== 'scanning' && (
          <Box marginTop={1}>
            <Text dimColor>No unfinished sessions in the last {DAYS} days.</Text>
          </Box>
        )}
        {left.slice(0, 25).map(sessionRow)}
        {scanLine}
      </Box>
    )

    const spendRow = (label: string, from: string, to: string) => {
      const sp = spendSince(scan.sessions, from, to, tz)
      return (
        <Box key={`sp-${label}`} flexDirection="column" marginTop={1}>
          <Text>
            <Text bold>{label.padEnd(12)}</Text>
            {sp.sessions ? `${fmtCost(sp.usd)}${sp.isPartial ? '+' : ''}` : '$0'}
          </Text>
          <Text dimColor>
            {'  '}
            {fmtTokens(totalTokens(sp.tokens))} tokens · {fmtTokens(sp.out)} out · {sp.sessions} session
            {sp.sessions === 1 ? '' : 's'}
          </Text>
        </Box>
      )
    }

    const topToday = scan.sessions
      .filter(s => s.end && dayOf(Date.parse(s.end), tz) === day)
      .sort((a, b) => (b.costUSD ?? 0) - (a.costUSD ?? 0))
      .slice(0, 6)

    const spendView = (
      <Box flexDirection="column">
        {spendRow('Today', day, day)}
        {spendRow('Yesterday', addDays(day, -1), addDays(day, -1))}
        {spendRow('Last 7 days', addDays(day, -6), day)}
        {spendRow(`Last ${DAYS} days`, addDays(day, -(DAYS - 1)), day)}
        {topToday.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>Today by session</Text>
            {topToday.map(s => (
              <Text key={`top-${s.id}`}>
                {fmtCost(s.costUSD).padStart(8)} <Text dimColor>{clip(`${sessionName(s)} · ${s.project}`, width - 10)}</Text>
              </Text>
            ))}
          </Box>
        )}
        <Box marginTop={1}>
          <Text dimColor>
            Cost is Claude Code's own /cost ledger; a session counts on the day it was last active. "+" means a
            running session has not reported its cost yet.
          </Text>
        </Box>
        {scanLine}
      </Box>
    )

    return (
      <Box flexDirection="column">
        {header}
        {tab === 'today' ? todayView : tab === 'unfinished' ? unfinishedView : spendView}
      </Box>
    )
  })
}
