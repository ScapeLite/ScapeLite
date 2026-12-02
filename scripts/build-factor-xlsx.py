#!/usr/bin/env python3
"""Builds docs/ScapeLite-Factors.xlsx from data/factors.json (run build-factor-registry.js first).

Every number on the Calculator sheet is a real Excel formula over the Params / Activities /
XpTable sheets: change an input (blue on yellow) and the results recompute.
Usage: python scripts/build-factor-xlsx.py
"""
import json
import os
import sys
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
D = json.load(open(os.path.join(ROOT, 'data', 'factors.json'), encoding='utf8'))
OUT = os.path.join(ROOT, 'docs', 'ScapeLite-Factors.xlsx')

NAVY = '1F3A5F'
HDR = PatternFill('solid', fgColor=NAVY)
SUB = PatternFill('solid', fgColor='DCE6F1')
INPUT = PatternFill('solid', fgColor='FFF9D6')
OKF = PatternFill('solid', fgColor='E2F0D9')
WARN = PatternFill('solid', fgColor='FFF2CC')
BAD = PatternFill('solid', fgColor='F8D7DA')
thin = Side(style='thin', color='BFBFBF')
BORDER = Border(left=thin, right=thin, top=thin, bottom=thin)
STATUS_FILL = {'extracted': OKF, 'partial': WARN, 'missing': BAD}

wb = Workbook()


def sheet(title, first=False):
    ws = wb.active if first else wb.create_sheet()
    ws.title = title
    ws.sheet_view.showGridLines = False
    return ws


def header(ws, row, cols, widths=None):
    for i, c in enumerate(cols, 1):
        cell = ws.cell(row=row, column=i, value=c)
        cell.font = Font(bold=True, color='FFFFFF')
        cell.fill = HDR
        cell.alignment = Alignment(wrap_text=True, vertical='center')
        cell.border = BORDER
    if widths:
        for i, w in enumerate(widths, 1):
            ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = ws.cell(row=row + 1, column=1)


def title(ws, text, sub=None):
    ws['A1'] = text
    ws['A1'].font = Font(bold=True, size=16, color=NAVY)
    if sub:
        ws['A2'] = sub
        ws['A2'].font = Font(italic=True, color='595959')


def body(ws, r, vals, status_col=None):
    for i, v in enumerate(vals, 1):
        c = ws.cell(row=r, column=i, value=v)
        c.alignment = Alignment(wrap_text=True, vertical='top')
        c.border = BORDER
        if status_col and i == status_col and v in STATUS_FILL:
            c.fill = STATUS_FILL[v]


# ── Overview ───────────────────────────────────────────────────────
ov = sheet('Overview', first=True)
title(ov, 'ScapeLite factor registry', 'Everything that moves XP/h or time-to-level in Scapewatch, with source, status and a live-formula calculator.')
ov.column_dimensions['A'].width = 28
ov.column_dimensions['B'].width = 90
rows = [
    ('Generated', D['meta']['generated'] + ' from data/factors.json (game data extracted ' + str(D['meta']['gameDataExtracted']) + ')'),
    ('Sheets', 'Factors | Unlockables | Tools XP | Pets & Lucky | Collector | Potions | Progression | Data gaps | Interactions | Calculator | Params | Activities | XpTable'),
    ('How to read status', 'extracted = exact formula/data pulled from the game source files; partial = known in part; missing = no data yet (see Data gaps). Green/yellow/red.'),
    ('Calculator', 'Sheet "Calculator": pick a skill, fill two scenarios (blue-on-yellow cells), read XP/h per tier, best tier and the hours to a target level. Everything is a formula.'),
    ('Model limits', 'The calculator is a steady-state model of one skill: success, duration, additive XP. It ignores walking between tasks, queue gaps, lever randomness and quest/raid time. Validate against the live bridge before trusting a result to better than a few percent.'),
    ('Reference snapshot', D['calcDefaults']['label'] + ': defaults on the Calculator mirror part of that account; replace with your own.'),
    ('Privacy', 'No account name or id is in this file. Do not paste your own account numbers into a copy you share.'),
]
for i, (a, b) in enumerate(rows, 4):
    ov.cell(row=i, column=1, value=a).font = Font(bold=True)
    c = ov.cell(row=i, column=2, value=b)
    c.alignment = Alignment(wrap_text=True, vertical='top')
r = len(rows) + 6
ov.cell(row=r, column=1, value='Factor coverage').font = Font(bold=True, size=12, color=NAVY)
r += 1
for i, h in enumerate(['Status', 'Count', 'Share'], 1):
    c = ov.cell(row=r, column=i, value=h)
    c.font = Font(bold=True, color='FFFFFF')
    c.fill = HDR
first = r + 1
for st in ['extracted', 'partial', 'missing']:
    r += 1
    ov.cell(row=r, column=1, value=st).fill = STATUS_FILL[st]
    ov.cell(row=r, column=2, value="=COUNTIF(Factors!$H:$H,A%d)" % r)
    ov.cell(row=r, column=3, value="=B%d/SUM($B$%d:$B$%d)" % (r, first, first + 2)).number_format = '0%'
ov.cell(row=r + 1, column=1, value='Total').font = Font(bold=True)
ov.cell(row=r + 1, column=2, value="=SUM(B%d:B%d)" % (first, r)).font = Font(bold=True)
ov.column_dimensions['C'].width = 12

