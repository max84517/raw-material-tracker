import ExcelJS from 'exceljs';
import { methodLabel } from './calc.js';

const label = (ym) => ym.replace('-', ' ');
const HEAD = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } };

function styleHeader(ws) {
  const row = ws.getRow(1);
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.eachCell((c) => { c.fill = HEAD; });
  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 1 }];
  ws.getColumn(1).width = 26;
  ws.getColumn(2).width = 12;
  for (let i = 3; i <= ws.columnCount; i++) ws.getColumn(i).width = 12;
}
const usdCells = (row, from) => {
  for (let i = from; i <= row.cellCount; i++) row.getCell(i).numFmt = '"$"#,##0.00';
};
// Percent cells: green when up, red when down (same meaning as on screen).
const UP = 'FF1E8E3E';
const DOWN = 'FFD93025';
const pctCells = (row, from) => {
  for (let i = from; i <= row.cellCount; i++) {
    const c = row.getCell(i);
    c.numFmt = '+0.0%;-0.0%;0.0%';
    const shown = typeof c.value === 'number' ? Math.round(c.value * 1000) : 0;
    if (shown) c.font = { ...(row.font || {}), color: { argb: shown > 0 ? UP : DOWN } };
  }
};

export async function exportMaterial(mat) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Prices');
  ws.addRow(['Incident', 'Metric', ...mat.months.map(label)]);
  for (const inc of mat.incidents) {
    const cells = mat.months.map((ym) => inc.cells[ym]);
    const r = ws.addRow([inc.name, 'Price', ...cells.map((c) => c.price)]);
    usdCells(r, 3);
    if (inc.is_hp) r.font = { bold: true };
    pctCells(ws.addRow([inc.name, 'MoM%', ...cells.map((c) => c.mom)]), 3);
    pctCells(ws.addRow([inc.name, 'Cum%', ...cells.map((c) => c.cum)]), 3);
    if (inc.is_hp) ws.addRow([inc.name, 'Method', ...cells.map((c) => methodLabel(mat, c))]);
    else if (inc.carry_forward)
      ws.addRow([inc.name, 'Carried', ...cells.map((c) => (c.carried ? 'carried forward' : null))]);
  }
  styleHeader(ws);

  const bs = wb.addWorksheet('Baselines');
  bs.addRow(['Baseline price', 'Effective month', 'Ended month']);
  for (const b of mat.baselines) bs.addRow([b.price, label(b.start_ym), label(b.end_ym || '9999-12')]);
  bs.getColumn(1).numFmt = '"$"#,##0.00';
  bs.getRow(1).font = { bold: true };
  bs.columns.forEach((c) => { c.width = 18; });
  return wb.xlsx.writeBuffer();
}

export async function exportComposite(comp, itemLabel) {
  const wb = new ExcelJS.Workbook();
  for (const [key, title] of [['mom', 'MoM%'], ['cum', 'Cum%']]) {
    const ws = wb.addWorksheet(title);
    ws.addRow([itemLabel, 'Share %', ...comp.months.map(label)]);
    const t = ws.addRow(['Total', null, ...comp.months.map((ym) => comp.total[ym][key])]);
    t.font = { bold: true };
    pctCells(t, 3);
    for (const r of comp.rows)
      pctCells(ws.addRow([r.name, r.pct, ...comp.months.map((ym) => r.cells[ym][key])]), 3);
    styleHeader(ws);
  }
  return wb.xlsx.writeBuffer();
}
