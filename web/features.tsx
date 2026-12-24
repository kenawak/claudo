import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { type FeatureBoard, type ProjectCard, api, useDetail } from './api'
import { FEATURE_MEANS, FEATURE_STATES, byOrder, pushedTo } from '../shared/features'
import { ago } from '../shared/time'
import type { Feature, FeatureState, Todo } from '../shared/types'
import { Icon, type IconName } from './icons'
import { type Tone, toneOf } from './status'
import { Button, IconButton, QuickAdd, useStored } from './ui'

// Green only ever means running, so `building` gets it and `done` reads as
// shipped — the same blue the board uses for a project that is shipping.
const TONE: Record<FeatureState, Tone> = {
  idea: 'dim',
  next: 'warn',
  building: 'accent',
  done: 'info',
  broken: 'danger',
  parked: 'dim',
}

const ICON: Record<FeatureState, IconName> = {
  idea: 'bulb',
  next: 'clock',
  building: 'zap',
  done: 'check',
  broken: 'alert',
  parked: 'pause',
}

// A column carries its state's hue as a wash, faint enough that the cards on
// it still read as the brightest thing. Spelled out so Tailwind can see them.
const WASH: Record<Tone, string> = {
  accent: 'bg-accent/[0.045]',
  danger: 'bg-danger/[0.05]',
  warn: 'bg-warn/[0.04]',
  info: 'bg-info/[0.05]',
  dim: 'bg-card/45',
}

/** What is still to do: everything but done and parked. */
const isLeft = (state: FeatureState) => state !== 'done' && state !== 'parked'

/**
 * The state, as a chip you can change. It is a real `<select>` under the paint:
 * arrow keys work, phones get their native wheel, and there is no popover to
 * close — which is the whole reason not to build one.
 */
function StateChip({ value, onPick }: { value: FeatureState; onPick: (next: FeatureState) => void }) {
  return (
    <span
      className={`mono relative inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-[3px] text-[11px] font-medium transition-shadow has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent/50 ${
        toneOf(TONE[value]).chip
      }`}
    >
      {value === 'building' ? <span className="dot-live" /> : <Icon name={ICON[value]} className="!size-[12px]" />}
      {value}
      <Icon name="chevron" className="!size-[10px] rotate-90 opacity-60" />
      <select
        aria-label={`State — ${value}`}
        value={value}
        onChange={e => onPick(e.target.value as FeatureState)}
        className="absolute inset-0 cursor-pointer appearance-none opacity-0"
      >
        {FEATURE_STATES.map(state => (
          <option key={state} value={state}>
            {state} — {FEATURE_MEANS[state]}
          </option>
        ))}
      </select>
    </span>
  )
}

function Card({
  feature,
  project,
  todos,
  isLive,
  isDragging,
  onOpen,
  onPush,
  onDragStart,
  onDragEnd,
  onKeyDown,
}: {
  feature: Feature
  project?: string
  todos: Todo[]
  /** A session that worked on it is open right now. */
  isLive: boolean
  isDragging: boolean
  onOpen: () => void
  onPush: () => void
  onDragStart: (e: React.DragEvent) => void
  onDragEnd: () => void
  onKeyDown: (e: React.KeyboardEvent) => void
}) {
  const open = todos.filter(t => !t.isDone).length
  const next = pushedTo(feature.state)
  return (
    <article
      data-card={feature.id}
      draggable
      tabIndex={0}
      aria-label={`${feature.title}, ${feature.state}. Enter opens it; shift and the arrow keys move it.`}
      onClick={onOpen}
      onKeyDown={onKeyDown}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={`group relative cursor-grab rounded-base border border-line bg-card px-3 py-2.5 transition-[border-color,opacity,transform] duration-150 hover:border-line-strong active:cursor-grabbing ${
        feature.state === 'broken' ? 'shadow-[inset_2px_0_0_var(--color-destructive)]' : ''
      } ${isDragging ? 'opacity-35' : ''}`}
    >
      {project && <p className="mono mb-1 truncate text-[10px] text-dim">{project}</p>}
      <h3 className={`pr-6 text-[13px] font-medium leading-snug [overflow-wrap:anywhere] ${feature.state === 'parked' ? 'text-fg/70' : ''}`}>
        {feature.title}
      </h3>
      {feature.why && <p className="mt-1 line-clamp-2 text-[11.5px] leading-snug text-fg/55">{feature.why}</p>}

      <footer className="mono mt-2 flex items-center gap-2.5 text-[10.5px] text-dim">
        {isLive && <span className="dot-live" title="a session that worked on this is open now" />}
        {feature.sessions.length > 0 && (
          <span className="inline-flex items-center gap-1" title="sessions that worked on it">
            <Icon name="terminal" className="!size-[11px]" />
            {feature.sessions.length}
          </span>
        )}
        {todos.length > 0 && (
          <span className={`inline-flex items-center gap-1 ${open > 0 ? 'text-fg/75' : ''}`} title={`${open} of ${todos.length} todos open`}>
            <Icon name="todo" className="!size-[11px]" />
            {todos.length - open}/{todos.length}
          </span>
        )}
        {feature.notes && <Icon name="note" className="!size-[11px]" />}
        <span className="ml-auto">{ago(feature.updatedAt)}</span>
      </footer>

      {feature.state !== 'done' && (
        <button
          type="button"
          title={`Push it to ${next}`}
          aria-label={`Push ${feature.title} to ${next}`}
          onClick={e => {
            e.stopPropagation()
            onPush()
          }}
          className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-md text-dim opacity-0 transition-opacity hover:bg-muted hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 max-[640px]:opacity-100"
        >
          <Icon name="arrowRight" className="!size-[13px]" />
        </button>
      )}
    </article>
  )
}

