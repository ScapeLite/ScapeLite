# Factor registry

One place for every factor that moves XP per hour or time-to-level in Scapewatch, with where it comes from, how to read it live, and how sure we are. This is phase 1 of the whole-account optimizer: inventory and data only, no model code changed.

Companion files :

- `data/factors.json`: machine-readable registry and all tables. Rebuild with `node scripts/build-factor-registry.js`.
- `docs/ScapeLite-Factors.xlsx`: the sheet. Rebuild with `python scripts/build-factor-xlsx.py`. The `Calculator` sheet is real Excel formulas over the `Params`, `Activities` and `XpTable` sheets.
- Source of truth for numbers: `data/raw/Constants.js` and `data/raw/*.json` (extracted 2026-11-29). A game update means re-extract, then rebuild both files.

Status words: **extracted** = exact formula or data pulled from the game source; **partial** = known in part; **missing** = no data. "In repo docs" says whether `docs/` already described it before this registry.

## Coverage at a glance

| Status | Factors |
|---|---|
| extracted | 33 |
| partial | 9 |
| missing | 5 |
| total | 47 |

By group:

| Group | extracted | partial | missing |
|---|---|---|---|
| XP model | 1 | 0 | 0 |
| Unlockables | 9 | 0 | 0 |
| Pets & capes | 3 | 0 | 0 |
| Collection log | 0 | 1 | 0 |
| Raids | 2 | 0 | 0 |
| Potions | 4 | 0 | 1 |
| Progression | 5 | 1 | 1 |
| Other factors | 9 | 7 | 3 |

The user's own list (unlockables, pets/lucky/shiny tools, collection log, potions, progression order) is marked in the `Listed by user` column of the sheet. Factors the user did not list were found by reading Constants and the data files and are marked as known or unknown below.

## Factor entries

