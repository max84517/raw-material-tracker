import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import {
  attempt, Confirm, ExcelLink, fmtPrice, fmtYm, IconBtn, METHOD_NAMES, Modal, MomCum, Pct,
  NamePrompt, toast, useMonthWindow, ymAdd,
} from './ui.jsx';

const key = (incId, ym) => `${incId}|${ym}`;
const NEEDS_MANY = ['average', 'min', 'max', 'median'];

function methodText(d, cell) {
  const names = cell.sources.map((id) => d.incidents.find((i) => i.id === id)?.name).filter(Boolean);
  return METHOD_NAMES[cell.method] + (names.length ? ` (${names.join(', ')})` : '');
}

export default function MaterialModal({ id, onClose }) {
  const [d, setD] = useState(null);
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState({});
  const [sel, setSel] = useState([]);
  const [anchor, setAnchor] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [gear, setGear] = useState(false);
  const win = useMonthWindow(d?.months || []);

  const load = async () => setD(await api.get(`/materials/${id}`));
  useEffect(() => { attempt(load); }, [id]);

  const drag = useRef(null);
  useEffect(() => {
    const up = () => { drag.current = null; };
    const esc = (e) => { if (e.key === 'Escape') setSel([]); };
    window.addEventListener('mouseup', up);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('mouseup', up); window.removeEventListener('keydown', esc); };
  }, []);

  /** Runs a change, reloads the item and closes any dialog. */
  const act = (fn) => attempt(async () => { await fn(); await load(); setDialog(null); });

  if (!d) return <Modal title="Loading…" onClose={onClose} size="wide" />;

  const hp = d.incidents.find((i) => i.is_hp);
  const others = d.incidents.filter((i) => !i.is_hp);
  const hasRange = d.months.length > 0;
  const editable = (inc, ym) => !inc.is_hp || inc.cells[ym].method === 'manual';

  // ---------- edit mode ----------
  const startEdit = () => {
    const next = {};
    for (const inc of d.incidents)
      for (const ym of d.months) {
        const raw = inc.cells[ym].raw;
        next[key(inc.id, ym)] = raw == null ? '' : String(raw);
      }
    setDraft(next);
    setSel([]);
    setGear(false);
    setEdit(true);
  };

  const save = async (confirmed) => {
    const cells = [];
    let empty = 0;
    for (const inc of d.incidents) {
      const val = (ym) => (draft[key(inc.id, ym)] ?? '').trim();
      let lastFilled = null;
      for (const ym of d.months) if (editable(inc, ym) && val(ym) !== '') lastFilled = ym;
      for (const ym of d.months) {
        if (!editable(inc, ym)) continue;
        const v = val(ym);
        if (v !== '' && (!Number.isFinite(Number(v)) || Number(v) < 0))
          return toast(`Invalid price for ${inc.name} in ${fmtYm(ym)}`);
        const carried = inc.carry_forward && lastFilled && ym > lastFilled;
        if (v === '' && ym <= d.current_ym && !carried) empty++;
        const old = inc.cells[ym].raw;
        if (v !== (old == null ? '' : String(old)))
          cells.push({ incident_id: inc.id, ym, price: v === '' ? null : Number(v) });
      }
    }
    if (empty && !confirmed) return setDialog({ type: 'confirmSave', empty });
    const ok = await attempt(async () => {
      if (cells.length) await api.put(`/materials/${id}/prices`, { cells });
      await load();
    });
    setDialog(null);
    if (ok) setEdit(false);
  };

  // ---------- cell selection, like a spreadsheet: click, drag, Ctrl, Shift ----------
  // sel holds "incidentId|month" keys of price cells; anchor is where a range starts.
  const rowIds = d.incidents.map((i) => i.id);
  const rect = (p, q) => {
    const [r0, r1] = [rowIds.indexOf(p.inc), rowIds.indexOf(q.inc)].sort((x, y) => x - y);
    const [c0, c1] = [d.months.indexOf(p.ym), d.months.indexOf(q.ym)].sort((x, y) => x - y);
    const out = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push(key(rowIds[r], d.months[c]));
    return out;
  };
  const downCell = (inc, ym, e) => {
    if (edit || e.button !== 0) return;
    e.preventDefault();
    const cell = { inc: inc.id, ym };
    const add = e.ctrlKey || e.metaKey;
    const from = e.shiftKey && anchor ? anchor : cell;
    if (!e.shiftKey) setAnchor(cell);
    if (add && !e.shiftKey && sel.includes(key(inc.id, ym))) return setSel(sel.filter((k) => k !== key(inc.id, ym)));
    const base = add ? sel : [];
    drag.current = { from, base };
    setSel([...new Set([...base, ...rect(from, cell)])]);
  };
  const overCell = (inc, ym) => {
    const g = drag.current;
    if (g) setSel([...new Set([...g.base, ...rect(g.from, { inc: inc.id, ym })])]);
  };
  const selSet = new Set(sel);
  const hpSel = d.months.filter((ym) => selSet.has(key(hp.id, ym)));
  const focusYm = anchor?.inc === hp.id && hpSel.includes(anchor.ym) ? anchor.ym : hpSel[0];

  // Summary of the selected prices (empty cells are skipped).
  const picked = [];
  for (const inc of d.incidents)
    for (const ym of d.months) {
      const p = inc.cells[ym].price;
      if (p != null && selSet.has(key(inc.id, ym))) picked.push(p);
    }
  let stats = null;
  if (picked.length) {
    const n = picked.length;
    const sum = picked.reduce((x, y) => x + y, 0);
    const avg = sum / n;
    stats = {
      n, sum, avg, max: Math.max(...picked), min: Math.min(...picked),
      sd: n > 1 ? Math.sqrt(picked.reduce((x, y) => x + (y - avg) ** 2, 0) / (n - 1)) : null,
    };
  }

  // ---------- render helpers ----------
  const priceCell = (inc, ym) => {
    const c = inc.cells[ym];
    if (edit && editable(inc, ym)) {
      return (
        <td key={ym} className="cell editing">
          <input
            size={1} inputMode="decimal" value={draft[key(inc.id, ym)] ?? ''}
            placeholder={c.carried ? fmtPrice(c.price) : ''}
            aria-label={`${inc.name} ${fmtYm(ym)}`}
            onChange={(e) => setDraft((s) => ({ ...s, [key(inc.id, ym)]: e.target.value }))}
          />
        </td>
      );
    }
    const cls = ['cell'];
    if (c.carried) cls.push('carried');
    if (selSet.has(key(inc.id, ym))) cls.push('selected');
    if (inc.is_hp) {
      cls.push('hp-cell');
      if (edit) cls.push('locked');
    }
    return (
      <td
        key={ym} className={cls.join(' ')}
        title={inc.is_hp ? `Method: ${methodText(d, c)}` : c.carried ? 'Carried forward from the last entered price' : undefined}
        onMouseDown={(e) => downCell(inc, ym, e)}
        onMouseEnter={() => overCell(inc, ym)}
      >
        {inc.is_hp && <span className="mtag">{METHOD_NAMES[c.method]}</span>}
        <span className="num">{fmtPrice(c.price)}</span>
      </td>
    );
  };

  const row = (inc) => (
    <tbody key={inc.id} className={inc.is_hp ? 'inc hp' : 'inc'}>
      <tr className="price-row">
        <th rowSpan={3} className="sticky inc-name">
          {inc.is_hp ? <span className="hp-badge">HP</span> : <span className="inc-label" title={inc.name}>{inc.name}</span>}
          {!inc.is_hp && !edit && (
            <span className="inc-tools edit-only">
              <IconBtn icon="pencil" title={`Rename ${inc.name}`} onClick={() => setDialog({ type: 'renameInc', inc })} />
              <IconBtn icon="trash" title={`Delete ${inc.name}`} onClick={() => setDialog({ type: 'deleteInc', inc })} />
            </span>
          )}
        </th>
        <td rowSpan={3} className="ctl" />
        {win.visible.map((ym) => priceCell(inc, ym))}
        <td rowSpan={3} className="ctl" />
      </tr>
      <tr className="sub-row">
        {win.visible.map((ym) => {
          const c = inc.cells[ym];
          return <td key={ym}>{c.price != null && <MomCum mom={c.mom} cum={c.cum} />}</td>;
        })}
      </tr>
      <tr className="sub-row qoq-row">
        {win.visible.map((ym, i) => {
          // One cell per fiscal quarter, spanning the months of it that are on screen.
          const c = inc.cells[ym];
          if (i > 0 && inc.cells[win.visible[i - 1]].q === c.q) return null;
          const span = win.visible.filter((x) => inc.cells[x].q === c.q).length;
          return (
            <td key={ym} colSpan={span} title={c.qavg == null ? undefined : `${c.q} average price: ${fmtPrice(c.qavg)}`}>
              {c.q} · Avg. QoQ: <Pct v={c.qoq} />
            </td>
          );
        })}
      </tr>
    </tbody>
  );

  const monthClass = (ym) => (ym < d.current_ym ? 'past' : ym === d.current_ym ? 'current' : 'future');

  return (
    <Modal title={d.name} onClose={onClose} size="wide" headerExtra={<ExcelLink href={`/api/materials/${id}/export`} />}>
      {!hasRange ? (
        <RangeForm current={d.current_ym} onSubmit={(body) => act(() => api.post(`/materials/${id}/range`, body))} />
      ) : (
        <>
          <div className="toolbar">
            <button className="btn" disabled={edit} onClick={() => setDialog({ type: 'baseline' })}>
              Set baseline{d.baselines.length ? ` (${d.baselines.length})` : ''}
            </button>
            <button className="btn edit-only" disabled={edit} onClick={() => setDialog({ type: 'addInc' })}>+ Add incident</button>
            {win.expanded && win.canCollapse && (
              <button className="btn ghost" onClick={() => win.setExpanded(false)}>Show latest 6 months</button>
            )}
            <span className="spacer" />
            {hpSel.length > 0 && !edit && (
              <>
                <span className="chip">
                  {hpSel.length > 1 ? `${hpSel.length} HP cells · ` : ''}
                  {fmtYm(focusYm)} · Method: <b>{methodText(d, hp.cells[focusYm])}</b>
                </span>
                <button className="btn primary edit-only" onClick={() => setDialog({ type: 'setPrice' })}>Set price</button>
              </>
            )}
            {edit ? (
              <>
                <button className="btn" onClick={() => setEdit(false)}>Cancel</button>
                <button className="btn save" onClick={() => save(false)}>Save</button>
              </>
            ) : (
              <IconBtn icon="pencil" className="boxed edit-only" title="Edit prices" disabled={!others.length} onClick={startEdit} />
            )}
            <div className="gear-wrap edit-only">
              <IconBtn icon="gear" className="boxed" title="Carry-forward settings" disabled={edit} onClick={() => setGear((g) => !g)} />
              {gear && (
                <CarryMenu
                  incidents={others}
                  onClose={() => setGear(false)}
                  onChange={(ids) => attempt(async () => { await api.put(`/materials/${id}/carry`, { incident_ids: ids }); await load(); })}
                />
              )}
            </div>
          </div>

          <div className="grid-wrap">
            <table className="grid">
              <thead>
                <tr>
                  <th className="sticky inc-name">Incident</th>
                  <th className="ctl">
                    {win.hidden > 0 ? (
                      <IconBtn icon="dots" title={`Show ${win.hidden} earlier month${win.hidden > 1 ? 's' : ''}`} onClick={() => win.setExpanded(true)} />
                    ) : (
                      <IconBtn icon="plus" className="edit-only" title="Add earlier months" disabled={edit} onClick={() => setDialog({ type: 'addMonth', side: 'left' })} />
                    )}
                  </th>
                  {win.visible.map((ym) => <th key={ym} className={'month ' + monthClass(ym)}>{fmtYm(ym)}</th>)}
                  <th className="ctl">
                    <IconBtn icon="plus" className="edit-only" title="Add later months" disabled={edit} onClick={() => setDialog({ type: 'addMonth', side: 'right' })} />
                  </th>
                </tr>
              </thead>
              {row(hp)}
              {others.map(row)}
            </table>
          </div>
          <div className="sel-stats" aria-label="Selection summary">
            {stats && (
              <>
                <span>Count <b>{stats.n}</b></span>
                <span>Average <b>{fmtPrice(stats.avg)}</b></span>
                <span>Sum <b>{fmtPrice(stats.sum)}</b></span>
                <span>Max <b>{fmtPrice(stats.max)}</b></span>
                <span>Min <b>{fmtPrice(stats.min)}</b></span>
                <span>Std dev <b>{stats.sd == null ? '—' : fmtPrice(stats.sd)}</b></span>
              </>
            )}
          </div>
          <p className="hint">
            {edit
              ? 'Type prices, then Save. HP cells are editable only when their method is Manual.'
              : 'Click or drag to select prices (Ctrl adds, Shift extends, Esc clears). Select HP cells to use Set price. Yellow = carried forward.'}
            {!others.length && ' Add an incident (supplier or data source) to start entering prices.'}
          </p>
        </>
      )}

      {dialog?.type === 'addInc' && (
        <NamePrompt title="Add incident" label="Incident name (supplier or source)" submit="Add" onClose={() => setDialog(null)}
          onSubmit={(name) => act(() => api.post(`/materials/${id}/incidents`, { name }))} />
      )}
      {dialog?.type === 'renameInc' && (
        <NamePrompt title="Rename incident" label="Incident name" initial={dialog.inc.name} onClose={() => setDialog(null)}
          onSubmit={(name) => act(() => api.patch(`/incidents/${dialog.inc.id}`, { name }))} />
      )}
      {dialog?.type === 'deleteInc' && (
        <Confirm title="Delete incident" danger yes="Delete" no="Cancel"
          text={`Delete "${dialog.inc.name}" and all of its prices? HP prices that use it will be recalculated.`}
          onYes={() => act(() => api.del(`/incidents/${dialog.inc.id}`))} onNo={() => setDialog(null)} />
      )}
      {dialog?.type === 'confirmSave' && (
        <Confirm title="Some prices are empty"
          text={`${dialog.empty} price cell${dialog.empty > 1 ? 's are' : ' is'} still empty (up to ${fmtYm(d.current_ym)}). Save anyway?`}
          onYes={() => save(true)} onNo={() => setDialog(null)} />
      )}
      {dialog?.type === 'addMonth' && (
        <AddMonth side={dialog.side} start={d.start_ym} end={d.end_ym} onClose={() => setDialog(null)}
          onSubmit={(ym) => act(async () => {
            await api.post(`/materials/${id}/extend`, { side: dialog.side, ym });
            if (dialog.side === 'left') win.setExpanded(true);
          })} />
      )}
      {dialog?.type === 'setPrice' && (
        <SetPrice count={hpSel.length} incidents={others} initial={hp.cells[focusYm]} onClose={() => setDialog(null)}
          onSubmit={(body) => act(() => api.put(`/materials/${id}/hp-method`, { ...body, yms: hpSel }))} />
      )}
      {dialog?.type === 'baseline' && (
        <Baselines list={d.baselines} current={d.current_ym} months={d.months} hpPrice={(ym) => hp.cells[ym]?.price ?? null} onClose={() => setDialog(null)}
          onAdd={(body) => attempt(async () => { await api.post(`/materials/${id}/baselines`, body); await load(); })}
          onDelete={(bid) => attempt(async () => { await api.del(`/baselines/${bid}`); await load(); })} />
      )}
    </Modal>
  );
}

