import { useEffect, useRef, useState } from 'react'

import { type ProjectDetail, type SessionCard, api } from './api'
import { clip, money, oneLine, plain, shortPath, spend } from '../shared/format'
import { ago, dayLabel } from '../shared/time'
import type { Todo } from '../shared/types'
import { FeatureBoard } from './features'
import { Icon } from './icons'
import { progressTone, sessionTone, statusOf } from './status'
import { Bar, Button, Chip, Empty, IconButton, QuickAdd, Section } from './ui'

function SessionRow({ session, onCopy }: { session: SessionCard; onCopy: (text: string, what: string) => void }) {
  const [isOpen, setOpen] = useState(false)
  const tone = session.isLive ? 'accent' : sessionTone(session.state)
  const state = session.isLive ? (session.liveStatus ?? 'open') : session.state
  const names = session.files.map(f => f.split('/').pop() ?? f)
  const unique = [...new Set(names)]
  return (
    <li className="border-b border-line py-2.5 last:border-b-0 last:pb-0">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 flex-1 text-[12.5px] font-medium leading-snug">{clip(session.name, 90)}</p>
        <Chip tone={tone} live={session.isLive && session.liveStatus !== 'idle'}>
          {state}
        </Chip>
      </div>
      {session.why && <p className="mt-0.5 text-[12px] text-fg/70">{session.why}</p>}

      {/* How far it got. The label says what the bar is standing on, because
          for most sessions that is effort, not distance to done. */}
      <div className="mt-1.5">
        <Bar
          done={session.progress.done}
          tone={progressTone(session.progress.basis)}
          moving={session.progress.basis === 'running'}
          label={session.progress.label}
          title={session.progress.title}
        />
      </div>

      {session.recap && (
        <button
          type="button"
          onClick={() => setOpen(v => !v)}
          aria-expanded={isOpen}
          className="mt-1.5 block w-full rounded-base border border-line bg-card px-2.5 py-2 text-left transition-colors hover:border-line-strong"
        >
          <span className="label flex items-center gap-1">
            {session.isLive ? 'saying now' : 'ended with'}
            <Icon name="chevron" className={`!size-[11px] transition-transform ${isOpen ? 'rotate-90' : ''}`} />
          </span>
          <span className={`mt-0.5 block whitespace-pre-wrap text-[12px] leading-snug text-fg/80 ${isOpen ? '' : 'line-clamp-2'}`}>
            {isOpen ? plain(session.recap) : oneLine(session.recap)}
          </span>
        </button>
      )}

      {isOpen && unique.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {unique.slice(0, 10).map(name => (
            <span key={name} className="mono rounded bg-muted px-1.5 py-0.5 text-[10px] text-dim">
              {name}
            </span>
          ))}
        </div>
      )}

      <p className="mono mt-1 text-[10.5px] text-dim">
        {[
          session.end ? ago(Date.parse(session.end)) : 'running',
          money(session.costUSD),
          `${session.prompts}p`,
          session.edits > 0 ? `${session.edits} edits` : '',
          session.commands > 0 ? `${session.commands} cmds` : '',
          session.branch,
        ]
          .filter(Boolean)
          .join('  ·  ')}
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        <Button variant="ghost" icon="copy" className="!min-h-7 !px-2 !text-[11px]" onClick={() => onCopy(session.resume, 'Resume command copied')}>
          resume
        </Button>
        {session.isLive && session.liveKind === 'background' && session.liveId && (
          <Button
            variant="ghost"
            icon="terminal"
            className="!min-h-7 !px-2 !text-[11px]"
            onClick={() => onCopy(`claude attach ${session.liveId}`, 'Attach command copied')}
          >
            attach
          </Button>
        )}
      </div>
    </li>
  )
}

function TodoRow({ todo, today, onChanged }: { todo: Todo; today: string; onChanged: () => void }) {
  const act = async (patch: Record<string, unknown>) => {
    await api.patchTodo(todo.id, patch)
    onChanged()
  }
  return (
    <li className="group flex items-start gap-2 border-b border-line py-2 last:border-b-0">
      <button
        type="button"
        onClick={() => void act({ done: !todo.isDone })}
        aria-label={todo.isDone ? `Reopen ${todo.text}` : `Mark ${todo.text} done`}
        className={`mt-[3px] grid size-[16px] shrink-0 place-items-center rounded border transition-colors ${
          todo.isDone ? 'border-accent/50 bg-accent/15 text-accent' : 'border-line-strong text-transparent hover:border-accent hover:text-accent/60'
        }`}
      >
        <Icon name="check" className="!size-[11px] !stroke-[2.6]" />
      </button>
      <div className="min-w-0 flex-1">
        <p
          title={todo.text}
          className={`text-[12.5px] leading-snug ${todo.isDone ? 'line-clamp-1 text-dim line-through' : 'line-clamp-2'}`}
        >
          {todo.text}
        </p>
        <p className="mono text-[10px] text-dim">
          <span className={!todo.isDone && todo.due < today ? 'text-danger' : ''}>
            {todo.isDone ? 'done' : dayLabel(todo.due, today)}
          </span>
          {todo.by === 'claude' ? '  ·  by claude' : ''}
          {todo.postponed ? `  ·  pushed ${todo.postponed}x` : ''}
        </p>
      </div>
      {!todo.isDone && (
        <span className="flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          <IconButton icon="chevron" title="Push a day" className="!size-7" onClick={() => void act({ when: '+1' })} />
          <IconButton icon="trash" title="Remove" className="!size-7" onClick={() => void act({ remove: true })} />
        </span>
      )}
    </li>
  )
}

