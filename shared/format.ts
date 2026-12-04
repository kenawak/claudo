import type { Tokens } from './types'

export function fmtTokens(n: number) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`
  return String(n)
}

export const totalTokens = (t: Tokens) => t.input + t.output + t.cacheRead + t.cacheWrite

export const fmtCost = (usd: number | undefined) =>
  usd === undefined ? 'cost n/a' : usd >= 100 ? `$${usd.toFixed(0)}` : `$${usd.toFixed(2)}`

/** Money in a dense table: short, aligned, never noisy. */
export const money = (usd: number | undefined) =>
  usd === undefined ? '—' : usd === 0 ? '—' : usd < 0.01 ? '<1¢' : usd >= 100 ? `$${Math.round(usd)}` : `$${usd.toFixed(2)}`

/** Spend where zero is a real answer, not noise. */
export const spend = (usd: number | undefined) => (usd === 0 ? '$0' : money(usd))

export const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`

export const shortPath = (path: string) => path.replace(/^\/Users\/[^/]+/, '~')
