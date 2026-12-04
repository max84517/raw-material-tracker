import { Fragment, useEffect, useState } from 'react';
import { api } from './api.js';
import { attempt, Confirm, ExcelLink, fmtYm, IconBtn, Modal, NamePrompt, Pct, toast, useMonthWindow, useTip } from './ui.jsx';

const CFG = {
  components: { label: 'Key component', child: 'Material', children: 'materials', childApi: '/materials' },
  fvs: { label: 'Feature Value', child: 'Key component', children: 'key components', childApi: '/components' },
};

export default function CompositeTab({ kind }) {
  const cfg = CFG[kind];
  const [list, setList] = useState(null);
  const [viewId, setViewId] = useState(null);
  const [dialog, setDialog] = useState(null);

  const load = () => attempt(async () => setList(await api.get(`/${kind}`)));
  useEffect(() => { load(); }, [kind]);

  const remove = async (it) => {
    await attempt(() => api.del(`/${kind}/${it.id}`));
    setDialog(null);
    load();
  };

  return (
    <section>
      <div className="section-head">
        <h2>{cfg.label}</h2>
        <button className="btn primary edit-only" onClick={() => setDialog({ type: 'edit', item: null })}>+ Add {cfg.label}</button>
      </div>
      <div className="table-wrap">
        <table className="list main comp">
          <thead>
            <tr>
              <th>{cfg.label}</th>
              <th className="r">MoM%</th>
              <th className="r">Cum%</th>
              <th>Last update month</th>
              <th className="act" />
            </tr>
          </thead>
          <tbody>
            {list?.map((it) => (
              <tr key={it.id} className="item" onClick={() => setViewId(it.id)}>
                <td className="name">{it.name}</td>
                <td className="r"><Pct v={it.mom} /></td>
                <td className="r"><Pct v={it.cum} /></td>
                <td>{fmtYm(it.last_ym)}</td>
                <td className="act">
                  <ExcelLink href={`/api/${kind}/${it.id}/export`} />
                  <IconBtn icon="copy" className="edit-only" title="Duplicate" onClick={() => setDialog({ type: 'copy', item: it })} />
                  <IconBtn icon="pencil" className="edit-only" title="Edit" onClick={() => setDialog({ type: 'edit', item: it })} />
                  <IconBtn icon="trash" className="edit-only" title="Delete" onClick={() => setDialog({ type: 'delete', item: it })} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list && !list.length && <div className="empty">No {cfg.label} yet.</div>}
      </div>

      {viewId && <CompositeView kind={kind} id={viewId} onClose={() => setViewId(null)} />}
      {dialog?.type === 'edit' && (
        <CompositeEditor kind={kind} item={dialog.item} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); load(); }} />
      )}
      {dialog?.type === 'copy' && (
        <NamePrompt title={`Duplicate ${cfg.label}`} label="Name of the copy" initial={`${dialog.item.name} (copy)`} submit="Duplicate" onClose={() => setDialog(null)}
          onSubmit={(name) => attempt(async () => { await api.post(`/${kind}/${dialog.item.id}/copy`, { name }); setDialog(null); await load(); })} />
      )}
      {dialog?.type === 'delete' && (
        <Confirm title={`Delete ${cfg.label}`} danger yes="Delete" no="Cancel"
          text={`Delete "${dialog.item.name}"? This cannot be undone.`}
          onYes={() => remove(dialog.item)} onNo={() => setDialog(null)} />
      )}
    </section>
  );
}

function CompositeEditor({ kind, item, onClose, onSaved }) {
  const cfg = CFG[kind];
  const [name, setName] = useState(item?.name || '');
  const [options, setOptions] = useState(null);
  const [picked, setPicked] = useState([]); // [{id, pct}]

  useEffect(() => {
    attempt(async () => {
      setOptions(await api.get(cfg.childApi));
      if (item) setPicked((await api.get(`/${kind}/${item.id}/items`)).map((x) => ({ id: x.id, pct: String(x.pct) })));
    });
  }, []);

  const toggle = (id) =>
    setPicked((p) => (p.some((x) => x.id === id) ? p.filter((x) => x.id !== id) : [...p, { id, pct: '' }]));
  const setPct = (id, pct) => setPicked((p) => p.map((x) => (x.id === id ? { ...x, pct } : x)));
  const total = picked.reduce((a, x) => a + (Number(x.pct) || 0), 0);
  const nameOf = (id) => options?.find((o) => o.id === id)?.name;

  const save = (e) => {
    e.preventDefault();
    if (!picked.length) return toast(`Select at least one ${cfg.child}`);
    if (picked.some((x) => x.pct === '' || !(Number(x.pct) > 0))) return toast('Enter a percentage greater than 0 for every selected item');
    const body = { name, items: picked.map((x) => ({ id: x.id, pct: Number(x.pct) })) };
    attempt(async () => {
      if (item) await api.put(`/${kind}/${item.id}`, body);
      else await api.post(`/${kind}`, body);
      onSaved();
    });
  };

  return (
    <Modal title={item ? `Edit ${cfg.label}` : `Add ${cfg.label}`} onClose={onClose} size="medium">
      <form onSubmit={save}>
        <label className="field">
          <span>{cfg.label} name</span>
          <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </label>
        <div className="picker">
          <div className="pane">
            <div className="pane-title">{cfg.child} (select at least one)</div>
            {options?.map((o) => (
              <label key={o.id} className="check">
                <input type="checkbox" checked={picked.some((x) => x.id === o.id)} onChange={() => toggle(o.id)} />
                {o.name}
              </label>
            ))}
            {options && !options.length && <div className="muted">No {cfg.children} exist yet. Create one first.</div>}
          </div>
          <div className="pane">
            <div className="pane-title">Percentage in this {cfg.label}</div>
            {picked.map((x) => (
              <label key={x.id} className="pct-row">
                <span>{nameOf(x.id)}</span>
                <input inputMode="decimal" value={x.pct} placeholder="0" aria-label={`Percentage of ${nameOf(x.id)}`}
                  onChange={(e) => setPct(x.id, e.target.value)} />
                <span className="muted">%</span>
              </label>
            ))}
            {!picked.length && <div className="muted">Nothing selected.</div>}
            {picked.length > 0 && <div className="pct-total">Total {Math.round(total * 100) / 100}% <span className="muted">(does not need to be 100%)</span></div>}
          </div>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!name.trim()}>Save</button>
        </div>
      </form>
    </Modal>
  );
}

