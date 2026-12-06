// Which folder a session counts toward. The board folds every session to its
// repo root, so work done in a subfolder lands on the same project — and a
// feature Claude files from `src/` has to key to the same root the board
// groups by, or it would simply vanish from the page.
//
// The walk is here because only the test differs between the two runtimes:
// the daemon has a synchronous filesystem, the plugin an asynchronous one.

/** The marker that makes a folder a project rather than just a folder. */
export const ROOT_MARKER = '.git'

/**
 * Ancestors to test, nearest first. The walk stops at HOME, which is itself
 * never a project — and for a path outside HOME it stops at `/` instead,
 * because comparing its depth against HOME's says nothing useful. (Comparing
 * lengths is what the daemon used to do, which left a repo under `/opt` or
 * `/Volumes` unable to find its own root.)
 */
export function rootCandidates(path: string, home: string): string[] {
  const floor = home !== '' && (path === home || path.startsWith(`${home}/`)) ? home : '/'
  const out: string[] = []
  let dir = path
  while (dir !== floor && dir !== '/' && dir.includes('/')) {
    out.push(dir)
    dir = dir.slice(0, dir.lastIndexOf('/')) || '/'
  }
  return out
}
