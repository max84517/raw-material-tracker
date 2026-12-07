import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from './api.js';

export const fmtYm = (ym) => (ym ? ym.replace('-', ' ') : '—');
export const fmtPrice = (v) =>
  v == null ? '' : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const ymAdd = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};
export const METHOD_NAMES = {
  manual: 'Manual', average: 'Average', min: 'Min', max: 'Max',
  median: 'Median', incident: 'Incident', keep: 'Keep',
};

export function Pct({ v }) {
  if (v == null) return <span className="muted">—</span>;
  const r = Math.round(v * 1000) / 10;
  const cls = r > 0 ? 'up' : r < 0 ? 'down' : 'flat';
  return <span className={cls}>{(r > 0 ? '+' : '') + r.toFixed(1)}%</span>;
}

/** "MoM: +3.4%, Cum: -2.3%" – each part only when it exists. */
export function MomCum({ mom, cum }) {
  if (mom == null && cum == null) return null;
  return (
    <>
      {mom != null && <>MoM: <Pct v={mom} /></>}
      {mom != null && cum != null && ', '}
      {cum != null && <>Cum: <Pct v={cum} /></>}
    </>
  );
}

const S = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' };
export const Icon = {
  pencil: () => <svg {...S}><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>,
  gear: () => <svg {...S}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></svg>,
  plus: () => <svg {...S}><path d="M12 5v14M5 12h14" /></svg>,
  dots: () => <svg {...S}><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></svg>,
  trash: () => <svg {...S}><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></svg>,
  logout: () => <svg {...S}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="M16 17l5-5-5-5" /><path d="M21 12H9" /></svg>,
  close: () => <svg {...S}><path d="M18 6 6 18M6 6l12 12" /></svg>,
  copy: () => <svg {...S}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" /></svg>,
  excel: () => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
      <rect x="2" y="3" width="20" height="18" rx="3" fill="#1d7044" />
      <path d="M2.5 9h19M2.5 15h19M9 3.5v17M15.5 9v11.5" stroke="#fff" strokeWidth="1.6" />
    </svg>
  ),
};

export function IconBtn({ icon, title, onClick, className = '', disabled }) {
  const I = Icon[icon];
  return (
    <button
      type="button" className={'icon-btn ' + className} title={title} aria-label={title} disabled={disabled}
      onClick={(e) => { e.stopPropagation(); onClick?.(e); }}
    >
      <I />
    </button>
  );
}

/** Excel button: opens a small dialog to choose the months, then downloads the file. */
export function ExcelLink({ href, title = 'Export to Excel' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconBtn icon="excel" title={title} onClick={() => setOpen(true)} />
      {open && createPortal(
        // Clicks inside the dialog must not reach the table row the button sits in.
        <span onClick={(e) => e.stopPropagation()}><ExportDialog href={href} onClose={() => setOpen(false)} /></span>,
        document.body,
      )}
    </>
  );
}

// HP fiscal year starts in November: Q1 Nov-Jan, Q2 Feb-Apr, Q3 May-Jul, Q4 Aug-Oct.
const fiscalIndex = (ym) => (Number(ym.slice(5)) + 1) % 12;
const quarterName = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `FY${String(m >= 11 ? y + 1 : y).slice(2)}Q${Math.floor(fiscalIndex(ym) / 3) + 1}`;
};
/** Whole fiscal quarters that touch the months from..to: [{ label, from, to }]. */
const quartersBetween = (from, to) => {
  const list = [];
  for (let ym = ymAdd(from, -(fiscalIndex(from) % 3)); ym <= to; ym = ymAdd(ym, 3))
    list.push({ label: quarterName(ym), from: ym, to: ymAdd(ym, 2) });
  return list;
};

