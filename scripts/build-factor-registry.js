#!/usr/bin/env node
// Builds data/factors.json: the machine-readable factor registry.
// Inputs: data/raw/*.json + data/raw/Constants.js (the game's own formulas).
// Curated parts (factor list, status, confidence, gaps) live in this file;
// everything numeric is read from the raw game data so a game update only needs
// `node scripts/build-factor-registry.js` to refresh the tables.
// Output feeds scripts/build-factor-xlsx.py (docs/ScapeLite-Factors.xlsx).
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const raw = (f) => JSON.parse(fs.readFileSync(path.join(root, 'data/raw', f), 'utf8'));
const K = require(path.join(root, 'data/raw/Constants.js'));
const items = raw('items.json').items;
const mobs = raw('mobs.json');
const raids = raw('raids.json').raids;
const quests = raw('quests.json').quests;
const xpTable = raw('xp-table.json');
const skills = raw('skills.json').skills;
const srcMeta = (() => { try { return raw('.source.json'); } catch (e) { return {}; } })();
const itemList = Object.entries(items).map(([id, x]) => Object.assign({ id }, x));

// ── Skills ────────────────────────────────────────────────────────
const skillRows = skills.map((s) => ({
  id: s.id, name: s.name, category: s.category, rollable: !!s.rollable,
  maxLevel: K.maxLevelFor(s.id), role: s.role || ''
}));

// ── Activities (tier tables for the calculator) ───────────────────
const actDir = path.join(root, 'data/raw/activities');
const activities = [];
const skillDeps = []; // processing skill -> gathering skill supplying the input
for (const f of fs.readdirSync(actDir)) {
  const j = JSON.parse(fs.readFileSync(path.join(actDir, f), 'utf8'));
  const dep = {};
  for (const a of j.activities || []) {
    activities.push({ skill: j.skill, type: j.type, tier: a.tier, name: a.name, levelRequired: a.levelRequired, successXP: a.successXP, failXP: a.failXP, input: a.input || null, output: a.output || null });
    if (a.input && items[a.input] && items[a.input].skill) dep[items[a.input].skill] = (dep[items[a.input].skill] || 0) + 1;
  }
  if (j.type === 'processing') for (const g of Object.keys(dep)) skillDeps.push({ processSkill: j.skill, needsSkill: g, recipes: dep[g], kind: 'input material' });
}

// ── Drop sources for unlock items ─────────────────────────────────
const sources = {};
const addSrc = (id, s) => { (sources[id] = sources[id] || []).push(s); };
for (const e of mobs.encounters) for (const r of e.rareDrops || []) addSrc(r.itemId, { kind: 'slay-mob', ref: e.taskId, oneIn: r.oneInChance });
for (const r of raids) {
  for (const m of r.dropTable.milestone || []) addSrc(m.itemId, { kind: 'raid-milestone', ref: r.id, rule: m.kind, threshold: m.threshold || m.thresholdMs });
  for (const m of r.dropTable.rare || []) addSrc(m.itemId, { kind: 'raid-rare', ref: r.id, oneIn: m.oneInChance });
}
for (const q of quests) {
  const rw = q.rewards || {};
  for (const u of rw.unlocks || []) addSrc(typeof u === 'string' ? u : u.itemId || u.id, { kind: 'quest', ref: q.id });
  for (const it of rw.items || []) if (it && (it.itemId || typeof it === 'string')) addSrc(it.itemId || it, { kind: 'quest-item', ref: q.id });
}
const unlockItems = itemList.filter((x) => x.unlockType);
const srcKinds = (id) => [...new Set((sources[id] || []).map((s) => s.kind))].join('+') || '';

// ── Unlock families: effect per unit (numbers read from Constants where possible) ──
const toolFamilies = {};
for (const x of unlockItems.filter((i) => i.unlockType === 'tool')) {
  const f = (toolFamilies[x.unlockSkill] = toolFamilies[x.unlockSkill] || { skill: x.unlockSkill, variants: 0, bonuses: [], dur: [] });
  f.variants++;
}
const toolTable = [];
for (const sk of Object.keys(toolFamilies).sort()) {
  const t = K.toolXPTable(sk);
  toolTable.push({
    skill: sk, variants: toolFamilies[sk].variants,
    curve: sk === 'all_skills' ? 'lantern' : (K.COMBAT_TOOL_SKILLS.includes(sk) || K.DOUBLED_TOOL_SKILLS.includes(sk)) ? 'combat (2x)' : 'skilling',
    xpT1: t[0], xpT2: t[1], xpT3: t[2], xpT4: t[3], xpT5: t[4],
    xpLuckyD1: t[0], xpShinyD2: t[1], xpChaos: K.chaosToolXPBonus(sk),
    fullT1T5: t.reduce((a, b) => a + b, 0)
  });
}

