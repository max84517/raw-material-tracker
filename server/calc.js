// Pure calculation engine: no DB access here.

export const METHODS = ['manual', 'average', 'min', 'max', 'median', 'incident', 'keep'];
export const MULTI_SOURCE = ['average', 'min', 'max', 'median'];

export const ymAdd = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};
export const ymRange = (a, b) => {
  const r = [];
  for (let c = a; c <= b; c = ymAdd(c, 1)) r.push(c);
  return r;
};
export const currentYm = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

const median = (v) => {
  const s = [...v].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

// HP fiscal year starts in November: Q1 Nov-Jan, Q2 Feb-Apr, Q3 May-Jul, Q4 Aug-Oct.
// H1 = Q1 + Q2 (Nov-Apr), H2 = Q3 + Q4 (May-Oct).
export const BASELINE_KINDS = ['fixed', 'qoq', 'hoh', 'yoy'];
// Rule baselines: [short name, months in the period, what the period is called].
const RULES = { qoq: ['QoQ', 3, 'quarter'], hoh: ['HoH', 6, 'half-year'], yoy: ['YoY', 12, 'fiscal year'] };
export const BASELINE_CALCS = ['average', 'median', 'max', 'min'];
const fiscalIndex = (ym) => (Number(ym.slice(5)) + 1) % 12; // Nov = 0 ... Oct = 11
export const fiscalQuarter = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `FY${String(m >= 11 ? y + 1 : y).slice(2)} Q${Math.floor(fiscalIndex(ym) / 3) + 1}`;
};
/** True when ym is the first (edge 'start') or last (edge 'end') month of a fiscal quarter. */
export const isQuarterEdge = (ym, edge) => fiscalIndex(ym) % 3 === (edge === 'end' ? 2 : 0);
/** "FY24Q1-FY24Q2" for a run of whole quarters, "FY24Q1" for a single one. */
export const quarterSpanLabel = (from, to) => {
  const a = fiscalQuarter(from).replace(' ', '');
  const b = fiscalQuarter(to).replace(' ', '');
  return a === b ? a : `${a}-${b}`;
};
/** "2026/08-2026/10" for a run of months, "2026/08" for a single one. */
export const monthSpanLabel = (from, to) => {
  const a = from.replace('-', '/');
  const b = to.replace('-', '/');
  return a === b ? a : `${a}-${b}`;
};
/** Months of the fiscal quarter (qoq), half-year (hoh) or year (yoy) just before the one that contains ym. */
export function previousPeriod(ym, kind) {
  const size = RULES[kind][1];
  const start = ymAdd(ym, -(fiscalIndex(ym) % size));
  return ymRange(ymAdd(start, -size), ymAdd(start, -1));
}
/** A rule baseline must start in the first month of its period (QoQ: Nov/Feb/May/Aug, HoH: Nov/May, YoY: Nov). */
export const ruleStartsOnPeriod = (kind, ym) => fiscalIndex(ym) % RULES[kind][1] === 0;
const reduceBy = (calc, vals) => {
  if (!vals.length) return null;
  if (calc === 'median') return median(vals);
  if (calc === 'max') return Math.max(...vals);
  if (calc === 'min') return Math.min(...vals);
  return vals.reduce((a, b) => a + b, 0) / vals.length;
};
/** "QoQ" rows are described the same way on screen and in Excel. */
export const baselineLabel = (b) => {
  if (!b.kind || b.kind === 'fixed') return null;
  const calc = (b.calc || 'average').replace(/^./, (c) => c.toUpperCase());
  return `${RULES[b.kind][0]}: ${calc} of previous ${RULES[b.kind][2]}`;
};

function hpPrice(method, vals, manual, prev) {
  switch (method) {
    case 'manual': return manual ?? null;
    case 'keep': return prev ?? null;
    case 'average': return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    case 'min': return vals.length ? Math.min(...vals) : null;
    case 'max': return vals.length ? Math.max(...vals) : null;
    case 'median': return vals.length ? median(vals) : null;
    case 'incident': return vals.length ? vals[0] : null;
    default: return null;
  }
}

/**
 * d = { material:{id,name,start_ym,end_ym}, incidents:[{id,name,is_hp,carry_forward}],
 *       prices:{incidentId:{ym:price}}, methods:{ym:{method,sources:[ids]}},
 *       baselines:[{id,price,start_ym,end_ym,kind,calc}] }
 * A baseline is either a fixed price, or a rule (kind qoq / hoh) whose price for a
 * month is worked out from the HP prices of the previous fiscal quarter / half-year.
 */
