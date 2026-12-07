// Excel exports. A material is one sheet (baselines on top, prices below).
// A Key component / Feature Value is a workbook: its own sheet (MoM% and Cum%
// together), a Composition sheet, then one sheet per item underneath it.
import ExcelJS from 'exceljs';
import { methodLabel, currentYm, quarterSpanLabel, monthSpanLabel } from './calc.js';

const label = (ym) => ym.replace('-', ' ');
const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const HEAD = fill('FF1F2937');
const PAST = fill('FFD5DAE1'); // soft grey: months that are already over
const NOW = fill('FF2F6FED'); // blue: the current month, as on screen
const WHITE = { bold: true, color: { argb: 'FFFFFFFF' } };
const DARK = { bold: true, color: { argb: 'FF374151' } };
const CENTER = { horizontal: 'center', vertical: 'middle' };
const USD = '"$"#,##0.00';
// Percent cells: green when up, red when down (same meaning as on screen).
const UP = 'FF1E8E3E';
const DOWN = 'FFD93025';

const usdCells = (row, from) => {
  for (let i = from; i <= row.cellCount; i++) row.getCell(i).numFmt = USD;
};
const pctCells = (row, from, bold) => {
  for (let i = from; i <= row.cellCount; i++) {
    const c = row.getCell(i);
    c.numFmt = '+0.0%;-0.0%;0.0%';
    const shown = typeof c.value === 'number' ? Math.round(c.value * 1000) : 0;
    if (shown) c.font = { bold: !!bold, color: { argb: shown > 0 ? UP : DOWN } };
  }
};

/** Writes a share (stored as 30 for 30%) as a real Excel percentage: 30% or 12.5%. */
const shareCell = (cell) => {
  if (typeof cell.value !== 'number') return;
  const v = cell.value;
  cell.value = v / 100;
  cell.numFmt = Number.isInteger(v) ? '0%' : '0.0##%';
  cell.alignment = CENTER;
};

/** Keeps only the months inside the chosen range (either end may be open). */
const clip = (months, range = {}) =>
  months.filter((ym) => (!range.from || ym >= range.from) && (!range.to || ym <= range.to));

/** "Avg. QoQ" row: one merged, centred percentage per fiscal quarter. */
function quarterRow(ws, fixed, cells, bold) {
  const row = ws.addRow(fixed);
  const at = fixed.length + 1;
  for (let i = 0; i < cells.length;) {
    let j = i;
    while (j + 1 < cells.length && cells[j + 1].q === cells[i].q) j++;
    row.getCell(at + i).value = cells[i].qoq;
    if (j > i) ws.mergeCells(row.number, at + i, row.number, at + j);
    i = j + 1;
  }
  if (bold) row.font = { bold: true };
  pctCells(row, at, bold);
  for (let i = at; i < at + cells.length; i++) row.getCell(i).alignment = CENTER;
  return row;
}

/** Header row: grey for past months, blue for the current month, dark for the rest. */
function headRow(ws, fixed, months) {
  const cur = currentYm();
  const row = ws.addRow([...fixed, ...months.map(label)]);
  row.eachCell((c, col) => {
    const ym = col > fixed.length ? months[col - fixed.length - 1] : null;
    const past = ym && ym < cur;
    c.fill = past ? PAST : ym === cur ? NOW : HEAD;
    c.font = past ? DARK : WHITE;
    c.alignment = { horizontal: col > fixed.length ? 'center' : 'left' };
  });
  ws.getColumn(1).width = 28;
  for (let i = 2; i <= fixed.length; i++) ws.getColumn(i).width = 12;
  for (let i = fixed.length + 1; i <= fixed.length + months.length; i++) ws.getColumn(i).width = 12;
  return row;
}

/**
 * Merges runs of rows below `head` that repeat the same value in column `keyCol`.
 * Every column in `cols` is merged over the same rows (e.g. the name and its share).
 */
function mergeRuns(ws, head, keyCol, cols) {
  const key = (r) => ws.getRow(r).getCell(keyCol).value;
  let start = head + 1;
  for (let r = head + 2; r <= ws.rowCount + 1; r++) {
    if (r <= ws.rowCount && key(r) === key(start)) continue;
    for (const c of cols) {
      if (r - 1 > start) ws.mergeCells(start, c, r - 1, c);
      const cell = ws.getCell(start, c);
      cell.alignment = { ...(cell.alignment || {}), vertical: 'middle' };
    }
    start = r;
  }
}

/** Excel sheet names: max 31 characters, no []:*?/\ and unique in the workbook. */
function sheetNamer() {
  const used = new Set();
  return (prefix, name) => {
    const base = `${prefix}${name}`.replace(/[[\]:*?/\\]/g, '_').replace(/^'+|'+$/g, '').slice(0, 31) || 'Sheet';
    let n = base;
    for (let i = 2; used.has(n.toLowerCase()); i++) {
      const suffix = ` (${i})`;
      n = base.slice(0, 31 - suffix.length) + suffix;
    }
    used.add(n.toLowerCase());
    return n;
  };
}