const U = (type) => unlockItems.filter((i) => i.unlockType === type);
const fam = (type, label, effect, perUnitXp, scope, how, extra) => Object.assign({
  unlockType: type, label, count: U(type).length, effect, xpPerUnit: perUnitXp, xpScope: scope, obtained: how,
  droppedBy: [...new Set(U(type).map((i) => srcKinds(i.id)).filter(Boolean))].join(', ')
}, extra || {});
const unlockFamilies = [
  fam('tool', 'Skill tools (T1-T5, Lucky, Shiny Lucky, D1, D2, Q1, C)', 'Per skill XP% by tier; duration -0.1/-0.1/-0.2/-0.3/-0.4 s (T1..T5), C6 -0.6 s; counts as an action source (success/double/save) and a crit source (combat tools)', null, 'own skill', 'T1-T5: slay-mob rare drops (gather/process); combat: tiered dungeon rares; Lucky/Shiny: XP-roll; D1/D2: chests; Q1: quests; C: chaos mobs 1/10000', { table: 'tools' }),
  fam('medallion', 'Enchanted Medallions', '+0.25% x tier all-skills XP (T1 0.25% .. T5 1.25%, set 3.75%)', null, 'all skills', 'Raid milestone/rare (see raids.json)'),
  fam('compass', 'Enchanted Compasses (T0-T10)', '+0.25% all-skills XP and +0.5% move speed each (set +2.75% XP / +5.5% move)', K.COMPASS_ALL_XP_BONUS_PER, 'all skills', 'Chests: 1/(100+50 x tier) per roll'),
  fam('coin_purse', 'Coin Purses (T0-T10)', '+1% gold from plunder/bard/chests/barter/raids/mobs each (set +11%)', 0, 'gold only', 'Chests: 1/(100+50 x tier) per roll'),
  fam('looters_sack', "Looter's Sacks (T0-T10)", '+10% chest loot quantity each (set +110%)', 0, 'chest qty only', 'Chests: 1/(100+50 x tier) per roll'),
  fam('relic', 'Relics (Lucky Protractor etc, Novice/Adept/Expert)', '+0.1% task-kind chance per variant, auto-pick chance 50/75/100%', 0, 'task rolling', 'Raid rares'),
  fam('glyph', 'Dungeon Glyphs (T1-T5 + Chaos)', '+0.25% x tier COMBAT XP and +1 crit source (set +7.5%, chaos +10.5% more)', null, 'combat skills', 'Raid milestone (clear time)'),
  fam('tablet', 'Dungeon Tablets (T1-T5 + Chaos)', '+0.25% x tier COMBAT XP and +1 crit source (set +7.5%)', null, 'combat skills', 'Raid milestone (kill count)'),
  fam('banner', 'Fortress Banners', 'XP + move speed milestones by team wave depth; action source; NO duration', null, 'all skills (GAUNTLET_MILESTONE_XP_PER_TIER 0.25%/tier)', 'Fortress wave milestones'),
  fam('ledger', 'Fortress Ledgers', 'XP + move + -0.2 s duration by personal deposit total (thresholds 800..85000)', null, 'all skills (0.25%/tier)', 'Fortress deposit milestones'),
  fam('beacon', 'Fortress Beacons (sure / haste / swift / bounty / thrift ...)', '+0.25% XP each (BEACON_XP_BONUS); haste -0.05 s x tier; swift +0.5% move x tier; sure = success source', K.BEACON_XP_BONUS, 'all skills', 'Fortress rare drops (rate from wave, GAUNTLET_RARE_DROP_BASE 0.0002381)'),
  fam('satchel', 'Satchels', '+4 inventory slots each (SATCHEL_SLOTS_PER)', 0, 'capacity', 'Fortress rare'),
  fam('spice', "Chef's Spice", '+20% food heal each', 0, 'combat sustain', 'Fortress rare'),
  fam('notes', "Trader's Notes", '+2% barter margin each', 0, 'barter gold', 'Fortress rare'),
  fam('corruption', "Corruptor's Idol", '+1% corruption chance each (more XP/loot from corrupted waves)', 0, 'raid', 'Fortress rare'),
  fam('hotsauce', 'Hot Sauce', 'Eat cooldown -250 ms each', 0, 'combat', 'Fortress rare'),
  fam('feather', 'Enchanted Feathers (T1-T5)', '+10% arrow save each', 0, 'ranged ammo', 'Raid rare'),
  fam('shard', 'Enchanted Shards (T1-T5)', '+10% missile save each', 0, 'magic ammo', 'Raid rare'),
  fam('sweet', 'Enchanted Sweets (T1-T5)', '+5% food save each', 0, 'food', 'Raid rare'),
  fam('blueprint', 'Whetstone Blueprints', 'Needs alms level 15/35/55/70/85 to use; gear-sharpening effect not extracted', null, 'combat gear', 'Raid rare'),
  fam('conduit', 'Spirit Conduits', 'Spirit kill-restore bonus +10% each (needs alms 30/60/90)', 0, 'spirit', 'Raid rare'),
  fam('globe', 'Globe of Skills (T1/T2)', 'T1: +5% move, +5% auto-process, +5% auto-bank, +5% crit dmg; T2 doubles (auto-process XP share 50%)', null, 'all skills (via auto-process)', 'Quest / unlock'),
  fam('almanac', "Farmer's / Brewer's Almanacs (T1, T2)", 'Each almanac +1 to the lever multiplier on that skill weight roll (T1 doubles every +/- weight pip, T1+T2 triples)', 0, 'farm / brew rolls', 'Barter: 1/(4000-300 x tier) and 1/(20000-1500 x tier) per action'),
  fam('ancient_shard', 'Ancient Shards (x6)', '+1% move and +1% combat XP each; six = Ancient Slate', K.ANCIENT_SHARD_COMBAT_XP_PER, 'combat', '1/10000 rare per Ancient mob while on its slay task'),
  fam('ancient_slate', 'Ancient Slate', '+5% move, +5% all XP, +5% combat XP, +5% slay XP, -1 s respawn, +1% corruption, +1% crit, +2% crit dmg', K.ANCIENT_SLATE_ALL_XP, 'all (+combat, +slay stacked)', 'Awarded on the 6th Ancient shard'),
  fam('chaos_shard', 'Chaos Shards (x12)', '+1% move and +1% combat XP each (same per-shard values as Ancient)', K.CHAOS_SHARD_COMBAT_XP_PER, 'combat', '1/10000 rare per Chaos mob while on its slay task'),
  fam('chaos_slate', 'Chaos Slate', '+5% all XP, +5% combat XP, +5% slay XP, move + crit lines', K.CHAOS_SLATE_ALL_XP, 'all (+combat, +slay stacked)', 'Awarded on the 12th Chaos shard'),
  fam('lucky_stamp', 'Lucky Stamp', 'One guaranteed Lucky-task per real-time day (luckyStampDay)', 0, 'luck', 'Unlock'),
  fam('bounty_seal', 'Bounty Seal', 'Bounty multiplier x2 (BOUNTY_SEAL_MULT)', 0, 'bounty', 'Unlock'),
  fam('masters_writ', "Master's Writ", 'Slay master selection unlock', 0, 'slay', 'Unlock'),
  fam('fourth_option', 'Fourth Option', '20% chance of a 4th task option (FOURTH_OPTION_CHANCE)', 0, 'rolling', 'Unlock'),
  fam('queue_insert', "Surveyor's Mark", 'Queue insert', 0, 'queue', 'Unlock'),
  fam('queue_row', "Auditor's Docket", 'Queue row', 0, 'queue', 'Unlock'),
  fam('barter_charm', "Trader's Charm", 'Barter bonus (value not extracted)', 0, 'barter', 'Unlock'),
  fam('quest_cape', 'Quest Cape', '+10% move speed (QUEST_CAPE_MOVE_SPEED_PCT)', 0, 'movement', 'All quests'),
].filter((f) => f.count > 0 || f.unlockType === 'quest_cape');