function RangeForm({ current, onSubmit }) {
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  return (
    <form className="range-form edit-only" onSubmit={(e) => { e.preventDefault(); onSubmit({ start_ym: start, end_ym: end || null }); }}>
      <h3>Set the date range</h3>
      <p className="muted">Monthly columns are created from the start month. Leave the end month empty to run up to the current month ({fmtYm(current)}); new months are then added automatically.</p>
      <div className="row">
        <label className="field"><span>Start month</span>
          <input type="month" required value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="field"><span>End month (optional)</span>
          <input type="month" min={current} value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
        <button className="btn primary" disabled={!start}>Create columns</button>
      </div>
    </form>
  );
}

function AddMonth({ side, start, end, onSubmit, onClose }) {
  const right = side === 'right';
  const limit = right ? ymAdd(end, 1) : ymAdd(start, -1);
  const [ym, setYm] = useState(limit);
  return (
    <Modal title={right ? 'Add later months' : 'Add earlier months'} onClose={onClose} size="small">
      <form onSubmit={(e) => { e.preventDefault(); onSubmit(ym); }}>
        <label className="field">
          <span>{right ? `Add every month up to (from ${fmtYm(limit)})` : `Add every month back to (${fmtYm(limit)} or earlier)`}</span>
          <input type="month" required autoFocus value={ym} {...(right ? { min: limit } : { max: limit })} onChange={(e) => setYm(e.target.value)} />
        </label>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!ym}>Add</button>
        </div>
      </form>
    </Modal>
  );
}