function materialSheet(ws, mat, range) {
  const months = clip(mat.months, range);
  ws.addRow([mat.name]).font = { bold: true, size: 14 };

  // Baselines first, so the reference for Cum% is visible without scrolling.
  const bh = ws.addRow(['Baseline price', 'Effective from', 'Ended']);
  bh.eachCell((c) => { c.fill = HEAD; c.font = WHITE; });
  if (!mat.baselines.length) ws.addRow(['No baseline set']).font = { italic: true, color: { argb: 'FF808080' } };
  for (const b of mat.baselines) {
    const r = ws.addRow([b.label || b.price, label(b.start_ym), label(b.end_ym || '9999-12')]);
    r.getCell(1).numFmt = USD;
    r.getCell(1).alignment = { horizontal: 'left' };
  }
  ws.addRow([]);

  const head = headRow(ws, ['Incident', 'Metric'], months);
  const baselineAt = (ym) => mat.baseline_by_month[ym] ?? null;
  for (const inc of mat.incidents) {
    const cells = months.map((ym) => inc.cells[ym]);
    const r = ws.addRow([inc.name, 'Price', ...cells.map((c) => c.price)]);
    usdCells(r, 3);
    if (inc.is_hp) r.font = { bold: true };
    pctCells(ws.addRow([inc.name, 'MoM%', ...cells.map((c) => c.mom)]), 3);
    pctCells(ws.addRow([inc.name, 'Cum%', ...cells.map((c) => c.cum)]), 3);
    quarterRow(ws, [inc.name, 'Avg. QoQ'], cells);
    if (inc.is_hp) {
      usdCells(ws.addRow([inc.name, 'Baseline', ...months.map(baselineAt)]), 3);
      ws.addRow([inc.name, 'Method', ...cells.map((c) => methodLabel(mat, c))]);
    } else if (inc.carry_forward) {
      ws.addRow([inc.name, 'Carried', ...cells.map((c) => (c.carried ? 'carried forward' : null))]);
    }
  }
  mergeRuns(ws, head.number, 1, [1]);
  ws.getColumn(2).width = 16;
  ws.getColumn(3).width = Math.max(ws.getColumn(3).width || 0, 12);
  // Keep the header in view; with a long baseline list only the first columns stay fixed.
  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: head.number <= 12 ? head.number : 0 }];
}

function compositeSheet(ws, title, comp, itemLabel, range) {
  const months = clip(comp.months, range);
  ws.addRow([title]).font = { bold: true, size: 14 };
  ws.addRow([]);
  const head = headRow(ws, [itemLabel, 'Share %', 'Metric'], months);
  head.getCell(2).alignment = CENTER;
  const add = (name, pct, src, bold) => {
    for (const [key, metric] of [['mom', 'MoM%'], ['cum', 'Cum%']]) {
      const r = ws.addRow([name, pct, metric, ...months.map((ym) => src[ym][key])]);
      shareCell(r.getCell(2));
      if (bold) r.font = { bold: true };
      pctCells(r, 4, bold);
    }
    shareCell(quarterRow(ws, [name, pct, 'Avg. QoQ'], months.map((ym) => src[ym]), bold).getCell(2));
  };
  add('Total', null, comp.total, true);
  for (const r of comp.rows) add(r.name, r.pct, r.cells, false);
  mergeRuns(ws, head.number, 1, [1, 2]);
  ws.views = [{ state: 'frozen', xSplit: 3, ySplit: head.number }];
}

/**
 * First sheet of a Feature Value file: every material with its share of the whole
 * Feature Value (BOM %). Each comparison adds two columns under a merged heading:
 *   Material cost up %        = average HP price of the compared period against the base period
 *                               (each period is a run of fiscal quarters or of months)
 *   FV cost up % (Estimated)  = Material cost up % x BOM %
 */
const spanLabel = (s) => (s.unit === 'm' ? monthSpanLabel : quarterSpanLabel)(s.from, s.to);

