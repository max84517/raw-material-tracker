import test from 'node:test';
import assert from 'node:assert/strict';
import { ymAdd, ymRange, previousPeriod, fiscalQuarter, ruleStartsOnPeriod, computeMaterial, materialItem, materialSummary, computeComposite, compositeItem } from './calc.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('ym helpers', () => {
  assert.equal(ymAdd('2026-12', 1), '2027-01');
  assert.equal(ymAdd('2026-01', -1), '2025-12');
  assert.deepEqual(ymRange('2025-11', '2026-02'), ['2025-11', '2025-12', '2026-01', '2026-02']);
});

const base = (over = {}) => ({
  material: { id: 1, name: 'Copper', start_ym: '2026-01', end_ym: '2026-06' },
  incidents: [
    { id: 1, name: 'HP', is_hp: 1, carry_forward: 0 },
    { id: 2, name: 'A', is_hp: 0, carry_forward: 0 },
    { id: 3, name: 'B', is_hp: 0, carry_forward: 0 },
    { id: 4, name: 'C', is_hp: 0, carry_forward: 0 },
  ],
  prices: { 2: { '2026-01': 10, '2026-02': 12, '2026-04': 9 }, 3: { '2026-01': 20, '2026-02': 14 }, 4: { '2026-02': 100 } },
  methods: {},
  baselines: [],
  ...over,
});
const hpOf = (r) => r.incidents[0].cells;

test('methods: average / min / max / median / incident skip blanks', () => {
  const m = (method, sources) => Object.fromEntries(ymRange('2026-01', '2026-06').map((ym) => [ym, { method, sources }]));
  let hp = hpOf(computeMaterial(base({ methods: m('average', [2, 3, 4]) })));
  assert.equal(hp['2026-01'].price, 15);
  assert.equal(hp['2026-02'].price, 42);
  assert.equal(hp['2026-03'].price, null);
  assert.equal(hp['2026-04'].price, 9);
  hp = hpOf(computeMaterial(base({ methods: m('min', [2, 3, 4]) })));
  assert.equal(hp['2026-02'].price, 12);
  hp = hpOf(computeMaterial(base({ methods: m('max', [2, 3, 4]) })));
  assert.equal(hp['2026-02'].price, 100);
  hp = hpOf(computeMaterial(base({ methods: m('median', [2, 3, 4]) })));
  assert.equal(hp['2026-01'].price, 15);
  assert.equal(hp['2026-02'].price, 14);
  assert.equal(hp['2026-04'].price, 9);
  hp = hpOf(computeMaterial(base({ methods: m('incident', [3]) })));
  assert.equal(hp['2026-02'].price, 14);
  assert.equal(hp['2026-04'].price, null);
});

test('manual and keep', () => {
  const d = base({
    prices: { 1: { '2026-01': 5, '2026-03': 99 } },
    methods: { '2026-02': { method: 'keep', sources: [] }, '2026-03': { method: 'keep', sources: [] }, '2026-04': { method: 'manual', sources: [] } },
  });
  const hp = hpOf(computeMaterial(d));
  assert.equal(hp['2026-01'].price, 5);
  assert.equal(hp['2026-02'].price, 5);
  assert.equal(hp['2026-03'].price, 5); // keep ignores the stored manual value
  assert.equal(hp['2026-04'].price, null);
  assert.equal(hp['2026-02'].mom, 0);
});

test('carry forward fills only after the last real price', () => {
  const d = base();
  d.incidents[1].carry_forward = 1; // A: 10, 12, -, 9, -, -
  const a = computeMaterial(d).incidents[1].cells;
  assert.equal(a['2026-03'].price, null);
  assert.deepEqual([a['2026-05'].price, a['2026-05'].carried], [9, true]);
  assert.equal(a['2026-06'].price, 9);
  assert.equal(a['2026-04'].carried, false);
});

test('MoM and Cum against baselines', () => {
  const d = base({
    prices: { 1: { '2026-01': 10, '2026-02': 11, '2026-04': 20, '2026-06': 20 } },
    baselines: [{ price: 10, start_ym: '2026-01', end_ym: '2026-04' }, { price: 40, start_ym: '2026-06', end_ym: null }],
  });
  const hp = hpOf(computeMaterial(d));
  assert.equal(hp['2026-01'].mom, null);
  near(hp['2026-02'].mom, 0.1);
  assert.equal(hp['2026-04'].mom, null); // previous month blank
  near(hp['2026-04'].cum, 1); // baseline 10 -> 20 = +100%
  near(hp['2026-06'].cum, -0.5);
  assert.equal(computeMaterial({ ...d, baselines: [] }).incidents[0].cells['2026-04'].cum, null);
});