// ── Alms / Luck / quest level-gated tiers ─────────────────────────
const levelTiers = [
  { name: 'Arrow Saver', stat: 'arrow save', per: '+5%', levels: K.ARROW_SAVER_ALMS_TIERS.map((t) => t.almsLevel), skill: 'alms' },
  { name: 'Missile Saver', stat: 'missile save', per: '+5%', levels: K.MISSILE_SAVER_ALMS_TIERS.map((t) => t.almsLevel), skill: 'alms' },
  { name: 'Food Saver', stat: 'food save', per: '+2%', levels: K.FOOD_SAVER_ALMS_TIERS.map((t) => t.almsLevel), skill: 'alms' },
  { name: 'Potion efficiency', stat: 'potion charges (x1+bonus)', per: '+20% (max 120%)', levels: K.POTION_EFFICIENCY_TIERS.map((t) => t.almsLevel), skill: 'alms' },
  { name: 'Quest XP bonus', stat: 'quest XP', per: '+25% (max 100%)', levels: K.QUEST_XP_BONUS_TIERS.map((t) => t.almsLevel), skill: 'alms' },
  { name: 'Alms+Luck XP perk', stat: 'all-skills XP', per: '+1..5% (needs BOTH skills)', levels: K.ALMS_LUCK_PERK_XP_TIERS.map((t) => t.level), skill: 'alms+luck', xpAtTier: K.ALMS_LUCK_PERK_XP_TIERS.map((t) => t.bonus) },
  { name: 'Blueprint requirement', stat: 'whetstone blueprint use', per: 'gate', levels: K.BLUEPRINT_ALMS_REQUIREMENTS, skill: 'alms' },
  { name: 'Spirit conduit requirement', stat: 'spirit kill-restore', per: '+10% x3', levels: Object.values(K.SPIRIT_CONDUIT_ALMS_REQUIREMENTS), skill: 'alms' }
];

// ── Pets, Lucky tools, capes ──────────────────────────────────────
const petsLucky = [
  { source: 'Skill pet (normal)', rule: 'chance per XP = xp / ' + K.PET_XP_DIVISOR, oneIn: K.PET_XP_DIVISOR + ' XP', xp: K.CAPE_PET_XP_BASE, scope: 'own skill', note: 'batch cap ' + K.PET_BATCH_CAP + ' per roll; ' + (K.PET_SHINY_CHANCE * 100) + '% of pets are shiny' },
  { source: 'Skill pet (shiny)', rule: 'normal pet x ' + K.PET_SHINY_CHANCE, oneIn: K.PET_XP_DIVISOR / K.PET_SHINY_CHANCE + ' XP', xp: K.CAPE_PET_XP_UPGRADED, scope: 'own skill', note: 'upgraded variant pays double' },
  { source: 'All-skills pet (normal)', rule: 'xp / ' + K.ALL_SKILLS_PET_NORMAL_DIVISOR, oneIn: K.ALL_SKILLS_PET_NORMAL_DIVISOR + ' XP', xp: K.CAPE_PET_XP_BASE, scope: 'all skills', note: '' },
  { source: 'All-skills pet (shiny)', rule: 'xp / ' + K.ALL_SKILLS_PET_SHINY_DIVISOR, oneIn: K.ALL_SKILLS_PET_SHINY_DIVISOR + ' XP', xp: K.CAPE_PET_XP_UPGRADED, scope: 'all skills', note: '' },
  { source: 'Skill cape', rule: 'reach level ' + K.SKILL_CAPE_LEVEL + ' (' + K.SKILL_CAPE_XP + ' XP)', oneIn: 'level 99', xp: K.CAPE_PET_XP_BASE, scope: 'own skill', note: 'also an action source and spirit/life perks on specific skills' },
  { source: 'Trimmed cape', rule: K.TRIMMED_CAPE_XP + ' XP', oneIn: K.TRIMMED_CAPE_XP + ' XP', xp: K.CAPE_PET_XP_UPGRADED, scope: 'own skill', note: '' },
  { source: 'Lucky tool (per skill)', rule: 'xp / ' + K.LUCKY_TOOL_XP_DIVISOR, oneIn: K.LUCKY_TOOL_XP_DIVISOR + ' XP', xp: K.TOOL_TIER_BONUSES[0], scope: 'own skill', note: 'pays T1 rate; Shiny Lucky pays T2 rate' },
  { source: 'Lucky Lantern (all skills)', rule: 'xp / ' + K.LUCKY_LANTERN_XP_DIVISOR, oneIn: K.LUCKY_LANTERN_XP_DIVISOR + ' XP', xp: K.LANTERN_XP_BONUSES[0], scope: 'all skills', note: 'Shiny Lantern 1/' + K.LUCKY_LANTERN_SHINY_DIVISOR + ' XP at T2 rate' }
];

// ── Collector (collection-log bonus) ──────────────────────────────
const collector = [
  { stat: 'XP', maxValue: K.COLLECTOR_MAX_XP, unit: 'fraction (additive)', note: '+10% all-skills XP at 100% log' },
  { stat: 'Crit chance', maxValue: K.COLLECTOR_MAX_CRIT_CHANCE_PCT, unit: 'percentage points', note: '' },
  { stat: 'Crit damage', maxValue: K.COLLECTOR_MAX_CRIT_DAMAGE_PCT, unit: 'percentage points', note: '' },
  { stat: 'Move speed', maxValue: K.COLLECTOR_MAX_MOVE_SPEED, unit: 'fraction', note: '' },
  { stat: 'Action time', maxValue: K.COLLECTOR_MAX_ACTION_SEC, unit: 'seconds', note: 'reduction; respects the 2.0 s floor' },
  { stat: 'Success', maxValue: K.COLLECTOR_MAX_SUCCESS_PCT, unit: 'percentage points', note: '' },
  { stat: 'Double gather', maxValue: K.COLLECTOR_MAX_DOUBLE_GATHER, unit: 'fraction', note: 'gather skills' },
  { stat: 'Material save', maxValue: K.COLLECTOR_MAX_MATERIAL_SAVE, unit: 'fraction', note: 'process skills' }
];
const logTotals = {
  note: 'Collector scales with owned/total log entries (live reference account: 1064 of 2368). Group totals below are computed from game data; the remaining entries live in groups whose totals are not derivable offline.',
  total: 2368,
  groups: [
    { group: 'slay mob rare drops', total: mobs.encounters.reduce((a, e) => a + (e.rareDrops || []).length, 0), source: 'mobs.json rareDrops' },
    { group: 'tiered raid drops (milestone+rare) per dungeon', total: raids.filter((r) => r.tier != null && !/chaos|gauntlet/.test(r.id)).map((r) => (r.dropTable.milestone || []).length + (r.dropTable.rare || []).length).reduce((a, b) => a + b, 0), source: 'raids.json' },
    { group: 'chaos raid', total: raids.filter((r) => r.id === 'chaos').map((r) => (r.dropTable.milestone || []).length + (r.dropTable.rare || []).length)[0] || null, source: 'raids.json' },
    { group: 'fortress (gauntlet) raid', total: raids.filter((r) => r.id === 'gauntlet').map((r) => (r.dropTable.milestone || []).length + (r.dropTable.rare || []).length)[0] || null, source: 'raids.json' },
    { group: 'skilling gather entries', total: 175, source: 'live Y.skillingEntries (reference account)' },
    { group: 'skilling create entries', total: 427, source: 'live Y.skillingEntries (reference account)' },
    { group: 'chest / quest / task-completion / other', total: null, source: 'not derivable offline: MISSING (read via bridge)' }
  ]
};