function summarySheet(ws, bundle, comparisons) {
  const fixed = ['Component', 'Material', 'BOM %'];
  const two = comparisons.length > 0; // two header rows only when there is something to group
  const top = ws.addRow([...fixed]);
  if (two) {
    const sub = ws.addRow([]);
    fixed.forEach((_, i) => ws.mergeCells(1, i + 1, 2, i + 1));
    comparisons.forEach((c, i) => {
      const col = fixed.length + 1 + i * 2;
      top.getCell(col).value = `${spanLabel(c.base)} vs ${spanLabel(c.other)}`;
      ws.mergeCells(1, col, 1, col + 1);
      sub.getCell(col).value = 'Material cost up %';
      sub.getCell(col + 1).value = ['FV cost up %', '(Estimated)'].join(String.fromCharCode(10));
    });
  }
  const headRows = two ? 2 : 1;
  for (let r = 1; r <= headRows; r++)
    for (let c = 1; c <= fixed.length + comparisons.length * 2; c++) {
      const cell = ws.getCell(r, c);
      cell.fill = HEAD;
      cell.font = WHITE;
      cell.alignment = c >= 3 ? { ...CENTER, wrapText: true } : { vertical: 'middle' };
    }
  if (two) ws.getRow(2).height = 32;

  const byId = new Map(bundle.materials.map((m) => [m.id, m]));
  const average = (mat, { from, to }) => {
    const cells = mat?.incidents.find((i) => i.is_hp)?.cells || {};
    const vals = (mat?.months || []).filter((ym) => ym >= from && ym <= to).map((ym) => cells[ym].price).filter((v) => v != null);
    return vals.length ? vals.reduce((x, y) => x + y, 0) / vals.length : null;
  };
  const signed = (cell, value, fmt) => {
    cell.value = value;
    cell.numFmt = fmt;
    cell.alignment = CENTER;
    const shown = value == null ? 0 : Math.round(value * 100000);
    if (shown) cell.font = { color: { argb: shown > 0 ? UP : DOWN } };
  };
  for (const c of bundle.components)
    for (const m of c.parts) {
      // BOM % = material share in the component x component share in the Feature Value.
      const bom = (c.pct * m.pct) / 10000;
      const row = ws.addRow([c.name, m.name, Math.round(bom * 1000000) / 10000]);
      shareCell(row.getCell(3));
      comparisons.forEach((cmp, i) => {
        const base = average(byId.get(m.id), cmp.base);
        const other = average(byId.get(m.id), cmp.other);
        const up = base != null && other != null && base !== 0 ? (other - base) / base : null;
        const col = fixed.length + 1 + i * 2;
        signed(row.getCell(col), up, '+0.0%;-0.0%;0.0%');
        signed(row.getCell(col + 1), up == null ? null : up * bom, '+0.00%;-0.00%;0.00%');
      });
    }
  mergeRuns(ws, headRows, 1, [1]);
  for (let i = 1; i <= 3; i++) {
    let len = 0;
    ws.getColumn(i).eachCell((c) => { len = Math.max(len, String(c.text ?? '').length); });
    ws.getColumn(i).width = Math.min(Math.max(len + 3, 10), 32);
  }
  for (let i = 0; i < comparisons.length * 2; i++) ws.getColumn(fixed.length + 1 + i).width = 21;
  // Grid lines around every cell of the table.
  const line = { style: 'thin', color: { argb: 'FF6B7280' } };
  for (let r = 1; r <= ws.rowCount; r++)
    for (let c = 1; c <= fixed.length + comparisons.length * 2; c++)
      ws.getCell(r, c).border = { top: line, left: line, bottom: line, right: line };
  ws.views = [{ state: 'frozen', xSplit: two ? 3 : 0, ySplit: headRows }];
}

/** Small tables: what the Feature Value is made of, then what each Key component is made of. */
function compositionSheet(ws, bundle) {
  const table = (cols, rows) => {
    if (ws.rowCount) ws.addRow([]);
    const head = ws.addRow(cols);
    head.eachCell((c) => { c.fill = HEAD; c.font = WHITE; });
    head.getCell(3).alignment = CENTER;
    for (const r of rows) shareCell(ws.addRow(r).getCell(3));
    mergeRuns(ws, head.number, 1, [1]);
  };
  const kc = (name, parts) => parts.map((m) => [name, m.name, m.pct]);
  if (bundle.components.length) {
    table(['Feature Value', 'Key component', 'Share %'], bundle.components.map((c) => [bundle.name, c.name, c.pct]));
    table(['Key component', 'Material', 'Share %'], bundle.components.flatMap((c) => kc(c.name, c.parts)));
  } else {
    table(['Key component', 'Material', 'Share %'], kc(bundle.name, bundle.parts));
  }
  // Columns only as wide as their longest text.
  for (let i = 1; i <= 3; i++) {
    let len = 0;
    ws.getColumn(i).eachCell((c) => { len = Math.max(len, String(c.text ?? '').length); });
    ws.getColumn(i).width = Math.min(Math.max(len + 3, 9), 32);
  }
}

export async function exportMaterial(mat, range) {
  const wb = new ExcelJS.Workbook();
  materialSheet(wb.addWorksheet(sheetNamer()('', mat.name)), mat, range);
  return wb.xlsx.writeBuffer();
}

/**
 * bundle = { label, childLabel, name, result, parts:[{name,pct}],
 *            components:[{name,pct,result,parts:[{name,pct}]}]  (Feature Value only),
 *            materials:[computed material] }
 */
export async function exportComposite(bundle, range, comparisons = []) {
  const wb = new ExcelJS.Workbook();
  const name = sheetNamer();
  const isFv = bundle.components.length > 0;
  if (isFv) summarySheet(wb.addWorksheet(name('', 'Summary')), bundle, comparisons);
  compositeSheet(wb.addWorksheet(name(isFv ? 'FV - ' : 'KC - ', bundle.name)), `${bundle.label}: ${bundle.name}`, bundle.result, bundle.childLabel, range);
  for (const c of bundle.components)
    compositeSheet(wb.addWorksheet(name('KC - ', c.name)), `Key component: ${c.name}`, c.result, 'Material', range);
  for (const m of bundle.materials) materialSheet(wb.addWorksheet(name('RM - ', m.name)), m, range);
  compositionSheet(wb.addWorksheet(name('', 'Composition')), bundle);
  return wb.xlsx.writeBuffer();
}