# ── Factors ────────────────────────────────────────────────────────
fs = sheet('Factors')
title(fs, 'Factor registry')
cols = ['ID', 'Group', 'Factor', 'Listed by user', 'Affects', 'Formula / unit', 'Source', 'Status', 'In repo docs', 'Confidence', 'How to read live', 'Notes']
header(fs, 3, cols, [16, 16, 38, 9, 28, 60, 40, 11, 9, 11, 36, 50])
for i, f in enumerate(D['factors'], 4):
    body(fs, i, [f['id'], f['group'], f['name'], 'yes' if f['userListed'] else '', f['affects'], (f['formula'] + (' [' + f['unit'] + ']' if f['unit'] else '')), f['source'], f['status'], 'yes' if f['inDocs'] else '', f['confidence'], f['live'], f['notes']], status_col=8)
fs.auto_filter.ref = 'A3:L%d' % (3 + len(D['factors']))

# ── Unlockables ────────────────────────────────────────────────────
us = sheet('Unlockables')
title(us, 'Unlock families (items.json unlockType)')
header(us, 3, ['Family', 'Items', 'Effect per unit', 'XP per unit', 'XP scope', 'How obtained', 'Source kinds in data'], [34, 8, 80, 11, 24, 60, 28])
for i, u in enumerate(D['unlockFamilies'], 4):
    body(us, i, [u['label'], u['count'], u['effect'], u['xpPerUnit'], u['xpScope'], u['obtained'], u['droppedBy']])
    if isinstance(u['xpPerUnit'], (int, float)) and u['xpPerUnit']:
        us.cell(row=i, column=4).number_format = '0.00%'
r = 5 + len(D['unlockFamilies'])
us.cell(row=r, column=1, value='Alms / Luck level-gated tiers').font = Font(bold=True, size=12, color=NAVY)
header_row = r + 1
for i, h in enumerate(['Perk', 'Stat', 'Per tier', 'Levels (skill)', 'Skill'], 1):
    c = us.cell(row=header_row, column=i, value=h)
    c.font = Font(bold=True, color='FFFFFF')
    c.fill = HDR
for j, t in enumerate(D['levelTiers'], header_row + 1):
    body(us, j, [t['name'], t['stat'], t['per'], ', '.join(str(x) for x in t['levels']), t['skill']])

# ── Tools XP ───────────────────────────────────────────────────────
ts = sheet('Tools XP')
title(ts, 'Tool families: XP% per variant (read from Constants)', 'Lucky and D1 pay the T1 rate, Shiny Lucky and D2 the T2 rate, Chaos = T5 + one step.')
header(ts, 4, ['Skill', 'Variants', 'Curve', 'T1', 'T2', 'T3', 'T4', 'T5', 'Lucky / D1', 'Shiny / D2', 'Chaos', 'Full T1-T5 set'], [14, 9, 14, 8, 8, 8, 8, 8, 11, 11, 8, 14])
for i, t in enumerate(D['toolTable'], 5):
    body(ts, i, [t['skill'], t['variants'], t['curve'], t['xpT1'], t['xpT2'], t['xpT3'], t['xpT4'], t['xpT5'], t['xpLuckyD1'], t['xpShinyD2'], t['xpChaos'], None])
    ts.cell(row=i, column=12, value='=SUM(D%d:H%d)' % (i, i))
    for c in range(4, 13):
        ts.cell(row=i, column=c).number_format = '0.0%'

# ── Pets & Lucky ───────────────────────────────────────────────────
ps = sheet('Pets & Lucky')
title(ps, 'Pets, capes, lucky tools', 'Chances are per XP gained: expected XP to the first drop = the divisor.')
header(ps, 4, ['Source', 'Rule', 'Expected XP to drop / threshold', 'XP bonus', 'Scope', 'Note'], [28, 36, 26, 10, 14, 60])
for i, p in enumerate(D['petsLucky'], 5):
    body(ps, i, [p['source'], p['rule'], p['oneIn'], p['xp'], p['scope'], p['note']])
    ps.cell(row=i, column=4).number_format = '0.00%'

# ── Collector ──────────────────────────────────────────────────────
cs = sheet('Collector')
title(cs, 'Collection-log bonus (Collector)', 'Reference ratio from the Calculator defaults; stat = max x owned / total (linearity to be confirmed live).')
header(cs, 4, ['Stat', 'Max at 100% log', 'Unit', 'At current ratio', 'Note'], [18, 16, 20, 16, 50])
for i, c in enumerate(D['collector'], 5):
    body(cs, i, [c['stat'], c['maxValue'], c['unit'], None, c['note']])
    cs.cell(row=i, column=4, value='=B%d*Calculator!$C$%d' % (i, 0))  # placeholder, fixed after calculator rows are known
cr = 5 + len(D['collector']) + 1
cs.cell(row=cr, column=1, value='Collection log entry groups').font = Font(bold=True, size=12, color=NAVY)
for i, h in enumerate(['Group', 'Entries', 'Source'], 1):
    c = cs.cell(row=cr + 1, column=i, value=h)
    c.font = Font(bold=True, color='FFFFFF')
    c.fill = HDR
for j, g in enumerate(D['collectionLogTotals']['groups'], cr + 2):
    body(cs, j, [g['group'], g['total'], g['source']])
    if g['total'] is None:
        cs.cell(row=j, column=2).fill = BAD
