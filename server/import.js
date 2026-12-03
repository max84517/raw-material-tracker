// Mass import of raw material prices from an Excel file (wide layout, same as the screen):
//   Material | Incident | 2026 10 | 2026 11 | ...
import ExcelJS from 'exceljs';
import { all, get, run, tx } from './db.js';
import { ymAdd, ymRange, currentYm } from './calc.js';

const label = (ym) => ym.replace('-', ' ');
const pad = (n) => String(n).padStart(2, '0');

function plain(v) {
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) return v.result;
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return v.text;
    return null;
  }
  return v;
}
const text = (v) => String(plain(v) ?? '').trim();

function toYm(v) {
  v = plain(v);
  if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}`;
  const m = String(v ?? '').trim().match(/^(\d{4})\s*[-/. ]\s*(\d{1,2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12) return null;
  return `${m[1]}-${pad(+m[2])}`;
}

export async function buildTemplate() {
  const cur = currentYm();
  const mats = all('SELECT * FROM materials ORDER BY name');
  const ranged = mats.filter((m) => m.start_ym);
  const start = ranged.length ? ranged.map((m) => m.start_ym).sort()[0] : ymAdd(cur, -5);
  const end = [cur, ...ranged.map((m) => m.end_ym)].sort().at(-1);
  const months = ymRange(start, end);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Prices');
  ws.addRow(['Material', 'Incident', ...months.map(label)]);
  for (const m of mats) {
    const incs = all('SELECT * FROM incidents WHERE material_id=? AND is_hp=0 ORDER BY id', m.id);
    if (!incs.length) ws.addRow([m.name, '']);
    for (const inc of incs) {
      const prices = Object.fromEntries(all('SELECT ym, price FROM prices WHERE incident_id=?', inc.id).map((p) => [p.ym, p.price]));
      ws.addRow([m.name, inc.name, ...months.map((ym) => prices[ym] ?? null)]);
    }
  }
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } }; });
  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 1 }];
  ws.getColumn(1).width = 24;
  ws.getColumn(2).width = 24;
  for (let i = 3; i <= months.length + 2; i++) ws.getColumn(i).width = 11;

  const info = wb.addWorksheet('Instructions');
  info.getColumn(1).width = 110;
  [
    'How to use this template',
    '1. Fill in the "Prices" sheet: one row per Material + Incident, one column per month.',
    '2. Month headers look like "2026 10" (also accepted: 2026-10, 2026/10, or an Excel date).',
    '3. Empty cells are ignored: they never erase an existing price. To clear a price, use edit mode on the screen.',
    '4. A Material or Incident that does not exist yet is created automatically.',
    '5. Months outside the current range of a material are added automatically. You can add more month columns.',
    '6. An incident named "HP" sets the HP price, but it only shows in months whose Set price method is Manual.',
    '7. Upload the file with "Import prices" on the Raw material page. You get a preview before anything is saved.',
  ].forEach((t, i) => { info.addRow([t]); if (!i) info.getRow(1).font = { bold: true }; });
  return wb.xlsx.writeBuffer();
}

async function parse(buffer) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { return { fatal: 'Could not read the file. Upload an .xlsx file based on the template.' }; }
  const ws = wb.getWorksheet('Prices') || wb.worksheets[0];
  if (!ws) return { fatal: 'The file has no worksheet.' };
  const head = ws.getRow(1);
  if (text(head.getCell(1).value).toLowerCase() !== 'material' || text(head.getCell(2).value).toLowerCase() !== 'incident')
    return { fatal: 'The first two column headers must be "Material" and "Incident". Download the template to see the layout.' };

  const errors = [];
  const cols = []; // [{col, ym}]
  const seen = new Set();
  for (let c = 3; c <= ws.columnCount; c++) {
    const raw = head.getCell(c).value;
    if (text(raw) === '') continue;
    const ym = toYm(raw);
    if (!ym) errors.push(`Column ${c}: "${text(raw)}" is not a month (use e.g. 2026 10).`);
    else if (seen.has(ym)) errors.push(`Month ${label(ym)} appears more than once.`);
    else { seen.add(ym); cols.push({ col: c, ym }); }
  }
  if (!cols.length && !errors.length) return { fatal: 'The file has no month columns.' };

  const entries = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const material = text(row.getCell(1).value);
    const incident = text(row.getCell(2).value);
    const values = {};
    for (const { col, ym } of cols) {
      const v = plain(row.getCell(col).value);
      if (v == null || String(v).trim() === '') continue;
      const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim());
      if (!Number.isFinite(n) || n < 0) errors.push(`Row ${r}, ${label(ym)}: "${v}" is not a valid price.`);
      else values[ym] = n;
    }
    const hasValues = Object.keys(values).length > 0;
    if (!material && !incident && !hasValues) continue;
    if (!material) { errors.push(`Row ${r}: Material is empty.`); continue; }
    if (!incident) { if (hasValues) errors.push(`Row ${r}: Incident is empty.`); continue; }
    entries.push({ row: r, material, incident, values });
  }
  return { entries, errors };
}

/** Works out what the file would change; with apply=true (and no errors) also saves it. */
export async function runImport(buffer, { apply, ensureMonths }) {
  const parsed = await parse(buffer);
  if (parsed.fatal) return { errors: [parsed.fatal], fatal: true };
  const { entries, errors } = parsed;
  const cur = currentYm();
  const warnings = [];
  const out = { newMaterials: [], newIncidents: [], extensions: [], changes: [], added: 0, updated: 0, unchanged: 0 };

  const groups = new Map();
  const dup = new Set();
  for (const e of entries) {
    const mk = e.material.toLowerCase();
    const key = `${mk}|${e.incident.toLowerCase()}`;
    if (dup.has(key)) { errors.push(`Row ${e.row}: ${e.material} / ${e.incident} appears more than once.`); continue; }
    dup.add(key);
    if (!groups.has(mk)) groups.set(mk, { name: e.material, entries: [] });
    groups.get(mk).entries.push(e);
  }

  const ops = [];
  for (const g of groups.values()) {
    const m = get('SELECT * FROM materials WHERE name=?', g.name);
    const name = m?.name || g.name;
    const yms = [...new Set(g.entries.flatMap((e) => Object.keys(e.values)))].sort();
    if (!yms.length && !m?.start_ym) {
      warnings.push(`${name}: skipped because the file has no prices for it${m ? ' and it has no date range yet' : ''}.`);
      continue;
    }
    let start = m?.start_ym || null;
    let end = m?.end_ym || null;
    if (yms.length) {
      start = start && start < yms[0] ? start : yms[0];
      const last = yms.at(-1);
      end = end ? (end > last ? end : last) : (last > cur ? last : cur);
    }
    if (!m) out.newMaterials.push(name);
    else if (start !== m.start_ym || end !== m.end_ym)
      out.extensions.push({ material: name, from: m.start_ym ? `${label(m.start_ym)} – ${label(m.end_ym)}` : 'no range', to: `${label(start)} – ${label(end)}` });

    const incs = m ? all('SELECT * FROM incidents WHERE material_id=?', m.id) : [];
    const op = { material: m, name, start, end, items: [] };
    for (const e of g.entries) {
      const isHp = e.incident.toLowerCase() === 'hp';
      const inc = incs.find((i) => i.name.toLowerCase() === e.incident.toLowerCase());
      if (!inc && !isHp) out.newIncidents.push({ material: name, incident: e.incident });
      if (isHp && Object.keys(e.values).length)
        warnings.push(`${name}: HP prices only show in months whose Set price method is Manual.`);
      const old = inc ? Object.fromEntries(all('SELECT ym, price FROM prices WHERE incident_id=?', inc.id).map((p) => [p.ym, p.price])) : {};
      const cells = [];
      for (const [ym, price] of Object.entries(e.values)) {
        if (old[ym] === price) { out.unchanged++; continue; }
        if (old[ym] == null) out.added++; else out.updated++;
        out.changes.push({ material: name, incident: inc?.name || (isHp ? 'HP' : e.incident), ym, old: old[ym] ?? null, new: price });
        cells.push({ ym, price });
      }
      op.items.push({ incident: inc, incidentName: e.incident, isHp, cells });
    }
    ops.push(op);
  }

  const result = {
    ...out, errors, warnings: [...new Set(warnings)],
    totalChanges: out.changes.length, changes: out.changes.slice(0, 300),
    nothing: !out.changes.length && !out.newMaterials.length && !out.newIncidents.length && !out.extensions.length,
    applied: false,
  };
  if (!apply || errors.length || result.nothing) return result;

  tx(() => {
    for (const op of ops) {
      let m = op.material;
      if (!m) {
        const r = run('INSERT INTO materials (name, start_ym, end_ym) VALUES (?,?,?)', op.name, op.start, op.end);
        m = { id: Number(r.lastInsertRowid) };
        run("INSERT INTO incidents (material_id, name, is_hp) VALUES (?, 'HP', 1)", m.id);
      } else {
        run('UPDATE materials SET start_ym=?, end_ym=? WHERE id=?', op.start, op.end, m.id);
      }
      ensureMonths({ id: m.id, start_ym: op.start, end_ym: op.end });
      for (const it of op.items) {
        let id = it.incident?.id;
        if (!id && it.isHp) id = get('SELECT id FROM incidents WHERE material_id=? AND is_hp=1', m.id).id;
        if (!id) id = Number(run('INSERT INTO incidents (material_id, name) VALUES (?,?)', m.id, it.incidentName).lastInsertRowid);
        for (const c of it.cells)
          run('INSERT INTO prices (incident_id, ym, price) VALUES (?,?,?) ON CONFLICT(incident_id, ym) DO UPDATE SET price=excluded.price', id, c.ym, c.price);
      }
    }
  });
  result.applied = true;
  return result;
}