/** The add field at the foot of a column. Stays open after each add, for a run of them. */
function AddCard({
  projects,
  root,
  setRoot,
  onAdd,
  onClose,
}: {
  projects?: ProjectCard[]
  root?: string
  setRoot: (root: string) => void
  onAdd: (title: string) => Promise<void>
  onClose: () => void
}) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async () => {
    const title = value.trim()
    if (!title || busy || !root) return
    setBusy(true)
    try {
      await onAdd(title)
      setValue('')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-1.5 rounded-base border border-line-strong bg-card p-2">
      {/* On the board for every project, a feature still has to belong to one. */}
      {projects && (
        <select
          aria-label="Which project"
          value={root}
          onChange={e => setRoot(e.target.value)}
          className="mono min-h-7 rounded-md border border-line bg-bg px-1.5 text-[11px] text-dim outline-none"
        >
          {projects.map(p => (
            <option key={p.root} value={p.root}>
              {p.name}
            </option>
          ))}
        </select>
      )}
      <textarea
        autoFocus
        rows={2}
        value={value}
        disabled={busy}
        placeholder="what do you want built"
        aria-label="New feature"
        onChange={e => setValue(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            void send()
          }
          if (e.key === 'Escape') {
            e.stopPropagation()
            onClose()
          }
        }}
        onBlur={() => {
          if (!value.trim()) onClose()
        }}
        className="min-h-0 resize-none bg-transparent text-[13px] leading-snug outline-none"
      />
      <p className="mono text-[10px] text-dim">enter adds · esc closes</p>
    </div>
  )
}

type Target = { state: FeatureState; before?: string; index: number }