// ── Potions ───────────────────────────────────────────────────────
const potions = [];
for (const p of itemList.filter((x) => x.type === 'potion')) {
  const row = { id: p.id, name: p.name, style: p.potionStyle, tier: p.tier };
  if (K.COMBAT_POTION_BOOSTS[p.id]) { const b = K.COMBAT_POTION_BOOSTS[p.id]; row.effect = '+' + b.acc + ' accuracy/+' + b.str + ' strength-type levels'; row.charges = K.combatPotionAttacks(p.tier) + ' attacks'; }
  else if (K.MOVEMENT_POTION_LOOKUP[p.id]) { const b = K.MOVEMENT_POTION_LOOKUP[p.id]; row.effect = '+' + (b.speedMultiplier * 100) + '% move speed'; row.charges = b.duration + ' yards'; }
  else if (K.DISCOVERY_POTION_LOOKUP[p.id]) { const b = K.DISCOVERY_POTION_LOOKUP[p.id]; row.effect = 'chest bonus rolls +' + b.chestBonusRolls; row.charges = b.charges + ' charges'; }
  else { row.effect = ''; row.charges = ''; }
  potions.push(row);
}
for (const p of K.SPIRIT_POTIONS) potions.push({ id: p.name.toLowerCase().replace(/ /g, '_'), name: p.name, style: 'spirit', tier: p.tier, effect: 'restore ' + (p.restoreMultiplier * 100) + '% max spirit + ' + p.restoreFlat, charges: (K.SPIRIT_POTION_CHARGES[p.name.toLowerCase().replace(/ /g, '_')] || '') + ' charges' });
const potionNotes = { efficiencyTiers: levelTiers.find((t) => t.name === 'Potion efficiency').levels, maxEfficiency: K.POTION_EFFICIENCY_MAX_BONUS, craft: 'Brew skill (18 brew activities, 15 unfinished+finished); movement potions need Farm tier 3/6/9 herbs', teleportCrystals: itemList.filter((x) => x.consumableType === 'teleport').map((x) => ({ id: x.id, teleportTier: x.teleportTier, chargesPerUse: x.chargesPerUse })), teleportThresholdYards: K.TELEPORT_TIER_THRESHOLDS };

// ── Quests: reward totals ─────────────────────────────────────────
const questSummary = { count: quests.length, withXp: quests.filter((q) => q.rewards && q.rewards.xp).length, withUnlock: quests.filter((q) => q.rewards && (q.rewards.unlocks || []).length).length, withRerollCredits: quests.filter((q) => q.rewards && q.rewards.rerollCredits).length };

// ── Calculator reference values (labelled snapshot, no identity) ──
const calcDefaults = {
  label: 'Reference account read live 2026-12-02 (account not identified)',
  levels: { alms: 87, luck: 83, fish: 77, vigor: 77, cook: 76, brew: 76, mine: 72, smith: 73, slay: 74 },
  talents: { skillingXpPct: 4.25, globalXpPct: 3, moveSpeedPct: 4.25, successPct: 3.25, doubleGatherPct: 5, saveMaterialPct: 1, actionTimeSec: 0.57 },
  collector: { owned: 1064, total: 2368 }
};