function ExportDialog({ href, onClose }) {
  const [d, setD] = useState(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [step, setStep] = useState('range');
  const [cmps, setCmps] = useState([]);
  // "/api/materials/3/export" -> "/materials/3": the item itself tells which months it has.
  const itemUrl = href.slice('/api'.length, -'/export'.length);
  const composite = !itemUrl.startsWith('/materials/');
  const isFv = itemUrl.startsWith('/fvs/');
  // A Feature Value file starts on the first month of a fiscal quarter (when the data has one).
  const startsOf = (months) => {
    const q = isFv ? months.filter((ym) => fiscalIndex(ym) % 3 === 0) : [];
    return q.length ? q : months;
  };
  useEffect(() => {
    api.get(composite ? itemUrl + '/export-info' : itemUrl).then((r) => {
      setD(r);
      setFrom(startsOf(r.months)[0] || '');
      setTo(r.months.at(-1) || '');
    }).catch((e) => { toast(e.message); onClose(); });
  }, []);
  const months = d?.months || [];
  const range = months.length ? `from=${from}&to=${to}` : '';
  const quarters = d?.material_span ? quartersBetween(d.material_span.from, d.material_span.to) : [];
  const last = quarters.length - 1;
  // Each side of a comparison is a run of quarters (u: 'q') or of months (u: 'm').
  // Month n is the n-th month of the same quarters, so quarter k covers months 3k..3k+2.
  const periods = {
    q: quarters,
    m: quarters.flatMap((q) => [0, 1, 2].map((n) => { const ym = ymAdd(q.from, n); return { label: fmtYm(ym), from: ym, to: ym }; })),
  };
  const newCmp = () => ({ a: { u: 'q', f: 0, t: 0 }, b: { u: 'q', f: last, t: last } });
  const startCompare = () => {
    if (!cmps.length) setCmps([newCmp()]);
    setStep('compare');
  };
  const setSide = (i, side, change) => setCmps((list) => list.map((c, j) => {
    if (j !== i) return c;
    let s = { ...c[side], ...change };
    // Switching the unit keeps the same months: a quarter becomes its three months and back.
    if (change.u && change.u !== c[side].u)
      s = change.u === 'm' ? { u: 'm', f: c[side].f * 3, t: c[side].t * 3 + 2 } : { u: 'q', f: Math.floor(c[side].f / 3), t: Math.floor(c[side].t / 3) };
    if (s.t < s.f) s.t = s.f;
    return { ...c, [side]: s };
  }));
  const sideParam = (s) => `${s.u}:${periods[s.u][s.f].from}:${periods[s.u][s.t].to}`;
  const cmpUrl = href + '?' + [range, ...cmps.map((c) => `cmp=${sideParam(c.a)}:${sideParam(c.b)}`)].filter(Boolean).join('&');
  const pickSide = (i, side, name) => {
    const s = cmps[i][side];
    const pick = (key, min, label) => (
      <select aria-label={label} value={s[key]} onChange={(e) => setSide(i, side, { [key]: +e.target.value })}>
        {periods[s.u].map((p, n) => n >= min && <option key={p.label} value={n}>{p.label}</option>)}
      </select>
    );
    return (
      <>
        <select className="cmp-unit" aria-label={`Comparison ${i + 1} ${name} unit`} value={s.u} onChange={(e) => setSide(i, side, { u: e.target.value })}>
          <option value="q">Quarter</option>
          <option value="m">Month</option>
        </select>
        {pick('f', 0, `Comparison ${i + 1} ${name} from`)}<span className="muted">–</span>{pick('t', s.f, `Comparison ${i + 1} ${name} to`)}
      </>
    );
  };

  if (step === 'compare') {
    return (
      <Modal title="Export with comparison" onClose={onClose} size="compare">
        <p className="muted small">
          Each comparison adds two columns to the Summary sheet: the change of every material's average HP price from the first period to the second period, and that change × BOM %. Each period can be a range of fiscal quarters or of months.
        </p>
        <div className="cmp-list">
          {cmps.map((c, i) => (
            <div className="cmp-row" key={i}>
              {pickSide(i, 'a', 'base')}
              <b>vs</b>
              {pickSide(i, 'b', 'compared')}
              <IconBtn icon="trash" title={`Remove comparison ${i + 1}`} disabled={cmps.length === 1} onClick={() => setCmps((l) => l.filter((_, j) => j !== i))} />
            </div>
          ))}
        </div>
        <button type="button" className="btn" disabled={cmps.length >= 30} onClick={() => setCmps((l) => [...l, newCmp()])}>+ Add comparison</button>
        <div className="actions">
          <button type="button" className="btn" onClick={() => setStep('range')}>Back</button>
          <a className="btn primary" href={cmpUrl} onClick={() => setTimeout(onClose, 0)}>Export</a>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Export to Excel" onClose={onClose} size={isFv ? 'medium' : 'small'}>
      {!d ? <p className="muted">Loading…</p> : (
        <>
          <p className="export-name">{d.name}</p>
          {months.length ? (
            <div className="export-range">
              <label className="field">
                <span>From{isFv ? ' (first month of a quarter)' : ''}</span>
                <select value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value); }}>
                  {startsOf(months).map((ym) => <option key={ym} value={ym}>{fmtYm(ym)}{isFv ? ` (${quarterName(ym)})` : ''}</option>)}
                </select>
              </label>
              <label className="field">
                <span>To</span>
                <select value={to} onChange={(e) => setTo(e.target.value)}>
                  {months.filter((ym) => ym >= from).map((ym) => <option key={ym} value={ym}>{fmtYm(ym)}</option>)}
                </select>
              </label>
            </div>
          ) : (
            <p className="muted">There are no months with data yet, so the file will only contain the layout.</p>
          )}
          {composite && <p className="muted small">The file also contains a Composition sheet and one sheet for every item underneath, limited to the same months.</p>}
          <div className="actions">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            {isFv && <button type="button" className="btn" disabled={!quarters.length} onClick={startCompare}>Export with comparison</button>}
            <a className="btn primary" href={range ? `${href}?${range}` : href} onClick={() => setTimeout(onClose, 0)}>Export</a>
          </div>
        </>
      )}
    </Modal>
  );
}

