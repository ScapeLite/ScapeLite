# Data analysis, December 2026

Everything ScapeLite has logged on this PC, analysed in one pass on 2026-12-02. Research only: no model weight, constant or code was changed. Every number below was computed from a copy of the logs (`Logs/` and `overlay/State/`); the live game and the live state were not touched.

Companion documents: `docs/ROLL-MODEL-CALIBRATION.md` (the October calibration, which this one re-tests with about six times the data), `docs/OPTION-LOG.md`, `docs/ROUTE-ADVISOR-MODEL.md`, `docs/FEATURE-GAPS.md`.

## 0. Short answer

**What the data says**

1. **The skilling model is exact.** Time and XP of a skilling task match the prediction to within a fraction of a percent once the logger's own off-by-one is removed (section 3.1). Nothing about skilling XP, crafting XP or quantity needs a weight change.
2. **One skill is not exact: Vigor.** Every Vigor action takes about 0.82 s longer than the model says (+16% on a whole task), a flat extra per action, not a percentage (3.2).
3. **Slay is a fixed 1.3x time, 1.5x XP, 1.14x XP per hour above the game's own numbers**, stable for six weeks. The 1 December Extender and Reducer change now puts the same effect into the model a second time, so slay ETAs in the queue are probably about 1.3x too long right now (3.3, recommendation R1).
4. **The skill-lever base looks like 1.21, not 1.25** (95% interval 1.195 to 1.23 on 2,329 offered skilling options, same answer in both halves of the log). The effect is small (3.5).
5. **The task log is badly broken in one place.** In 45% of back-to-back tasks the stored prediction is the last item of the previous task, so every "actual over predicted" summary in the Task Log is wrong unless those rows are filtered (2, Q1).
6. **The user plays a steady 14.8 task-hours a day but loses 39% of the wall clock to long gaps** (28 gaps over one hour, median 13 h, 403 h in total; about half of them with ScapeLite still running). That is the biggest unaddressed loss in the data (3.8).

**Recommended changes** are in section 4 (R1 to R8). **Missing features**, ranked, are in section 5 (F1 to F9) and are in the roadmap as ideas.

## 1. Data inventory

| Source | What | Rows | Range | Size | Notes |
|---|---|---:|---|---:|---|
| `Logs/Tasks/Skilling_Tasks_*.jsonl` | every skilling task, v2 record (time split, XP per skill, prediction, item deltas) | 1,489 | 2026-10-20 to 2026-12-02 (42 active days) | about 1.4 MB with the slay files | 621 task-hours in total |
| `Logs/Tasks/Slayer_Tasks_*.jsonl` | every slay task, same record | 235 (163 completed) | same | | |
| `overlay/State/option-log.json` | the 3 options the game offered in each queue slot, with the skill table and levers at that moment | 1,246 sets (2,329 skilling and 1,409 slay options) | 2026-10-29 to 2026-12-02 | 1.55 MB | cap 2,500 sets; about 37 new sets a day, so it starts dropping the oldest in about 5 weeks |
| `Logs/Perf/*.jsonl` | ScapeLite's share of the page's CPU | 5,362 samples | 2026-11-24 to 2026-12-02 | 2.7 MB | only 9 days |
| `Logs/Alerts/*.jsonl` | what the alert bell raised | 462 (366 Rare, 96 Pets) | 2026-11-01 to 2026-12-02 | | 259 distinct alerts |
| `Logs/Fortress/*.jsonl` | Fortress runs | 44 | 2026-10-23 to 2026-11-08 | | nothing since 8 November |
| `Logs/Drops/Fortress_Drops_*.jsonl` | Fortress drops | 172 (120 mine) | same | | |
| `Logs/Drops/Drops_*` | notable drops outside the Fortress | **0** | | | never written (see Q7) |
| `Logs/Errors`, `System`, `Watcher`, `Discord` | operational logs | | | | Errors: only Discord `ENOTFOUND` (offline) and 3 "profiler returned no profile" |
| `overlay/State/plugin-settings.json`, `digest-state.json`, `chat-relay-seen.json`, `clan-hiscores-state.json`, `team-sync-state.json` | settings and relay bookkeeping | | | | not analysed beyond size; no player data of use here |

Not on disk and so not analysed: the in-page stores (Drop Luck, Diary and Credits snapshots), which live in the browser profile. Reading them needs a live read through the debugging port, which was out of scope.

## 2. Data quality (read this before trusting any ScapeLite summary)