// ── Factors (curated). status: extracted = exact formula/data pulled from game source; documented = already in repo docs; partial; missing ──
const F = (id, group, name, o) => Object.assign({ id, group, name, userListed: false, affects: '', formula: '', unit: '', source: '', live: '', status: 'extracted', inDocs: false, confidence: 'high', notes: '' }, o);
const factors = [
  // Unlockables (user-listed)
  F('xp.additive', 'XP model', 'Additive XP bonus (all sources sum)', { userListed: true, affects: 'every skill', formula: 'bonus = sum of all sources below; XP/action = base x (1 + bonus); sources add, they do not multiply', unit: 'fraction', source: 'G.getSkillXpBonus (Constants.js)', live: 'G.getSkillXpBonus(skill) via bridge bonusOf()', status: 'extracted', inDocs: true, confidence: 'high', notes: 'ROUTE-ADVISOR-MODEL.md consumes it as a black box; per-source split is only partially exposed' }),
  F('xp.tools', 'Unlockables', 'Skill tools: XP% (T1-T5, Lucky, Shiny Lucky, D1/D2, Q1, C)', { userListed: true, affects: 'own skill XP; all_skills lantern: every skill', formula: 'skilling +0.5% x tier (T5 2.5%, set 7.5%); combat/fortify +1% x tier; Lucky/D1 -> T1 rate, Shiny/D2 -> T2 rate; C = T5 + step', unit: 'fraction', source: 'Constants.toolXPBonus / TOOL_TIER_BONUSES / COMBAT_TOOL_TIER_BONUSES / LANTERN_XP_BONUSES', live: 'G unlocks (owned tool ids) x toolXPBonus', status: 'extracted', inDocs: false, notes: '341 tools = 31 families x 11 variants. Ownership readable; drop odds extracted per source' }),
  F('xp.tools.time', 'Unlockables', 'Skill tools: action duration and source count', { userListed: true, affects: 'action time, success, double gather, material save', formula: 'duration -0.1/-0.1/-0.2/-0.3/-0.4 s (T1..T5), C -0.6 s; every tool also counts as 1 action source (+1% success, +1% double, +0.5% save)', unit: 'seconds / sources', source: 'Constants.TOOL_DURATION_REDUCTIONS, getTotalActionSources', live: 'bridge speed()/G action-source getters', status: 'extracted', confidence: 'high', notes: 'cap: MAX_DURATION_REDUCTION_SOURCES 8 for capes/pets/banner-style sources; floor 2.0 s' }),
  F('xp.medallions', 'Unlockables', 'Enchanted Medallions', { userListed: true, affects: 'all-skills XP', formula: '+0.25% x tier, set +3.75%', unit: 'fraction', source: 'Constants.MEDALLION_XP_BONUSES', live: 'owned medallion ids', status: 'extracted' }),
  F('xp.compass', 'Unlockables', 'Compasses (T0-T10)', { userListed: true, affects: 'all-skills XP, move speed', formula: '+0.25% XP, +0.5% move each', unit: 'fraction', source: 'Constants.COMPASS_*', live: 'owned compass ids', status: 'extracted' }),
  F('xp.telescope', 'Unlockables', 'Telescopes (normal + shiny, 11 tiers)', { userListed: true, affects: 'XP, quest XP, luck, move speed', formula: 'XP +0.25% (shiny +0.5%) each; quest bonus +1%; luck +0.05%; move +0.5% (shiny +1%); drop 1/100, shiny 1-in-5 of drops', unit: 'fraction', source: 'Constants.TELESCOPE_*', live: 'owned telescope ids', status: 'extracted', confidence: 'medium', notes: 'what triggers the telescope drop (source activity) not captured' }),
  F('xp.capes', 'Pets & capes', 'Skill capes, trimmed capes, max cape', { userListed: true, affects: 'own skill XP (all for max cape), action source', formula: 'skill cape (level 99) +0.25%, trimmed (100M XP) +0.5%; max cape variants same rates all-skills', unit: 'fraction', source: 'Constants.CAPE_PET_XP_BASE/UPGRADED, SKILL_CAPE_*', live: 'G capes owned', status: 'extracted' }),
  F('xp.pets', 'Pets & capes', 'Pets (skill, all-skills; normal + shiny)', { userListed: true, affects: 'own skill XP or all-skills XP; action source', formula: 'drop chance = xp gained / 10,000,000 (skill) or /100,000,000 (all-skills); 20% shiny; +0.25% / +0.5% XP', unit: 'chance per XP', source: 'Constants.petChance, PET_*', live: 'G.pets', status: 'extracted', notes: 'expected XP to the pet = 10M: a pet is slow luck, not a plan' }),
  F('xp.lucky', 'Pets & capes', 'Lucky & Shiny Lucky tools / Lantern', { userListed: true, affects: 'own skill (or all-skills) XP%, duration', formula: 'chance per XP = xp / 1,000,000 (tool), /10,000,000 lantern, /50,000,000 shiny lantern; pay T1 / T2 XP rates', unit: 'chance per XP', source: 'Constants.LUCKY_*', live: 'G unlock ids', status: 'extracted' }),
  F('xp.collector', 'Collection log', 'Collector (collection-log %)', { userListed: true, affects: 'XP, crit, move, action time, success, double gather, material save', formula: 'each stat = max x (owned entries / total entries); maxes: XP +10%, crit +10pp/+10pp, move +10%, action -1 s, success +10pp, double +10%, save +10%', unit: 'mixed', source: 'Constants.COLLECTOR_MAX_* + collection registry', live: 'G collection owned/total (reference 1064/2368)', status: 'partial', confidence: 'medium', notes: 'maxes extracted; exact linear scaling to be re-confirmed per stat; entry groups and totals for chest/quest/task groups MISSING' }),
  F('xp.slates', 'Unlockables', 'Ancient / Chaos shards and slates', { userListed: true, affects: 'combat XP, move, slay XP, all-skills XP, crit', formula: 'per shard +1% move +1% combat XP; slate adds +5% all XP, +5% combat, +5% slay, +5% move', unit: 'fraction', source: 'Constants.ANCIENT_*/CHAOS_*', live: 'owned shard ids', status: 'extracted' }),
  F('xp.glyph', 'Unlockables', 'Dungeon glyphs / tablets', { userListed: true, affects: 'combat XP, crit sources', formula: '+0.25% x tier combat XP each; full set 7.5%, chaos 10.5% more', unit: 'fraction', source: 'Constants.MILESTONE_COMBAT_XP_PER_TIER', live: 'owned ids', status: 'extracted' }),
  F('xp.fortress', 'Raids', 'Fortress banners, ledgers, beacons', { userListed: true, affects: 'all-skills XP, move, duration, success', formula: 'milestone XP +0.25% x tier; banner no duration; ledger -0.2 s; beacon XP +0.25% each, haste -0.05 s x tier, swift +0.5% move x tier, sure = success source, bounty, thrift', unit: 'mixed', source: 'Constants.GAUNTLET_MILESTONE_*, BEACON_*', live: 'owned ids', status: 'extracted', notes: 'Fortress rare-drop rate by wave: GAUNTLET_RARE_DROP_BASE and wave bands; per-wave EV table MISSING' }),
  F('xp.delve', 'Raids', 'Delve (tiered dungeons) rewards', { userListed: true, affects: 'combat tools, glyphs/tablets, feathers/shards/sweets, relics, blueprints, conduits', formula: '5 tiered dungeons + chaos: milestone (time/kc) and 1/100 rares per tier', unit: 'drop', source: 'raids.json dropTable', live: 'raid kill counts / owned ids', status: 'extracted', notes: 'XP value of a Delve run per damage not captured (MISSING)' }),
  F('alms.luck', 'Unlockables', 'Alms + Luck dual-threshold XP perk', { userListed: true, affects: 'all-skills XP', formula: 'both skills at 25/50/75/100/120 = +1/2/3/4/5% (cumulative 15%)', unit: 'fraction', source: 'Constants.ALMS_LUCK_PERK_XP_TIERS', live: 'alms+luck levels', status: 'extracted' }),
  F('alms.tiers', 'Unlockables', 'Alms level tiers (savers, potion efficiency, quest XP, blueprints, conduits)', { userListed: true, affects: 'ammo/food save, potion charges, quest XP', formula: 'see levelTiers table', unit: 'mixed', source: 'Constants.*_TIERS', live: 'alms level', status: 'extracted', notes: 'alms and luck are 120-cap skills: level plan matters' }),
  F('pot.combat', 'Potions', 'Combat potions (melee/ranged/magic/defensive, T0-T10)', { userListed: true, affects: 'combat accuracy/strength/defence, kill speed', formula: 'boost by tier; attacks = 100 (T0-3), 50 (T4-7), 25 (T8-10) x (1 + efficiency)', unit: 'attacks', source: 'Constants.COMBAT_POTION_BOOSTS/BANDS', live: 'G.activePotions (attacksRemaining)', status: 'extracted', notes: 'DPS value of a boost vs the potion cost not modelled (MISSING)' }),
  F('pot.move', 'Potions', 'Movement potions (Swift/Fleet/Haste)', { userListed: true, affects: 'walking time', formula: '+15/30/50% speed for 5000/3000/1500 yards (x efficiency)', unit: 'yards', source: 'Constants.MOVEMENT_POTION_LOOKUP', live: 'G.activePotions yardsRemaining', status: 'extracted', inDocs: true, notes: 'walking share of route time known from speed(); activation rule MISSING' }),
  F('pot.discovery', 'Potions', 'Discovery potions (T2/T5/T8)', { userListed: true, affects: 'chest bonus rolls', formula: '+0/1/2 bonus rolls for 1/2/3 charges', unit: 'charges', source: 'Constants.DISCOVERY_POTION_LOOKUP', live: 'G.activePotions chargesRemaining', status: 'extracted' }),
  F('pot.spirit', 'Potions', 'Spirit potions (Calm/Serene/Tranquil)', { userListed: true, affects: 'combat spirit', formula: 'restore mult x max + flat; 10 charges', unit: 'charges', source: 'Constants.SPIRIT_POTIONS', live: 'G.activePotions', status: 'extracted' }),
  F('pot.activate', 'Potions', 'How a potion gets activated / is it worth it', { userListed: true, affects: 'all potion factors', formula: 'unknown: activation is server-side; craft cost vs benefit never modelled', unit: '', source: 'MISSING', live: 'observe G.activePotions before/after a manual activation', status: 'missing', confidence: 'low', notes: 'biggest potion gap: needs one controlled activation test plus Brew recipe costs from activities/brew.json' }),
  // Progression
  F('prog.curve', 'Progression', 'Level curve and XP table', { userListed: true, affects: 'time to level', formula: 'XP to level from xp-table.json; curve doubles every 7 levels; cap 99 (120 for slay/delve/fortify/luck/alms)', unit: 'XP', source: 'data/raw/xp-table.json', live: 'G skill xp', status: 'extracted', inDocs: true }),
  F('prog.duration', 'Progression', 'Action duration model', { userListed: true, affects: 'XP/h of every skill', formula: 'dur = max(2.0, 10-0.01(L-1) - 0.1 x sources - tool secs - vigor 0.005(V+1) - ledger/collector flat - overflow 0.05 x (raw success-100))', unit: 'seconds', source: 'Constants.actionDuration/actionDurationFinal/vigorActionReduction/successSpeedReduction', live: 'bridge speed()', status: 'extracted', inDocs: true, confidence: 'high', notes: 'Vigor +0.82 s anomaly in ADVISOR-NOTES unresolved' }),
  F('prog.success', 'Progression', 'Success rate and overflow-to-speed', { userListed: true, affects: 'XP/action (fail pays failXP only)', formula: 'raw = 70 + max(0,L-req) + sources; success = min(100, raw); overflow spills 0.05 s per % over 100', unit: 'percent', source: 'Constants.successRate', live: 'G', status: 'extracted', inDocs: true }),
  F('prog.vigor', 'Progression', 'Vigor level (flat time cut on every skilling action)', { userListed: true, affects: 'every skilling skill', formula: '-(V+1) x 0.005 s per action (99 -> -0.5 s)', unit: 'seconds', source: 'Constants.vigorActionReduction', live: 'vigor level', status: 'extracted', notes: 'at 9 s base actions 0.5 s is ~5.5%: the value of leading with Vigor is modest early and grows as other reductions push actions toward the 2 s floor (then it competes for floor headroom)' }),
  F('prog.deps', 'Progression', 'Skill input dependencies (gather -> process)', { userListed: true, affects: 'which skill gates which', formula: 'processing recipe input item skill = gathering skill; see Skill dependencies sheet', unit: '', source: 'activities/*.json input + items.json skill', live: '', status: 'extracted', notes: 'gates by level between skills (quest levelRequirements) also in quests.json' }),
  F('prog.fortress', 'Progression', 'Fortress wave depth vs Fishing/Cooking (food supply)', { userListed: true, affects: 'banners, beacons, rare drops, deposits', formula: 'wave reached depends on food/potion supply and gear; rewards by milestone', unit: 'wave', source: 'research-fortress-and-dps.md', live: '', status: 'partial', inDocs: true, confidence: 'low', notes: 'survival-vs-supply model (food heal, duration, deaths) not built (MISSING)' }),
  F('prog.order', 'Progression', 'Optimal skill progression order', { userListed: true, affects: 'whole account', formula: 'search over orders with marginal-value ranking; needs factors above', unit: 'levels / h', source: 'proposed in docs/FACTOR-REGISTRY.md', live: '', status: 'missing', confidence: 'low' }),
  // Factors the user did not list
  F('gear.sets', 'Other factors', 'Equipment / gear set bonuses', { affects: 'combat power, slay speed, crit', formula: 'EQUIPMENT_RECIPES + attack/strength stats in items.json', unit: '', source: 'items.json (934 equipment), Constants.EQUIPMENT_RECIPES', live: 'G.equipment', status: 'partial', confidence: 'medium', notes: 'stats extracted; value of gear for XP/h of slay/delve/fortress not modelled' }),
  F('lever.skill', 'Other factors', 'Skill levers (task weight and quantity)', { affects: 'what is rolled, task quantity', formula: 'LEVER_BASE 1.25 ^ lever; clamp -5..5 (processing -3..5); quantity milestone steps', unit: '', source: 'Constants.LEVER_*; ADVISOR-NOTES.md', live: 'G.levers', status: 'extracted', inDocs: true, notes: 'lever base fit and almanac multiplier interplay documented partly' }),
  F('diary', 'Other factors', 'Diary / credits (reroll credits)', { affects: 'rerolls', formula: 'see ADVISOR-NOTES.md', unit: 'credits', source: 'docs/ADVISOR-NOTES.md, quests.json rerollCredits', live: 'G', status: 'extracted', inDocs: true }),
  F('quests', 'Other factors', 'Quests (XP, unlocks, reroll credits, level gates)', { affects: 'XP, unlocks, quest cape', formula: 'rewards in quests.json; alms quest XP +25% per tier', unit: '', source: 'data/raw/quests.json (200 quests)', live: 'G quests completed', status: 'extracted', notes: 'XP value of each quest per hour of effort not computed' }),
  F('barter', 'Other factors', 'Barter / gold economy', { affects: 'gold income, almanacs', formula: 'coin purse +1% each; trader notes +2% margin; almanac drop 1/(4000-300t)', unit: 'gold', source: 'Constants', live: 'G gold', status: 'partial', confidence: 'medium', notes: 'gold is not a goal of the optimizer; used for purchasing potions/food only' }),
  F('move', 'Other factors', 'Movement / teleports / walking', { affects: 'time per task', formula: 'speed = 1 + sum of move sources; teleport crystals tiers 15000/12000/10000 yards; potions', unit: 'yards/s', source: 'Constants movement block (lines 336-375)', live: 'bridge speed()', status: 'extracted', inDocs: true, notes: 'ROUTE-ADVISOR-MODEL.md covers it' }),
  F('daily', 'Other factors', 'Daily tools (Lucky Stamp, bounty, etc.)', { affects: 'daily bonuses', formula: 'Lucky Stamp: 1 lucky task / real day', unit: '', source: 'Constants.luckyStampDay; overlay/daily-tools.js', live: 'plugin', status: 'partial', inDocs: true }),
  F('slay.masters', 'Other factors', 'Slayer masters / task choice', { affects: 'slay XP, drops', formula: 'masters_writ, chaos master mechanism, relics bias', unit: '', source: 'Constants, mobs.json', live: 'G', status: 'partial', confidence: 'medium' }),
  F('loadout', 'Other factors', 'Loadout / gear swap', { affects: 'combat', formula: '', unit: '', source: 'overlay loadout plugin', live: 'G.equipment', status: 'partial', confidence: 'low' }),
  F('events', 'Other factors', 'Timed events / world boosts', { affects: 'XP, drops', formula: 'unknown', unit: '', source: 'MISSING', live: '', status: 'missing', confidence: 'low' }),
  F('clan', 'Other factors', 'Clan bonuses', { affects: 'unknown', formula: 'no clan bonus found in Constants or data', unit: '', source: 'searched Constants/data: none', live: '', status: 'missing', confidence: 'low', notes: 'treat as 0 until a source is found' }),
  F('scarcity', 'Other factors', 'Resource scarcity (input supply for processing skills)', { affects: 'processing skills, potions, food', formula: 'input material per action vs gather rate; material save %', unit: 'items/h', source: 'activities/*.json input; save/double formulas', live: '', status: 'partial', confidence: 'medium', notes: 'steady-state supply balance model not built' }),
  F('gates', 'Other factors', 'Level / quest gates for activity tiers', { affects: 'what is available', formula: 'levelRequired per activity; quest levelRequirements', unit: 'levels', source: 'activities/*.json, quests.json', live: '', status: 'extracted' }),
  F('prestige', 'Other factors', 'Prestige / reset multipliers', { affects: 'unknown', formula: 'no prestige mechanic found in Constants', unit: '', source: 'searched: none', live: '', status: 'missing', confidence: 'low', notes: 'treat as non-existent until observed' }),
  F('corrupt', 'Other factors', 'Corruption (solo slay corruption roll)', { affects: 'slay rewards', formula: 'base chance + slates +1% + idol +1% each', unit: 'fraction', source: 'Constants', live: 'G', status: 'partial', confidence: 'medium' }),
  F('crit', 'Other factors', 'Crit sources (tools, glyphs, tablets, pets, capes, collector, slates)', { affects: 'combat/slay/delve XP rate', formula: 'each source +0.2% chance +0.25% damage; chaos tool counts 2', unit: 'fraction', source: 'Constants.CHAOS_TOOL_SOURCE_WEIGHT; CapeSystem', live: 'G', status: 'extracted' }),
  F('raidqty', 'Other factors', 'Raid loot quantity milestones', { affects: 'raid reward quantity', formula: '+25% per milestone at 10,20,..120', unit: 'fraction', source: 'Constants.RAID_LOOT_QTY_*', live: 'G', status: 'extracted' }),
  F('farm', 'Other factors', 'Almanacs (farm / brew lever multiplier)', { affects: 'farm/brew task weights', formula: 'lever mult = 1 + owned almanacs', unit: 'multiplier', source: 'Constants.almanacLeverMult', live: 'G', status: 'extracted' }),
  F('quest.xp', 'Other factors', 'Quest XP multiplier', { affects: 'quest XP', formula: '1 + 0.25 per alms tier (max 2.0) + telescope quest +1% each', unit: 'multiplier', source: 'Constants.QUEST_XP_BONUS_TIERS, TELESCOPE_QUEST_BONUS_PER', live: 'alms level', status: 'extracted' })
];