test('summary: current, future, method applied', () => {
  const d = base({ prices: { 1: { '2026-03': 7, '2026-06': 8 } } });
  let s = materialSummary(computeMaterial(d, '2026-03'));
  assert.equal(s.current.price, 7);
  assert.equal(s.future.price, 8);
  assert.equal(s.method_applied, 'Manual');
  s = materialSummary(computeMaterial(d, '2026-06'));
  assert.equal(s.future, null);
});

const mat = (id, name, prices, baseline) => materialItem(computeMaterial({
  material: { id, name, start_ym: '2026-01', end_ym: '2026-05' },
  incidents: [{ id: 1, name: 'HP', is_hp: 1, carry_forward: 0 }],
  prices: { 1: prices }, methods: {},
  baselines: baseline ? [{ price: baseline, start_ym: '2026-01', end_ym: null }] : [],
}));

test('composite: weighted MoM / Cum, range and missing reasons', () => {
  const a = mat(1, 'a', { '2026-01': 100, '2026-02': 110, '2026-03': 121, '2026-04': 121 }, 100);
  const b = mat(2, 'b', { '2026-02': 50, '2026-04': 40, '2026-05': 40 }, 50);
  const c = computeComposite([{ item: a, pct: 60 }, { item: b, pct: 30 }]);
  assert.deepEqual(c.months, ['2026-02', '2026-03', '2026-04']);
  assert.equal(c.last_ym, '2026-04');
  assert.equal(c.total['2026-02'].mom, null); // b has no previous month
  assert.deepEqual(c.total['2026-02'].missMom, ['b: no previous-month HP price']);
  near(c.total['2026-02'].cum, 0.1 * 0.6 + 0 * 0.3);
  assert.deepEqual(c.total['2026-03'].missCum, ['b: no HP price']);
  near(c.total['2026-04'].cum, 0.21 * 0.6 + -0.2 * 0.3);
  assert.equal(c.total['2026-04'].mom, null); // b blank in March

  const fv = computeComposite([{ item: compositeItem(9, 'Comp', c), pct: 50 }]);
  assert.deepEqual(fv.months, c.months);
  near(fv.total['2026-04'].cum, (0.21 * 0.6 - 0.2 * 0.3) * 0.5);
  assert.deepEqual(fv.total['2026-03'].missCum, ['Comp > b: no HP price']);
});

test('composite MoM when everything is present', () => {
  const a = mat(1, 'a', { '2026-01': 100, '2026-02': 110 }, 100);
  const b = mat(2, 'b', { '2026-01': 50, '2026-02': 45 });
  const c = computeComposite([{ item: a, pct: 40 }, { item: b, pct: 20 }]);
  near(c.total['2026-02'].mom, 0.1 * 0.4 - 0.1 * 0.2);
  assert.deepEqual(c.total['2026-02'].missCum, ['b: no baseline']);
  near(c.mom, 0.02);
});

test('fiscal periods: quarters start in November', () => {
  assert.deepEqual(previousPeriod('2026-03', 'qoq'), ['2025-11', '2025-12', '2026-01']);
  assert.deepEqual(previousPeriod('2026-11', 'qoq'), ['2026-08', '2026-09', '2026-10']);
  assert.deepEqual(previousPeriod('2026-01', 'qoq'), ['2025-08', '2025-09', '2025-10']);
  assert.deepEqual(previousPeriod('2026-07', 'hoh'), ymRange('2025-11', '2026-04'));
  assert.deepEqual(previousPeriod('2026-12', 'hoh'), ymRange('2026-05', '2026-10'));
  assert.equal(fiscalQuarter('2024-11'), 'FY25 Q1');
  assert.equal(fiscalQuarter('2025-10'), 'FY25 Q4');
});

test('QoQ / HoH baselines follow the previous period and skip blanks', () => {
  const months = ymRange('2025-11', '2026-10');
  const hp = Object.fromEntries(months.map((ym, i) => [ym, 10 + i])); // 10..21
  delete hp['2025-12']; // blank month is skipped
  const mk = (baselines) => computeMaterial({
    material: { id: 1, name: 'X', start_ym: months[0], end_ym: months.at(-1) },
    incidents: [{ id: 1, name: 'HP', is_hp: 1, carry_forward: 0 }],
    prices: { 1: hp }, methods: {}, baselines,
  }, '2026-06');
  let r = mk([{ id: 1, price: 0, start_ym: '2025-11', end_ym: null, kind: 'qoq', calc: 'average' }]);
  assert.equal(r.baseline_by_month['2025-11'], null); // nothing before the first quarter
  assert.equal(hpOf(r)['2025-11'].cum, null);
  assert.equal(r.baseline_by_month['2026-02'], 11); // (10 + 12) / 2, December skipped
  assert.equal(r.baseline_by_month['2026-04'], 11);
  assert.equal(r.baseline_by_month['2026-05'], 14); // Feb-Apr: 13, 14, 15
  near(hpOf(r)['2026-05'].cum, (16 - 14) / 14);
  assert.equal(materialSummary(r).latest_baseline.price, 14);
  assert.equal(materialSummary(r).latest_baseline.kind, 'qoq');
  r = mk([{ id: 1, price: 0, start_ym: '2025-11', end_ym: null, kind: 'qoq', calc: 'max' }]);
  assert.equal(r.baseline_by_month['2026-05'], 15);
  r = mk([
    { id: 1, price: 50, start_ym: '2025-11', end_ym: '2026-04', kind: 'fixed', calc: null },
    { id: 2, price: 0, start_ym: '2026-05', end_ym: null, kind: 'hoh', calc: 'median' },
  ]);
  assert.equal(r.baseline_by_month['2026-04'], 50);
  assert.equal(r.baseline_by_month['2026-10'], 13); // median of 10, 12, 13, 14, 15
  assert.equal(r.baselines[1].label, 'HoH: Median of previous half-year');
});

