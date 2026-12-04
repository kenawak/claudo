import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { SessionSummary, Todo } from '../shared/types'

// 10:00 on Thu Nov 19 in Los Angeles (UTC-8).
const NOW = Date.parse('2026-11-19T18:00:00Z')
const PST = 480

const PANE = {
  plugin: 'claudo',
  component: 'Pane',
  requestId: 'claudo',
  props: {
    title: 'Todos',
    isFocused: false,
    bodyColumns: 48,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const session = (over: Partial<SessionSummary>): SessionSummary => ({
  id: 's-done',
  cwd: '/Users/me/Work/jami',
  project: 'jami',
  title: 'Role dashboards',
  lastPrompt: 'ship it',
  start: '2026-11-19T16:00:00Z',
  end: '2026-11-19T17:00:00Z',
  prompts: 4,
  state: 'done',
  costUSD: 3.5,
  tokens: { input: 1000, output: 20_000, cacheRead: 2_000_000, cacheWrite: 50_000 },
  models: ['claude-opus-5-5'],
  ...over,
})

const SESSIONS = [
  session({}),
  session({
    id: 's-limit',
    title: 'Stripe Connect move',
    state: 'limit',
    reason: "You've hit your session limit · resets 5pm",
    end: '2026-11-18T23:00:00Z',
    costUSD: 12.25,
  }),
  session({ id: 's-current', state: 'waiting', title: 'This very session' }),
]

const FILE = '/Users/me/.claude/claudo/todos.json'

// `data` is what the shared todos file holds at the start, `legacy` what the
// plugin's own store held before that file existed.
function host(on: On, data?: Record<string, unknown>, legacy: Record<string, unknown> = {}) {
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, { HOME: '/Users/me' })
  const files = new Map<string, string>()
  if (data) files.set(FILE, JSON.stringify({ version: 1, todos: [], dismissed: [], ...data }))
  on('fs.exists', (_, e) => ({ value: files.has(e.path) }))
  on('fs.read', (_, e) => {
    const text = files.get(e.path)
    if (text === undefined) throw new Error(`ENOENT: ${e.path}`)
    return { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  const plugin = new Map<string, unknown>(Object.entries(legacy))
  on('store.get', (_, e) => ({ value: plugin.get(e.key) }))
  on('store.set', (_, e) => {
    plugin.set(e.key, e.value)
    return { value: undefined }
  })
  // What the shared file holds, by field, so the tests can read and write it.
  const read = () => JSON.parse(files.get(FILE) ?? '{}') as Record<string, unknown>
  const store = {
    get: (key: string) => read()[key],
    set: (key: string, value: unknown) => files.set(FILE, JSON.stringify({ ...read(), [key]: value })),
  }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 's-current' }))
  on('session.cwd', () => ({ value: '/Users/me/Work/claudo' }))
  on('command.register', () => ({ value: { command: 'todo' } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__claudo__${e.name}` } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', () => ({
    value: {
      exitCode: 0,
      stdout: JSON.stringify({ tzOffsetMin: PST, sessions: SESSIONS }),
      stderr: '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    },
  }))
  return { clock, store }
}

test('todos typed in the command land on the right day', async ($, on) => {
  const { store } = host(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const added = await $.command.run({ command: 'todo', args: 'tmr call the bank' } as never)
  expect(added.text).toBe('Added "call the bank" for tomorrow.')
  await $.command.run({ command: 'todo', args: 'review PR 12' } as never)

  const todos = (store.get('todos')) as Todo[]
  expect(todos.map(t => [t.text, t.due, t.by])).toEqual([
    ['call the bank', '2026-11-20', 'you'],
    ['review PR 12', '2026-11-19', 'you'],
  ])
})

test('Claude adds, lists and postpones todos through its tools', async ($, on) => {
  const { store } = host(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const added = await $.tool.call({
    tool: 'mcp__claudo__todo_add',
    text: 'Finish the gifts checkout',
    when: 'tomorrow',
    note: 'CheckoutSheet.svelte still uses the tips copy',
  } as never)
  expect(String(added.result)).toMatch(/for tomorrow \(2026-11-20\)/)

  const [todo] = (store.get('todos')) as Todo[]
  expect(todo?.by).toBe('claude')
  expect(todo?.sessionId).toBe('s-current')

  await $.tool.call({ tool: 'mcp__claudo__todo_update', id: todo?.id, when: 'fri' } as never)
  const [moved] = (store.get('todos')) as Todo[]
  expect(moved?.due).toBe('2026-11-20')
  expect(moved?.postponed).toBe(0)

  await $.tool.call({ tool: 'mcp__claudo__todo_update', id: todo?.id, when: '+4' } as never)
  const [later] = (store.get('todos')) as Todo[]
  expect(later?.due).toBe('2026-11-23')
  expect(later?.postponed).toBe(1)

  const listed = await $.tool.call({ tool: 'mcp__claudo__todo_list' } as never)
  const text = String(listed.result)
  expect(text).toMatch(/Later:\n- \[ \] Finish the gifts checkout/)
  // The session that hit a limit is offered with its resume command; this
  // session and the finished one are not.
  expect(text).toMatch(/Stripe Connect move .*hit a limit.*\$12\.25.*claude --resume s-limit/)
  expect(text).not.toMatch(/This very session|Role dashboards/)
})

test('the pane shows overdue work, unfinished sessions and spend', async ($, on) => {
  const old: Todo = {
    id: 'old1',
    text: 'write migration',
    due: '2026-11-17',
    isDone: false,
    createdAt: NOW - 3 * 86_400_000,
    by: 'you',
    postponed: 1,
  }
  const { clock, store } = host(on, { todos: [old] })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab-today' })
    expect(await ui.find({ type: 'Text', text: /^Overdue$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /from Tue Nov 17/ })).toBeDefined()

    await ui.input({ key: 'add', text: 'fri plan the launch' })
    expect(await ui.find({ type: 'Text', text: /plan the launch/ })).toBeDefined()

    await ui.press({ key: 'tmr-old1' })
    expect(await ui.find({ type: 'Text', text: /^Tomorrow$/ })).toBeDefined()

    await ui.press({ key: 'tab-unfinished' })
    expect(await ui.find({ type: 'Text', text: /Stripe Connect move/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /This very session/ })).toBeUndefined()
    await ui.press({ key: 'plan-s-limit' })
    expect(await ui.find({ type: 'Text', text: /on your list tomorrow/ })).toBeDefined()

    await ui.press({ key: 'tab-spend' })
    expect(await ui.find({ type: 'Text', text: /\$3\.50/ })).toBeDefined()
    await ui.unmount()

    // Another session could write the store too: the pane picks it up.
    store.set('todos', [old])
    await clock.advance(30_000)
  }
})

test('todos kept in the plugin store move into the shared file', async ($, on) => {
  const kept: Todo = {
    id: 'kept1',
    text: 'session control',
    due: '2026-11-19',
    isDone: false,
    createdAt: NOW,
    by: 'you',
    postponed: 0,
  }
  const { store } = host(on, undefined, { todos: [kept] })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(store.get('todos')).toBeUndefined()

  await $.command.run({ command: 'todo', args: 'tmr call the bank' } as never)
  expect((store.get('todos') as Todo[]).map(t => t.text)).toEqual(['session control', 'call the bank'])
})

const todo = (over: Partial<Todo>): Todo => ({
  id: 'x1',
  text: 'session controll',
  due: '2026-11-19',
  isDone: false,
  createdAt: NOW,
  by: 'you',
  project: 'claudo',
  postponed: 0,
  ...over,
})

test('an agent adding the same task again updates the open one', async ($, on) => {
  const { store } = host(on, { todos: [todo({}), todo({ id: 'q1', text: 'put the phone number in the QR', project: 'taswira' })] })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const again = await $.tool.call({
    tool: 'mcp__claudo__todo_add',
    text: 'Session control for claudo',
    when: 'tomorrow',
    note: 'pane needs a kill button',
  } as never)
  expect(String(again.result)).toMatch(/^Already on the list as "session controll" \(id x1/)
  expect(String(again.result)).toMatch(/added your note and moved it to tomorrow/)
  let todos = store.get('todos') as Todo[]
  expect(todos).toHaveLength(2)
  expect(todos[0]).toMatchObject({ due: '2026-11-20', note: 'pane needs a kill button', postponed: 1 })

  // The same words in another project are another task.
  await $.tool.call({ tool: 'mcp__claudo__todo_add', text: 'put the phone number in the QR' } as never)
  // And a different task is added, as is one forced through.
  await $.tool.call({ tool: 'mcp__claudo__todo_add', text: 'write the release notes' } as never)
  await $.tool.call({ tool: 'mcp__claudo__todo_add', text: 'session control', force: true } as never)
  todos = store.get('todos') as Todo[]
  expect(todos.map(t => `${t.project}: ${t.text}`)).toEqual([
    'claudo: session controll',
    'taswira: put the phone number in the QR',
    'claudo: put the phone number in the QR',
    'claudo: write the release notes',
    'claudo: session control',
  ])
})

test("the system prompt names this project's open todos", async ($, on) => {
  host(on, {
    todos: [
      todo({}),
      todo({ id: 'd1', text: 'already shipped', isDone: true, doneAt: NOW }),
      todo({ id: 'o1', text: 'other project thing', project: 'jami' }),
    ],
  })
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'You are Claude.', scope: 'shared' as const }] }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const { sections } = await $.prompt.compose({
    model: 'claude-opus-5-5',
    promptModel: 'claude-opus-5-5',
    surfaces: ['terminal'],
    tools: [],
    outputStyle: null,
    traits: [],
  })
  const section = sections.find(s => s.id === 'claudo:todos')
  expect(section?.scope).toBe('session')
  expect(section?.text).toMatch(/\[id x1\] session controll \(today\)/)
  expect(section?.text).toMatch(/todo_update with its id and done: true/)
  expect(section?.text).not.toMatch(/already shipped|other project thing/)
})

test('a todo goes into the prompt box from the pane', async ($, on) => {
  host(on, {
    todos: [
      todo({ id: 'q1', text: 'put the phone number in the QR', project: 'taswira', note: 'read it off the back of the ID' }),
    ],
  })
  let draft = 'first, '
  const fills: { text: string; mode?: string }[] = []
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('prompt.fill', (_, e) => {
    fills.push({ text: e.text, mode: e.mode })
    draft = e.mode === 'append' ? draft + e.text : e.text
    return { isFilled: true, text: draft, cursor: draft.length }
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-today' })
  await ui.press({ key: 'ask-q1' })
  expect(fills).toEqual([
    {
      mode: 'append',
      text:
        "\nLet's work on this todo (claudo id q1): put the phone number in the QR\n" +
        'Notes: read it off the back of the ID\n(It belongs to the taswira project.)',
    },
  ])
  await ui.unmount()
})

test('c sends the highlighted todo to the prompt', async ($, on) => {
  host(on, { todos: [todo({}), todo({ id: 'q2', text: 'write the release notes' })] })
  const fills: string[] = []
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('prompt.fill', (_, e) => {
    fills.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })
  on('ui.focus', () => ({}))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-today' })

  // Nothing highlighted yet: c only says how.
  await ui.press({ key: 'send' })
  expect(fills).toEqual([])

  const focus = { component: 'Pane', requestId: 'claudo', plugin: 'claudo', origin: { kind: 'person' } } as const
  await $.ui.focus({ ...focus, element: 'tmr-q2' } as never)
  await $.ui.focus({ ...focus, element: 'send' } as never)
  await ui.press({ key: 'send' })
  expect(fills).toEqual(["Let's work on this todo (claudo id q2): write the release notes"])

  // Moving off the todos forgets the highlight.
  await $.ui.focus({ ...focus, element: 'tab-spend' } as never)
  await ui.press({ key: 'send' })
  expect(fills).toHaveLength(1)
  await ui.unmount()
})
