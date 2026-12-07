import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { exec } from 'node:child_process';
import { ROOT, all, get, run, tx, openDb, closeDb } from './db.js';
import { state, acquire, release, status } from './lock.js';
import { buildTemplate, runImport } from './import.js';
import {
  METHODS, MULTI_SOURCE, BASELINE_KINDS, BASELINE_CALCS, ruleStartsOnPeriod, isQuarterEdge, ymAdd, ymRange, currentYm,
  computeMaterial, materialSummary, materialItem, computeComposite, compositeItem,
} from './calc.js';
import { exportMaterial, exportComposite } from './export.js';

const PORT = Number(process.env.PORT) || 5177;
const YM = /^\d{4}-(0[1-9]|1[0-2])$/;

class HttpError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}
const bad = (msg, status = 400) => { throw new HttpError(status, msg); };
const cleanName = (v, what) => {
  const s = String(v ?? '').trim();
  if (!s) bad(`${what} name is required`);
  return s;
};
const unique = (fn, what) => {
  try { return fn(); } catch (e) {
    if (String(e.message).includes('UNIQUE')) bad(`${what} name already exists`);
    throw e;
  }
};

// ---------- materials ----------
function ensureMonths(m) {
  if (!m.start_ym) return;
  const have = new Map(all('SELECT ym, method, sources FROM hp_methods WHERE material_id=?', m.id).map((r) => [r.ym, r]));
  for (const ym of ymRange(m.start_ym, m.end_ym)) {
    if (have.has(ym)) continue;
    // A new month inherits the Set-price method of the month before it.
    const prev = have.get(ymAdd(ym, -1));
    const row = { ym, method: prev?.method || 'manual', sources: prev?.sources || '[]' };
    run('INSERT INTO hp_methods (material_id, ym, method, sources) VALUES (?,?,?,?)', m.id, ym, row.method, row.sources);
    have.set(ym, row);
  }
}

/** Every material grows a new column when a new calendar month starts. */
function autoExtend() {
  const cur = currentYm();
  const stale = all('SELECT * FROM materials WHERE start_ym IS NOT NULL AND end_ym < ?', cur);
  if (!stale.length) return;
  tx(() => {
    for (const m of stale) {
      run('UPDATE materials SET end_ym=? WHERE id=?', cur, m.id);
      ensureMonths({ ...m, end_ym: cur });
    }
  });
}

function materialRow(id) {
  return get('SELECT * FROM materials WHERE id=?', id) || bad('Material not found', 404);
}

function loadMaterial(id) {
  const material = materialRow(id);
  const incidents = all('SELECT * FROM incidents WHERE material_id=? ORDER BY is_hp DESC, id', id);
  const prices = {};
  for (const r of all('SELECT p.* FROM prices p JOIN incidents i ON i.id=p.incident_id WHERE i.material_id=?', id))
    (prices[r.incident_id] ??= {})[r.ym] = r.price;
  const methods = {};
  for (const r of all('SELECT * FROM hp_methods WHERE material_id=?', id))
    methods[r.ym] = { method: r.method, sources: JSON.parse(r.sources) };
  const baselines = all('SELECT * FROM baselines WHERE material_id=? ORDER BY start_ym', id);
  return computeMaterial({ material, incidents, prices, methods, baselines });
}

// ---------- composites (Key component = materials, FV = components) ----------
const KINDS = {
  components: { table: 'components', link: 'component_materials', fk: 'component_id', child: 'material_id', label: 'Key component', childLabel: 'Material' },
  fvs: { table: 'fvs', link: 'fv_components', fk: 'fv_id', child: 'component_id', label: 'Feature Value', childLabel: 'Key component' },
};