export function computeMaterial(d, nowYm = currentYm()) {
  const m = d.material;
  const months = m.start_ym ? ymRange(m.start_ym, m.end_ym) : [];
  const baselineFor = (ym) =>
    d.baselines.find((b) => b.start_ym <= ym && ym <= (b.end_ym || '9999-12'));

  const rows = {};
  const others = d.incidents.filter((i) => !i.is_hp);
  for (const inc of others) {
    const raw = d.prices[inc.id] || {};
    // Carry-forward only fills months after the last real price (never gaps in between).
    let lastYm = null;
    for (const ym of months) if (raw[ym] != null) lastYm = ym;
    const cells = {};
    for (const ym of months) {
      if (raw[ym] != null) cells[ym] = { price: raw[ym], raw: raw[ym], carried: false };
      else if (inc.carry_forward && lastYm && ym > lastYm)
        cells[ym] = { price: raw[lastYm], raw: null, carried: true };
      else cells[ym] = { price: null, raw: null, carried: false };
    }
    rows[inc.id] = cells;
  }

  const hp = d.incidents.find((i) => i.is_hp);
  if (hp) {
    const manual = d.prices[hp.id] || {};
    const cells = {};
    let prev = null;
    for (const ym of months) {
      const meth = d.methods[ym] || { method: 'manual', sources: [] };
      const sources = meth.sources.filter((id) => rows[id]);
      const vals = sources.map((id) => rows[id][ym].price).filter((v) => v != null);
      const price = hpPrice(meth.method, vals, manual[ym], prev);
      cells[ym] = {
        price, raw: manual[ym] ?? null, carried: false,
        method: meth.method, sources,
      };
      prev = price;
    }
    rows[hp.id] = cells;
  }

  // Baseline price per month. Rules skip months without an HP price; none at all = no baseline.
  const hpCells = (hp && rows[hp.id]) || {};
  const baselineByMonth = {};
  for (const ym of months) {
    const b = baselineFor(ym);
    if (!b) baselineByMonth[ym] = null;
    else if (!b.kind || b.kind === 'fixed') baselineByMonth[ym] = b.price;
    else baselineByMonth[ym] = reduceBy(b.calc, previousPeriod(ym, b.kind).map((p) => hpCells[p]?.price).filter((v) => v != null));
  }

  for (const cells of Object.values(rows)) {
    let prev = null;
    for (const ym of months) {
      const c = cells[ym];
      const b = baselineByMonth[ym];
      c.mom = c.price != null && prev != null && prev !== 0 ? (c.price - prev) / prev : null;
      c.cum = c.price != null && b ? (c.price - b) / b : null;
      prev = c.price;
    }
  }

  // Avg. QoQ: the average price of a whole fiscal quarter against the average of the
  // quarter before it. Every month of a quarter carries the same value (q, qavg, qoq).
  for (const cells of Object.values(rows)) {
    const quarters = [];
    for (const ym of months) {
      const q = fiscalQuarter(ym);
      if (quarters.at(-1)?.q !== q) quarters.push({ q, yms: [] });
      quarters.at(-1).yms.push(ym);
    }
    let prev = null;
    for (const g of quarters) {
      const avg = reduceBy('average', g.yms.map((ym) => cells[ym].price).filter((v) => v != null));
      const qoq = avg != null && prev != null && prev !== 0 ? (avg - prev) / prev : null;
      for (const ym of g.yms) Object.assign(cells[ym], { q: g.q, qavg: avg, qoq });
      prev = avg;
    }
  }

  return {
    id: m.id, name: m.name, start_ym: m.start_ym, end_ym: m.end_ym,
    current_ym: nowYm, months,
    incidents: d.incidents.map((i) => ({
      id: i.id, name: i.name, is_hp: !!i.is_hp, carry_forward: !!i.carry_forward,
      cells: rows[i.id],
    })),
    baselines: d.baselines.map((b) => ({ ...b, kind: b.kind || 'fixed', label: baselineLabel(b) })),
    baseline_by_month: baselineByMonth,
  };
}

export function methodLabel(mat, cell) {
  if (!cell) return null;
  const name = cell.method[0].toUpperCase() + cell.method.slice(1);
  const names = cell.sources
    .map((id) => mat.incidents.find((i) => i.id === id)?.name)
    .filter(Boolean);
  return names.length ? `${name} (${names.join(', ')})` : name;
}