export function Kanban({
  board,
  projects,
  project,
  query,
  generatedAt,
  onMove,
  onPatch,
  onRemove,
  onAdd,
  onPickProject,
  onOpenProject,
  onCopy,
  notify,
}: {
  board?: FeatureBoard
  projects: ProjectCard[]
  /** The project whose board this is; none means every project at once. */
  project?: ProjectCard
  query: string
  generatedAt?: number
  onMove: (id: string, state: FeatureState, before?: string) => Promise<void>
  onPatch: (id: string, patch: Partial<Feature>) => Promise<void>
  onRemove: (id: string) => Promise<void>
  onAdd: (root: string, title: string, state: FeatureState) => Promise<unknown>
  onPickProject: (slug?: string) => void
  onOpenProject: (slug: string) => void
  onCopy: (text: string, what: string) => void
  notify: (message: string) => void
}) {
  // Parked is set aside on purpose, so it starts folded; unfold it and that sticks.
  const [folded, setFolded] = useStored<FeatureState[]>('claudo.board.folded', ['parked'])
  const [lastRoot, setLastRoot] = useStored<string | undefined>('claudo.board.root', undefined)
  const [adding, setAdding] = useState<FeatureState | undefined>()
  const [dragging, setDragging] = useState<string | undefined>()
  const [target, setTarget] = useState<Target | undefined>()
  const [peek, setPeek] = useState<string | undefined>()
  const surface = useRef<HTMLDivElement>(null)

  const byRoot = useMemo(() => new Map(projects.map(p => [p.root, p])), [projects])
  // Green means running, so a card pulses only while a session that worked on
  // it is open — not merely because something once said it was building it.
  const liveSessions = useMemo(() => new Set(projects.flatMap(p => p.live.map(l => l.sessionId))), [projects])
  const isLive = (f: Feature) => f.sessions.some(id => liveSessions.has(id))
  const listed = useMemo(() => projects.filter(p => !p.archived).sort((a, b) => a.name.localeCompare(b.name)), [projects])

  // An archived project's cards stay off the board for every project; open
  // that project's own board to see them.
  const mine = (board?.features ?? []).filter(f =>
    project ? f.root === project.root : byRoot.get(f.root)?.archived !== true,
  )
  const q = query.trim().toLowerCase()
  const shown = q
    ? mine.filter(f =>
        `${f.title} ${f.why ?? ''} ${f.notes ?? ''} ${byRoot.get(f.root)?.name ?? ''}`.toLowerCase().includes(q),
      )
    : mine
  const columns = FEATURE_STATES.map(state => ({ state, cards: shown.filter(f => f.state === state).sort(byOrder) }))

  const left = mine.filter(f => isLeft(f.state)).length
  const count = (state: FeatureState) => mine.filter(f => f.state === state).length
  const addRoot = project?.root ?? (lastRoot && byRoot.has(lastRoot) ? lastRoot : listed[0]?.root)
  const peeking = peek ? board?.features.find(f => f.id === peek) : undefined

  const focusCard = (id: string) =>
    setTimeout(() => surface.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`)?.focus(), 30)

  const move = (id: string, state: FeatureState, before?: string) =>
    onMove(id, state, before).catch(() => notify('Could not move it — the board is as it was'))

  // `n` starts a feature in the first open column, as long as nothing else has
  // the keyboard. The table's own keys live in the app shell.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return
      if (e.key === 'n') {
        e.preventDefault()
        const first = FEATURE_STATES.find(s => !folded.includes(s)) ?? 'idea'
        setAdding(first)
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [folded])

  /** Where a drag over this column would land, from the pointer's height. */
  const aim = (e: React.DragEvent<HTMLElement>, state: FeatureState) => {
    if (!dragging) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const cards = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-card]')]
    let index = cards.findIndex(card => {
      const box = card.getBoundingClientRect()
      return e.clientY < box.top + box.height / 2
    })
    if (index === -1) index = cards.length
    // Landing in front of itself means landing in front of the one after it.
    const at = cards[index]?.dataset.card === dragging ? index + 1 : index
    const before = cards[at]?.dataset.card
    if (target?.state !== state || target.index !== index || target.before !== before) setTarget({ state, before, index })
  }

  const drop = (e: React.DragEvent) => {
    e.preventDefault()
    const id = dragging
    const to = target
    setDragging(undefined)
    setTarget(undefined)
    if (!id || !to) return
    const column = columns.find(c => c.state === to.state)?.cards ?? []
    const from = column.findIndex(f => f.id === id)
    // Dropped back where it was: nothing to write.
    if (from !== -1 && column[from + 1]?.id === to.before) return
    void move(id, to.state, to.before)
  }

  const onCardKey = (e: React.KeyboardEvent, feature: Feature, column: Feature[], i: number) => {
    // Keys pressed on the push button inside the card are the button's.
    if (e.target !== e.currentTarget) return
    const at = FEATURE_STATES.indexOf(feature.state)
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      setPeek(feature.id)
      return
    }
    const sideways = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    const upDown = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
    if (!sideways && !upDown) return
    e.preventDefault()

    if (e.shiftKey && sideways) {
      // Into the next state along, on top — where a state change always lands.
      const to = FEATURE_STATES[at + sideways]
      if (!to) return
      void move(feature.id, to, columns.find(c => c.state === to)?.cards[0]?.id)
      focusCard(feature.id)
      return
    }
    if (e.shiftKey && upDown) {
      if (upDown === -1 && i > 0) void move(feature.id, feature.state, column[i - 1]?.id)
      if (upDown === 1 && i < column.length - 1) void move(feature.id, feature.state, column[i + 2]?.id)
      focusCard(feature.id)
      return
    }
    if (upDown) {
      const next = column[i + upDown]
      if (next) focusCard(next.id)
      return
    }
    // Plain left and right walk to the nearest column with a card in it.
    for (let c = at + sideways; c >= 0 && c < columns.length; c += sideways) {
      const cards = columns[c]?.cards ?? []
      if (cards.length === 0 || folded.includes(FEATURE_STATES[c] as FeatureState)) continue
      const next = cards[Math.min(i, cards.length - 1)]
      if (next) focusCard(next.id)
      return
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2 px-4 pb-3 pt-4 md:px-5">
        <div className="min-w-0 flex-1">
          {/* On a phone the project list is not on screen, so the title picks the project. */}
          <label className="relative inline-flex max-w-full items-center md:hidden">
            <span className="truncate text-[20px] font-semibold tracking-tight">{project?.name ?? 'Every project'}</span>
            <Icon name="chevron" className="ml-1 !size-[14px] rotate-90 text-dim" />
            <select
              aria-label="Which project's board"
              value={project?.slug ?? ''}
              onChange={e => onPickProject(e.target.value || undefined)}
              className="absolute inset-0 appearance-none opacity-0"
            >
              <option value="">Every project</option>
              {listed.map(p => (
                <option key={p.slug} value={p.slug}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <h1 className="truncate text-[22px] font-semibold tracking-tight max-md:hidden">
            {project?.name ?? 'Every project'}
          </h1>
          <p className="mono mt-0.5 text-[11.5px] text-dim">
            <span className="text-fg">{left} left</span>
            {count('building') > 0 && <span className="text-accent"> · {count('building')} building</span>}
            {count('broken') > 0 && <span className="text-danger"> · {count('broken')} broken</span>}
            <span> · {count('done')} done</span>
            {q && <span> · {shown.length} match</span>}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="mono mr-2 hidden text-[10.5px] text-dim xl:inline">drag or ⇧ arrows to move · n new</span>
          {project && (
            <Button variant="ghost" icon="arrowUpRight" className="max-sm:hidden" onClick={() => onOpenProject(project.slug)}>
              project
            </Button>
          )}
          <Button variant="accent" icon="plus" onClick={() => setAdding(FEATURE_STATES.find(s => !folded.includes(s)) ?? 'idea')}>
            New
          </Button>
        </div>
      </div>

      {!board ? (
        <p className="mono px-5 py-6 text-[12px] text-dim">reading the board…</p>
      ) : (
        <div
          ref={surface}
          className="thin-scroll flex min-h-0 flex-1 snap-x gap-2 overflow-x-auto px-4 pb-4 md:px-5"
        >
          {columns.map(({ state, cards }) => {
            const tone = toneOf(TONE[state])
            const isFolded = folded.includes(state)
            const isTarget = target?.state === state

            if (isFolded) {
              return (
                <button
                  key={state}
                  type="button"
                  title={`Unfold ${state} — ${FEATURE_MEANS[state]}`}
                  onClick={() => setFolded(folded.filter(s => s !== state))}
                  onDragOver={e => aim(e, state)}
                  onDrop={drop}
                  className={`flex w-10 shrink-0 flex-col items-center gap-2 rounded-[12px] py-3 transition-colors ${WASH[TONE[state]]} ${
                    isTarget ? 'ring-1 ring-line-strong' : 'hover:bg-muted/60'
                  }`}
                >
                  <span className={`size-1.5 rounded-full ${cards.length > 0 ? tone.dot : 'bg-line-strong'}`} />
                  <span className="mono text-[11px] text-dim">{cards.length}</span>
                  <span className="mono text-[11px] font-medium text-fg/80 [writing-mode:vertical-rl]">{state}</span>
                </button>
              )
            }

            return (
              <section
                key={state}
                aria-label={`${state}, ${cards.length}`}
                onDragOver={e => aim(e, state)}
                onDrop={drop}
                className={`flex min-h-0 min-w-[232px] max-w-[360px] flex-1 basis-0 snap-start flex-col rounded-[12px] transition-shadow max-md:min-w-[82vw] ${
                  WASH[TONE[state]]
                } ${isTarget ? 'ring-1 ring-line-strong' : ''}`}
              >
                <header className="group/col flex items-center gap-1.5 px-2.5 pb-2 pt-2.5">
                  <span
                    title={FEATURE_MEANS[state]}
                    className={`mono inline-flex items-center gap-1.5 rounded-md px-2 py-[3px] text-[11px] font-semibold ${tone.chip}`}
                  >
                    {cards.some(isLive) ? (
                      <span className="dot-live" />
                    ) : (
                      <Icon name={ICON[state]} className="!size-[12px]" />
                    )}
                    {state}
                  </span>
                  <span className="mono text-[11px] text-dim">{cards.length}</span>
                  <span className="ml-auto flex gap-0.5 opacity-60 transition-opacity group-hover/col:opacity-100 has-[:focus-visible]:opacity-100">
                    <button
                      type="button"
                      title={`Fold ${state}`}
                      aria-label={`Fold the ${state} column`}
                      onClick={() => setFolded([...folded, state])}
                      className="grid size-6 place-items-center rounded-md text-dim hover:bg-muted hover:text-fg"
                    >
                      <Icon name="fold" className="!size-[13px]" />
                    </button>
                    <button
                      type="button"
                      title={`Add to ${state}`}
                      aria-label={`Add a feature to ${state}`}
                      onClick={() => setAdding(state)}
                      className="grid size-6 place-items-center rounded-md text-dim hover:bg-muted hover:text-fg"
                    >
                      <Icon name="plus" className="!size-[14px]" />
                    </button>
                  </span>
                </header>

                <div className="thin-scroll flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overflow-x-hidden px-2 pb-2">
                  {cards.map((feature, i) => (
                    <div key={feature.id} className="relative">
                      {isTarget && target.index === i && <DropLine />}
                      <Card
                        feature={feature}
                        project={project ? undefined : byRoot.get(feature.root)?.name}
                        todos={board.todos[feature.id] ?? []}
                        isLive={isLive(feature)}
                        isDragging={dragging === feature.id}
                        onOpen={() => setPeek(feature.id)}
                        onPush={() => void move(feature.id, pushedTo(feature.state), columns.find(c => c.state === pushedTo(feature.state))?.cards[0]?.id)}
                        onDragStart={e => {
                          e.dataTransfer.effectAllowed = 'move'
                          e.dataTransfer.setData('text/plain', feature.id)
                          setDragging(feature.id)
                        }}
                        onDragEnd={() => {
                          setDragging(undefined)
                          setTarget(undefined)
                        }}
                        onKeyDown={e => onCardKey(e, feature, cards, i)}
                      />
                    </div>
                  ))}
                  {isTarget && target.index === cards.length && <DropLine />}

                  {adding === state ? (
                    <AddCard
                      {...(project ? {} : { projects: listed })}
                      root={addRoot}
                      setRoot={setLastRoot}
                      onClose={() => setAdding(undefined)}
                      onAdd={async title => {
                        if (!addRoot) return
                        try {
                          await onAdd(addRoot, title, state)
                        } catch {
                          notify('Could not add it')
                        }
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAdding(state)}
                      className={`flex min-h-8 items-center gap-1.5 rounded-base px-2 text-[12px] text-dim transition-colors hover:bg-fg/[0.04] hover:text-fg ${
                        cards.length === 0 ? 'border border-dashed border-line justify-center py-3' : ''
                      }`}
                    >
                      <Icon name="plus" className="!size-[13px]" />
                      {cards.length === 0 && q ? 'nothing matches' : 'New'}
                    </button>
                  )}
                </div>
              </section>
            )
          })}
        </div>
      )}

      {peeking && (
        <FeaturePeek
          key={peeking.id}
          feature={peeking}
          project={byRoot.get(peeking.root)}
          todos={board?.todos[peeking.id] ?? []}
          generatedAt={generatedAt}
          onClose={() => {
            setPeek(undefined)
            focusCard(peeking.id)
          }}
          onPatch={patch => onPatch(peeking.id, patch).catch(() => notify('Could not save that'))}
          onRemove={async () => {
            setPeek(undefined)
            await onRemove(peeking.id).catch(() => notify('Could not remove it'))
          }}
          onCopy={onCopy}
        />
      )}
    </div>
  )
}

function DropLine() {
  return <div aria-hidden="true" className="pointer-events-none absolute -top-[5px] left-1 right-1 h-[2px] rounded-full bg-fg/70" />
}

/** A textarea that grows with what is in it and saves when you leave it. */
function Field({
  value,
  placeholder,
  label,
  className = '',
  singleLine,
  onSave,
}: {
  value: string
  placeholder: string
  label: string
  className?: string
  singleLine?: boolean
  onSave: (next: string) => void
}) {
  const [text, setText] = useState(value)
  const ref = useRef<HTMLTextAreaElement>(null)
  // `field-sizing` is not in the app's WebKit yet, so the height is measured —
  // again a frame later, because the dialog is still closed on the first pass
  // and a closed dialog measures everything inside it as zero.
  const fit = () => {
    const el = ref.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${el.scrollHeight}px`
  }
  useLayoutEffect(fit, [text])
  useEffect(() => {
    const frame = requestAnimationFrame(fit)
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <textarea
      ref={ref}
      rows={1}
      value={text}
      aria-label={label}
      placeholder={placeholder}
      onChange={e => setText(singleLine ? e.target.value.replace(/\n/g, ' ') : e.target.value)}
      onKeyDown={e => {
        if (singleLine && e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
      onBlur={() => {
        if (text.trim() !== value.trim()) onSave(text)
      }}
      className={`w-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-dim/70 ${className}`}
    />
  )
}

/**
 * One feature, opened over the board: everything on the card made editable,
 * plus how it was built — the sessions that said they worked on it — and the
 * todos filed under it. A native dialog, so focus stays inside and Esc closes.
 */
function FeaturePeek({
  feature,
  project,
  todos,
  generatedAt,
  onClose,
  onPatch,
  onRemove,
  onCopy,
}: {
  feature: Feature
  project?: ProjectCard
  todos: Todo[]
  generatedAt?: number
  onClose: () => void
  onPatch: (patch: Partial<Feature>) => Promise<unknown>
  onRemove: () => Promise<void>
  onCopy: (text: string, what: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [isSure, setSure] = useState(false)
  const detail = useDetail(project?.slug, generatedAt)
  const sessions = (detail?.sessions ?? []).filter(s => feature.sessions.includes(s.id))
  const unknown = feature.sessions.length - sessions.length
  const next = pushedTo(feature.state)

  // Focus goes to the dialog itself, not its first control: opening a card to
  // read it should not land you in the state picker.
  useEffect(() => {
    const el = dialog.current
    if (el && !el.open) el.showModal()
    el?.focus()
  }, [])

  useEffect(() => {
    if (!isSure) return
    const timer = setTimeout(() => setSure(false), 3000)
    return () => clearTimeout(timer)
  }, [isSure])

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-label={feature.title}
      onClose={onClose}
      onClick={e => {
        if (e.target === dialog.current) dialog.current.close()
      }}
      className="peek m-auto max-h-[min(760px,calc(100dvh-48px))] w-[min(620px,calc(100vw-32px))] overflow-hidden rounded-[14px] border border-line-strong bg-bg p-0 text-fg shadow-2xl outline-none"
    >
      <div className="flex max-h-[inherit] flex-col">
        <header className="flex items-center gap-2 border-b border-line px-5 py-3">
          <StateChip value={feature.state} onPick={state => void onPatch({ state })} />
          {project && <span className="mono min-w-0 truncate text-[11px] text-dim">{project.name}</span>}
          <span className="ml-auto flex shrink-0 items-center gap-1">
            {feature.state !== 'done' && (
              <Button variant="ghost" icon="arrowRight" className="!min-h-8 !px-2 !text-[12px]" onClick={() => void onPatch({ state: next })}>
                {next}
              </Button>
            )}
            <Button
              variant="ghost"
              icon="trash"
              className={`!min-h-8 !px-2 !text-[12px] ${isSure ? '!text-danger' : ''}`}
              onClick={() => (isSure ? void onRemove() : setSure(true))}
            >
              {isSure ? 'remove it?' : ''}
            </Button>
            <IconButton icon="x" title="Close (Esc)" className="!size-8" onClick={() => dialog.current?.close()} />
          </span>
        </header>

        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-5 pb-5 pt-4">
          <div>
            <Field
              singleLine
              label="Title"
              value={feature.title}
              placeholder="Name it"
              onSave={title => title.trim() && void onPatch({ title: title.trim() })}
              className="text-[20px] font-semibold leading-tight tracking-tight"
            />
            <Field
              label="Why"
              value={feature.why ?? ''}
              placeholder="What it is for, or what goes wrong without it"
              onSave={why => void onPatch({ why })}
              className="mt-1 text-[13px] leading-snug text-fg/75"
            />
          </div>

          <div className="rounded-base border border-line bg-card px-3 py-2.5">
            <p className="label">notes</p>
            <Field
              label="Notes"
              value={feature.notes ?? ''}
              placeholder="How it was built, or what is left"
              onSave={notes => void onPatch({ notes })}
              className="mt-1 min-h-[44px] text-[12.5px] leading-relaxed text-fg/85"
            />
          </div>

          <section>
            <p className="label">built in</p>
            {feature.sessions.length === 0 ? (
              <p className="mt-1 text-[12px] text-dim">
                No session has said it worked on this yet. Ask Claude to pick it up and it will show here.
              </p>
            ) : (
              <ul className="mt-1 flex flex-col">
                {sessions.map(s => (
                  <li key={s.id} className="flex items-center gap-2 border-b border-line py-1.5 last:border-b-0">
                    {s.isLive ? <span className="dot-live" /> : <span className="size-[7px] shrink-0 rounded-full bg-dim/60" />}
                    <span className="min-w-0 flex-1 truncate text-[12.5px]">{s.name}</span>
                    <span className="mono shrink-0 text-[10.5px] text-dim">
                      {s.isLive ? (s.liveStatus ?? 'open') : s.end ? ago(Date.parse(s.end)) : ''}
                    </span>
                    <button
                      type="button"
                      title="Copy the resume command"
                      aria-label={`Copy the resume command for ${s.name}`}
                      onClick={() => onCopy(s.resume, 'Resume command copied')}
                      className="shrink-0 rounded p-1 text-dim transition-colors hover:text-fg"
                    >
                      <Icon name="copy" className="!size-[13px]" />
                    </button>
                  </li>
                ))}
                {unknown > 0 && (
                  <li className="mono py-1.5 text-[10.5px] text-dim">
                    {detail ? `+ ${unknown} older than the scan window` : 'reading sessions…'}
                  </li>
                )}
              </ul>
            )}
          </section>

          <section>
            {todos.length > 0 && <p className="label">todos</p>}
            {todos.length > 0 && (
              <ul className="mb-2 mt-1 flex flex-col">
                {todos.map(t => (
                  <li key={t.id} className="flex items-start gap-2 border-b border-line py-1.5 last:border-b-0">
                    <button
                      type="button"
                      onClick={() => void api.patchTodo(t.id, { done: !t.isDone })}
                      aria-label={t.isDone ? `Reopen ${t.text}` : `Mark ${t.text} done`}
                      className={`mt-[3px] grid size-[15px] shrink-0 place-items-center rounded border transition-colors ${
                        t.isDone
                          ? 'border-accent/50 bg-accent/15 text-accent'
                          : 'border-line-strong text-transparent hover:border-accent hover:text-accent/60'
                      }`}
                    >
                      <Icon name="check" className="!size-[10px] !stroke-[2.6]" />
                    </button>
                    <span className={`text-[12.5px] leading-snug ${t.isDone ? 'text-dim line-through' : ''}`}>{t.text}</span>
                  </li>
                ))}
              </ul>
            )}
            <QuickAdd
              label={todos.length > 0 ? 'add a todo' : 'todos'}
              placeholder={`a todo for "${feature.title.slice(0, 28)}"`}
              onSubmit={async text => {
                await api.addTodo({ text, feature: feature.id, ...(project ? { project: project.name } : {}) })
              }}
            />
          </section>
        </div>

        <footer className="mono flex flex-wrap gap-x-3 border-t border-line px-5 py-2 text-[10.5px] text-dim">
          <span>added {ago(feature.createdAt)}</span>
          <span>updated {ago(feature.updatedAt)}</span>
          <button
            type="button"
            className="ml-auto transition-colors hover:text-fg"
            title="Copy the id Claude uses for it"
            onClick={() => onCopy(feature.id, 'Feature id copied')}
          >
            id {feature.id}
          </button>
        </footer>
      </div>
    </dialog>
  )
}
