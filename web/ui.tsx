import { type ReactNode, useEffect, useState } from 'react'

import { Icon, type IconName } from './icons'
import { type Tone, toneOf } from './status'

export function Chip({
  tone = 'dim',
  icon,
  live,
  children,
}: {
  tone?: Tone
  icon?: IconName
  live?: boolean
  children: ReactNode
}) {
  return (
    <span
      className={`mono inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-[3px] text-[11px] font-medium ${toneOf(tone).chip}`}
    >
      {live ? <span className="dot-live" /> : icon ? <Icon name={icon} className="!size-[12px]" /> : null}
      {children}
    </span>
  )
}

/** 36px tall by default, 44px on touch, so it is tappable without being fat. */
export function Button({
  variant = 'quiet',
  icon,
  children,
  className = '',
  ...rest
}: { variant?: 'accent' | 'quiet' | 'ghost'; icon?: IconName } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const styles = {
    accent: 'bg-accent text-on-accent hover:brightness-110',
    quiet: 'bg-muted text-fg hover:bg-elevated border border-line',
    ghost: 'text-dim hover:text-fg hover:bg-muted',
  }[variant]
  return (
    <button
      type="button"
      className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-base px-3 text-[13px] font-medium transition-colors duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-40 max-[640px]:min-h-11 ${styles} ${className}`}
      {...rest}
    >
      {icon && <Icon name={icon} />}
      {children}
    </button>
  )
}

export function IconButton({
  icon,
  title,
  active,
  className = '',
  ...rest
}: { icon: IconName; title: string; active?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={`grid size-9 place-items-center rounded-base border transition-colors duration-150 max-[640px]:size-11 ${
        active
          ? 'border-accent/40 bg-accent/12 text-accent'
          : 'border-line bg-muted text-dim hover:text-fg hover:border-line-strong'
      } ${className}`}
      {...rest}
    >
      <Icon name={icon} />
    </button>
  )
}

export function Kpi({
  label,
  value,
  sub,
  tone = 'dim',
}: {
  label: string
  value: ReactNode
  sub?: ReactNode
  tone?: Tone
}) {
  return (
    <div className="panel flex min-w-0 flex-col gap-0.5 px-4 py-3">
      <span className="label">{label}</span>
      <span className={`mono text-[22px] font-semibold leading-tight ${toneOf(tone).text}`}>{value}</span>
      {sub && <span className="mono truncate text-[11px] text-dim">{sub}</span>}
    </div>
  )
}

export function Section({
  icon,
  title,
  count,
  children,
}: {
  icon: IconName
  title: string
  count?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="border-b border-line last:border-b-0">
      <header className="flex items-center gap-2 px-4 pb-2 pt-4">
        <Icon name={icon} className="!size-[14px] text-dim" />
        <h2 className="text-[12px] font-semibold tracking-tight">{title}</h2>
        {count !== undefined && <span className="mono ml-auto text-[11px] text-dim">{count}</span>}
      </header>
      <div className="px-4 pb-4">{children}</div>
    </section>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-base border border-dashed border-line px-3 py-6 text-center text-[12.5px] text-dim">{children}</p>
}

export function QuickAdd({
  label = 'add',
  placeholder,
  hint,
  onSubmit,
}: {
  label?: string
  placeholder: string
  hint?: string
  onSubmit: (value: string) => void | Promise<void>
}) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const id = `add-${placeholder.replace(/\W+/g, '-')}`
  const send = async () => {
    const text = value.trim()
    if (!text || busy) return
    setBusy(true)
    try {
      await onSubmit(text)
      setValue('')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          value={value}
          onChange={e => setValue(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') void send()
          }}
          placeholder={placeholder}
          className="min-h-9 min-w-0 flex-1 rounded-base border border-line bg-bg px-3 text-[13px] outline-none transition-colors focus:border-line-strong max-[640px]:min-h-11"
        />
        <Button variant="accent" onClick={() => void send()} disabled={busy || !value.trim()}>
          add
        </Button>
      </div>
      {hint && <p className="mono text-[10px] text-dim">{hint}</p>}
    </div>
  )
}

/**
 * A progress bar that will not pretend. An absent `done` means there is
 * nothing to measure, and it says so — moving while a session runs, hatched
 * when nothing can be read — rather than sitting at some invented fraction.
 */
export function Bar({
  done,
  tone = 'dim',
  moving,
  label,
  title,
}: {
  done?: number
  tone?: Tone
  moving?: boolean
  label: string
  title?: string
}) {
  const paint = toneOf(tone)
  return (
    <div className="flex items-center gap-2" title={title}>
      <div
        className="h-[3px] min-w-[44px] flex-1 overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={title ?? label}
      >
        {done === undefined ? (
          <div className={`h-full w-full ${paint.text} ${moving ? 'bar-run' : 'bar-hatch'}`} />
        ) : (
          <div
            className={`h-full rounded-full transition-[width] duration-500 ${paint.dot}`}
            style={{ width: `${Math.max(done * 100, 2)}%` }}
          />
        )}
      </div>
      <span className="mono shrink-0 text-[10px] text-dim">{label}</span>
    </div>
  )
}

export function Toast({ message }: { message?: string }) {
  if (!message) return null
  return (
    <div
      role="status"
      className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-base border border-line-strong bg-elevated px-4 py-2.5 text-[13px] shadow-2xl"
    >
      <span className="inline-flex items-center gap-2">
        <Icon name="check" className="text-accent" />
        {message}
      </span>
    </div>
  )
}

/**
 * A per-viewer setting — a folded column, a hidden sidebar — that survives a
 * reload. Storage can be off or throw (a private window), and then the setting
 * simply is not remembered; nothing that matters is kept here.
 */
export function useStored<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key)
      return saved === null ? initial : (JSON.parse(saved) as T)
    } catch {
      return initial
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      // Not remembered, and that is all.
    }
  }, [key, value])
  return [value, setValue] as const
}