function loadComposite(kind, id, cache = new Map()) {
  const key = `${kind}:${id}`;
  if (cache.has(key)) return cache.get(key);
  const k = KINDS[kind];
  const row = get(`SELECT * FROM ${k.table} WHERE id=?`, id) || bad(`${k.label} not found`, 404);
  const links = all(`SELECT ${k.child} AS child, pct FROM ${k.link} WHERE ${k.fk}=? ORDER BY rowid`, id);
  const parts = links.map((l) => {
    if (kind === 'components') {
      const mk = `m:${l.child}`;
      if (!cache.has(mk)) cache.set(mk, loadMaterial(l.child));
      return { item: materialItem(cache.get(mk)), pct: l.pct };
    }
    const c = loadComposite('components', l.child, cache);
    return { item: compositeItem(c.id, c.name, c.result), pct: l.pct };
  });
  const out = { id: row.id, name: row.name, result: computeComposite(parts) };
  cache.set(key, out);
  return out;
}

/** Optional ?from=YYYY-MM&to=YYYY-MM on the export links. */
function exportRange(req) {
  const { from, to } = req.query;
  for (const v of [from, to]) if (v != null && !YM.test(v)) bad('Invalid month');
  if (from && to && from > to) bad('The start month must not be after the end month');
  return { from: from || null, to: to || null };
}

/**
 * Optional comparisons on a Feature Value export, one per "cmp" parameter:
 *   cmp=q:2023-11:2024-04:m:2026-08:2026-09  (base unit:from:to, then compared unit:from:to)
 * Unit q is a run of whole fiscal quarters, unit m is any run of months.
 * The older form cmp=from:to:from:to means quarters on both sides.
 */
function exportComparisons(req) {
  const raw = [req.query.cmp ?? []].flat();
  if (raw.length > 30) bad('Too many comparisons');
  return raw.map((v) => {
    let p = String(v).split(':');
    if (p.length === 4) p = ['q', p[0], p[1], 'q', p[2], p[3]];
    if (p.length !== 6) bad('Invalid comparison');
    const side = ([unit, from, to]) => {
      if (!['q', 'm'].includes(unit) || !YM.test(from) || !YM.test(to) || from > to) bad('Invalid comparison');
      if (unit === 'q' && (!isQuarterEdge(from, 'start') || !isQuarterEdge(to, 'end')))
        bad('A quarter comparison must use whole fiscal quarters');
      return { unit, from, to };
    };
    return { base: side(p.slice(0, 3)), other: side(p.slice(3)) };
  });
}

/** Everything an export of a Key component / Feature Value needs, including what sits underneath it. */
function exportBundle(kind, id) {
  const k = KINDS[kind];
  const cache = new Map();
  const top = loadComposite(kind, id, cache);
  const links = (kd, pid) => all(`SELECT ${KINDS[kd].child} AS child, pct FROM ${KINDS[kd].link} WHERE ${KINDS[kd].fk}=? ORDER BY rowid`, pid);
  const materials = new Map();
  const matParts = (cid) => links('components', cid).map((l) => {
    const m = cache.get(`m:${l.child}`);
    materials.set(m.id, m);
    return { id: m.id, name: m.name, pct: l.pct };
  });
  const base = { label: k.label, childLabel: k.childLabel, name: top.name, result: top.result };
  if (kind === 'components') return { ...base, parts: matParts(top.id), components: [], materials: [...materials.values()] };
  const components = links('fvs', top.id).map((l) => {
    const c = cache.get(`components:${l.child}`);
    return { name: c.name, pct: l.pct, result: c.result, parts: matParts(c.id) };
  });
  return { ...base, parts: components.map((c) => ({ name: c.name, pct: c.pct })), components, materials: [...materials.values()] };
}

const compositeJson = ({ id, name, result: r }) => ({
  id, name, months: r.months, rows: r.rows, total: r.total, last_ym: r.last_ym,
  current_ym: currentYm(),
});

function saveLinks(kind, id, items) {
  const k = KINDS[kind];
  if (!Array.isArray(items) || !items.length) bad(`Select at least one ${k.childLabel}`);
  const childTable = kind === 'components' ? 'materials' : 'components';
  const seen = new Set();
  run(`DELETE FROM ${k.link} WHERE ${k.fk}=?`, id);
  for (const it of items) {
    const cid = Number(it.id);
    const pct = Number(it.pct);
    if (!get(`SELECT id FROM ${childTable} WHERE id=?`, cid)) bad(`${k.childLabel} not found`);
    if (seen.has(cid)) bad(`Duplicate ${k.childLabel}`);
    if (it.pct === '' || it.pct == null || !Number.isFinite(pct) || pct <= 0) bad('Every percentage must be a number greater than 0');
    seen.add(cid);
    run(`INSERT INTO ${k.link} (${k.fk}, ${k.child}, pct) VALUES (?,?,?)`, id, cid, pct);
  }
}