export function DetailPanel({
  detail,
  today,
  onClose,
  onCopy,
  onChanged,
}: {
  detail: ProjectDetail
  today: string
  onClose: () => void
  onCopy: (text: string, what: string) => void
  onChanged: () => void
}) {
  const { card } = detail
  const status = statusOf(card.status)
  const panel = useRef<HTMLElement>(null)
  const [tab, setTab] = useState<'todos' | 'features' | 'sessions' | 'project'>('todos')
  const git = card.git

  // Opening the panel moves focus into it; Esc gives it back to the table.
  useEffect(() => {
    panel.current?.focus({ preventScroll: true })
  }, [card.slug])

  const live = detail.sessions.filter(s => s.isLive)
  const unfinished = detail.sessions.filter(s => !s.isLive && s.isUnfinished)
  const history = detail.sessions.filter(s => !s.isLive && !s.isUnfinished).slice(0, 12)
  const open = detail.todos.filter(t => !t.isDone)
  const done = detail.todos.filter(t => t.isDone).slice(0, 2)

  // Features counts what is in flight, not the total: a done pile of forty
  // would otherwise read as forty things needing attention.
  const inFlight = detail.features.filter(f => f.state === 'next' || f.state === 'building' || f.state === 'broken')

  const TABS = [
    { id: 'todos' as const, label: 'Todos', count: open.length },
    { id: 'features' as const, label: 'Features', count: inFlight.length },
    { id: 'sessions' as const, label: 'Sessions', count: unfinished.length + history.length + live.length },
    { id: 'project' as const, label: 'Project' },
  ]

  return (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-label={`${card.name} detail`}
      className="panel-in flex h-full flex-col overflow-y-auto border-l border-line bg-bg outline-none"
    >
      <header className="sticky top-0 z-10 border-b border-line bg-bg/95 px-4 py-3 backdrop-blur">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-[16px] font-semibold tracking-tight">{card.name}</h2>
              <Chip tone={status.tone} live={card.status === 'live'} icon={card.status === 'live' ? undefined : status.icon}>
                {status.label}
              </Chip>
            </div>
            <p className="mono truncate text-[10.5px] text-dim">{shortPath(card.root)}</p>
          </div>
          <IconButton icon="x" title="Close (Esc)" onClick={onClose} />
        </div>
        <p className="mt-1.5 text-[12.5px] text-fg/75">{card.why}</p>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <Button variant="accent" icon="terminal" onClick={() => onCopy(`cd '${card.root}' && claude`, 'Terminal command copied')}>
            open here
          </Button>
          <IconButton
            icon="pin"
            title={card.pinned ? 'Unpin' : 'Pin to the top'}
            active={card.pinned}
            onClick={() => void api.setPrefs(card.slug, { pinned: !card.pinned }).then(onChanged)}
          />
          <IconButton
            icon="archive"
            title={card.archived ? 'Bring it back' : 'Archive'}
            active={card.archived}
            onClick={() => void api.setPrefs(card.slug, { archived: !card.archived }).then(onChanged)}
          />
        </div>
      </header>

      {/* Which sessions are open, always on screen: this is the one fact that
          should never be a click away, whichever tab you are reading. */}
      {live.length > 0 && (
        <ul className="border-b border-line bg-card/60 px-4 py-2.5">
          {live.map(s => {
            const isWorking = s.liveStatus === 'busy' || s.liveStatus === 'running'
            return (
              <li key={s.id} className="py-1">
                <div className="flex items-center gap-2">
                  {isWorking ? <span className="dot-live" /> : <span className="size-[7px] shrink-0 rounded-full bg-dim" />}
                  <span className="truncate text-[12.5px] font-medium">{s.name}</span>
                  {s.branch && <span className="mono shrink-0 truncate text-[10.5px] text-dim">{s.branch}</span>}
                  <span className={`mono ml-auto shrink-0 text-[10.5px] ${isWorking ? 'text-accent' : 'text-dim'}`}>
                    {s.liveStatus ?? 'open'}
                  </span>
                  <button
                    type="button"
                    title={s.liveKind === 'background' && s.liveId ? 'Copy attach command' : 'Copy resume command'}
                    onClick={() =>
                      onCopy(
                        s.liveKind === 'background' && s.liveId ? `claude attach ${s.liveId}` : s.resume,
                        s.liveKind === 'background' ? 'Attach command copied' : 'Resume command copied',
                      )
                    }
                    className="shrink-0 rounded p-1 text-dim transition-colors hover:text-fg"
                  >
                    <Icon name="copy" className="!size-[13px]" />
                  </button>
                </div>
                {/* What it is saying right now, one line. The Sessions tab has
                    the whole thing and the files it touched. */}
                {s.recap && (
                  <button
                    type="button"
                    onClick={() => setTab('sessions')}
                    title="See the full recap"
                    className="mt-0.5 block w-full truncate pl-[15px] text-left text-[11.5px] text-fg/55 transition-colors hover:text-fg/85"
                  >
                    {oneLine(s.recap)}
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <div role="tablist" aria-label="Project detail" className="flex gap-1 border-b border-line px-3 py-2">
        {TABS.map(t => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`min-h-8 rounded-base px-2.5 text-[12.5px] transition-colors ${
              tab === t.id ? 'bg-card font-medium text-fg' : 'text-dim hover:text-fg'
            }`}
          >
            {t.label}
            {t.count !== undefined && <span className="mono ml-1.5 text-[11px] text-dim">{t.count}</span>}
          </button>
        ))}
      </div>

      {tab === 'todos' && (
        <Section icon="todo" title="Todos" count={`${open.length} open`}>
          <div className="mb-2">
            <QuickAdd
              placeholder="what needs doing here"
              hint="start with tmr, fri or +3 to pick the day"
              onSubmit={async value => {
                const [first = '', ...other] = value.split(/\s+/)
                const hasDay =
                  other.length > 0 &&
                  /^(tmr|tomorrow|today|\+\d+|mon|tue|wed|thu|fri|sat|sun|\d{4}-\d{2}-\d{2})$/i.test(first)
                await api.addTodo({
                  text: hasDay ? other.join(' ') : value,
                  ...(hasDay ? { when: first } : {}),
                  project: card.name,
                })
                onChanged()
              }}
            />
          </div>
          {detail.todos.length === 0 ? (
            <Empty>Nothing filed under this project yet.</Empty>
          ) : (
            <ul>
              {[...open, ...done].map(t => (
                <TodoRow key={t.id} todo={t} today={today} onChanged={onChanged} />
              ))}
            </ul>
          )}
        </Section>
      )}

      {tab === 'features' && (
        <FeatureBoard
          root={card.root}
          features={detail.features}
          sessions={detail.sessions}
          todos={detail.todos}
          onChanged={onChanged}
          onCopy={onCopy}
        />
      )}

      {tab === 'sessions' && (
        <>
          {live.length > 0 && (
            <Section icon="zap" title="Open now" count={live.length}>
              <ul>
                {live.map(s => (
                  <SessionRow key={s.id} session={s} onCopy={onCopy} />
                ))}
              </ul>
            </Section>
          )}
          {unfinished.length > 0 && (
            <Section icon="alert" title="Left unfinished" count={unfinished.length}>
              <ul>
                {unfinished.map(s => (
                  <SessionRow key={s.id} session={s} onCopy={onCopy} />
                ))}
              </ul>
            </Section>
          )}
          <Section icon="layers" title="History" count={history.length}>
            {history.length === 0 ? (
              <Empty>No finished sessions in the window.</Empty>
            ) : (
              <ul>
                {history.map(s => (
                  <SessionRow key={s.id} session={s} onCopy={onCopy} />
                ))}
              </ul>
            )}
          </Section>
        </>
      )}

      {tab === 'project' && (
        <>
          <div className="grid grid-cols-3 gap-px border-b border-line bg-line">
            {(
              [
                ['today', spend(card.spend.today)],
                ['7 days', spend(card.spend.week)],
                ['30 days', spend(card.spend.month)],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="bg-bg px-4 py-2.5">
                <p className="label">{label}</p>
                <p className="mono text-[15px] font-semibold">{value}</p>
              </div>
            ))}
          </div>
          {git ? (
            <Section icon="branch" title="Working tree">
              <dl className="mono grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[12px]">
                <dt className="text-dim">checked out</dt>
                <dd className="truncate">{git.branch ?? '—'}</dd>
                <dt className="text-dim">uncommitted</dt>
                <dd className={git.dirty > 0 ? 'text-warn' : ''}>{git.dirty}</dd>
                <dt className="text-dim">unpushed</dt>
                <dd className={git.ahead > 0 ? 'text-info' : ''}>
                  {git.ahead}
                  {git.behind > 0 ? ` · ${git.behind} behind` : ''}
                </dd>
                <dt className="text-dim">commits 7d</dt>
                <dd>{git.commits7d}</dd>
              </dl>
              {git.lastCommit && (
                <p className="mt-2 border-t border-line pt-2 text-[12px] text-fg/75">
                  <span className="mono text-[10.5px] text-dim">
                    {git.lastCommit.hash} · {ago(git.lastCommit.at)}
                  </span>
                  <br />
                  {clip(git.lastCommit.subject, 80)}
                </p>
              )}
            </Section>
          ) : (
            <Section icon="branch" title="Working tree">
              <Empty>Not a git repository.</Empty>
            </Section>
          )}
        </>
      )}
    </aside>
  )
}