export function Modal({ title, onClose, children, size = '', headerExtra }) {
  return (
    <div className="overlay">
      <div className={'modal ' + size} role="dialog" aria-label={typeof title === 'string' ? title : undefined}>
        <div className="modal-head">
          <h2>{title}</h2>
          {headerExtra}
          <IconBtn icon="close" title="Close" onClick={onClose} />
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Confirm({ title = 'Confirm', text, yes = 'Yes', no = 'No', danger, onYes, onNo }) {
  return (
    <Modal title={title} onClose={onNo} size="small">
      <p className="confirm-text">{text}</p>
      <div className="actions">
        <button type="button" className="btn" onClick={onNo}>{no}</button>
        <button type="button" className={'btn ' + (danger ? 'danger' : 'primary')} onClick={onYes} autoFocus>{yes}</button>
      </div>
    </Modal>
  );
}

export function NamePrompt({ title, label = 'Name', initial = '', submit = 'Save', onSubmit, onClose }) {
  const [v, setV] = useState(initial);
  return (
    <Modal title={title} onClose={onClose} size="small">
      <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onSubmit(v.trim()); }}>
        <label className="field">
          <span>{label}</span>
          <input autoFocus value={v} onChange={(e) => setV(e.target.value)} maxLength={80} />
        </label>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!v.trim()}>{submit}</button>
        </div>
      </form>
    </Modal>
  );
}

// ---- toast ----
let pushToast = () => {};
export const toast = (msg, kind = 'error') => pushToast({ msg, kind, id: Math.random() });
/** Runs an async action and shows any failure as a toast. Returns true on success. */
export async function attempt(fn) {
  try { await fn(); return true; } catch (e) { toast(e.message); return false; }
}
export function Toasts() {
  const [list, setList] = useState([]);
  useEffect(() => {
    pushToast = (t) => {
      setList((l) => [...l, t]);
      setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), 5000);
    };
  }, []);
  return (
    <div className="toasts">
      {list.map((t) => <div key={t.id} className={'toast ' + t.kind}>{t.msg}</div>)}
    </div>
  );
}

// ---- hover tooltip that is not clipped by scrolling tables ----
export function useTip() {
  const [tip, setTip] = useState(null);
  const bind = (lines) =>
    lines?.length
      ? {
          onMouseEnter: (e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setTip({ x: r.left + r.width / 2, y: r.bottom + 6, lines });
          },
          onMouseLeave: () => setTip(null),
        }
      : {};
  const node = tip && (
    <div className="tip" style={{ left: Math.min(tip.x, window.innerWidth - 180), top: tip.y }}>
      <div className="tip-title">Missing data</div>
      {tip.lines.map((l, i) => <div key={i}>{l}</div>)}
    </div>
  );
  return [node, bind];
}

/** Shared month-column logic: latest 6 months unless expanded. */
export function useMonthWindow(months) {
  const [expanded, setExpanded] = useState(false);
  const canCollapse = months.length > 6;
  const visible = expanded || !canCollapse ? months : months.slice(-6);
  return { visible, hidden: months.length - visible.length, expanded, setExpanded, canCollapse };
}
