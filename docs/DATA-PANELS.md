# Data panels: XP Ledger, Model Check, Walking Advisor

Three display-only panels built from the December 2026 data analysis (`docs/DATA-ANALYSIS-2026-12.md`). They only read the Task Log (`window.__ccTaskLog.log()`, the last 2000 tasks of this browser profile) and, for the walking panel, the game bridge (`snapshot()` and `dist()`). They open from the ScapeLite menu and each has a switch in Settings, Trackers. None of them presses anything or writes anything; the arithmetic lives in pure core files that run in the page and in Node.

| Panel | Plugin id / namespace | Core | Setting |
|---|---|---|---|
| XP Ledger | `xp-ledger` / `__ccXpLedger` | `overlay/xp-ledger-core.js` | `xpLedgerEnabled` |
| Model Check | `model-check` / `__ccModelCheckUI` | `overlay/model-check-core.js` | `modelCheckEnabled` |
| Walking Advisor | `walk-advisor` / `__ccWalkAdvisor` | `overlay/walk-advisor-core.js` | `walkAdvisorEnabled` |

Tests: `npm run test:datapanels` (cores on hand-made rows, the crystal constants against `data/raw`, the three plugins in a stub page, registration, display-only guards). `npm run report:datapanels` prints the same numbers from the Task Log files on disk (hops are then estimated from the walking seconds).

## XP Ledger

The Task Log adds everything that happens while a task runs to that task. A plain average over it is 2 to 3 times too high (measured: 2.1x over the whole log, 2.6x over the last 14 days). The ledger splits each row into

* **task XP**: the task's own skill (a slay task: the combat skills) and small by-products (Vigor from walking, up to 25% of the own XP);
* **by hand**: other-skill XP above 25% of the own XP, any other-skill XP on a row the logger flagged `manual`, and own-skill XP far above the prediction (a lamp or scroll used during the task; only when the prediction belongs to this task: schema 3, or within 6x of the real time);
* **Alms** and **Luck** XP, always apart.

The hours are clean time: a task with more than 30 minutes nobody can explain (page hidden, game paused) is left out of the hours and the XP and counted on its own line. The panel shows real XP per hour against the plain average, per skill (bars) and per day (last 21), for the last 7, 14, 30 days or all rows. Per skill the figures match the December analysis (Farm 47k, Fish 34k, Bard 27k, Slay 80k XP/h over the whole log).

Limit: only the 2000 newest rows are in the page; the disk files hold the rest.

## Model Check

For each area it sets measured against predicted with the number of rows, the median ratio and spread, and a verdict: trust it (bias under 3%, 30 or more rows), use a margin (under 10%, or too few rows), do not trust it, not enough data. Areas: skilling time, Vigor time (with the flat extra seconds per action), skilling XP, slay time (predicted before 1 December), slay time since 1 December (flags a correction that would be applied twice), slay XP, slay XP per hour, walking, drops, roll odds. A second card lists the quality problems of the rows themselves (stale predictions, `done = qty - 1`, stalls, banking always 0, partial rows). The roll odds come from the Task Option Log (chi-square of offered skills against the model share); the page does not hold that log, so it shows the result of the last analysis and says so (`npm run report:datapanels` computes it from disk).

Limits: walking and drops have no data to compare (no walking prediction in older rows, no notable-drop log outside the Fortress); schema 3 rows carry `pred.walk`, so the walking card fills in as they accumulate.

## Walking Advisor

* **Measured walking**: the `moving` seconds of the clean tasks of the last 14 days, per skill.
* **Hops**: one hop from each logged task's node to the next (a gap over 10 minutes is a new session). The steps are the game's own path distance (`pred.steps` of schema 3 rows, else `bridge.dist(a, b)`; without either they are estimated from the walking seconds, which cannot see a hop that was teleported). A histogram of hop lengths, and for each crystal tier (limits 15000, 12000, 10000 steps, `TELEPORT_TIER_THRESHOLDS`) the hops it teleports, the walking minutes an hour it replaces, the charges an hour (one per hop) and crystals an hour (5 charges each, `items.json`). What you hold now changes what a Perfect crystal adds; a runway in hours is shown.
* **Supply of Perfect crystals** (game data): Ancient Lich 1 in 400 kills (Slay 99; the only renewable source; the Dire and Savage Lich drop Faulty and Stable only), the Alms Path (10 at Alms 60, 20 at Alms 80, one time), seven quests (25 in all, one time). The Lich kill rate is measured from your own Lich tasks (the best measured tier when no Ancient Lich is logged yet, and the panel says so).
* **Verdict**: an hour of Ancient Lich earns a number of charges; the hops over 10,000 steps use some charges an hour; the ratio says how many hours of play one hour of farming covers and how many minutes of walking that removes.
* **Cheaper moves**: the free and paid lever plans of Locations and Free Pips (`__ccDiaryCredits.model.loc`), turned into minutes an hour with the measured task rate.

Limits: the saving assumes every hop over the limit is teleported at one charge; a crystal's remaining charges are assumed full; crystals used per day come from the change in bag and bank per task. A home or bind spot is not a game feature this panel can use, so the hop lengths are the lever.