last = cr + 1 + len(D['collectionLogTotals']['groups'])
cs.cell(row=last + 1, column=1, value='Known groups sum').font = Font(bold=True)
cs.cell(row=last + 1, column=2, value='=SUM(B%d:B%d)' % (cr + 2, last))
cs.cell(row=last + 2, column=1, value='Total entries (reference)').font = Font(bold=True)
cs.cell(row=last + 2, column=2, value=D['collectionLogTotals']['total'])
cs.cell(row=last + 3, column=1, value='Entries in unknown groups').font = Font(bold=True)
cs.cell(row=last + 3, column=2, value='=B%d-B%d' % (last + 2, last + 1))

# ── Potions ────────────────────────────────────────────────────────
po = sheet('Potions')
title(po, 'Potions (items.json + Constants)', 'Charges multiply by (1 + potion efficiency from alms: +20% at levels 20/40/65/95/105/115, max +120%). Activation mechanism: MISSING.')
header(po, 4, ['Item', 'Style', 'Tier', 'Effect', 'Base charges'], [34, 12, 6, 44, 18])
for i, p in enumerate(D['potions'], 5):
    body(po, i, [p['name'], p['style'], p['tier'], p['effect'], p['charges']])
r = 6 + len(D['potions'])
po.cell(row=r, column=1, value='Charges with efficiency').font = Font(bold=True, size=12, color=NAVY)
po.cell(row=r + 1, column=1, value='Alms level')
po.cell(row=r + 1, column=2, value=D['calcDefaults']['levels']['alms']).fill = INPUT
po.cell(row=r + 2, column=1, value='Efficiency bonus')
po.cell(row=r + 2, column=2, value='=MIN(Params!$B$%d,SUMPRODUCT(--(B%d>=Params!$D$%d:$D$%d),Params!$E$%d:$E$%d))' % (0, r + 1, 0, 0, 0, 0))  # fixed later
po_eff_cell = 'B%d' % (r + 2)
po.cell(row=r + 3, column=1, value='100-attack potion becomes')
po.cell(row=r + 3, column=2, value='=100*(1+B%d)' % (r + 2))
po.cell(row=r + 4, column=1, value='10-charge potion becomes')
po.cell(row=r + 4, column=2, value='=10*(1+B%d)' % (r + 2))

# ── Progression ────────────────────────────────────────────────────
pr = sheet('Progression')
title(pr, 'Skill progression and dependencies')
header(pr, 3, ['Skill', 'Name', 'Category', 'Max level', 'Rollable', 'Role'], [12, 16, 12, 10, 9, 70])
for i, s in enumerate(D['skills'], 4):
    body(pr, i, [s['id'], s['name'], s['category'], s['maxLevel'], 'yes' if s['rollable'] else '', s['role']])
r = 5 + len(D['skills'])
pr.cell(row=r, column=1, value='Processing skill needs gathering skill (input material)').font = Font(bold=True, size=12, color=NAVY)
for i, h in enumerate(['Process skill', 'Needs', 'Recipes', 'Kind'], 1):
    c = pr.cell(row=r + 1, column=i, value=h)
    c.font = Font(bold=True, color='FFFFFF')
    c.fill = HDR
for j, d in enumerate(D['skillDeps'], r + 2):
    body(pr, j, [d['processSkill'], d['needsSkill'], d['recipes'], d['kind']])
r = r + 3 + len(D['skillDeps'])
notes = [
    'Fortress waves: depth depends on food/potion supply (Fishing + Cooking) and combat levels; rewards (banners, ledgers, beacons, medallions) raise every skill. Survival model: MISSING.',
    'Vigor: -(V+1) x 0.005 s on every skilling action. Competes with the 2.0 s floor; value falls once other sources already reach the floor.',
    'Alms and Luck are 120-cap skills; the Alms+Luck dual-threshold XP perk needs BOTH at 25/50/75/100/120.',
    'Level gates (activity levelRequired, quest level requirements) decide which tier row of the Calculator applies.'
]
for n in notes:
    pr.cell(row=r, column=1, value=n).alignment = Alignment(wrap_text=True)
    pr.merge_cells(start_row=r, start_column=1, end_row=r, end_column=6)
    pr.row_dimensions[r].height = 32
    r += 1

# ── Data gaps ──────────────────────────────────────────────────────
dg = sheet('Data gaps')
title(dg, 'Data gaps, ranked by impact on the optimizer')
header(dg, 3, ['Rank', 'Gap', 'Why it matters', 'How to close', 'Effort'], [6, 54, 54, 70, 8])
for i, g in enumerate(D['gaps'], 4):
    body(dg, i, [g['rank'], g['gap'], g['why'], g['close'], g['effort']])

# ── Interactions ───────────────────────────────────────────────────
it = sheet('Interactions')
title(it, 'Interaction matrix', 'Row factor changes the value of / feeds the column factor. Blank = independent or unknown.')
names = D['interactions']['names']
header(it, 4, ['Row influences column'] + names, [30] + [22] * len(names))
for i, rn in enumerate(names, 5):
    vals = [rn] + [D['interactions']['cells'].get(rn, {}).get(cn, '') for cn in names]
    body(it, i, vals)
    for c in range(2, len(names) + 2):
        if it.cell(row=i, column=c).value:
            it.cell(row=i, column=c).fill = SUB
        it.row_dimensions[i].height = 48

# ── Params ─────────────────────────────────────────────────────────
pm = sheet('Params')
title(pm, 'Parameters read from data/raw/Constants.js', 'Do not edit unless the game changes. Calculator formulas reference these cells.')
C = D['constants']
P = {}
r = 4


