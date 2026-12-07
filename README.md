# claudo

A todo list you share with Claude, plus the sessions you left unfinished and what they cost you.

**[claudo.kenawak.dev](https://claudo.kenawak.dev)** · [download the Mac app](https://github.com/kenawak/claudo/releases/latest)

```sh
git clone https://github.com/kenawak/claudo.git
cd claudo && bun install
bun run board            # → http://127.0.0.1:4747
```

Run `/todo` in any Claude Code session to open the pane:

- **Today**: overdue todos (carried over and marked with the day they were from), today's and tomorrow's. `○` marks one done, `→` pushes it a day, `✕` removes it. Type in the field to add one; start with `tmr`, a weekday (`fri`) or `+3` to pick the day.
- **Unfinished**: sessions from the last 14 days that didn't finish (a session or usage limit, a dropped connection, a prompt that never got a reply, a turn you stopped), with cost, tokens, your last prompt, and buttons to copy the resume command, add a "finish this" todo for tomorrow, or dismiss it.
- **Spend**: cost and tokens for today, yesterday, the last 7 and 14 days, and today's sessions by cost. Costs come from Claude Code's own `/cost` ledger in each transcript.

From the prompt: `/todo tmr call the bank`, `/todo review PR 12` (today), `/todo list`.

Claude gets six tools. Three for the list — `todo_add`, `todo_list`, `todo_update`: ask it to "push the rest to
tomorrow" or "what's left from yesterday?", and it offers to save a todo when work gets cut short. Three for the
feature board — `feature_add`, `feature_list`, `feature_update` — which it is told to keep current as it works,
so a feature moves to *building* when it starts and *done* when it has verified it, without being asked.

Todos are kept in the plugin's store, shared by all your sessions. The scanner (`scan/scan.mjs`, needs Node) reads `~/.claude/projects` and caches its results in `~/.claude/claudo/scan-cache.json`.


## The desktop app

```sh
bun run app              # build  → app/src-tauri/target/release/bundle/
bun run app:install      # build, then replace /Applications/claudo.app
```

A 3.4MB Tauri shell around the same board. It is not a second UI: the window
loads `127.0.0.1:4747`, so every feature lands there the moment the daemon has
it. What the app adds is that the daemon is always up — it starts one on launch
unless something already answers on that port, the tray can restart it, and
quitting stops the one it started. A GUI app inherits almost no `PATH`, so it
looks for `bun` in the usual places.

It also has to find this checkout, because that is where the daemon it runs
lives. A build made here knows the path it was built from, but a build someone
downloaded knows nothing, so it looks in order: `CLAUDO_ROOT`, the `root` the
daemon writes into `~/.claude/claudo/daemon.json` every time it starts, the
folders people keep repos in (`~/claudo`, `~/Work/claudo`, `~/src/claudo` and
the like), and last the path this build was made from. Running `bun run board`
once is enough to pin it, wherever the repo lives. With nothing found, the app
says so in its window and gives you the commands.

Install it to `/Applications` before relying on boot-start: the autostart plugin
registers whatever path it is launched from, and a path inside `target/` breaks
the next time that folder is cleaned. `app:install` is that copy — it quits the
running app, replaces the bundle, and relaunches, so the registered path never
moves.

### Signing it

Builds are **ad-hoc signed**: a real signature with no certificate behind it.
Hardened runtime is on and the bundle is sealed, so the app has a stable code
identity and macOS stops re-asking for its permissions on every rebuild — but
the signature vouches for nobody. A build you made opens fine on the Mac that
made it. The same build downloaded from the releases page arrives with a
quarantine flag on it, and Gatekeeper refuses it as damaged until that flag is
cleared:

```sh
xattr -dr com.apple.quarantine /Applications/claudo.app
```

That is what the product page tells people to do, and it is the honest version
of shipping unsigned. The two steps below are how to stop asking it of them.

To get a build that opens on any Mac, `release-app.sh` picks up two things if
they exist. Neither is a file, neither is in this repo, and neither is ever
passed to the script — it reads them from the keychain, so there is no secret to
leak here:

**1. A Developer ID certificate** → opens anywhere, after one warning the first
time. Needs the paid Apple Developer Program; a free account can only issue an
*Apple Development* certificate, which Gatekeeper will not accept off-machine.
In Xcode: *Settings → Accounts →* your Apple ID *→ Manage Certificates → + →
Developer ID Application*. That puts the key straight into your login keychain,
where `security find-identity -v -p codesigning` and the script will find it.

**2. A notary profile** → opens anywhere silently. Apple has to see the build
before it will vouch for it, and the password for that is an app-specific one
from *appleid.apple.com → Sign-In and Security → App-Specific Passwords*, not
your Apple ID password. Store it once, under the name the script looks for:

```sh
xcrun notarytool store-credentials claudo-notary \
  --apple-id "<your Apple ID>" --team-id "<your team ID>" --password "<app-specific>"
```

The team ID is the code in brackets at the end of the certificate name. From
then on the password lives in the keychain and only `notarytool` can read it;
`CLAUDO_NOTARY_PROFILE` renames the profile if you want a different one.

With both in place `bun run app` signs, zips, submits, waits for Apple, staples
the ticket onto the app and the dmg, and prints Gatekeeper's verdict. With only
the certificate it signs and says why it did not notarise. With neither it falls
back to ad-hoc and tells you.

The disk image is built by `hdiutil` rather than by Tauri's own dmg step, which
drives Finder with AppleScript to lay the window out and then cannot unmount the
volume again on a Mac where something is holding it open.

## The board

A local control room for every project you build with Claude: which ones are
live, which are waiting on you, which have gone quiet, and what each is costing.

```sh
bun run board        # http://127.0.0.1:4747
bun run dev          # same, with the page hot-reloading
```

It binds to loopback only and has no login, because it shows you what you can
already read on this machine.

**What it shows.** Projects come from `~/.claude.json` and from the transcripts,
folded to their repo root, so a session run in a subfolder counts toward the same
project. Each one gets a status worked out from the signals rather than typed in
by hand — *live* (a session is working now), *blocked* (a background agent is
waiting, or a session was cut off), *shipping*, *stalled*, *idle* — plus open
todos, sessions and spend for the week, and the state of the working tree. Open
one for its sessions (with the resume and attach commands), its todos, and its
git detail. Folders you merely `cd`'d through, like `~/Work`, are archived by
default; pin or archive anything from its page.

**How it stays current.** `claude agents --json` every 5s for what is running,
`scan/scan.mjs` every 60s for the transcripts, and a watch on the store folder —
so a todo you add in a terminal shows up here a second later, and one you add
here is in the `/todo` pane and in Claude's context on the next session.

### The feature board

Todos are tasks for a day. Features are the other question — what you meant to
build, and whether it is built — so each project has a board of them: **idea**
(wanted, not committed to), **next**, **building**, **done**, **broken** (was
working, is not now) and **parked**. It is the Features tab on a project, with
the pipeline doubling as a filter; a feature opens to show the sessions that
built it, the todos filed under it, and a field to file another.

What makes it worth keeping is that you are not the only one writing to it.
Each session is handed the project's in-flight features in its system prompt,
with the instruction to move them as it goes — so *building* means a session
said it was building that, and every update records which session it was. That
is the "how was this built" answer the board exists to give. Claude also files
what you ask for as an idea rather than letting it live only in a transcript,
and a feature described twice is matched to the one already there instead of
added again.

Columns are deliberately not draggable and the states are deliberately not
configurable: six states that mean something beat a board you have to maintain.

### How far a session got

Every session row carries a bar, and the words beside it say what the bar is
standing on — because a transcript records what a session *did*, not what it set
out to do, so there is no one honest number:

| it reads | when | what it means |
| --- | --- | --- |
| `ended clean` | it finished on its own terms | the only reading that fills the bar |
| `ended clean · 3 left open` | same, with follow-ups filed | those are the next session's work, not a hole in this one |
| `2 of 3 closed` | unfinished, but it put things on the board | distance to done, measured in outcomes |
| `working now` | open right now, nothing filed yet | the bar moves instead of claiming a figure |
| `~40% of a typical session here` | cut off with nothing on the board | its edits and commands against the median *finished* session in this project — how much it did, not how close it came |
| `cut off` | that too is unavailable | hatched, because nothing can be read |

Nothing but a clean end ever fills the bar, whatever the numbers say. The
hover text spells out the basis in full, including the caveat on the effort
reading: a session can do a great deal and achieve nothing.

### Layout

| path | what it is |
| --- | --- |
| `shared/` | types, day maths, formatting, session, todo and feature logic, which folder a session counts toward, and the store — the one copy, imported by all three sides |
| `hooks/` | the plugin: the `/todo` pane, the six tools, the session hooks |
| `server/` | the daemon: sources (live, scan, git), the snapshot builder, the HTTP + SSE routes |
| `web/` | the page: React and Tailwind, served and transpiled by Bun with no build step |
| `scan/scan.mjs` | the transcript reader, cached by file size and mtime |
| `design-system/claudo-board/` | the generated design system the page is built from: `MASTER.md`, `tokens.css`, `tokens.json` |
| `app/` | the desktop app: a Tauri shell that keeps the daemon up, shows the board, and comes back after a reboot |
| `site/` | the product page: two static files, no build, open `site/index.html` or serve the folder |

The rule that keeps this from sprawling: **nothing is defined twice.** The plugin
does not own logic the daemon needs, and the page does not restate a type the
server already has. `shared/` is handed a filesystem (`$.fs` in the plugin,
Bun's in the daemon), so both write the store identically.

### Design

The page follows `design-system/claudo-board/MASTER.md` for structure and type;
its palette was then re-chosen with the `impeccable` skill and is the authority
now — "Instrument", written in OKLCH in `web/theme.css` and mirrored in
`site/styles.css`. A blue-cast near-black, one
green that only ever means *running*, IBM Plex Sans with JetBrains Mono for every
number and state, dense 8–32px spacing, and an app-shell layout — sidebar,
filterable table, detail panel. Light mode is deliberately not offered; the
source rates it not-recommended for this style, and one designed theme beats two
half-designed ones. Rows are arrow-key navigable, `/` focuses search, `r`
rescans, `Esc` closes the panel.

State lives in `~/.claude/claudo/`: `todos.json`, `board.json` (what you decided
about each project), `features.json`, and the scanner's cache. All of it is
readable JSON. Nothing derived is ever written there.