| # | Problem | Size | Effect | Fix |
|---|---|---|---|---|
| Q1 | **The stored prediction is the previous task's last item.** `task-log.js` reads `project().head` on the first tick after the task key changes, but the projection still describes the old task. `pred.dash` is 5 to 12 s instead of minutes, `pred.xp` is one item of XP. | 634 of 1,413 back-to-back rows (45%); 531 of those 634 match "one item of the previous task" within 0.6x to 1.6x, median 0.99x | `summary()` (`actualOverDash`, `actualOverAdv`) and anything else reading `pred` is skewed. A naive median of actual/predicted time says 1.17 and an average says 68. The correct value is 1.00 | Take the prediction one or two ticks later, or accept it only when the head's name and quantity match the new task (patch sketch R7) |
| Q2 | `done` at completion is `qty - 1` | 575 of 626 clean rows | XP ratio reads 0.993 instead of 1.000, time ratio 1.00 instead of 0.99 | Log `done = qty` when the game reports the task complete, or store `qty` and treat `done >= qty - 1` as complete |
| Q3 | `secs.banking` is always 0 | all 1,724 rows | banking time is invisible; it is counted inside `moving` or not at all | Measure it or drop the field |
| Q4 | **XP, item and gold deltas are not task-scoped.** Anything you do by hand while a task runs (brewing, smelting, donating items to the Alms) is added to that task. | about 5% of skilling tasks have other-skill XP above 25% of the main XP; those rows carry a median ratio far above 1 and a worst case of 100x | A plain average of side XP per hour says 71% of all XP is "side XP" and plunder pays 193k XP/h. On the 1,296 clean tasks the real figure is a third of that. `gain`, `use` and `gp` have the same problem, so drop rates and gold per hour cannot be read from them (barter shows -1.27 million gold/h) | Flag a row `manual: true` when XP appears in a skill the task cannot pay, and exclude it from every statistic; or log only the task's own outputs |
| Q5 | A stalled task keeps counting | 18 rows with more than 30 min unexplained seconds, 38 h in total (median unexplained 5,249 s) | inflates `secs.total` and "XP per hour" for those rows | Stop the clock when the page is hidden or the game is paused; or log `stall` seconds apart |
| Q6 | Rows that cannot be used for prediction checks | 177 partial (10%, logger started mid-task), 195 not completed (11%, 149 closed with the app), 3 duplicates, 3 negative gaps | the usable set for prediction checks is 683 of 1,489 skilling rows (after Q1) and 61 to 74 of 235 slay rows | Normal for a passive logger. Document it |
| Q7 | **Notable drops outside the Fortress are never logged**, and the Fortress run summary says `drops: 0, rewards: 0` although 172 drop rows exist | 0 rows in `Drops_*`; 44 of 44 runs | no drop-rate analysis is possible; Drop Luck cannot be validated against disk | Wire the plain drop log to the same drop events as the Fortress one, and fill the run summary from them |
| Q8 | Predictions that would make the checks possible are not stored | | no walking prediction (so the 60 s overhead cannot be re-tested), no per-skill predicted XP vector (so side-XP prediction cannot be tested), no Extender multiplier (so slay rows before and after 1 December are not comparable), no lever history | add `pred.walk`, `pred.sk`, `pred.ext` and a lever snapshot (R7) |
| Q9 | The option log stores `sp` (the skill table) with the levers applied at display time, and each option's own lever, but not every skill's lever | | the lever-base fit assumes the latest levers held for the whole period | store the 15 skill levers once per set |

## 3. Findings

### 3.1 Skilling XP: exact

Clean sample: 632 non-lucky completed tasks with a usable prediction (Q1 filtered out by requiring the prediction to be within 6x of the real time).

* Main-skill XP over predicted XP: **median 0.993**, 5th to 95th percentile 0.985 to 0.998. Per skill the medians are 0.991 to 0.994 (Vigor 0.996). No month, skill or XP-size band differs (XP per item from 5 to 300 all give 0.992 to 0.993).
* The 0.7% is Q2. Scaling the prediction by `done / qty` gives **1.0000** (10th percentile 0.9995, 90th 1.0026) on 626 tasks. So the XP formula, the XP bonus (30% to 43% in the log), the per-item rounding and the quantity are exactly right.
* Lucky tasks: ratio 0.993 against the prediction that already includes the doubling (n = 51).

### 3.2 Skilling time: exact, except Vigor

683 clean tasks, acting seconds over predicted seconds:

