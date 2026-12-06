import { useState } from 'react'

import { type SessionCard, api } from './api'
import { FEATURE_MEANS, FEATURE_STATES, countStates, groupFeatures, pushedTo } from '../shared/features'
import { ago } from '../shared/time'
import type { Feature, FeatureState, Todo } from '../shared/types'
import { Icon, type IconName } from './icons'
import { type Tone, toneOf } from './status'
import { Empty, IconButton, QuickAdd, Section } from './ui'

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
  idea: 'spark',
  next: 'clock',
  building: 'zap',
  done: 'check',
  broken: 'alert',
  parked: 'pause',
}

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

function FeatureRow({
  feature,
  sessions,
  todos,
  onChanged,
  onCopy,
}: {
  feature: Feature
  sessions: SessionCard[]
  todos: Todo[]
  onChanged: () => void
  onCopy: (text: string, what: string) => void
}) {
  const [isOpen, setOpen] = useState(false)
  const act = async (patch: Record<string, unknown>) => {
    await api.patchFeature(feature.id, patch)
    onChanged()
  }
  const open = todos.filter(t => !t.isDone).length
  const meta = [
    sessions.length > 0 ? `${sessions.length} session${sessions.length === 1 ? '' : 's'}` : '',
    todos.length > 0 ? `${open}/${todos.length} todos` : '',
    ago(feature.updatedAt),
  ].filter(Boolean)

  return (
    <li className="group border-b border-line py-2 last:border-b-0 last:pb-0">
      <div className="flex items-start gap-2">
        <button
          type="button"
          onClick={() => setOpen(v => !v)}
          aria-expanded={isOpen}
          className="min-w-0 flex-1 text-left"
        >
          <span className="block text-[12.5px] font-medium leading-snug">{feature.title}</span>
          {feature.why && (
            <span className={`mt-0.5 block text-[11.5px] leading-snug text-fg/60 ${isOpen ? '' : 'line-clamp-1'}`}>
              {feature.why}
            </span>
          )}
        </button>
        <StateChip value={feature.state} onPick={state => void act({ state })} />
      </div>

      <div className="mt-1 flex items-center gap-2">
        <p className="mono flex-1 truncate text-[10.5px] text-dim">{meta.join('  ·  ')}</p>
        <span className="flex shrink-0 gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          {feature.state !== 'done' && (
            <IconButton
              icon="chevron"
              title={`Push it to ${pushedTo(feature.state)}`}
              className="!size-7"
              onClick={() => void act({ state: pushedTo(feature.state) })}
            />
          )}
          <IconButton icon="trash" title="Remove it" className="!size-7" onClick={() => void act({ remove: true })} />
        </span>
      </div>

      {isOpen && (
        <div className="mt-1.5 flex flex-col gap-2 rounded-base border border-line bg-card px-2.5 py-2">
          {feature.notes && <p className="whitespace-pre-wrap text-[11.5px] leading-snug text-fg/75">{feature.notes}</p>}

          {/* How it was built: the sessions that said they worked on it. */}
          {sessions.length > 0 && (
            <div>
              <p className="label">built in</p>
              <ul className="mt-0.5 flex flex-col gap-0.5">
                {sessions.map(s => (
                  <li key={s.id} className="flex items-center gap-1.5">
                    <span className={`size-[6px] shrink-0 rounded-full ${s.isLive ? 'bg-accent' : 'bg-dim'}`} />
                    <span className="min-w-0 flex-1 truncate text-[11.5px] text-fg/80">{s.name}</span>
                    <button
                      type="button"
                      title="Copy the resume command"
                      onClick={() => onCopy(s.resume, 'Resume command copied')}
                      className="shrink-0 rounded p-0.5 text-dim transition-colors hover:text-fg"
                    >
                      <Icon name="copy" className="!size-[12px]" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {todos.length > 0 && (
            <div>
              <p className="label">todos</p>
              <ul className="mt-0.5 flex flex-col gap-0.5">
                {todos.map(t => (
                  <li key={t.id} className={`truncate text-[11.5px] ${t.isDone ? 'text-dim line-through' : 'text-fg/80'}`}>
                    {t.text}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <QuickAdd
            placeholder={`a todo for "${feature.title.slice(0, 24)}"`}
            onSubmit={async text => {
              await api.addTodo({ text, feature: feature.id })
              onChanged()
            }}
          />
        </div>
      )}
    </li>
  )
}

export function FeatureBoard({
  root,
  features,
  sessions,
  todos,
  onChanged,
  onCopy,
}: {
  root: string
  features: Feature[]
  sessions: SessionCard[]
  todos: Todo[]
  onChanged: () => void
  onCopy: (text: string, what: string) => void
}) {
  const [only, setOnly] = useState<FeatureState | undefined>()
  const counts = countStates(features)
  const groups = groupFeatures(features).filter(g => (only ? g.state === only : g.features.length > 0))

  return (
    <>
      <div className="flex flex-col gap-2.5 border-b border-line px-4 py-3">
        <QuickAdd
          placeholder="what do you want built here"
          hint="lands as an idea · claude moves it as it builds"
          onSubmit={async title => {
            await api.addFeature({ root, title })
            onChanged()
          }}
        />
        {/* The pipeline, as a filter. Zeros stay on screen: an empty `next`
            column is the thing you most want to notice. */}
        <div className="flex flex-wrap gap-1">
          {FEATURE_STATES.map(state => {
            const count = counts[state]
            const isOn = only === state
            return (
              <button
                key={state}
                type="button"
                disabled={count === 0 && !isOn}
                title={FEATURE_MEANS[state]}
                aria-pressed={isOn}
                onClick={() => setOnly(isOn ? undefined : state)}
                className={`mono inline-flex min-h-7 items-center gap-1.5 rounded-md border px-2 text-[11px] transition-colors disabled:opacity-35 ${
                  isOn
                    ? `border-transparent ${toneOf(TONE[state]).chip}`
                    : 'border-line bg-card text-dim enabled:hover:border-line-strong enabled:hover:text-fg'
                }`}
              >
                {state}
                <span className={isOn ? '' : 'text-fg/70'}>{count}</span>
              </button>
            )
          })}
        </div>
      </div>

      {features.length === 0 ? (
        <div className="px-4 py-4">
          <Empty>
            Nothing here yet. Add what you want built — then ask Claude to pick it up, and it will move the feature
            itself as it goes.
          </Empty>
        </div>
      ) : (
        groups.map(group => (
          <Section
            key={group.state}
            icon={ICON[group.state]}
            title={group.state}
            count={FEATURE_MEANS[group.state]}
          >
            {group.features.length === 0 ? (
              <Empty>Nothing {group.state === 'idea' ? 'unformed' : group.state}.</Empty>
            ) : (
              <ul>
                {group.features.map(feature => (
                  <FeatureRow
                    key={feature.id}
                    feature={feature}
                    sessions={sessions.filter(s => feature.sessions.includes(s.id))}
                    todos={todos.filter(t => t.feature === feature.id)}
                    onChanged={onChanged}
                    onCopy={onCopy}
                  />
                ))}
              </ul>
            )}
          </Section>
        ))
      )}
    </>
  )
}
