# Live project dashboard

One page that shows where the project stands and updates by itself. Meant to stay open next to the chat (it works at a narrow side-panel width and on a wide screen). Local only, development checkout only (`roadmap/` is not in the installer). It reads files, git and the local ScapeLite status page; it never touches the game.

## Open it

```
npm run dashboard          # starts roadmap/server.js on port 7791
```

Then open <http://localhost:7791/project>. The roadmap page is on the same server (<http://localhost:7791/roadmap>) and the header links to it. The tab you were on is remembered; `#work`, `#health`, `#library` and `#data` in the address open a tab directly. In the Claude desktop app the entry `project-dashboard` in `.claude/launch.json` starts the same server for the browser pane.

The page keeps a server-sent event stream open: when the roadmap, the work feed, git, the CHANGELOG, a document, a log or the test results change, only the part concerned reloads (no flicker; an unchanged answer is never redrawn). The corner shows `Live` (stream connected), `Polling` (stream down, the page polls every 15 s) or `Offline`, and when the last update arrived.

## The five tabs

| Tab | What it shows |
|---|---|
| **Overview** | Done / doing / planned / ideas counts and the share of committed work that is done; progress per area; what is in progress; the next planned items; the newest ideas waiting for you to promote or reject them; recently done; milestone progress. Source: `roadmap/roadmap.json` (the same store as the roadmap page and CLI). |
| **Work** | Running work (the work feed, see below), release state (version, latest release, commits since it, working tree), the CHANGELOG *Unreleased* entries, the last 30 commits, and the changed files in the working tree. |
| **Health** | The last run of the offline test suites (per suite pass or fail, time, the last lines of a failing one) with a *Run all tests* button, and the live ScapeLite status (reachable, uptime, game connection, plugins enabled, which Discord features are configured). |
| **Library** | Every `docs/*.md` and `notes/*.md` rendered, grouped (data and analyses first), with full-text search. Private notes are never listed. |
| **Data** | Charts from your own logs: XP per hour per skill, walking share per skill, prediction accuracy (actual divided by predicted XP and time, 1.00 is perfect), alert repeat rate, and the factor registry coverage with the biggest data gaps and the sheets of `docs/ScapeLite-Factors.xlsx`. Computed from `Logs/Tasks`, `Logs/Alerts` and `data/factors.json`. |

## The work feed: how Claude, agents and you report what is going on

The *Running work* card reads `roadmap/status.json` (git-ignored, local). Write to it with the CLI:

```
npm run status -- set <id> --name "Short name" --task "What it does" --state running --note "last thing that happened"
npm run status -- set <id> --note "now testing"        # update the note, the start time is kept
npm run status -- done <id> --note "result"            # state done
npm run status -- set <id> --state blocked --note "waiting for the user"
npm run status -- list
npm run status -- remove <id>
npm run status -- clear --done                         # drop the finished entries
```

States: `running` (the elapsed time ticks), `waiting`, `blocked`, `done`, `failed`. Use a stable `<id>` per piece of work so the same line is updated instead of a new one added. Do not put secrets in the note: webhook URLs and token-like strings are removed before anything is shown, but do not rely on that.

Agents should register when they start, update the note at each phase, and mark `done` or `failed` at the end. The roadmap stays the place for work that is planned or finished; the feed is for what is running right now.

## Tests from the page

`npm run test:all` (also the *Run all tests* button) runs every offline `test:*` script and `lint:forwards`, three at a time, and stores the result in `roadmap/test-results.json` (git-ignored). Skipped on purpose, because they press things in the live game or need a browser or installer build: `test:cards`, `test:cardsize`, `test:board`, `test:package`, `test:extension`. The button only starts the runner; it needs the same-site header the roadmap page uses for writes.

## What it never shows

Webhook URLs and token-like strings are redacted from every text it serves. It never reads State files, `data/profile.json`, or notes whose name suggests private content (`pc-performance`, `secret`, `webhook`, `credential`, `profile`). The server only listens on 127.0.0.1 and refuses other host names.

## API (for scripts)

`GET /api/project/roadmap | work | health | docs | doc?path= | search?q= | charts | events` and `POST /api/project/run-tests`. See the header of `roadmap/project.js`. Tests: `npm run test:dashboard`.

## Not built (ideas)

Mounting the page in the supervisor's dashboard (`overlay/status-server.js`, port 7777) so it needs no second server; charts per day instead of per skill; reading the Task Log from the browser profile as well as `Logs/Tasks`.