| ID | Factor | Affects | Formula / unit | Source | Live read | Status | Docs | Conf. |
|---|---|---|---|---|---|---|---|---|
| xp.additive | Additive XP bonus (all sources sum) *(user)* | every skill | bonus = sum of all sources below; XP/action = base x (1 + bonus); sources add, they do not multiply [fraction] - ROUTE-ADVISOR-MODEL.md consumes it as a black box; per-source split is only partially exposed | G.getSkillXpBonus (Constants.js) | G.getSkillXpBonus(skill) via bridge bonusOf() | extracted | yes | high |
| xp.tools | Skill tools: XP% (T1-T5, Lucky, Shiny Lucky, D1/D2, Q1, C) *(user)* | own skill XP; all_skills lantern: every skill | skilling +0.5% x tier (T5 2.5%, set 7.5%); combat/fortify +1% x tier; Lucky/D1 -> T1 rate, Shiny/D2 -> T2 rate; C = T5 + step [fraction] - 341 tools = 31 families x 11 variants. Ownership readable; drop odds extracted per source | Constants.toolXPBonus / TOOL_TIER_BONUSES / COMBAT_TOOL_TIER_BONUSES / LANTERN_XP_BONUSES | G unlocks (owned tool ids) x toolXPBonus | extracted |  | high |
| xp.tools.time | Skill tools: action duration and source count *(user)* | action time, success, double gather, material save | duration -0.1/-0.1/-0.2/-0.3/-0.4 s (T1..T5), C -0.6 s; every tool also counts as 1 action source (+1% success, +1% double, +0.5% save) [seconds / sources] - cap: MAX_DURATION_REDUCTION_SOURCES 8 for capes/pets/banner-style sources; floor 2.0 s | Constants.TOOL_DURATION_REDUCTIONS, getTotalActionSources | bridge speed()/G action-source getters | extracted |  | high |
| xp.medallions | Enchanted Medallions *(user)* | all-skills XP | +0.25% x tier, set +3.75% [fraction] | Constants.MEDALLION_XP_BONUSES | owned medallion ids | extracted |  | high |
| xp.compass | Compasses (T0-T10) *(user)* | all-skills XP, move speed | +0.25% XP, +0.5% move each [fraction] | Constants.COMPASS_* | owned compass ids | extracted |  | high |
| xp.telescope | Telescopes (normal + shiny, 11 tiers) *(user)* | XP, quest XP, luck, move speed | XP +0.25% (shiny +0.5%) each; quest bonus +1%; luck +0.05%; move +0.5% (shiny +1%); drop 1/100, shiny 1-in-5 of drops [fraction] - what triggers the telescope drop (source activity) not captured | Constants.TELESCOPE_* | owned telescope ids | extracted |  | medium |
| xp.capes | Skill capes, trimmed capes, max cape *(user)* | own skill XP (all for max cape), action source | skill cape (level 99) +0.25%, trimmed (100M XP) +0.5%; max cape variants same rates all-skills [fraction] | Constants.CAPE_PET_XP_BASE/UPGRADED, SKILL_CAPE_* | G capes owned | extracted |  | high |
| xp.pets | Pets (skill, all-skills; normal + shiny) *(user)* | own skill XP or all-skills XP; action source | drop chance = xp gained / 10,000,000 (skill) or /100,000,000 (all-skills); 20% shiny; +0.25% / +0.5% XP [chance per XP] - expected XP to the pet = 10M: a pet is slow luck, not a plan | Constants.petChance, PET_* | G.pets | extracted |  | high |
| xp.lucky | Lucky & Shiny Lucky tools / Lantern *(user)* | own skill (or all-skills) XP%, duration | chance per XP = xp / 1,000,000 (tool), /10,000,000 lantern, /50,000,000 shiny lantern; pay T1 / T2 XP rates [chance per XP] | Constants.LUCKY_* | G unlock ids | extracted |  | high |
| xp.collector | Collector (collection-log %) *(user)* | XP, crit, move, action time, success, double gather, material save | each stat = max x (owned entries / total entries); maxes: XP +10%, crit +10pp/+10pp, move +10%, action -1 s, success +10pp, double +10%, save +10% [mixed] - maxes extracted; exact linear scaling to be re-confirmed per stat; entry groups and totals for chest/quest/task groups MISSING | Constants.COLLECTOR_MAX_* + collection registry | G collection owned/total (reference 1064/2368) | partial |  | medium |
| xp.slates | Ancient / Chaos shards and slates *(user)* | combat XP, move, slay XP, all-skills XP, crit | per shard +1% move +1% combat XP; slate adds +5% all XP, +5% combat, +5% slay, +5% move [fraction] | Constants.ANCIENT_*/CHAOS_* | owned shard ids | extracted |  | high |
| xp.glyph | Dungeon glyphs / tablets *(user)* | combat XP, crit sources | +0.25% x tier combat XP each; full set 7.5%, chaos 10.5% more [fraction] | Constants.MILESTONE_COMBAT_XP_PER_TIER | owned ids | extracted |  | high |
| xp.fortress | Fortress banners, ledgers, beacons *(user)* | all-skills XP, move, duration, success | milestone XP +0.25% x tier; banner no duration; ledger -0.2 s; beacon XP +0.25% each, haste -0.05 s x tier, swift +0.5% move x tier, sure = success source, bounty, thrift [mixed] - Fortress rare-drop rate by wave: GAUNTLET_RARE_DROP_BASE and wave bands; per-wave EV table MISSING | Constants.GAUNTLET_MILESTONE_*, BEACON_* | owned ids | extracted |  | high |
| xp.delve | Delve (tiered dungeons) rewards *(user)* | combat tools, glyphs/tablets, feathers/shards/sweets, relics, blueprints, conduits | 5 tiered dungeons + chaos: milestone (time/kc) and 1/100 rares per tier [drop] - XP value of a Delve run per damage not captured (MISSING) | raids.json dropTable | raid kill counts / owned ids | extracted |  | high |
| alms.luck | Alms + Luck dual-threshold XP perk *(user)* | all-skills XP | both skills at 25/50/75/100/120 = +1/2/3/4/5% (cumulative 15%) [fraction] | Constants.ALMS_LUCK_PERK_XP_TIERS | alms+luck levels | extracted |  | high |
| alms.tiers | Alms level tiers (savers, potion efficiency, quest XP, blueprints, conduits) *(user)* | ammo/food save, potion charges, quest XP | see levelTiers table [mixed] - alms and luck are 120-cap skills: level plan matters | Constants.*_TIERS | alms level | extracted |  | high |
| pot.combat | Combat potions (melee/ranged/magic/defensive, T0-T10) *(user)* | combat accuracy/strength/defence, kill speed | boost by tier; attacks = 100 (T0-3), 50 (T4-7), 25 (T8-10) x (1 + efficiency) [attacks] - DPS value of a boost vs the potion cost not modelled (MISSING) | Constants.COMBAT_POTION_BOOSTS/BANDS | G.activePotions (attacksRemaining) | extracted |  | high |
| pot.move | Movement potions (Swift/Fleet/Haste) *(user)* | walking time | +15/30/50% speed for 5000/3000/1500 yards (x efficiency) [yards] - walking share of route time known from speed(); activation rule MISSING | Constants.MOVEMENT_POTION_LOOKUP | G.activePotions yardsRemaining | extracted | yes | high |
| pot.discovery | Discovery potions (T2/T5/T8) *(user)* | chest bonus rolls | +0/1/2 bonus rolls for 1/2/3 charges [charges] | Constants.DISCOVERY_POTION_LOOKUP | G.activePotions chargesRemaining | extracted |  | high |
| pot.spirit | Spirit potions (Calm/Serene/Tranquil) *(user)* | combat spirit | restore mult x max + flat; 10 charges [charges] | Constants.SPIRIT_POTIONS | G.activePotions | extracted |  | high |
| pot.activate | How a potion gets activated / is it worth it *(user)* | all potion factors | unknown: activation is server-side; craft cost vs benefit never modelled - biggest potion gap: needs one controlled activation test plus Brew recipe costs from activities/brew.json | MISSING | observe G.activePotions before/after a manual activation | missing |  | low |
| prog.curve | Level curve and XP table *(user)* | time to level | XP to level from xp-table.json; curve doubles every 7 levels; cap 99 (120 for slay/delve/fortify/luck/alms) [XP] | data/raw/xp-table.json | G skill xp | extracted | yes | high |
| prog.duration | Action duration model *(user)* | XP/h of every skill | dur = max(2.0, 10-0.01(L-1) - 0.1 x sources - tool secs - vigor 0.005(V+1) - ledger/collector flat - overflow 0.05 x (raw success-100)) [seconds] - Vigor +0.82 s anomaly in ADVISOR-NOTES unresolved | Constants.actionDuration/actionDurationFinal/vigorActionReduction/successSpeedReduction | bridge speed() | extracted | yes | high |
| prog.success | Success rate and overflow-to-speed *(user)* | XP/action (fail pays failXP only) | raw = 70 + max(0,L-req) + sources; success = min(100, raw); overflow spills 0.05 s per % over 100 [percent] | Constants.successRate | G | extracted | yes | high |
| prog.vigor | Vigor level (flat time cut on every skilling action) *(user)* | every skilling skill | -(V+1) x 0.005 s per action (99 -> -0.5 s) [seconds] - at 9 s base actions 0.5 s is ~5.5%: the value of leading with Vigor is modest early and grows as other reductions push actions toward the 2 s floor (then it competes for floor headroom) | Constants.vigorActionReduction | vigor level | extracted |  | high |
| prog.deps | Skill input dependencies (gather -> process) *(user)* | which skill gates which | processing recipe input item skill = gathering skill; see Skill dependencies sheet - gates by level between skills (quest levelRequirements) also in quests.json | activities/*.json input + items.json skill |  | extracted |  | high |
| prog.fortress | Fortress wave depth vs Fishing/Cooking (food supply) *(user)* | banners, beacons, rare drops, deposits | wave reached depends on food/potion supply and gear; rewards by milestone [wave] - survival-vs-supply model (food heal, duration, deaths) not built (MISSING) | research-fortress-and-dps.md |  | partial | yes | low |
| prog.order | Optimal skill progression order *(user)* | whole account | search over orders with marginal-value ranking; needs factors above [levels / h] | proposed in docs/FACTOR-REGISTRY.md |  | missing |  | low |
| gear.sets | Equipment / gear set bonuses | combat power, slay speed, crit | EQUIPMENT_RECIPES + attack/strength stats in items.json - stats extracted; value of gear for XP/h of slay/delve/fortress not modelled | items.json (934 equipment), Constants.EQUIPMENT_RECIPES | G.equipment | partial |  | medium |
| lever.skill | Skill levers (task weight and quantity) | what is rolled, task quantity | LEVER_BASE 1.25 ^ lever; clamp -5..5 (processing -3..5); quantity milestone steps - lever base fit and almanac multiplier interplay documented partly | Constants.LEVER_*; ADVISOR-NOTES.md | G.levers | extracted | yes | high |
| diary | Diary / credits (reroll credits) | rerolls | see ADVISOR-NOTES.md [credits] | docs/ADVISOR-NOTES.md, quests.json rerollCredits | G | extracted | yes | high |
| quests | Quests (XP, unlocks, reroll credits, level gates) | XP, unlocks, quest cape | rewards in quests.json; alms quest XP +25% per tier - XP value of each quest per hour of effort not computed | data/raw/quests.json (200 quests) | G quests completed | extracted |  | high |
| barter | Barter / gold economy | gold income, almanacs | coin purse +1% each; trader notes +2% margin; almanac drop 1/(4000-300t) [gold] - gold is not a goal of the optimizer; used for purchasing potions/food only | Constants | G gold | partial |  | medium |
| move | Movement / teleports / walking | time per task | speed = 1 + sum of move sources; teleport crystals tiers 15000/12000/10000 yards; potions [yards/s] - ROUTE-ADVISOR-MODEL.md covers it | Constants movement block (lines 336-375) | bridge speed() | extracted | yes | high |
| daily | Daily tools (Lucky Stamp, bounty, etc.) | daily bonuses | Lucky Stamp: 1 lucky task / real day | Constants.luckyStampDay; overlay/daily-tools.js | plugin | partial | yes | high |
| slay.masters | Slayer masters / task choice | slay XP, drops | masters_writ, chaos master mechanism, relics bias | Constants, mobs.json | G | partial |  | medium |
| loadout | Loadout / gear swap | combat |  | overlay loadout plugin | G.equipment | partial |  | low |
| events | Timed events / world boosts | XP, drops | unknown | MISSING |  | missing |  | low |
| clan | Clan bonuses | unknown | no clan bonus found in Constants or data - treat as 0 until a source is found | searched Constants/data: none |  | missing |  | low |
| scarcity | Resource scarcity (input supply for processing skills) | processing skills, potions, food | input material per action vs gather rate; material save % [items/h] - steady-state supply balance model not built | activities/*.json input; save/double formulas |  | partial |  | medium |
| gates | Level / quest gates for activity tiers | what is available | levelRequired per activity; quest levelRequirements [levels] | activities/*.json, quests.json |  | extracted |  | high |
| prestige | Prestige / reset multipliers | unknown | no prestige mechanic found in Constants - treat as non-existent until observed | searched: none |  | missing |  | low |
| corrupt | Corruption (solo slay corruption roll) | slay rewards | base chance + slates +1% + idol +1% each [fraction] | Constants | G | partial |  | medium |
| crit | Crit sources (tools, glyphs, tablets, pets, capes, collector, slates) | combat/slay/delve XP rate | each source +0.2% chance +0.25% damage; chaos tool counts 2 [fraction] | Constants.CHAOS_TOOL_SOURCE_WEIGHT; CapeSystem | G | extracted |  | high |
| raidqty | Raid loot quantity milestones | raid reward quantity | +25% per milestone at 10,20,..120 [fraction] | Constants.RAID_LOOT_QTY_* | G | extracted |  | high |
| farm | Almanacs (farm / brew lever multiplier) | farm/brew task weights | lever mult = 1 + owned almanacs [multiplier] | Constants.almanacLeverMult | G | extracted |  | high |
| quest.xp | Quest XP multiplier | quest XP | 1 + 0.25 per alms tier (max 2.0) + telescope quest +1% each [multiplier] | Constants.QUEST_XP_BONUS_TIERS, TELESCOPE_QUEST_BONUS_PER | alms level | extracted |  | high |

## Factors the user did not list

Known (extracted or partial): gear and set bonuses, skill levers and almanacs, diary credits, quests (XP, unlocks, reroll credits, level gates), barter and gold, movement and teleport crystals, daily tools, slay masters, loadout, level and activity gates, crit sources, raid loot quantity milestones, corruption, level curves, resource scarcity.

Unknown (missing, searched Constants and data, nothing found): timed events or world boosts, clan bonuses, prestige or reset multipliers. Treat as zero until observed.

## What is already known that the optimizer can use as-is

- XP is additive: bonus = sum of every source, XP per action = base x (1 + bonus). The sum is read per skill from `G.getSkillXpBonus` (bridge `bonusOf`).
- Duration: `max(2.0, 10 - 0.01 x (L-1) - 0.1 x min(8, cape/pet sources) - tool seconds - Vigor 0.005 x (V+1) - flat sources - 0.05 x (raw success - 100))`. Tools cut 0.1/0.1/0.2/0.3/0.4 s (T1..T5), Chaos 0.6 s.
- Success: `min(100, 70 + levels over + sources)`. Overflow above 100 turns into speed.
- The Route Advisor model (`docs/ROUTE-ADVISOR-MODEL.md`) already prices walking, teleports, the 60 s task overhead and exact queue DP. The factors above plug into its XP and time inputs.

## Biggest data gaps (ranked)

| # | Gap | How to close | Effort |
|---|---|---|---|
| 1 | Marginal XP/h value of each owned/missing source per skill (why: optimizer needs d(XP/h)/d(source) to rank unlock chases) | compute by differentiating the extracted formulas per skill (no new data); verify against bridge bonusOf() for the reference account | S |
| 2 | Drop rates for raid rares outside Fortress and per-wave Fortress rare-drop EV (why: time-to-unlock is the cost side of every unlock; without it chase order cannot be ranked) | log drops via the plugin (option log style) and fit; Fortress formula constants GAUNTLET_RARE_* are known, wave-band mapping needs 1 verification run | M |
| 3 | Fortress/Delve survival vs supply model (food, potion, Fishing/Cooking level -> wave reached) (why: user hypothesis: Fishing+Cooking enable deeper waves whose rewards help every skill) | research-fortress-and-dps.md has partial data; gather wave-reached vs food tier from logged runs | L |
| 4 | Collection-log group totals for chest / quest / task-completion entries; linearity of Collector scaling (why: Collector gives ~10% XP and 7 other stats; the 2368 total is known but only 1620 entries are groupable offline) | read Y collection registry through the bridge in one read-only probe | S |
| 5 | Potion activation mechanism and value-for-cost (why: user asked "can we activate / is it worth it") | one controlled activation test + Brew recipe input cost from activities/brew.json priced by items.json value | M |
| 6 | Vigor +0.82 s anomaly in the duration model (why: prog.vigor is the user lead-skill hypothesis; model must match the game) | compare speed() breakdown vs formula at two Vigor levels | S |
| 7 | Delve XP per damage and what a Delve hour is worth in levels (why: to compare Delve time against skilling time) | log XP delta per run in the option log | M |
| 8 | Server-side combat stats (attackSpeedPct, corruptChancePct) and gear value (why: combat-tool value depends on them) | read from bridge shape() on G.combat | M |
| 9 | Telescope drop trigger, Globe/Quest cape sources, Trader Charm value (why: small contributors) | grep server-side docs / observe | S |
| 10 | Events, clan bonuses, prestige (why: no evidence they exist) | ask the game dev or observe over time | S |

## Proposed whole-account optimizer

The Route Advisor answers "what next task, given the current account". The account optimizer answers "what should the account become, and in what order". It sits one layer above and feeds the Route Advisor a per-skill weight, not a task.

1. **State vector**: levels and XP for 30 skills; ownership flags per unlock item (tools, medallions, compasses, telescopes, glyphs, tablets, banners, ledgers, beacons, slates, almanacs); pets and capes; collection-log owned count by group; lever positions; potion pools; alms and luck levels (they gate savers, potion efficiency and the Alms+Luck XP perk); Fortress progress (best wave).
2. **Per-skill rate function** `r_s(state)`: XP per hour from the extracted formulas (additive bonus, duration with floor, success with overflow), net of walking and the 60 s task overhead. This is the same function the `Calculator` sheet evaluates; the sheet doubles as its test oracle.
3. **Objective**: minimise hours to a target (for example all skills at a goal level) or maximise weighted levels after H hours. Weights come from the user (some skills matter more for the game's gates).
4. **Marginal value of a source**: `dr_s/dsource` summed over the skills it touches, divided by expected hours to obtain it (drop odds / attempts per hour, extracted per source). Rank unlock chases by net hours saved: the `Unlock chase payback` block of the Calculator is the single-source prototype.
5. **Cross-skill effects**: Vigor shortens every skilling action but competes for the 2.0 s floor; Fishing and Cooking lift the reachable Fortress wave, whose rewards raise the rate of every skill; Brew gates potion tiers; Alms and Luck gate the dual XP perk and saver tiers. These are edges in a dependency graph, not terms in one formula.
6. **Search**: greedy by marginal value as a baseline, then beam search over progression orders (state = levels + unlocks, step = train skill X to level L or chase source Y). Branching is small after pruning dominated moves; the horizon is a few hundred hours of game time.
7. **Time-to-unlock** is stochastic: use expected value first, then an 80th-percentile variant for risk.
8. **Output**: ordered plan plus the reason for each step (which factor, how many hours saved). Display only, like the rest of the plugin: it never acts in the game.
9. **How the Route Advisor consumes it**: the plan becomes per-skill priority weights and a "do not train X yet" set; the Route Advisor keeps choosing concrete tasks and rerolls under those weights.
10. **Validation**: for the reference account, the rate function must reproduce `bonusOf` and `speed()` for several skills within 1%; then compare predicted against observed XP per hour from the option log.

## Privacy note

`calcDefaults` in `data/factors.json` and the Calculator defaults hold a labelled snapshot of one account (levels, counts). No name or id is stored. The release script publishes the committed tree, so this snapshot becomes public on the next release. Replace the defaults with round example numbers before releasing if that matters.