def put(key, label, val, fmt=None):
    global r
    pm.cell(row=r, column=1, value=label)
    c = pm.cell(row=r, column=2, value=val)
    if fmt:
        c.number_format = fmt
    P[key] = '$B$%d' % r
    r += 1


put('base_dur', 'Base action duration at level 1 (s)', 10)
put('dur_per_level', 'Duration drop per level (s)', 0.01)
put('min_dur', 'Duration floor (s)', C['MIN_ACTION_DURATION'])
put('dur_src', 'Duration reduction per capes/pets source (s)', C['DURATION_REDUCTION_PER_SOURCE'])
put('dur_src_max', 'Max capes/pets duration sources', C['MAX_DURATION_REDUCTION_SOURCES'])
put('succ_base', 'Success base (%)', C['SUCCESS_BASE'])
put('succ_lvl', 'Success per level over (%)', C['SUCCESS_PER_LEVEL_OVER'])
put('succ_src', 'Success per source (%)', C['SUCCESS_PER_SOURCE'])
put('overflow', 'Overflow speed per % over 100 (s)', C['SUCCESS_OVERFLOW_SPEED_PER_PCT'])
put('vigor', 'Vigor reduction per level incl. level 0 (s)', C['VIGOR_PER_LEVEL'])
put('compass', 'Compass all-skills XP each', C['COMPASS_ALL_XP_BONUS_PER'], '0.00%')
put('tele', 'Telescope XP each', C['TELESCOPE_XP_BONUS_PER'], '0.00%')
put('tele_s', 'Shiny telescope XP each', C['TELESCOPE_SHINY_XP_BONUS_PER'], '0.00%')
put('cape', 'Cape / pet XP (base)', C['CAPE_PET_XP_BASE'], '0.00%')
put('cape_up', 'Cape / pet XP (trimmed / shiny)', C['CAPE_PET_XP_UPGRADED'], '0.00%')
put('beacon', 'Fortress beacon XP each', C['BEACON_XP_BONUS'], '0.00%')
put('milestone', 'Fortress milestone XP per tier', C['GAUNTLET_MILESTONE_XP_PER_TIER'], '0.00%')
put('coll_xp', 'Collector max XP', C['COLLECTOR_MAX_XP'], '0.0%')
put('coll_time', 'Collector max action time (s)', D['collector'][4]['maxValue'])
put('coll_succ', 'Collector max success (pp)', D['collector'][5]['maxValue'])
put('slate_all', 'Ancient / Chaos slate all-skills XP each', 0.05, '0.0%')
put('eff_max', 'Potion efficiency max bonus', D['potionNotes']['maxEfficiency'], '0%')
r += 1
pm.cell(row=r, column=1, value='Tool variants').font = Font(bold=True)
r += 1
for i, h in enumerate(['Variant', 'XP per unit (skilling)', 'Duration cut (s)'], 1):
    c = pm.cell(row=r, column=i, value=h)
    c.font = Font(bold=True, color='FFFFFF')
    c.fill = HDR
tool_start = r + 1
tb = C['TOOL_TIER_BONUSES']
td = C['TOOL_DURATION_REDUCTIONS']
variants = [('T1', tb[0], td[0]), ('T2', tb[1], td[1]), ('T3', tb[2], td[2]), ('T4', tb[3], td[3]), ('T5', tb[4], td[4]),
            ('Lucky', tb[0], td[0]), ('Shiny Lucky', tb[1], td[1]), ('D1', tb[0], td[0]), ('D2', tb[1], td[1]),
            ('Chaos C', round(tb[4] + (tb[1] - tb[0]), 4), 0.6)]
for k, (n, x, s) in enumerate(variants):
    rr = tool_start + k
    pm.cell(row=rr, column=1, value=n)
    pm.cell(row=rr, column=2, value=x).number_format = '0.0%'
    pm.cell(row=rr, column=3, value=s)
tool_end = tool_start + len(variants) - 1
TOOL_XP = '$B$%d:$B$%d' % (tool_start, tool_end)
TOOL_DUR = '$C$%d:$C$%d' % (tool_start, tool_end)
r = tool_end + 2
pm.cell(row=r, column=1, value='Medallion XP by tier').font = Font(bold=True)
med_start = r + 1
for k, v in enumerate(C['MEDALLION_XP_BONUSES']):
    pm.cell(row=med_start + k, column=1, value='T%d' % (k + 1))
    pm.cell(row=med_start + k, column=2, value=v).number_format = '0.00%'
MED = '$B$%d:$B$%d' % (med_start, med_start + 4)
r = med_start + 7
pm.cell(row=r, column=1, value='Alms + Luck perk').font = Font(bold=True)
al_start = r + 1
pm.cell(row=r, column=4, value='Efficiency alms level').font = Font(bold=True)
pm.cell(row=r, column=5, value='Efficiency bonus').font = Font(bold=True)
for k, t in enumerate(C['ALMS_LUCK_PERK_XP_TIERS']):
    pm.cell(row=al_start + k, column=1, value=t['level'])
    pm.cell(row=al_start + k, column=2, value=t['bonus']).number_format = '0%'
ALMS_LV = '$A$%d:$A$%d' % (al_start, al_start + 4)
ALMS_XP = '$B$%d:$B$%d' % (al_start, al_start + 4)
eff = [t for t in D['levelTiers'] if t['name'] == 'Potion efficiency'][0]
for k, lv in enumerate(eff['levels']):
    pm.cell(row=al_start + k, column=4, value=lv)
    pm.cell(row=al_start + k, column=5, value=0.2).number_format = '0%'
