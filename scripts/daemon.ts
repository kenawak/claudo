#!/usr/bin/env bun
//
// The board, compiled into one file: the bun runtime, React, the bundled page
// and the transcript scanner, all inside it. This is what makes a downloaded
// app self-contained — without it the app is a window looking for a checkout
// and a bun to run it with.
//
//   bun run daemon        → app/src-tauri/binaries/claudod-<triple>
//
// Why this is a script and not `bun build --compile` in a shell line: the page
// is Tailwind, and the Tailwind plugin only reaches a build that is given it.
// bunfig.toml hands it to `Bun.serve`, which is why the page looks right when
// the board runs from the checkout. The CLI builder never sees it, resolves
// `@import "tailwindcss"` as plain CSS, and drops `@tailwind utilities` with a
// warning — shipping a stylesheet with the theme and not one utility in it,
// which on screen is indistinguishable from CSS that failed to load entirely.
//
// Named for the Rust host triple, because that is the name Tauri's
// `externalBin` looks for.

import { rm } from 'node:fs/promises'

import tailwind from 'bun-plugin-tailwind'

const BUN_TARGETS: Record<string, 'bun-darwin-arm64' | 'bun-darwin-x64'> = {
  'aarch64-apple-darwin': 'bun-darwin-arm64',
  'x86_64-apple-darwin': 'bun-darwin-x64',
}

const rustc = Bun.spawnSync(['rustc', '-vV'])
const triple = new TextDecoder().decode(rustc.stdout).match(/^host: (.+)$/m)?.[1]
if (!triple) {
  console.error('could not read the host triple from rustc')
  process.exit(1)
}

const target = BUN_TARGETS[triple]
if (!target) {
  console.error(`don't know which bun target goes with ${triple}`)
  process.exit(1)
}

const outfile = `app/src-tauri/binaries/claudod-${triple}`

// Never write over the file in place: a build run while a daemon is still
// running from that path produced an 86MB binary where a fresh one is 60MB.
// Unlinking first leaves the running process its own inode and this build a
// clean file.
await rm(outfile, { force: true })

const built = await Bun.build({
  entrypoints: ['server/server.ts'],
  plugins: [tailwind],
  compile: { target, outfile },
  minify: true,
  sourcemap: 'none',
})

if (!built.success) {
  for (const log of built.logs) console.error(log)
  process.exit(1)
}

const size = Bun.file(outfile).size
console.log(`${(size / 1024 / 1024).toFixed(0)}M — ${outfile}`)