// ---------- app ----------
const app = express();
app.use(express.json({ limit: '5mb' }));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.path.startsWith('/session')) return next();
  if (state.mode === 'edit') { autoExtend(); return next(); }
  if (req.method !== 'GET') return res.status(403).json({ error: 'View only: somebody else is editing, so changes cannot be saved.' });
  // Viewers open the synced database only for the duration of a request.
  openDb(true);
  res.on('close', closeDb);
  next();
});

// ---------- session: who may edit ----------
// Each open browser tab pings with its own id. When the last tab is closed the program
// stops by itself and gives the edit lock back (only when started through start.bat).
const AUTO_EXIT = process.env.AUTO_EXIT === '1';
const clients = new Map(); // tab id -> last ping (ms)
const CLIENT_TTL = 150 * 1000; // background tabs are throttled to about one ping a minute
const shutdown = () => { try { release(); } finally { process.exit(0); } };
const liveClients = () => {
  for (const [id, t] of clients) if (Date.now() - t > CLIENT_TTL) clients.delete(id);
  return clients.size;
};
if (AUTO_EXIT) {
  let seen = false;
  setInterval(() => {
    if (clients.size) seen = true;
    if (seen && !liveClients()) { console.log('Browser closed - stopping.'); shutdown(); }
  }, 5000);
}

app.get('/api/session', (req, res) => {
  if (req.query.client) clients.set(String(req.query.client), Date.now());
  res.json(status());
});
app.post('/api/session/bye', (req, res) => {
  const id = String(req.query.client || '');
  const left = Date.now();
  res.json({ ok: true });
  // Wait a moment: a page refresh or a file download is not a real goodbye.
  setTimeout(() => { if ((clients.get(id) || 0) <= left) clients.delete(id); }, 12000);
});
app.post('/api/session/takeover', (req, res) => {
  const r = acquire({ force: !!req.body.force, ignoreSync: !!req.body.ignoreSync });
  if (!r.ok) return res.status(409).json(r);
  res.json(status());
});
app.post('/api/session/logout', (req, res) => {
  release();
  res.json({ ok: true });
  setTimeout(shutdown, 300);
});