* Whole sample: median **1.002**, middle half 0.999 to 1.036, 90th percentile 1.141 (the tail is Vigor and the gatherers).
* 14 skills, median 1.000 to 1.020. Processing skills (Brew, Craft, Imbue, Smith, Cook, Barter, Discover) have a middle half of 0.999 to 1.002, essentially exact. Gatherers (Fish, Mine, Plunder, Farm, Forage) are exact on the median but spread 0.95 to 1.06 at the 10th and 90th percentile: random variation per task, not a bias.
* **Vigor: median 1.158, middle half 1.129 to 1.183 (n = 95).** The extra is a constant per action, not a fraction: actual minus predicted seconds per item is 0.71 (Burpees), 0.74 (Pullups), 0.75 (Squats, Jumping jacks), 0.83 (Sit-ups, Box jumps), 0.84 (Lunges), 0.85 (Pushups), median 0.82 s. The ratio falls as the action gets longer (1.21 at 3.3 s per item, 1.15 at 5 s, 1.07 at 7.9 s). Every other skill has an additive residual of 0.00 to 0.09 s per item. Confidence: high (tight, consistent across eight activities and two months).
* Whole-task time including walking: total seconds are 1.50x the predicted acting time; walking is 26.7% of total and everything else is zero in 99% of rows, so non-acting time in the log is the walk. The 60 s per-task overhead in the Route Advisor (`TASK_OVERHEAD_S`) is therefore inside the walk figure and cannot be re-tested without a stored walk prediction (Q8).

### 3.3 Slay: a fixed correction, and a new risk

61 clean, non-lucky slay tasks (completed, not partial, prediction over 100 s, all kills done), against the numbers the game and the bridge gave **before** 1 December:

| | 10th | 25th | median | 75th | 90th |
|---|---:|---:|---:|---:|---:|
| Time (acting s / predicted) | 1.01 | 1.25 | **1.31** | 1.39 | 1.42 |
| Combat XP / predicted | 1.10 | 1.41 | **1.49** | 1.59 | 1.73 |
| XP per hour / predicted | 1.08 | 1.10 | **1.14** | 1.18 | 1.21 |

* Stable over the six weeks: monthly medians 1.34 (October) and 1.31 (November) for time, 1.46 and 1.52 for XP. Feeble 1.36, Savage 1.32. Lucky slay tasks pay 1.85x.
* 8 early tasks (21 October to 4 November, mostly Dire mobs) sit at about 1.0 on time and 1.07 on XP, so one loadout or period did not carry the effect. Not enough to say why.
* The old text says "XP an hour is not changed". The data says XP per hour is 14% higher than predicted (middle half 10% to 18%). The queue applies time and XP corrections separately (so its totals are right) but the Route Advisor and the Lever Advisor use no correction at all, so slay is under-valued by about 14% per hour in every comparison with skilling.
* **Double count risk.** `29f0ba9` (1 December) makes the bridge's slay time and XP include The Extender and The Reducer. The Task Log learns its correction (median of the newest 15 clean tasks) from rows predicted without them, and `ui-queue.js` multiplies the new, already-adjusted numbers by that correction. Until about 8 new clean slay tasks have been logged (two to four days), a slay ETA in the queue is the Extender-adjusted time times about 1.31. The three slay rows logged since 1 December are all partial, so none has been learned from yet; the newest unfiltered row already reads 0.87.

### 3.4 What the game offers (the Task Option Log)

1,246 sets, 2,329 skilling and 1,409 slay options. This is the cleanest test of the roll because it records what was offered, not what was picked.

| Test | Result |
|---|---|
| Which activity inside a skill | chi-square 167.7 on 144 df, **p = 0.086**: the model is right |
| Which mob for a slay master | chi-square 69.7 on 73 df, **p = 0.59**: right |
| Lucky chance, skilling | 94 observed, 96.8 expected (z -0.29): the lucky formula is right |
| Lucky chance, slay | 43 observed, at most 42.3 expected from the 3% cap (z +0.11): the cap is the real chance |
| Same skill twice in a row | 95 observed, 84.7 expected (z 1.17): independent |
| **Which skill** | chi-square 30.8 on 14 df, **p = 0.006**. Over: Bard +28% (136 against 106, z +2.9), Invoke +22% (z +2.3), Forage +20% (z +2.1). Under: Smith -16% (z -2.3), Mine -12% (z -1.9) |