EFF_LV = '$D$%d:$D$%d' % (al_start, al_start + 5)
EFF_B = '$E$%d:$E$%d' % (al_start, al_start + 5)
pm.column_dimensions['A'].width = 46
pm.column_dimensions['B'].width = 18
pm.column_dimensions['C'].width = 16
pm.column_dimensions['D'].width = 20
pm.column_dimensions['E'].width = 18

# fix Potions efficiency formula now that Params addresses exist
po[po_eff_cell] = '=MIN(Params!%s,SUMIF(Params!%s,"<="&B%d,Params!%s))' % (P['eff_max'], EFF_LV, int(po_eff_cell[1:]) - 1, EFF_B)

# ── Activities & XpTable (data) ────────────────────────────────────
ac = sheet('Activities')
title(ac, 'Activity tiers (data/raw/activities)')
header(ac, 3, ['Key (skill|tier)', 'Skill', 'Type', 'Tier', 'Activity', 'Level req', 'Success XP', 'Fail XP', 'Input', 'Output'], [18, 10, 12, 6, 28, 10, 11, 8, 20, 20])
acts = D['activities']
for i, a in enumerate(acts, 4):
    body(ac, i, ['%s|%d' % (a['skill'], a['tier']), a['skill'], a['type'], a['tier'], a['name'], a['levelRequired'], a['successXP'], a['failXP'], a['input'], a['output']])
AC_END = 3 + len(acts)
xt = sheet('XpTable')
title(xt, 'Total XP to reach level (data/raw/xp-table.json)')
header(xt, 3, ['Level', 'Total XP'], [8, 16])
levels = sorted(int(k) for k in D['xpTable']['xpForLevel'].keys())
for i, lv in enumerate(levels, 4):
    xt.cell(row=i, column=1, value=lv)
    xt.cell(row=i, column=2, value=D['xpTable']['xpForLevel'][str(lv)]).number_format = '#,##0'
XT_END = 3 + len(levels)

# ── Calculator ─────────────────────────────────────────────────────
ca = sheet('Calculator')
title(ca, 'Calculator: effective XP/h per skill and scenario comparison', 'Blue-on-yellow = input. Everything else is a formula. Steady-state, one skill, no walking or queue gaps.')
ca.column_dimensions['A'].width = 46
ca.column_dimensions['B'].width = 16
for col in 'CDEFGHIJK':
    ca.column_dimensions[col].width = 15
INF = Font(color='1F4E9E', bold=True)
dv01 = DataValidation(type='list', formula1='"0,1"', allow_blank=False)
ca.add_data_validation(dv01)
skills_g = sorted({a['skill'] for a in acts})
dvs = DataValidation(type='list', formula1='"%s"' % ','.join(skills_g), allow_blank=False)
ca.add_data_validation(dvs)

R = {}  # label -> row
row = 4


def inp(key, label, a, b=None, flag=False, fmt=None, unit=''):
    global row
    ca.cell(row=row, column=1, value=label)
    ca.cell(row=row, column=2, value=unit)
    for col, v in ((3, a), (4, a if b is None else b)):
        c = ca.cell(row=row, column=col, value=v)
        c.fill = INPUT
        c.font = INF
        c.border = BORDER
        if fmt:
            c.number_format = fmt
        if flag:
            dv01.add(c)
    R[key] = row
    row += 1


def sect(text):
    global row
    row += 1
    c = ca.cell(row=row, column=1, value=text)
    c.font = Font(bold=True, color='FFFFFF')
    for col in range(1, 5):
        ca.cell(row=row, column=col).fill = HDR
    row += 1


ca.cell(row=row, column=1, value='Skill').font = Font(bold=True)
sk = ca.cell(row=row, column=3, value='fish')
sk.fill = INPUT
sk.font = INF
dvs.add(sk)
ca.cell(row=row, column=4, value='=C%d' % row)
R['skill'] = row
row += 1
ca.cell(row=row, column=3, value='Scenario A').font = Font(bold=True)
ca.cell(row=row, column=4, value='Scenario B').font = Font(bold=True)
row += 1

dl = D['calcDefaults']['levels']
sect('Levels')
inp('lvl', 'Skill level (trained skill)', dl['fish'], dl['fish'])
inp('target', 'Target level', 90, 90)
inp('vigor', 'Vigor level', dl['vigor'], 99)
inp('alms', 'Alms level', dl['alms'], dl['alms'])
inp('luck', 'Luck level', dl['luck'], dl['luck'])
sect('Own-skill tools owned (1 = yes)')
for k, (n, _x, _s) in enumerate(variants):
    inp('tool%d' % k, 'Tool: ' + n, 1 if k in (0, 1, 2, 5, 6) else 0, flag=True)
sect('All-skills Lantern owned (1 = yes)')
for k, (n, _x, _s) in enumerate(variants):
    inp('lan%d' % k, 'Lantern: ' + n, 1 if k in (0, 1, 2, 3, 5, 6) else 0, flag=True)
sect('Medallions owned (T1-T5)')
for k in range(5):
    inp('med%d' % k, 'Medallion T%d' % (k + 1), 1 if k < 2 else 0, flag=True)