const sendXlsx = (res, name, buf) => {
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}.xlsx`);
  res.send(Buffer.from(buf));
};

app.get('/api/materials', (req, res) => {
  res.json(all('SELECT id FROM materials ORDER BY name').map((r) => materialSummary(loadMaterial(r.id))));
});

app.post('/api/materials', (req, res) => {
  const name = cleanName(req.body.name, 'Material');
  const id = tx(() => unique(() => {
    const r = run('INSERT INTO materials (name) VALUES (?)', name);
    run('INSERT INTO incidents (material_id, name, is_hp) VALUES (?, ?, 1)', r.lastInsertRowid, 'HP');
    return Number(r.lastInsertRowid);
  }, 'Material'));
  res.json({ id });
});

app.get('/api/materials/template', async (req, res) => {
  sendXlsx(res, 'Raw material price import template', await buildTemplate());
});
const xlsxBody = express.raw({ type: 'application/octet-stream', limit: '20mb' });
for (const step of ['preview', 'apply'])
  app.post(`/api/materials/import/${step}`, xlsxBody, async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) bad('Choose an .xlsx file');
    res.json(await runImport(req.body, { apply: step === 'apply', ensureMonths }));
  });

app.get('/api/materials/:id', (req, res) => res.json(loadMaterial(req.params.id)));

// Copy of a material under a new name: range, incidents, prices, HP methods and baselines.
app.post('/api/materials/:id/copy', (req, res) => {
  const src = materialRow(req.params.id);
  const name = cleanName(req.body.name, 'Material');
  const id = tx(() => {
    const nid = Number(unique(() => run('INSERT INTO materials (name, start_ym, end_ym) VALUES (?,?,?)', name, src.start_ym, src.end_ym), 'Material').lastInsertRowid);
    const map = new Map(); // old incident id -> new incident id
    for (const inc of all('SELECT * FROM incidents WHERE material_id=? ORDER BY id', src.id)) {
      const iid = Number(run('INSERT INTO incidents (material_id, name, is_hp, carry_forward) VALUES (?,?,?,?)', nid, inc.name, inc.is_hp, inc.carry_forward).lastInsertRowid);
      map.set(inc.id, iid);
      run('INSERT INTO prices (incident_id, ym, price) SELECT ?, ym, price FROM prices WHERE incident_id=?', iid, inc.id);
    }
    for (const h of all('SELECT * FROM hp_methods WHERE material_id=?', src.id)) {
      const sources = JSON.parse(h.sources).map((x) => map.get(x)).filter(Boolean);
      run('INSERT INTO hp_methods (material_id, ym, method, sources) VALUES (?,?,?,?)', nid, h.ym, h.method, JSON.stringify(sources));
    }
    run('INSERT INTO baselines (material_id, price, start_ym, end_ym, kind, calc) SELECT ?, price, start_ym, end_ym, kind, calc FROM baselines WHERE material_id=?', nid, src.id);
    return nid;
  });
  res.json({ id });
});

app.patch('/api/materials/:id', (req, res) => {
  materialRow(req.params.id);
  const name = cleanName(req.body.name, 'Material');
  unique(() => run('UPDATE materials SET name=? WHERE id=?', name, req.params.id), 'Material');
  res.json({ ok: true });
});

app.delete('/api/materials/:id', (req, res) => {
  const used = all('SELECT c.name FROM component_materials cm JOIN components c ON c.id=cm.component_id WHERE cm.material_id=?', req.params.id);
  if (used.length) bad(`Cannot delete: used by Key component ${used.map((u) => u.name).join(', ')}`, 409);
  run('DELETE FROM materials WHERE id=?', req.params.id);
  res.json({ ok: true });
});

app.post('/api/materials/:id/range', (req, res) => {
  const m = materialRow(req.params.id);
  if (m.start_ym) bad('The date range is already set. Use + to add months.');
  const { start_ym, end_ym } = req.body;
  const cur = currentYm();
  if (!YM.test(start_ym || '')) bad('Start month is required');
  if (end_ym && !YM.test(end_ym)) bad('Invalid end month');
  if (end_ym && end_ym < cur) bad('End month must be the current month or later');
  const end = end_ym || (start_ym > cur ? start_ym : cur);
  if (start_ym > end) bad('Start month must not be after the end month');
  tx(() => {
    run('UPDATE materials SET start_ym=?, end_ym=? WHERE id=?', start_ym, end, m.id);
    ensureMonths({ ...m, start_ym, end_ym: end });
  });
  res.json({ ok: true });
});

app.post('/api/materials/:id/extend', (req, res) => {
  const m = materialRow(req.params.id);
  if (!m.start_ym) bad('Set the date range first');
  const { side, ym } = req.body;
  if (!YM.test(ym || '')) bad('Pick a month');
  if (side === 'right') {
    if (ym <= m.end_ym) bad('Pick a month after the last existing month');
    m.end_ym = ym;
  } else if (side === 'left') {
    if (ym >= m.start_ym) bad('Pick a month before the first existing month');
    m.start_ym = ym;
  } else bad('Invalid side');
  if (ymRange(m.start_ym, m.end_ym).length > 600) bad('Range is too long');
  tx(() => {
    run('UPDATE materials SET start_ym=?, end_ym=? WHERE id=?', m.start_ym, m.end_ym, m.id);
    ensureMonths(m);
  });
  res.json({ ok: true });
});

app.post('/api/materials/:id/incidents', (req, res) => {
  const m = materialRow(req.params.id);
  if (!m.start_ym) bad('Set the date range before adding incidents');
  const name = cleanName(req.body.name, 'Incident');
  const r = unique(() => run('INSERT INTO incidents (material_id, name) VALUES (?,?)', m.id, name), 'Incident');
  res.json({ id: Number(r.lastInsertRowid) });
});

const incidentRow = (id) => get('SELECT * FROM incidents WHERE id=?', id) || bad('Incident not found', 404);

app.patch('/api/incidents/:id', (req, res) => {
  const inc = incidentRow(req.params.id);
  if (inc.is_hp) bad('The HP incident cannot be renamed');
  const name = cleanName(req.body.name, 'Incident');
  unique(() => run('UPDATE incidents SET name=? WHERE id=?', name, inc.id), 'Incident');
  res.json({ ok: true });
});

app.delete('/api/incidents/:id', (req, res) => {
  const inc = incidentRow(req.params.id);
  if (inc.is_hp) bad('The HP incident cannot be deleted');
  tx(() => {
    for (const r of all('SELECT ym, sources FROM hp_methods WHERE material_id=?', inc.material_id)) {
      const src = JSON.parse(r.sources);
      if (src.includes(inc.id))
        run('UPDATE hp_methods SET sources=? WHERE material_id=? AND ym=?', JSON.stringify(src.filter((x) => x !== inc.id)), inc.material_id, r.ym);
    }
    run('DELETE FROM incidents WHERE id=?', inc.id);
  });
  res.json({ ok: true });
});

app.put('/api/materials/:id/prices', (req, res) => {
  const m = materialRow(req.params.id);
  const ids = new Set(all('SELECT id FROM incidents WHERE material_id=?', m.id).map((r) => r.id));
  const cells = req.body.cells || [];
  tx(() => {
    for (const c of cells) {
      if (!ids.has(c.incident_id)) bad('Incident does not belong to this material');
      if (!YM.test(c.ym || '') || c.ym < m.start_ym || c.ym > m.end_ym) bad('Month is outside the range');
      if (c.price === null || c.price === '') {
        run('DELETE FROM prices WHERE incident_id=? AND ym=?', c.incident_id, c.ym);
        continue;
      }
      const p = Number(c.price);
      if (!Number.isFinite(p) || p < 0) bad(`Invalid price for ${c.ym}`);
      run('INSERT INTO prices (incident_id, ym, price) VALUES (?,?,?) ON CONFLICT(incident_id, ym) DO UPDATE SET price=excluded.price', c.incident_id, c.ym, p);
    }
  });
  res.json({ ok: true });
});

app.put('/api/materials/:id/hp-method', (req, res) => {
  const m = materialRow(req.params.id);
  const { yms, method } = req.body;
  if (!METHODS.includes(method)) bad('Invalid method');
  if (!Array.isArray(yms) || !yms.length) bad('Select at least one HP cell');
  const valid = new Set(all('SELECT id FROM incidents WHERE material_id=? AND is_hp=0', m.id).map((r) => r.id));
  let sources = [];
  if (MULTI_SOURCE.includes(method) || method === 'incident') {
    sources = [...new Set((req.body.sources || []).map(Number))];
    if (!sources.length) bad('Select at least one incident');
    if (method === 'incident' && sources.length !== 1) bad('Select exactly one incident');
    if (sources.some((s) => !valid.has(s))) bad('Invalid incident');
  }
  tx(() => {
    for (const ym of yms) {
      if (!YM.test(ym) || ym < m.start_ym || ym > m.end_ym) bad('Month is outside the range');
      run('INSERT INTO hp_methods (material_id, ym, method, sources) VALUES (?,?,?,?) ON CONFLICT(material_id, ym) DO UPDATE SET method=excluded.method, sources=excluded.sources', m.id, ym, method, JSON.stringify(sources));
    }
  });
  res.json({ ok: true });
});

app.put('/api/materials/:id/carry', (req, res) => {
  const m = materialRow(req.params.id);
  const ids = new Set((req.body.incident_ids || []).map(Number));
  tx(() => {
    for (const r of all('SELECT id FROM incidents WHERE material_id=? AND is_hp=0', m.id))
      run('UPDATE incidents SET carry_forward=? WHERE id=?', ids.has(r.id) ? 1 : 0, r.id);
  });
  res.json({ ok: true });
});

app.post('/api/materials/:id/baselines', (req, res) => {
  const m = materialRow(req.params.id);
  const price = Number(req.body.price);
  const { start_ym } = req.body;
  const kind = req.body.kind || 'fixed';
  // QoQ / HoH / YoY have no end month of their own: they run until a later baseline starts.
  const end_ym = kind === 'fixed' ? req.body.end_ym : null;
  if (!BASELINE_KINDS.includes(kind)) bad('Invalid baseline type');
  const rule = kind !== 'fixed';
  const calc = rule ? req.body.calc || 'average' : null;
  if (rule && !BASELINE_CALCS.includes(calc)) bad('Invalid calculation');
  if (!rule && (req.body.price === '' || req.body.price == null || !Number.isFinite(price) || price <= 0)) bad('Baseline price must be greater than 0');
  if (!YM.test(start_ym || '')) bad('Effective month is required');
  if (rule && !ruleStartsOnPeriod(kind, start_ym))
    bad({ qoq: 'A QoQ baseline must start in the first month of a fiscal quarter (November, February, May or August)',
      hoh: 'A HoH baseline must start in November or May', yoy: 'A YoY baseline must start in November' }[kind]);
  if (end_ym && (!YM.test(end_ym) || end_ym < start_ym)) bad('Ended month must not be before the effective month');
  tx(() => {
    run('DELETE FROM baselines WHERE material_id=? AND start_ym=?', m.id, start_ym);
    // A rule has no price of its own (0 is only a placeholder for the NOT NULL column).
    run('INSERT INTO baselines (material_id, price, start_ym, end_ym, kind, calc) VALUES (?,?,?,?,?,?)', m.id, rule ? 0 : price, start_ym, end_ym || null, kind, calc);
    // A baseline ends the month before the next one starts.
    const list = all('SELECT * FROM baselines WHERE material_id=? ORDER BY start_ym', m.id);
    for (let i = 0; i < list.length - 1; i++) {
      const cap = ymAdd(list[i + 1].start_ym, -1);
      if (!list[i].end_ym || list[i].end_ym > cap) run('UPDATE baselines SET end_ym=? WHERE id=?', cap, list[i].id);
    }
  });
  res.json({ ok: true });
});

app.delete('/api/baselines/:id', (req, res) => {
  run('DELETE FROM baselines WHERE id=?', req.params.id);
  res.json({ ok: true });
});

app.get('/api/materials/:id/export', async (req, res) => {
  const mat = loadMaterial(req.params.id);
  sendXlsx(res, `Material - ${mat.name}`, await exportMaterial(mat, exportRange(req)));
});

for (const kind of Object.keys(KINDS)) {
  const k = KINDS[kind];
  app.get(`/api/${kind}`, (req, res) => {
    const cache = new Map();
    res.json(all(`SELECT id FROM ${k.table} ORDER BY name`).map((r) => {
      const c = loadComposite(kind, r.id, cache);
      return { id: c.id, name: c.name, mom: c.result.mom, cum: c.result.cum, last_ym: c.result.last_ym };
    }));
  });
  app.post(`/api/${kind}`, (req, res) => {
    const name = cleanName(req.body.name, k.label);
    const id = tx(() => {
      const r = unique(() => run(`INSERT INTO ${k.table} (name) VALUES (?)`, name), k.label);
      saveLinks(kind, Number(r.lastInsertRowid), req.body.items);
      return Number(r.lastInsertRowid);
    });
    res.json({ id });
  });
  // Copy under a new name, with the same items and percentages.
  app.post(`/api/${kind}/:id/copy`, (req, res) => {
    get(`SELECT id FROM ${k.table} WHERE id=?`, req.params.id) || bad(`${k.label} not found`, 404);
    const name = cleanName(req.body.name, k.label);
    const id = tx(() => {
      const nid = Number(unique(() => run(`INSERT INTO ${k.table} (name) VALUES (?)`, name), k.label).lastInsertRowid);
      run(`INSERT INTO ${k.link} (${k.fk}, ${k.child}, pct) SELECT ?, ${k.child}, pct FROM ${k.link} WHERE ${k.fk}=? ORDER BY rowid`, nid, req.params.id);
      return nid;
    });
    res.json({ id });
  });
  app.get(`/api/${kind}/:id`, (req, res) => res.json(compositeJson(loadComposite(kind, req.params.id))));
  app.get(`/api/${kind}/:id/items`, (req, res) => {
    get(`SELECT id FROM ${k.table} WHERE id=?`, req.params.id) || bad(`${k.label} not found`, 404);
    res.json(all(`SELECT ${k.child} AS id, pct FROM ${k.link} WHERE ${k.fk}=? ORDER BY rowid`, req.params.id));
  });
  app.put(`/api/${kind}/:id`, (req, res) => {
    get(`SELECT id FROM ${k.table} WHERE id=?`, req.params.id) || bad(`${k.label} not found`, 404);
    const name = cleanName(req.body.name, k.label);
    tx(() => {
      unique(() => run(`UPDATE ${k.table} SET name=? WHERE id=?`, name, req.params.id), k.label);
      saveLinks(kind, Number(req.params.id), req.body.items);
    });
    res.json({ ok: true });
  });
  app.delete(`/api/${kind}/:id`, (req, res) => {
    if (kind === 'components') {
      const used = all('SELECT f.name FROM fv_components fc JOIN fvs f ON f.id=fc.fv_id WHERE fc.component_id=?', req.params.id);
      if (used.length) bad(`Cannot delete: used by Feature Value ${used.map((u) => u.name).join(', ')}`, 409);
    }
    run(`DELETE FROM ${k.table} WHERE id=?`, req.params.id);
    res.json({ ok: true });
  });
  app.get(`/api/${kind}/:id/export`, async (req, res) => {
    const b = exportBundle(kind, req.params.id);
    sendXlsx(res, `${k.label} - ${b.name}`, await exportComposite(b, exportRange(req), kind === 'fvs' ? exportComparisons(req) : []));
  });
  // What the export dialog needs: the months of the item, and the months its materials cover.
  app.get(`/api/${kind}/:id/export-info`, (req, res) => {
    const b = exportBundle(kind, req.params.id);
    const yms = b.materials.flatMap((m) => (m.months.length ? [m.months[0], m.months.at(-1)] : [])).sort();
    res.json({ name: b.name, months: b.result.months, material_span: yms.length ? { from: yms[0], to: yms.at(-1) } : null });
  });
}

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

const dist = path.join(ROOT, 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/.*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, req, res, next) => {
  if (!err.status) console.error(err);
  res.status(err.status || 500).json({ error: err.message || 'Server error' });
});

const url = `http://localhost:${PORT}`;
const open = () => { if (process.env.OPEN_BROWSER === '1') exec(`start "" ${url}`); };
app.listen(PORT, '127.0.0.1', (err) => {
  if (err) return; // handled by the error listener below
  const r = acquire();
  console.log(`Raw Material Tracker is running at ${url}`);
  console.log(r.ok ? 'Mode: EDIT. Use the Log out button in the page when you are done.' : `Mode: VIEW ONLY. ${r.error}`);
  open();
}).on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    // Another copy is using the port: reuse it only if it is this same version.
    fetch(`${url}/api/session`).then((r) => r.ok).catch(() => false).then((ok) => {
      if (ok) { console.log(`Already running at ${url}`); open(); }
      else console.log(`Port ${PORT} is used by an older copy of this program or by another program.
Close every other "Raw Material Tracker" window (or restart the PC) and run start.bat again.`);
    });
  }
  else console.error(e);
});

// Closing the window (or Ctrl+C) also gives the edit lock back.
for (const sig of ['SIGINT', 'SIGHUP', 'SIGBREAK', 'SIGTERM'])
  process.on(sig, () => { try { release(); } finally { process.exit(0); } });
