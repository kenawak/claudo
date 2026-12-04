import { useEffect, useRef } from 'react'

import type { ProjectCard } from './api'
import { ago } from '../shared/time'
import { clip, money, shortPath } from '../shared/format'
import { dayLabel } from '../shared/time'
import { Chip } from './ui'
import { statusOf } from './status'

/**
 * The board is a table, not a wall of cards: thirty projects have to be
 * scannable down a column. Rows are focusable and arrow-key navigable, and the
 * whole thing scrolls sideways rather than reflowing on a narrow window.
 */
export function ProjectTable({
  projects,
  today,
  selected,
  onSelect,
}: {
  projects: ProjectCard[]
  today: string
  selected?: string
  onSelect: (slug: string) => void
}) {
  const body = useRef<HTMLTableSectionElement>(null)

  // Up and down move between rows; the browser handles Tab in and out.
  const onKeyDown = (event: React.KeyboardEvent<HTMLTableRowElement>, index: number) => {
    const rows = body.current?.querySelectorAll<HTMLTableRowElement>('tr[data-row]')
    if (!rows) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = index + (event.key === 'ArrowDown' ? 1 : -1)
      rows[Math.max(0, Math.min(rows.length - 1, next))]?.focus()
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onSelect(projects[index]?.slug ?? '')
    }
  }

  useEffect(() => {
    if (!selected) return
    body.current?.querySelector<HTMLTableRowElement>(`tr[data-slug="${CSS.escape(selected)}"]`)?.focus()
  }, [selected])

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left md:min-w-[720px]">
        <thead className="sticky top-0 z-10 bg-bg">
          <tr className="border-b border-line">
            {[
              ['status', 'w-[116px]'],
              ['project', 'min-w-[200px]'],
              ["what's happening", 'min-w-[220px] max-lg:hidden'],
              ['todos', 'w-[74px] text-right'],
              ['7d', 'w-[52px] text-right max-md:hidden'],
              ['week', 'w-[78px] text-right'],
              ['branch', 'w-[150px] max-xl:hidden'],
              ['last', 'w-[64px] text-right'],
            ].map(([label, cls]) => (
              <th key={label} scope="col" className={`label px-3 pb-2 pt-3 font-medium ${cls}`}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody ref={body}>
          {projects.map((p, i) => {
            const status = statusOf(p.status)
            const isOpen = p.slug === selected
            const next = p.todos.next
            return (
              <tr
                key={p.root}
                data-row
                data-slug={p.slug}
                tabIndex={0}
                role="button"
                aria-label={`Open ${p.name}, ${status.label}`}
                aria-current={isOpen ? 'true' : undefined}
                onClick={() => onSelect(p.slug)}
                onKeyDown={e => onKeyDown(e, i)}
                style={{ '--i': Math.min(i, 24) } as React.CSSProperties}
                className={`row-in cursor-pointer md:h-[52px] border-b border-line transition-colors duration-150 hover:bg-card focus-visible:bg-card ${
                  isOpen ? 'bg-card' : ''
                }`}
              >
                <td className="px-3">
                  <Chip tone={status.tone} live={p.status === 'live'} icon={p.status === 'live' ? undefined : status.icon}>
                    {status.label}
                  </Chip>
                </td>
                <td className="px-3 max-w-[240px] max-lg:w-full max-lg:max-w-0 max-lg:py-2">
                  <div className="flex items-center gap-1.5">
                    {p.pinned && <span className="size-1.5 shrink-0 rounded-full bg-accent" title="pinned" />}
                    <span className="truncate text-[13.5px] font-semibold tracking-tight">{p.name}</span>
                  </div>
                  <span className="mono block truncate text-[10.5px] text-dim">{shortPath(p.root)}</span>
                  <span className="mt-0.5 block truncate text-[12px] text-fg/70 lg:hidden">{p.why}</span>
                </td>
                <td className="max-w-[340px] px-3 max-lg:hidden">
                  <span className="block truncate text-[12.5px] text-fg/80">{p.why}</span>
                  {next && (
                    <span className="mono block truncate text-[10.5px] text-dim">
                      next: {clip(next.text, 46)}{' '}
                      <span className={next.due < today ? 'text-danger' : ''}>· {dayLabel(next.due, today)}</span>
                    </span>
                  )}
                </td>
                <td className="mono px-3 text-right text-[12.5px]">
                  {p.todos.open === 0 ? <span className="text-dim">—</span> : p.todos.open}
                  {p.todos.overdue > 0 && <span className="text-danger"> !{p.todos.overdue}</span>}
                </td>
                <td className="mono px-3 text-right text-[12.5px] text-dim max-md:hidden">{p.sessions7d || '—'}</td>
                <td className="mono px-3 text-right text-[12.5px]">{money(p.spend.week)}</td>
                <td className="mono px-3 text-[12px] text-dim max-xl:hidden">
                  <span
                    className="block truncate"
                    title={
                      p.sessionBranch && p.git?.branch && p.sessionBranch !== p.git.branch
                        ? `the working session is on ${p.sessionBranch}; the repo is checked out at ${p.git.branch}`
                        : undefined
                    }
                  >
                    {/* The branch that matters is the one the session is on. */}
                    <span className={p.sessionBranch ? 'text-fg/80' : ''}>{p.sessionBranch ?? p.git?.branch ?? '—'}</span>
                    {p.git && p.git.dirty > 0 && <span className="text-warn"> ●{p.git.dirty}</span>}
                    {p.git && p.git.ahead > 0 && <span className="text-info"> ↑{p.git.ahead}</span>}
                  </span>
                </td>
                <td className="mono px-3 text-right text-[11.5px] text-dim">{ago(p.lastActive)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