sect('Capes, pets, compasses, telescopes')
inp('cape', 'Skill cape', 0, flag=True)
inp('trim', 'Trimmed cape', 0, flag=True)
inp('pet', 'Skill pet (normal)', 0, flag=True)
inp('pets', 'Skill pet (shiny)', 0, flag=True)
inp('apet', 'All-skills pet (normal)', 1, flag=True)
inp('apets', 'All-skills pet (shiny)', 0, flag=True)
inp('comp', 'Compasses owned (0-11)', 2, 11)
inp('tele', 'Telescopes owned (normal)', 8, 11)
inp('teles', 'Telescopes owned (shiny)', 5, 11)
sect('Raids, collection log, slates, misc')
inp('beac', 'Fortress beacons owned (XP each)', 9, 9)
inp('mile', 'Fortress banner + ledger tier sum', 8, 8)
inp('hastes', 'Haste beacon tier sum (-0.05 s each)', 2, 2)
inp('slate', 'Ancient + Chaos slates owned (0-2)', 0, 2)
inp('coll_own', 'Collection log entries owned', D['calcDefaults']['collector']['owned'], D['calcDefaults']['collector']['owned'] + 400)
inp('coll_tot', 'Collection log total entries', D['calcDefaults']['collector']['total'], D['calcDefaults']['collector']['total'])
inp('xtra_xp', 'Other XP bonus (fraction, e.g. 0.02)', 0, 0, fmt='0.0%')
inp('xtra_succ', 'Other success sources (+1% each)', 0, 0)
inp('xtra_dur', 'Other duration sources (-0.1 s each, max 8 with capes/pets)', 0, 0)
sect('Task shape')
inp('qty', 'Task quantity (actions per task)', C['DEFAULT_GATHER_QUANTITY'], C['DEFAULT_GATHER_QUANTITY'])
inp('ovh', 'Per-task overhead (s: walking, roll, switch)', C['TASK_OVERHEAD_SEC'], C['TASK_OVERHEAD_SEC'])

sect('Derived (formulas)')


def calc(key, label, fa, fb=None, fmt=None):
    """fa/fb are format strings with {c} = scenario column letter."""
    global row
    ca.cell(row=row, column=1, value=label)
    for col in (3, 4):
        cl = get_column_letter(col)
        cell = ca.cell(row=row, column=col, value='=' + (fa if fb is None else fa).format(c=cl, **{k: v for k, v in R.items()}))
        if fmt:
            cell.number_format = fmt
    R[key] = row
    row += 1


def rr(key):
    return '{c}%d' % R[key]


def sp(*keys):
    return '+'.join(rr(k) for k in keys)


tool_flags = '{c}%d:{c}%d' % (R['tool0'], R['tool9'])
lan_flags = '{c}%d:{c}%d' % (R['lan0'], R['lan9'])
med_flags = '{c}%d:{c}%d' % (R['med0'], R['med4'])
pr_ = 'Params!'
calc('tool_xp', 'XP from own-skill tools', 'SUMPRODUCT(%s,%s%s)' % (tool_flags, pr_, TOOL_XP), fmt='0.0%')
calc('lan_xp', 'XP from Lantern', 'SUMPRODUCT(%s,%s%s)' % (lan_flags, pr_, TOOL_XP), fmt='0.0%')
calc('med_xp', 'XP from Medallions', 'SUMPRODUCT(%s,%s%s)' % (med_flags, pr_, MED), fmt='0.0%')
calc('comp_xp', 'XP from Compasses', rr('comp') + '*%s%s' % (pr_, P['compass']), fmt='0.0%')
calc('tele_xp', 'XP from Telescopes', rr('tele') + '*%s%s+' % (pr_, P['tele']) + rr('teles') + '*%s%s' % (pr_, P['tele_s']), fmt='0.0%')
calc('cap_xp', 'XP from capes and pets', '(%s+%s+%s+%s)*%s%s+(%s+%s+%s)*%s%s' % (rr('cape'), rr('pet'), rr('apet'), '0', pr_, P['cape'], rr('trim'), rr('pets'), rr('apets'), pr_, P['cape_up']), fmt='0.0%')
calc('rd_xp', 'XP from Fortress beacons + milestones', rr('beac') + '*%s%s+' % (pr_, P['beacon']) + rr('mile') + '*%s%s' % (pr_, P['milestone']), fmt='0.0%')
calc('col_xp', 'XP from Collector', '%s%s*%s/%s' % (pr_, P['coll_xp'], rr('coll_own'), rr('coll_tot')), fmt='0.0%')
calc('perk_xp', 'XP from Alms+Luck perk (both thresholds)', 'SUMIF(%s%s,"<="&MIN(%s,%s),%s%s)' % (pr_, ALMS_LV, rr('alms'), rr('luck'), pr_, ALMS_XP), fmt='0.0%')
calc('slate_xp', 'XP from slates', rr('slate') + '*%s%s' % (pr_, P['slate_all']), fmt='0.0%')
calc('xp_bonus', 'TOTAL additive XP bonus', '%s+%s+%s+%s+%s+%s+%s+%s+%s+%s+%s' % tuple(rr(k) for k in ('tool_xp', 'lan_xp', 'med_xp', 'comp_xp', 'tele_xp', 'cap_xp', 'rd_xp', 'col_xp', 'perk_xp', 'slate_xp', 'xtra_xp')), fmt='0.0%')
calc('src', 'Action sources (success)', 'SUM(%s)+SUM(%s)+%s+%s+%s+%s+%s+%s' % (tool_flags, lan_flags, rr('cape'), rr('trim'), rr('pet'), rr('pets'), rr('apet'), rr('apets')) + '+' + rr('xtra_succ'))
calc('succ_extra', 'Collector success bonus (pp)', '%s%s*%s/%s' % (pr_, P['coll_succ'], rr('coll_own'), rr('coll_tot')))
calc('tool_sec', 'Tool duration cut (s)', 'SUMPRODUCT(%s,%s%s)+SUMPRODUCT(%s,%s%s)' % (tool_flags, pr_, TOOL_DUR, lan_flags, pr_, TOOL_DUR))
calc('cp_src', 'Capes/pets duration sources (cap 8)', 'MIN(%s%s,%s+%s+%s+%s+%s+%s+%s)' % (pr_, P['dur_src_max'], rr('cape'), rr('trim'), rr('pet'), rr('pets'), rr('apet'), rr('apets'), rr('xtra_dur')))
calc('flat_sec', 'Flat duration cut: Vigor + Collector + haste beacons (s)', '(%s+1)*%s%s+%s%s*%s/%s+%s*0.05' % (rr('vigor'), pr_, P['vigor'], pr_, P['coll_time'], rr('coll_own'), rr('coll_tot'), rr('hastes')))
calc('base_dur', 'Base action duration at level (s)', '%s%s-(%s-1)*%s%s' % (pr_, P['base_dur'], rr('lvl'), pr_, P['dur_per_level']))