export function materialSummary(mat) {
  const hp = mat.incidents.find((i) => i.is_hp);
  const last = mat.months.at(-1);
  // The baseline that starts latest (the most recently effective set).
  const bl = [...mat.baselines].sort((a, b) => (a.start_ym < b.start_ym ? 1 : -1))[0];
  const pick = (ym) => {
    const c = hp?.cells[ym];
    return c ? { ym, price: c.price, mom: c.mom, cum: c.cum } : null;
  };
  return {
    id: mat.id, name: mat.name, has_range: mat.months.length > 0,
    current: pick(mat.current_ym),
    future: last && last > mat.current_ym ? pick(last) : null,
    latest_baseline: bl ? {
      // A rule shows the price it gives this month (or in its first month when it starts later).
      price: bl.kind === 'fixed' ? bl.price : mat.baseline_by_month[bl.start_ym > mat.current_ym ? bl.start_ym : mat.current_ym] ?? null,
      ym: bl.start_ym, kind: bl.kind,
    } : null,
    method_applied: last ? methodLabel(mat, hp.cells[last]) : null,
  };
}

/** Adapts a computed material into an "item" that a composite can aggregate. */
export function materialItem(mat) {
  const cells = mat.incidents.find((i) => i.is_hp)?.cells || {};
  const quarter = (c) => ({
    qoq: c?.qoq ?? null,
    missQoq: c?.qoq == null ? [`${mat.name}: no average HP price for ${c?.qavg == null ? 'this quarter' : 'the previous quarter'}`] : [],
  });
  return {
    id: mat.id, name: mat.name,
    hasMonths: mat.months.filter((ym) => cells[ym].price != null),
    get(ym) {
      const c = cells[ym];
      if (!c || c.price == null) {
        const miss = [`${mat.name}: no HP price`];
        return { has: false, mom: null, cum: null, missMom: miss, missCum: miss, ...quarter(c) };
      }
      return {
        has: true, mom: c.mom, cum: c.cum,
        missMom: c.mom == null ? [`${mat.name}: no previous-month HP price`] : [],
        missCum: c.cum == null ? [`${mat.name}: no baseline`] : [],
        ...quarter(c),
      };
    },
  };
}

/**
 * parts = [{ item, pct }] where item = { id, name, hasMonths, get(ym) }.
 * Total MoM(i) = sum(item MoM(i) * pct), Total Cum(i) = sum(item Cum(i) * pct).
 * Avg. QoQ works the same way, with one value per fiscal quarter.
 * A total is blank whenever any item is missing that value for the month.
 */
export function computeComposite(parts) {
  const getAt = (ym) => {
    const rs = parts.map((p) => p.item.get(ym));
    const missMom = rs.flatMap((r) => r.missMom);
    const missCum = rs.flatMap((r) => r.missCum);
    const missQoq = rs.flatMap((r) => r.missQoq);
    const sum = (k) => rs.reduce((a, r, i) => a + (r[k] * parts[i].pct) / 100, 0);
    return {
      has: rs.every((r) => r.has),
      mom: missMom.length ? null : sum('mom'),
      cum: missCum.length ? null : sum('cum'),
      qoq: missQoq.length ? null : sum('qoq'),
      missMom, missCum, missQoq, parts: rs,
    };
  };
  const cand = [...new Set(parts.flatMap((p) => p.item.hasMonths))].sort();
  const common = cand.filter((ym) => getAt(ym).has);
  const months = common.length ? ymRange(common[0], common.at(-1)) : [];
  const total = {};
  const rows = parts.map((p) => ({ id: p.item.id, name: p.item.name, pct: p.pct, cells: {} }));
  for (const ym of months) {
    const r = getAt(ym);
    const q = fiscalQuarter(ym);
    total[ym] = { mom: r.mom, cum: r.cum, missMom: r.missMom, missCum: r.missCum, q, qoq: r.qoq, missQoq: r.missQoq };
    r.parts.forEach((pr, i) => {
      rows[i].cells[ym] = { mom: pr.mom, cum: pr.cum, missMom: pr.missMom, missCum: pr.missCum, q, qoq: pr.qoq, missQoq: pr.missQoq };
    });
  }
  const last_ym = common.at(-1) || null;
  return {
    months, rows, total, last_ym, hasMonths: common, getAt,
    mom: last_ym ? total[last_ym].mom : null,
    cum: last_ym ? total[last_ym].cum : null,
  };
}

/** Adapts a computed composite (Key component) into an item for the next level (FV). */
export function compositeItem(id, name, comp) {
  const tag = (list) => list.map((s) => `${name} > ${s}`);
  return {
    id, name, hasMonths: comp.hasMonths,
    get(ym) {
      const r = comp.getAt(ym);
      return { has: r.has, mom: r.mom, cum: r.cum, qoq: r.qoq, missMom: tag(r.missMom), missCum: tag(r.missCum), missQoq: tag(r.missQoq) };
    },
  };
}