The skill-mix misses have one shape. The player's levers are Vigor +4, Smith, Mine, Cook and Fish +2, and every other skill -2. Skills at +2 are offered 0.92 times as often as the model says (794 against 861), skills at -2 are offered 1.08 times as often (1,187 against 1,096), Vigor +4 is 0.94. Two levers four steps apart differ by 0.85 instead of 1, which is a per-step base of about 1.20. A maximum-likelihood fit of the base on the 2,329 draws gives **1.21 (95% interval 1.195 to 1.23)**, and the two halves of the log agree (first half 1.22, second half 1.205). The earlier calibration had 1.17 (1.08 to 1.26) on 200 tasks; the two results overlap and the new one is far tighter.

Confidence: medium. The levers are known only as of the latest set (Q9) and the skill table shown is the game's own, so the result may mean the game's displayed shares overstate the lever, or that a lever was changed between roll and display. Vigor and Farm, which the October note (adv-032) flagged as low, are not low any more (Vigor 348 against 372, z -1.2; Farm 136 against 123, z +1.2).

### 3.5 What the user picks

* A slay option is offered in 96% of slots, but a slay task is picked in only 14% (175 of 1,246). Lucky tasks are taken when offered in 85% of slots that have one (115 of 135).
* Pick rate by skill goes from 57% (Fish), 52% (Brew), 49% (Cook, Farm) down to 37% (Invoke), 38% (Barter), 39% (Craft, Discover). The ranking follows the real XP per hour of section 3.6: Spearman 0.56 over 15 skills (0.63 without Vigor). So the player already chooses by speed, which is the Route Advisor's job too; its advice should rarely disagree with a pick on XP per hour alone.

### 3.6 XP per hour by skill, from the user's own tasks

Clean tasks only (Q4 removed): 1,296 tasks, 431 h, all skills' XP except Luck and Alms, walking included.

| Skill | XP/h | Walking share | Skill | XP/h | Walking share |
|---|---:|---:|---|---:|---:|
| Farm | 47,800 | 23% | Cook | 26,500 | 22% |
| Fish | 36,900 | 33% | Mine | 26,400 | 39% |
| Vigor | 36,300 | 21% | Invoke | 21,100 | 34% |
| Brew | 34,300 | 24% | Imbue | 18,800 | 27% |
| Plunder | 34,300 | 23% | Barter | 18,700 | 25% |
| Discover | 30,900 | 17% | Craft | 18,600 | 24% |
| Smith | 29,200 | 27% | Forage | 27,800 | 32% |
| Bard | 26,900 | 20% | | | |

* Walking is 26.7% of all skilling time (6% of slay time). Mine (39%), Invoke (34%), Fish (33%) and Forage (32%) are the worst. Halving the walk of the whole skilling mix would be worth about 15% more XP per hour (26.7% of the time, half of it freed); the realistic ceiling from node levers is lower but the number shows where the room is.
* The levers do not follow XP per hour (Smith and Cook at +2 are mid-table, Farm and Plunder at -2 are first and fifth). That is a choice about levels, not speed (Route Advisor priorities weight Vigor, Smith, Mine, Cook), so it is not an error; it is only worth knowing.

### 3.7 Slay mix

235 slay records; 163 completed. Slay is 113.6 h (18% of task-hours) and 6% walking. Savage mobs are 43 of 61 clean tasks.

### 3.8 How the time is used

* 1,026 h from the first to the last record; 621 h in tasks (61%).
* 28 gaps of more than one hour, **403 h in total, median 13 h, longest 49 h.** Tasks inside a day are back-to-back (97% of gaps are two seconds or less).
* Before 17 November none of the 14 gaps has an app start inside it (the 17 November gap has a watcher start only): the supervisor kept running while no task did (queue empty, game closed or the PC asleep), 147 h in total. From 17 November on every gap contains a ScapeLite start, so the PC was off or restarted.
* The queue in the user's own screenshot held 1.6 h of work. The median gap is 8 times that.

### 3.9 Alerts, Fortress, Performance

* **Alerts:** 462 rows, 259 distinct. 45% are repeats of the same alert (up to three times, 6 to 9 hours apart: "SHINY Vigor" three times). Gems are the biggest source: Savage, Feeble and Dire Gem "Rare drop" alerts are 75 of 366. Low signal.
* **Fortress:** 44 runs, 2,586 waves, every run survived, 58.8 waves and 1,302 s a run (22.1 s a wave). Ten milestone drops in 2,586 waves (0.39% a wave); 120 of the 172 logged drops are the player's. No runs since 8 November.
* **Performance:** 5,362 samples over 9 days. ScapeLite's share of the page's CPU: median 2.1%, 90th percentile 6.6%, 99th 13.3%, maximum 22%. Down from 2.2% (late November) to 1.4% (December so far). Heaviest plugins by mean: core 1.32, ui-queue 0.65, map-routes 0.64, route-advisor 0.46, notif-dock 0.38.
* **Errors:** only Discord `ENOTFOUND` (the PC was offline) and three "profiler returned no profile".