test('Avg. QoQ compares whole fiscal quarters', () => {
  const months = ymRange('2025-12', '2026-05');
  const r = computeMaterial({
    material: { id: 1, name: 'X', start_ym: months[0], end_ym: months.at(-1) },
    incidents: [{ id: 1, name: 'HP', is_hp: 1, carry_forward: 0 }],
    prices: { 1: { '2025-12': 10, '2026-01': 14, '2026-02': 15, '2026-04': 21 } }, methods: {}, baselines: [],
  });
  const c = hpOf(r);
  assert.equal(c['2025-12'].q, 'FY26 Q1');
  assert.equal(c['2026-01'].qavg, 12);
  assert.equal(c['2026-01'].qoq, null); // no quarter before it
  assert.equal(c['2026-03'].qavg, 18); // (15 + 21) / 2, blank March skipped
  near(c['2026-02'].qoq, 0.5);
  near(c['2026-04'].qoq, 0.5);
  assert.equal(c['2026-05'].qavg, null);
  assert.equal(c['2026-05'].qoq, null);
});

test('YoY baseline uses the previous fiscal year', () => {
  assert.deepEqual(previousPeriod('2026-03', 'yoy'), ymRange('2024-11', '2025-10'));
  assert.deepEqual(previousPeriod('2026-11', 'yoy'), ymRange('2025-11', '2026-10'));
  const months = ymRange('2025-11', '2026-12');
  const r = computeMaterial({
    material: { id: 1, name: 'X', start_ym: months[0], end_ym: months.at(-1) },
    incidents: [{ id: 1, name: 'HP', is_hp: 1, carry_forward: 0 }],
    prices: { 1: Object.fromEntries(months.map((ym, i) => [ym, 10 + i])) }, methods: {},
    baselines: [{ id: 1, price: 0, start_ym: '2025-11', end_ym: null, kind: 'yoy', calc: 'average' }],
  });
  assert.equal(r.baseline_by_month['2026-10'], null);
  assert.equal(r.baseline_by_month['2026-11'], 15.5); // average of 10..21
  assert.equal(r.baselines[0].label, 'YoY: Average of previous fiscal year');
});

test('Avg. QoQ of a composite is the weighted sum per fiscal quarter', () => {
  const months = ymRange('2025-11', '2026-04');
  const mat = (id, name, prices) => materialItem(computeMaterial({
    material: { id, name, start_ym: months[0], end_ym: months.at(-1) },
    incidents: [{ id: 1, name: 'HP', is_hp: 1, carry_forward: 0 }],
    prices: { 1: Object.fromEntries(months.map((ym, i) => [ym, prices[i]])) }, methods: {}, baselines: [],
  }));
  const kc = computeComposite([
    { item: mat(1, 'A', [10, 10, 10, 11, 11, 11]), pct: 50 }, // +10%
    { item: mat(2, 'B', [20, 20, 20, 16, 16, 16]), pct: 20 }, // -20%
  ]);
  assert.equal(kc.total['2025-11'].qoq, null);
  assert.equal(kc.total['2025-11'].missQoq.length, 2);
  assert.equal(kc.total['2026-02'].q, 'FY26 Q2');
  near(kc.total['2026-02'].qoq, 0.05 - 0.04);
  near(kc.total['2026-04'].qoq, 0.01);
  near(kc.rows[1].cells['2026-03'].qoq, -0.2);
  const fv = computeComposite([{ item: compositeItem(1, 'KC', kc), pct: 30 }]);
  near(fv.total['2026-03'].qoq, 0.003);
  assert.match(fv.total['2025-12'].missQoq[0], /^KC > A: /);
});

test('rule baselines start on the first month of their period', () => {
  const ok = (kind) => ymRange('2026-01', '2026-12').filter((ym) => ruleStartsOnPeriod(kind, ym)).map((ym) => ym.slice(5));
  assert.deepEqual(ok('qoq'), ['02', '05', '08', '11']);
  assert.deepEqual(ok('hoh'), ['05', '11']);
  assert.deepEqual(ok('yoy'), ['11']);
});
