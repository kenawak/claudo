// The scanner's shape, for the two TypeScript callers that import it rather
// than run it: the board, and the daemon re-running itself to do a scan.

import type { SessionSummary } from '../shared/types'

export type ScanResult = {
  generatedAt: string
  tzOffsetMin: number
  days: number
  sessions: SessionSummary[]
}

/** Every session from the last `days` days, newest first. */
export function scan(opts?: { days?: number; exclude?: string }): Promise<ScanResult>

/** Run as a command: read the flags, print the JSON, set the exit code. */
export function cli(args: string[]): Promise<void>