## 4. Recommendations: weights and models

None of these is applied. Each says where, to what, why and what it would do.

| # | Where | Change | Evidence | Expected effect | Confidence | Effort |
|---|---|---|---|---|---|---|
| R1 | `overlay/task-log.js` `slayFactorOf`, `overlay/ui-queue.js` `slayK` | Stop applying the learned slay correction to numbers that already include The Extender / The Reducer. Log `pred.ext` (the special's multiplier, `h.combat.special.mult`, 1 when none) with every row; learn only from rows that carry the field, and use the fallback of 1.0 (not 1.5) when the special is on and fewer than 5 such rows exist | 3.3: the 1.31 / 1.49 correction was measured before the special was modelled | removes a likely 1.3x over-estimate of slay ETAs now; removes the next 8-task transition glitch | High that the stacking exists (code), medium on its size (depends on the equipped special) | S |
| R2 | `overlay/game-bridge.js`, the per-action time for Vigor tasks (the dashboard's action time plus a constant) | Add 0.82 s per Vigor action (setting `vigorActionOverheadS`, default 0.82). Check first whether it is a game tick rounding in the Vigor action time | 3.2: 95 tasks, eight activities, 0.71 to 0.85 s each | Vigor task time +16%, the model's Vigor XP per hour (about 42k, which is the real 36.3k times 1.16) falls to the real 36.3k; the Route Advisor and the queue stop over-valuing Vigor (priority 2.0) by about 14% | High | S |
| R3 | `overlay/route-advisor.js` input for slay rows, `overlay/lever-advisor.js` slay page | Apply the measured slay factors (time x1.31, XP x1.49 until R1 lands, so the rate x1.14) to slay options' time and value | 3.3: rate 1.14 (middle half 1.10 to 1.18), only the queue is corrected today | slay is no longer under-valued by about 14% in every slay-against-skilling comparison; ETAs of slay stops in a route stop being short by 25% | Medium to high | M |
| R4 | skill lever base (`1.25` in `lever-advisor.js` / `advisor-core.js` for skill levers; the activity lever base was not tested) | Do **not** change now. Add the lever snapshot (Q9) and re-fit after 4,000 draws; if it still says 1.21 to 1.22, make the base a setting with that default | 3.4: 1.21, interval 1.195 to 1.23, stable in two halves, but lever history is missing | each lever step would be worth about 3% less than shown; a +2 lever 6.7% less, a +5 lever 17% less; most advice would not flip | Medium | S |
| R5 | `TASK_OVERHEAD_S = 60` | No change; store `pred.walk` to re-test | 3.2: non-acting time is the walk and the walk is not stored | none | n/a | S (logging only) |
| R6 | Crafting potential, queue XP, quantity range, activity and mob weights, lucky chances | **No change.** XP ratio 1.0000 after Q2, time exact for processing skills, activity p = 0.09, mob p = 0.59, lucky formula within 0.3 standard deviations | 3.1 to 3.4 | none | High | n/a |
| R7 | `overlay/task-log.js` logging | (a) take `pred` when the head matches: `if (h && h.act === sn.name && h.qty === sn.qty)`, else retry for up to 3 ticks and mark `pred: null` rather than store the wrong head; (b) store `pred.walk`, `pred.sk` (per-skill predicted XP), `pred.ext`; (c) `done = qty` on completion; (d) `manual: true` when XP appears in a skill the task cannot pay; (e) `stall` seconds; (f) drop `banking` or measure it; (g) `summary()` ignores rows without a valid `pred` | Q1 to Q8 | the Task Log summary becomes correct; R1 to R5 become testable | High | M |
| R8 | `overlay/option-log.js` | store all 15 skill levers per set (Q9) and raise the cap to 5,000 sets (about 7 MB) | 3.4, size and cap | lets R4 be settled | High | S |

Patch sketch for R7(a) and R1:

```js
// task-log.js, where `pred` is built at the first tick of a new task
const p = b.project(), h = p && p.head;
const sameTask = h && h.act === sn.name && Math.round(h.qty || 0) === sn.qty;   // field names to be checked against project()
if (!sameTask) { pendingPred = { tries: 0 }; /* try again on the next 3 ticks, then store pred:null */ }
else pred = { dash: ..., dashXp: ..., xp: ..., bonus: ..., adv: ..., ext: h.combat && h.combat.special ? h.combat.special.mult : 1, walk: Math.round(h.walkSec || 0) };

// slayFactorOf: learn only from rows predicted with the special modelled
const ok = recs.filter(r => r.pred && r.pred.ext != null && /* existing conditions */);
if (ok.length < SLAY_MIN) return { t: specialOn ? 1 : SLAY_FALLBACK, x: specialOn ? 1 : SLAY_FALLBACK, n: ok.length, measured: false };
```

## 5. Missing features, ranked by value

Each is in the roadmap as an idea (area and id at the end); the user promotes them.

| # | Feature | Why the data says so | Effort | Risk class |
|---|---|---|---|---|
| F1 | **Queue runway and idle watch.** Show how long the queue will last (and when), warn at a chosen margin, and log every stretch where no task ran while ScapeLite was up | 39% of the wall clock is gaps over an hour (403 h), 14 of 28 with the app running (about 147 h); the queue held 1.6 h; the median gap is 13 h. Even recovering one fifth of that idle time is worth more than any weight in section 4 | M | D (display and alert only) |
| F2 | **Data health and "model check" panel.** One page showing measured against predicted per area (time, XP, slay factor, Vigor, lever base), the row counts, and the quality problems of section 2 with their rates | The analysis above took a full session; the two biggest findings (Q1, the slay stacking) would have been visible on such a page | M | D |
| F3 | **Task-scoped XP ledger with a manual-activity flag.** Real XP per hour per skill and activity from the user's own tasks, excluding manual crafting and Alms donations, with a separate line for them | Q4: a plain average is 3x wrong; the clean per-skill table (3.6) is the useful one and it is only computable after filtering | M | D |
| F4 | **Walking reduction advisor, measured.** Rank skills by walking share (Mine 39%, Invoke 34%, Fish 33%, Forage 32%), suggest node levers and a bank diary tier for the worst ones, and measure the saving before and after | walking is 26.7% of skilling time; adv-035 already asks for the measurement | M | D |
| F5 | **Alert quality.** Collapse repeats (45% of alerts), a minimum tier or rarity for gems, a "seen" memory across restarts | 462 rows for 259 distinct events, 75 gem alerts | S | D |
| F6 | **Slay tooltip and route values from the measured factor**, with a visible "measured over N tasks" note | 3.3, R1, R3 | S to M | D |
| F7 | **Wire the notable-drop log and the Fortress run summary** (or remove them) | Q7: 0 rows, `drops: 0` on 44 runs | S | D |
| F8 | **An analysis script, `scripts/analyze-task-log.js`,** that reproduces every table here from `Logs/Tasks` and `State/option-log.json` and refuses rows that fail the quality rules | this report was one-off scratch code; the numbers should be repeatable and trendable | S | D |
| F9 | **Lever history and lever A/B evidence** (a lever snapshot per day and per change, so a before/after XP-per-hour and walking comparison is possible) | Q9, R4, adv-035 | M | D |

## 6. Method and limits

* Clean sets: skilling rows that are completed, not partial, with a usable prediction (prediction within 6x of the real acting time to drop Q1), all but two items done. Slay rows: completed, not partial, predicted time over 100 s, all kills done. Lucky tasks are excluded from XP ratios (they pay double on top).
* "Clean tasks" for XP per hour: completed, over 60 s, with the main skill's XP above 0 and other skilling skills' XP at most 1% of the main XP (this removes the manual-activity rows of Q4). 1,296 of 1,361 skilling tasks pass.
* Lever fit: each offered skilling option is one draw from the set's skill table; the table's weight for skill `s` is rescaled from base 1.25 to base `b` using the latest lever of `s`, and `b` is chosen to maximise the log-likelihood over a grid (1.00 to 1.50, step 0.005). The 95% interval is the range within 1.92 log-likelihood units of the maximum.
* The log is one account over six weeks. It shows what this account's tasks look like (a Vigor +4, mostly -2 lever set, a steady 24/7-style queue); the roll tests are about the game and should transfer, the XP per hour table and the pick rates are this player's.
* Confidence labels: high = consistent across subsets and large n; medium = significant but one confounder (lever history) is unresolved.
* Raw material: copies of the logs were processed in a scratch folder outside the repository; nothing under `Logs/` or `State/` was changed, no webhook or personal value is stored in this document.