// ── Data gaps (ranked by impact on the optimizer) ─────────────────
const gaps = [
  { rank: 1, gap: 'Marginal XP/h value of each owned/missing source per skill', why: 'optimizer needs d(XP/h)/d(source) to rank unlock chases', close: 'compute by differentiating the extracted formulas per skill (no new data); verify against bridge bonusOf() for the reference account', effort: 'S' },
  { rank: 2, gap: 'Drop rates for raid rares outside Fortress and per-wave Fortress rare-drop EV', why: 'time-to-unlock is the cost side of every unlock; without it chase order cannot be ranked', close: 'log drops via the plugin (option log style) and fit; Fortress formula constants GAUNTLET_RARE_* are known, wave-band mapping needs 1 verification run', effort: 'M' },
  { rank: 3, gap: 'Fortress/Delve survival vs supply model (food, potion, Fishing/Cooking level -> wave reached)', why: 'user hypothesis: Fishing+Cooking enable deeper waves whose rewards help every skill', close: 'research-fortress-and-dps.md has partial data; gather wave-reached vs food tier from logged runs', effort: 'L' },
  { rank: 4, gap: 'Collection-log group totals for chest / quest / task-completion entries; linearity of Collector scaling', why: 'Collector gives ~10% XP and 7 other stats; the 2368 total is known but only 1620 entries are groupable offline', close: 'read Y collection registry through the bridge in one read-only probe', effort: 'S' },
  { rank: 5, gap: 'Potion activation mechanism and value-for-cost', why: 'user asked "can we activate / is it worth it"', close: 'one controlled activation test + Brew recipe input cost from activities/brew.json priced by items.json value', effort: 'M' },
  { rank: 6, gap: 'Vigor +0.82 s anomaly in the duration model', why: 'prog.vigor is the user lead-skill hypothesis; model must match the game', close: 'compare speed() breakdown vs formula at two Vigor levels', effort: 'S' },
  { rank: 7, gap: 'Delve XP per damage and what a Delve hour is worth in levels', why: 'to compare Delve time against skilling time', close: 'log XP delta per run in the option log', effort: 'M' },
  { rank: 8, gap: 'Server-side combat stats (attackSpeedPct, corruptChancePct) and gear value', why: 'combat-tool value depends on them', close: 'read from bridge shape() on G.combat', effort: 'M' },
  { rank: 9, gap: 'Telescope drop trigger, Globe/Quest cape sources, Trader Charm value', why: 'small contributors', close: 'grep server-side docs / observe', effort: 'S' },
  { rank: 10, gap: 'Events, clan bonuses, prestige', why: 'no evidence they exist', close: 'ask the game dev or observe over time', effort: 'S' }
];