# tier tables
TIER_FIRST = {}
for col, tag in ((3, 'A'), (4, 'B')):
    row += 1
    ca.cell(row=row, column=1, value='Tier table, scenario ' + tag).font = Font(bold=True, size=12, color=NAVY)
    row += 1
    heads = ['Tier', 'Level req', 'Success XP', 'Fail XP', 'Eligible', 'Success %', 'Overflow s', 'Duration s', 'XP / action', 'XP / hour']
    for i, h in enumerate(heads, 1):
        c = ca.cell(row=row, column=i, value=h)
        c.font = Font(bold=True, color='FFFFFF')
        c.fill = HDR
        c.alignment = Alignment(wrap_text=True)
    row += 1
    TIER_FIRST[tag] = row
    cl = get_column_letter(col)
    sk_ref = '$C$%d' % R['skill']
    for t in range(11):
        r_ = row + t
        ca.cell(row=r_, column=1, value=t)
        key = '%s&"|"&A%d' % (sk_ref, r_)
        for i, colname in ((2, 'F'), (3, 'G'), (4, 'H')):
            ca.cell(row=r_, column=i, value='=IFERROR(INDEX(Activities!$%s$4:$%s$%d,MATCH(%s,Activities!$A$4:$A$%d,0)),"")' % (colname, colname, AC_END, key, AC_END))
        ca.cell(row=r_, column=5, value='=IF(B%d="",0,IF($%s$%d>=B%d,1,0))' % (r_, cl, R['lvl'], r_))
        ca.cell(row=r_, column=6, value='=IF(B%d="","",MIN(100,%s%s+MAX(0,$%s$%d-B%d)*%s%s+($%s$%d+$%s$%d)*%s%s)/100)' % (r_, pr_, P['succ_base'], cl, R['lvl'], r_, pr_, P['succ_lvl'], cl, R['src'], cl, R['succ_extra'], pr_, P['succ_src'])).number_format = '0.0%'
        ca.cell(row=r_, column=7, value='=IF(B%d="","",MAX(0,%s%s+MAX(0,$%s$%d-B%d)*%s%s+($%s$%d+$%s$%d)*%s%s-100)*%s%s)' % (r_, pr_, P['succ_base'], cl, R['lvl'], r_, pr_, P['succ_lvl'], cl, R['src'], cl, R['succ_extra'], pr_, P['succ_src'], pr_, P['overflow'])).number_format = '0.00'
        ca.cell(row=r_, column=8, value='=IF(B%d="","",MAX(%s%s,$%s$%d-$%s$%d*%s%s-$%s$%d-$%s$%d-G%d))' % (r_, pr_, P['min_dur'], cl, R['base_dur'], cl, R['cp_src'], pr_, P['dur_src'], cl, R['tool_sec'], cl, R['flat_sec'], r_)).number_format = '0.00'
        ca.cell(row=r_, column=9, value='=IF(B%d="","",(F%d*C%d+(1-F%d)*D%d)*(1+$%s$%d))' % (r_, r_, r_, r_, r_, cl, R['xp_bonus'])).number_format = '0.0'
        ca.cell(row=r_, column=10, value='=IF(B%d="","",IF(E%d=1,I%d*$%s$%d/(H%d*$%s$%d+$%s$%d)*3600,0))' % (r_, r_, r_, cl, R['qty'], r_, cl, R['qty'], cl, R['ovh'])).number_format = '#,##0'
        for i in range(1, 11):
            ca.cell(row=r_, column=i).border = BORDER
    row += 12

sect('Results')
ca.cell(row=row - 1, column=3, value='Scenario A').font = Font(bold=True, color='FFFFFF')
ca.cell(row=row - 1, column=4, value='Scenario B').font = Font(bold=True, color='FFFFFF')
for col, tag in ((3, 'A'), (4, 'B')):
    pass
a0, b0 = TIER_FIRST['A'], TIER_FIRST['B']