function CarryMenu({ incidents, onChange, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const h = (e) => { if (!ref.current?.parentElement.contains(e.target)) onClose(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const on = incidents.filter((i) => i.carry_forward).map((i) => i.id);
  return (
    <div className="menu" ref={ref}>
      <div className="menu-title">Carry forward the last price</div>
      <div className="menu-note">Checked incidents reuse their last entered price for later empty months (shown in yellow).</div>
      {incidents.map((i) => (
        <label key={i.id} className="check">
          <input type="checkbox" checked={i.carry_forward}
            onChange={(e) => onChange(e.target.checked ? [...on, i.id] : on.filter((x) => x !== i.id))} />
          {i.name}
        </label>
      ))}
      {!incidents.length && <div className="muted">No incidents yet.</div>}
    </div>
  );
}

const METHOD_HELP = {
  average: 'Average of the checked incidents. Empty prices are skipped.',
  min: 'Lowest price among the checked incidents. Empty prices are skipped.',
  max: 'Highest price among the checked incidents. Empty prices are skipped.',
  median: 'Median of the checked incidents. Empty prices are skipped.',
  incident: 'Use the price of one incident.',
  manual: 'Type the HP price yourself in edit mode.',
  keep: 'Reuse the HP price of the previous month.',
};

function SetPrice({ count, incidents, initial, onSubmit, onClose }) {
  const [method, setMethod] = useState(initial.method);
  const [sources, setSources] = useState(initial.sources);
  const many = NEEDS_MANY.includes(method);
  const single = method === 'incident';
  const pick = (m) => {
    setMethod(m);
    if (m === 'incident') setSources((s) => s.slice(0, 1));
  };
  const toggle = (iid) =>
    setSources((s) => (single ? [iid] : s.includes(iid) ? s.filter((x) => x !== iid) : [...s, iid]));
  const valid = (!many && !single) || (single ? sources.length === 1 : sources.length > 0);
  return (
    <Modal title={`Set price · ${count} HP cell${count > 1 ? 's' : ''}`} onClose={onClose} size="small">
      <form onSubmit={(e) => { e.preventDefault(); onSubmit({ method, sources: many || single ? sources : [] }); }}>
        <label className="field">
          <span>Method</span>
          <select value={method} onChange={(e) => pick(e.target.value)} autoFocus>
            {['average', 'min', 'max', 'median', 'incident', 'manual', 'keep'].map((m) => (
              <option key={m} value={m}>{METHOD_NAMES[m]}</option>
            ))}
          </select>
        </label>
        <p className="muted small">{METHOD_HELP[method]}</p>
        {(many || single) && (
          <div className="checklist">
            {incidents.map((i) => (
              <label key={i.id} className="check">
                <input type={single ? 'radio' : 'checkbox'} name="src" checked={sources.includes(i.id)} onChange={() => toggle(i.id)} />
                {i.name}
              </label>
            ))}
            {!incidents.length && <div className="muted">Add an incident first.</div>}
          </div>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!valid}>Apply</button>
        </div>
      </form>
    </Modal>
  );
}

// HP fiscal year starts in November: Q1 Nov-Jan, Q2 Feb-Apr, Q3 May-Jul, Q4 Aug-Oct.
const fiscalIndex = (ym) => (Number(ym.slice(5)) + 1) % 12;
const fiscalQuarter = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `FY${String(m >= 11 ? y + 1 : y).slice(2)} Q${Math.floor(fiscalIndex(ym) / 3) + 1}`;
};
/** Months of the fiscal quarter (size 3) or half-year (size 6) before the one that contains ym. */
const previousPeriod = (ym, size) => {
  const start = ymAdd(ym, -(fiscalIndex(ym) % size));
  return Array.from({ length: size }, (_, i) => ymAdd(start, i - size));
};
const BASELINE_CALC = {
  average: ['Average', (v) => v.reduce((x, y) => x + y, 0) / v.length],
  median: ['Median', (v) => { const t = [...v].sort((x, y) => x - y); const h = t.length >> 1; return t.length % 2 ? t[h] : (t[h - 1] + t[h]) / 2; }],
  max: ['Max', (v) => Math.max(...v)],
  min: ['Min', (v) => Math.min(...v)],
};
const BASELINE_TYPES = {
  manual: 'Manual input',
  period: 'HP prices of a period (fixed)',
  qoq: 'QoQ: previous quarter (automatic)',
  hoh: 'HoH: previous half-year (automatic)',
  yoy: 'YoY: previous fiscal year (automatic)',
};
// Rule baselines: months in the period, its name, and how the periods are cut.
const BASELINE_RULES = {
  qoq: [3, 'quarter', 'Q1 = Nov – Jan, Q2 = Feb – Apr, Q3 = May – Jul, Q4 = Aug – Oct'],
  hoh: [6, 'half-year', 'H1 = Nov – Apr, H2 = May – Oct'],
  yoy: [12, 'year', 'Nov – Oct'],
};

function Baselines({ list, current, months, hpPrice, onAdd, onDelete, onClose }) {
  const [price, setPrice] = useState('');
  const [start, setStart] = useState(current);
  const [end, setEnd] = useState('');
  const [type, setType] = useState('manual');
  const [calc, setCalc] = useState('average');
  const [unit, setUnit] = useState('quarter');
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(0);
  const rule = type in BASELINE_RULES;
  const calcName = BASELINE_CALC[calc][0];
  const reduce = (yms) => {
    const vals = yms.map(hpPrice).filter((v) => v != null);
    return vals.length ? BASELINE_CALC[calc][1](vals) : null;
  };

  // Periods to choose from: fiscal quarters or single months, within the material's months.
  const periods = [];
  for (const ym of months) {
    const label = unit === 'quarter' ? fiscalQuarter(ym) : fmtYm(ym);
    if (periods.at(-1)?.label === label) periods.at(-1).months.push(ym);
    else periods.push({ label, months: [ym] });
  }
  const lo = Math.min(from, periods.length - 1);
  const hi = Math.max(lo, Math.min(to, periods.length - 1));
  const span = type === 'period' ? periods.slice(lo, hi + 1).flatMap((p) => p.months) : [];
  const used = span.filter((ym) => hpPrice(ym) != null);
  const fixed = type === 'period' && used.length ? Math.round(reduce(span) * 10000) / 10000 : null;
  // What a rule gives in its first month, as a preview.
  const prev = rule && start ? previousPeriod(start, BASELINE_RULES[type][0]) : [];
  const first = rule ? reduce(prev) : null;
  const ready = type === 'manual' ? price !== '' : type === 'period' ? fixed != null : true;

  const submit = async (e) => {
    e.preventDefault();
    if (!ready) return;
    const body = rule ? { kind: type, calc } : { kind: 'fixed', price: type === 'manual' ? price : fixed };
    if (await onAdd({ ...body, start_ym: start, end_ym: rule ? null : end || null })) { setPrice(''); setEnd(''); }
  };
  const changeUnit = (u) => { setUnit(u); setFrom(0); setTo(0); };
  // A rule can only start in the first month of its period: move the month back to it.
  const periodStart = (ym, size) => ymAdd(ym, -(fiscalIndex(ym) % size));
  const changeType = (t) => {
    setType(t);
    if (t in BASELINE_RULES) setStart((s) => periodStart(s || current, BASELINE_RULES[t][0]));
  };
  // Period starts to choose from: around the material's months, plus two more periods ahead.
  const starts = [];
  if (rule) {
    const size = BASELINE_RULES[type][0];
    const lastYm = [months.at(-1) || current, current, start].sort().at(-1);
    for (let ym = periodStart([months[0] || current, current, start].sort()[0], size); ym <= ymAdd(lastYm, 2 * size); ym = ymAdd(ym, size)) {
      const fy = fiscalQuarter(ym).slice(0, 4);
      const name = type === 'qoq' ? fiscalQuarter(ym) : type === 'hoh' ? `${fy} H${fiscalIndex(ym) < 6 ? 1 : 2}` : fy;
      starts.push({ ym, label: `${fmtYm(ym)} (${name})` });
    }
  }
  const each = rule ? BASELINE_RULES[type][1] : '';
  return (
    <Modal title="Set baseline" onClose={onClose} size="medium">
      <p className="muted small">Cum% of every incident is measured against the baseline that covers the month. Adding a baseline ends the previous one the month before it starts.</p>
      <table className="list compact">
        <thead><tr><th className="r">Baseline price</th><th>Effective month</th><th>Ended month</th><th className="act" /></tr></thead>
        <tbody>
          {list.map((b) => (
            <tr key={b.id}>
              <td className="r num">{b.label || fmtPrice(b.price)}</td>
              <td>{fmtYm(b.start_ym)}</td>
              <td>{fmtYm(b.end_ym || '9999-12')}</td>
              <td className="act"><IconBtn icon="trash" className="edit-only" title="Delete baseline" onClick={() => onDelete(b.id)} /></td>
            </tr>
          ))}
          {!list.length && <tr><td colSpan={4} className="muted">No baseline yet – Cum% stays empty until one is set.</td></tr>}
        </tbody>
      </table>
      <form className="baseline-form edit-only" onSubmit={submit}>
        <div className="row">
          <label className="field"><span>Baseline price from</span>
            <select value={type} onChange={(e) => changeType(e.target.value)}>
              {Object.entries(BASELINE_TYPES).map(([k, name]) => <option key={k} value={k} disabled={k === 'period' && !months.length}>{name}</option>)}
            </select>
          </label>
          {type !== 'manual' && (
            <label className="field"><span>Calculation</span>
              <select value={calc} onChange={(e) => setCalc(e.target.value)}>
                {Object.entries(BASELINE_CALC).map(([k, [name]]) => <option key={k} value={k}>{name}</option>)}
              </select>
            </label>
          )}
          {type === 'period' && (
            <>
              <label className="field"><span>Period in</span>
                <select value={unit} onChange={(e) => changeUnit(e.target.value)}>
                  <option value="quarter">Fiscal quarters</option>
                  <option value="month">Months</option>
                </select>
              </label>
              <label className="field"><span>From</span>
                <select value={lo} onChange={(e) => { setFrom(+e.target.value); if (+e.target.value > hi) setTo(+e.target.value); }}>
                  {periods.map((p, i) => <option key={p.label} value={i}>{p.label}</option>)}
                </select>
              </label>
              <label className="field"><span>To</span>
                <select value={hi} onChange={(e) => setTo(+e.target.value)}>
                  {periods.map((p, i) => i >= lo && <option key={p.label} value={i}>{p.label}</option>)}
                </select>
              </label>
            </>
          )}
        </div>
        {type === 'period' && (
          <p className="muted small baseline-calc">
            {used.length
              ? <>{calcName} of the HP price in {used.length} month{used.length === 1 ? '' : 's'} ({fmtYm(span[0])} – {fmtYm(span.at(-1))}).</>
              : <>No HP price in {fmtYm(span[0])} – {fmtYm(span.at(-1))}, so nothing can be calculated.</>}
            {used.length > 0 && used.length < span.length && <> Skipped {span.length - used.length} month{span.length - used.length === 1 ? '' : 's'} without an HP price: {span.filter((ym) => !used.includes(ym)).map(fmtYm).join(', ')}.</>}
            {' '}The result is saved as a fixed number and does not change when prices change later.
          </p>
        )}
        {rule && (
          <p className="muted small baseline-calc">
            From the effective month on, every fiscal {each} uses the {calcName.toLowerCase()} HP price of the {each} before it
            {' '}({BASELINE_RULES[type][2]}).
            It can only start in the first month of a {each} and has no end month: it continues automatically until a later baseline starts, and follows later price changes. Months without an HP price are skipped.
            {start && <> First value, for {fmtYm(start)}: {first == null ? <>none yet, because there is no HP price in {fmtYm(prev[0])} – {fmtYm(prev.at(-1))}</> : <b>{fmtPrice(first)}</b>} ({calcName.toLowerCase()} of {fmtYm(prev[0])} – {fmtYm(prev.at(-1))}).</>}
          </p>
        )}
        <div className="row">
          {!rule && (
            <label className="field"><span>Baseline price</span>
              {type === 'manual'
                ? <input inputMode="decimal" required value={price} onChange={(e) => setPrice(e.target.value)} />
                : <input readOnly aria-label="Calculated baseline price" value={fixed == null ? '—' : fmtPrice(fixed)} />}
            </label>
          )}
          <label className="field"><span>Effective month</span>
            {rule
              ? <select value={start} onChange={(e) => setStart(e.target.value)}>{starts.map((o) => <option key={o.ym} value={o.ym}>{o.label}</option>)}</select>
              : <input type="month" required value={start} onChange={(e) => setStart(e.target.value)} />}
          </label>
          {!rule && (
            <label className="field"><span>Ended month (optional)</span>
              <input type="month" min={start} value={end} onChange={(e) => setEnd(e.target.value)} />
            </label>
          )}
          <button className="btn primary" disabled={!ready}>Add baseline</button>
        </div>
      </form>
    </Modal>
  );
}