// ── Interaction matrix: how one factor modifies another's value ──
const interactionNames = ['Tools (XP)', 'Medallions/Compass/Telescope', 'Pets & Capes', 'Collector', 'Alms+Luck perk', 'Fortress rewards', 'Potions', 'Vigor', 'Levels', 'Levers', 'Movement', 'Action sources'];
const I = {
  // row affects col: text
  'Tools (XP)': { 'Tools (XP)': 'self', 'Pets & Capes': 'additive: same pool', 'Collector': 'additive', 'Action sources': 'each tool = +1 source', 'Vigor': 'both cut time toward 2 s floor (diminishing)' },
  'Medallions/Compass/Telescope': { 'Tools (XP)': 'additive', 'Pets & Capes': 'additive', 'Movement': 'compass/telescope move %' },
  'Pets & Capes': { 'Action sources': '+1 source each', 'Tools (XP)': 'additive' },
  'Collector': { 'Tools (XP)': 'additive', 'Action sources': 'success/double/save lines', 'Vigor': 'action time -1 s at 100%' },
  'Alms+Luck perk': { 'Tools (XP)': 'additive', 'Potions': 'alms level also raises potion efficiency' },
  'Fortress rewards': { 'Tools (XP)': 'tools themselves from raids', 'Medallions/Compass/Telescope': 'medallions via raids', 'Action sources': 'banners/ledgers/beacons are sources', 'Movement': 'swift beacons', 'Levels': 'wave depth gated by Fishing/Cooking/combat levels' },
  'Potions': { 'Movement': 'movement potion +15-50%', 'Fortress rewards': 'combat potions raise wave reached', 'Levels': 'none' },
  'Vigor': { 'Action sources': 'flat time cut interacts with floor', 'Levels': 'raises XP/h of all skilling' },
  'Levels': { 'Tools (XP)': 'level gates the tier you can do', 'Action sources': 'level-over adds success', 'Fortress rewards': 'combat/fishing/cooking levels set reachable wave', 'Potions': 'Brew level gates potion tier' },
  'Levers': { 'Levels': 'steers which skill gets rolled', 'Tools (XP)': 'none (separate axis)' },
  'Movement': { 'Levels': 'walking share of task time lowers effective XP/h', 'Potions': 'movement potions' },
  'Action sources': { 'Tools (XP)': 'success/double/save are separate from XP%', 'Vigor': 'shared 2 s floor' }
};
const interactions = { names: interactionNames, cells: I };