def res(key, label, fa, fb, fmt=None):
    global row
    ca.cell(row=row, column=1, value=label).font = Font(bold=True)
    c1 = ca.cell(row=row, column=3, value='=' + fa)
    c2 = ca.cell(row=row, column=4, value='=' + fb)
    if fmt:
        c1.number_format = fmt
        c2.number_format = fmt
    R[key] = row
    row += 1


res('best', 'Best XP/h (any eligible tier)', 'MAX(J%d:J%d)' % (a0, a0 + 10), 'MAX(J%d:J%d)' % (b0, b0 + 10), '#,##0')
res('best_t', 'Best tier', 'IFERROR(INDEX(A%d:A%d,MATCH(C%d,J%d:J%d,0)),"-")' % (a0, a0 + 10, row - 1, a0, a0 + 10), 'IFERROR(INDEX(A%d:A%d,MATCH(D%d,J%d:J%d,0)),"-")' % (b0, b0 + 10, row - 1, b0, b0 + 10))
res('xp_need', 'XP still needed to target level', 'MAX(0,VLOOKUP(C%d,XpTable!$A$4:$B$%d,2,FALSE)-VLOOKUP(C%d,XpTable!$A$4:$B$%d,2,FALSE))' % (R['target'], XT_END, R['lvl'], XT_END), 'MAX(0,VLOOKUP(D%d,XpTable!$A$4:$B$%d,2,FALSE)-VLOOKUP(D%d,XpTable!$A$4:$B$%d,2,FALSE))' % (R['target'], XT_END, R['lvl'], XT_END), '#,##0')
res('hours', 'Hours from level start to target (at best XP/h, fixed tier)', 'IFERROR(C%d/C%d,"-")' % (R['xp_need'], R['best']), 'IFERROR(D%d/D%d,"-")' % (R['xp_need'], R['best']), '#,##0.0')
ca.cell(row=row, column=1, value='B vs A: XP/h change').font = Font(bold=True)
ca.cell(row=row, column=4, value='=IFERROR(D%d/C%d-1,"-")' % (R['best'], R['best'])).number_format = '+0.0%;-0.0%'
R['delta'] = row
row += 1
ca.cell(row=row, column=1, value='B vs A: hours saved').font = Font(bold=True)
ca.cell(row=row, column=4, value='=IFERROR(C%d-D%d,"-")' % (R['hours'], R['hours'])).number_format = '#,##0.0'
R['saved'] = row
row += 1

sect('Unlock chase payback (uses Scenario A)')
inp('chase_n', 'Drop odds: 1 in N attempts', 1000, 1000)
inp('chase_aph', 'Attempts per hour (kills, runs, chest rolls)', 60, 60)
inp('chase_dxp', 'XP bonus the unlock adds (fraction)', 0.025, 0.025, fmt='0.0%')
inp('chase_dsec', 'Duration cut the unlock adds (s)', 0.2, 0.2)
ca.cell(row=row, column=1, value='Expected hours to obtain (N / attempts per hour)')
ca.cell(row=row, column=3, value='=C%d/C%d' % (R['chase_n'], R['chase_aph'])).number_format = '#,##0.0'
R['chase_cost'] = row
row += 1
# XP/h after unlock: recompute at best eligible tier of scenario A via ratio of (xp factor) and duration
ca.cell(row=row, column=1, value='XP/h after the unlock (best tier A, approx.)')
best_tier_row = 'MATCH(C%d,J%d:J%d,0)' % (R['best'], a0, a0 + 10)
dur_ref = 'INDEX(H%d:H%d,%s)' % (a0, a0 + 10, best_tier_row)
ca.cell(row=row, column=3, value='=IFERROR(C%d*((1+C%d+C%d)/(1+C%d))*(%s*C%d+C%d)/(MAX(Params!%s,%s-C%d)*C%d+C%d),"-")' % (R['best'], R['xp_bonus'], R['chase_dxp'], R['xp_bonus'], dur_ref, R['qty'], R['ovh'], P['min_dur'], dur_ref, R['chase_dsec'], R['qty'], R['ovh'])).number_format = '#,##0'
R['chase_after'] = row
row += 1
ca.cell(row=row, column=1, value='Hours saved on the XP still needed')
ca.cell(row=row, column=3, value='=IFERROR(C%d/C%d-C%d/C%d,"-")' % (R['xp_need'], R['best'], R['xp_need'], R['chase_after'])).number_format = '#,##0.0'
R['chase_saved'] = row
row += 1
ca.cell(row=row, column=1, value='Net hours (saved - expected cost); positive = worth chasing').font = Font(bold=True)
ca.cell(row=row, column=3, value='=IFERROR(C%d-C%d,"-")' % (R['chase_saved'], R['chase_cost'])).number_format = '+#,##0.0;-#,##0.0'
R['chase_net'] = row
ca.freeze_panes = 'C4'

# Collector sheet linkage (needs calculator ratio row)
ratio = "Calculator!$C$%d/Calculator!$C$%d" % (R['coll_own'], R['coll_tot'])
for i in range(5, 5 + len(D['collector'])):
    cs.cell(row=i, column=4, value='=B%d*%s' % (i, ratio))
    cs.cell(row=i, column=4).number_format = '0.00'

# order sheets: Calculator after Overview for convenience
wb.move_sheet('Calculator', offset=-(len(wb.sheetnames) - 2))
os.makedirs(os.path.dirname(OUT), exist_ok=True)
wb.save(OUT)
print('saved', OUT, 'sheets:', ', '.join(wb.sheetnames))