function CompositeView({ kind, id, onClose }) {
  const cfg = CFG[kind];
  const [d, setD] = useState(null);
  const [view, setView] = useState('mom');
  const win = useMonthWindow(d?.months || []);
  const [tip, bindTip] = useTip();

  useEffect(() => { attempt(async () => setD(await api.get(`/${kind}/${id}`))); }, [id]);
  if (!d) return <Modal title="Loading…" onClose={onClose} size="wide" />;

  const missKey = view === 'mom' ? 'missMom' : 'missCum';
  const cell = (c, ym) => (
    <td key={ym} className={'cell' + (c[view] == null ? ' blank' : '')} {...bindTip(c[view] == null ? c[missKey] : null)}>
      {c[view] != null && <Pct v={c[view]} />}
    </td>
  );
  // Avg. QoQ: one cell per fiscal quarter, spanning the months of it that are on screen.
  const quarterRow = (cells) => win.visible.map((ym, i) => {
    const c = cells[ym];
    if (i > 0 && cells[win.visible[i - 1]].q === c.q) return null;
    const span = win.visible.filter((x) => cells[x].q === c.q).length;
    return (
      <td key={ym} colSpan={span} title={c.qoq == null ? c.missQoq.join(String.fromCharCode(10)) : undefined}>
        {c.q} · Avg. QoQ: <Pct v={c.qoq} />
      </td>
    );
  });
  const monthClass = (ym) => (ym < d.current_ym ? 'past' : ym === d.current_ym ? 'current' : 'future');

  return (
    <Modal title={d.name} onClose={onClose} size="wide" headerExtra={<ExcelLink href={`/api/${kind}/${id}/export`} />}>
      <div className="toolbar">
        <div className="seg small" role="tablist">
          <button role="tab" aria-selected={view === 'mom'} className={view === 'mom' ? 'on' : ''} onClick={() => setView('mom')}>MoM%</button>
          <button role="tab" aria-selected={view === 'cum'} className={view === 'cum' ? 'on' : ''} onClick={() => setView('cum')}>Cum%</button>
        </div>
        {win.expanded && win.canCollapse && (
          <button className="btn ghost" onClick={() => win.setExpanded(false)}>Show latest 6 months</button>
        )}
        <span className="spacer" />
        <span className="muted small">Last update month: {fmtYm(d.last_ym)}</span>
      </div>
      {!d.months.length ? (
        <div className="empty">
          No month has an HP price for every {cfg.child.toLowerCase()} yet.
          <div className="small">{d.rows.map((r) => r.name).join(', ')}</div>
        </div>
      ) : (
        <div className="grid-wrap">
          <table className="grid composite">
            <thead>
              <tr>
                <th className="sticky inc-name">{cfg.child}</th>
                <th className="share">Share</th>
                {win.hidden > 0 && (
                  <th className="ctl">
                    <IconBtn icon="dots" title={`Show ${win.hidden} earlier month${win.hidden > 1 ? 's' : ''}`} onClick={() => win.setExpanded(true)} />
                  </th>
                )}
                {win.visible.map((ym) => <th key={ym} className={'month ' + monthClass(ym)}>{fmtYm(ym)}</th>)}
              </tr>
            </thead>
            <tbody>
              <tr className="total-row">
                <th rowSpan={2} className="sticky inc-name">{d.name} (total)</th>
                <td rowSpan={2} className="share" />
                {win.hidden > 0 && <td rowSpan={2} className="ctl" />}
                {win.visible.map((ym) => cell(d.total[ym], ym))}
              </tr>
              <tr className="sub-row qoq-row total-qoq">{quarterRow(d.total)}</tr>
              {d.rows.map((r) => (
                <Fragment key={r.id}>
                  <tr>
                    <th rowSpan={2} className="sticky inc-name"><span className="inc-label" title={r.name}>{r.name}</span></th>
                    <td rowSpan={2} className="share num">{r.pct}%</td>
                    {win.hidden > 0 && <td rowSpan={2} className="ctl" />}
                    {win.visible.map((ym) => cell(r.cells[ym], ym))}
                  </tr>
                  <tr className="sub-row qoq-row">{quarterRow(r.cells)}</tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="hint">
        Total {view === 'mom' ? 'MoM' : 'Cum'}% = sum of each {cfg.child.toLowerCase()}'s {view === 'mom' ? 'MoM' : 'Cum'}% × its share. Hover an empty cell to see what is missing.
      </p>
      {tip}
    </Modal>
  );
}