const out = {
  meta: {
    generated: new Date().toISOString().slice(0, 10), gameDataExtracted: (srcMeta.extractedAt || srcMeta.date || '2026-11-29'),
    generator: 'scripts/build-factor-registry.js', note: 'Numbers come from data/raw (Constants.js + json). calcDefaults is a labelled live snapshot of one reference account.'
  },
  skills: skillRows, factors, unlockFamilies, toolTable, levelTiers, petsLucky, collector, collectionLogTotals: logTotals,
  potions, potionNotes, questSummary, activities, skillDeps, xpTable: { xpForLevel: xpTable.xpForLevel }, gaps, interactions, calcDefaults,
  constants: {
    LEVER_BASE: K.LEVER_BASE, MIN_ACTION_DURATION: K.MIN_ACTION_DURATION, DURATION_REDUCTION_PER_SOURCE: K.DURATION_REDUCTION_PER_SOURCE,
    MAX_DURATION_REDUCTION_SOURCES: K.MAX_DURATION_REDUCTION_SOURCES, SUCCESS_BASE: K.SUCCESS_BASE, SUCCESS_PER_LEVEL_OVER: K.SUCCESS_PER_LEVEL_OVER,
    SUCCESS_PER_SOURCE: K.SUCCESS_PER_SOURCE, SUCCESS_OVERFLOW_SPEED_PER_PCT: K.SUCCESS_OVERFLOW_SPEED_PER_PCT, VIGOR_PER_LEVEL: K.VIGOR_ACTION_REDUCTION_PER_LEVEL,
    DOUBLE_GATHER_PER_SOURCE: K.DOUBLE_GATHER_PER_SOURCE, MAX_DOUBLE_GATHER: K.MAX_DOUBLE_GATHER, MATERIAL_SAVE_PER_SOURCE: K.MATERIAL_SAVE_PER_SOURCE, MAX_MATERIAL_SAVE: K.MAX_MATERIAL_SAVE,
    TOOL_TIER_BONUSES: K.TOOL_TIER_BONUSES, COMBAT_TOOL_TIER_BONUSES: K.COMBAT_TOOL_TIER_BONUSES, LANTERN_XP_BONUSES: K.LANTERN_XP_BONUSES,
    TOOL_DURATION_REDUCTIONS: K.TOOL_DURATION_REDUCTIONS, MEDALLION_XP_BONUSES: K.MEDALLION_XP_BONUSES,
    COMPASS_ALL_XP_BONUS_PER: K.COMPASS_ALL_XP_BONUS_PER, CAPE_PET_XP_BASE: K.CAPE_PET_XP_BASE, CAPE_PET_XP_UPGRADED: K.CAPE_PET_XP_UPGRADED,
    COLLECTOR_MAX_XP: K.COLLECTOR_MAX_XP, BEACON_XP_BONUS: K.BEACON_XP_BONUS, GAUNTLET_MILESTONE_XP_PER_TIER: K.GAUNTLET_MILESTONE_XP_PER_TIER,
    TELESCOPE_XP_BONUS_PER: K.TELESCOPE_XP_BONUS_PER, TELESCOPE_SHINY_XP_BONUS_PER: K.TELESCOPE_SHINY_XP_BONUS_PER,
    ALMS_LUCK_PERK_XP_TIERS: K.ALMS_LUCK_PERK_XP_TIERS, TASK_OVERHEAD_SEC: 60, DEFAULT_GATHER_QUANTITY: K.DEFAULT_GATHER_QUANTITY
  }
};
const dest = path.join(root, 'data/factors.json');
fs.writeFileSync(dest, JSON.stringify(out, null, 1) + '\n');
const cnt = (s) => factors.filter((f) => f.status === s).length;
console.log('factors', factors.length, 'extracted', cnt('extracted'), 'partial', cnt('partial'), 'missing', cnt('missing'), '->', path.relative(root, dest));
