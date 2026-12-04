import { useEffect, useState } from 'react';
import { api } from './api.js';
import { attempt, Confirm, ExcelLink, fmtPrice, fmtYm, IconBtn, MomCum, NamePrompt } from './ui.jsx';
import MaterialModal from './MaterialModal.jsx';
import ImportModal from './ImportModal.jsx';

export default function MaterialsTab() {
  const [list, setList] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [dialog, setDialog] = useState(null);

  const load = () => attempt(async () => setList(await api.get('/materials')));
  useEffect(() => { load(); }, []);

  const add = (name) => attempt(async () => {
    const { id } = await api.post('/materials', { name });
    setDialog(null);
    await load();
    setOpenId(id);
  });
  const copy = (m, name) => attempt(async () => {
    await api.post(`/materials/${m.id}/copy`, { name });
    setDialog(null);
    await load();
  });
  const rename = (m, name) => attempt(async () => {
    await api.patch(`/materials/${m.id}`, { name });
    setDialog(null);
    await load();
  });
  const remove = async (m) => {
    await attempt(() => api.del(`/materials/${m.id}`));
    setDialog(null);
    load();
  };

  const priceCell = (p, showYm) =>
    p && p.price != null ? (
      <>
        <span className="num">{fmtPrice(p.price)}</span>
        {showYm && <span className="ym-tag">{fmtYm(p.ym)}</span>}
      </>
    ) : (
      <span className="muted">—</span>
    );

  return (
    <section>
      <div className="section-head">
        <h2>Raw material</h2>
        <div className="head-actions edit-only">
          <button className="btn" onClick={() => setDialog({ type: 'import' })}>Import prices</button>
          <button className="btn primary" onClick={() => setDialog({ type: 'add' })}>+ Add material</button>
        </div>
      </div>
      <div className="table-wrap">
        <table className="list main mat">
          <thead>
            <tr>
              <th>Material</th>
              <th className="r">Current price</th>
              <th className="r">Forecast price</th>
              <th className="r">Latest baseline</th>
              <th>Method applied</th>
              <th className="act" />
            </tr>
          </thead>
          {list?.map((m) => (
            <tbody key={m.id} className="item" onClick={() => setOpenId(m.id)}>
              <tr>
                <td rowSpan={2} className="name">{m.name}</td>
                <td className="r">{priceCell(m.current, false)}</td>
                <td className="r">{priceCell(m.future, true)}</td>
                <td className="r">{m.latest_baseline?.price != null ? <span className="num">{fmtPrice(m.latest_baseline.price)}</span> : <span className="muted">—</span>}</td>
                <td rowSpan={2}>{m.method_applied || <span className="muted">—</span>}</td>
                <td rowSpan={2} className="act">
                  <ExcelLink href={`/api/materials/${m.id}/export`} />
                  <IconBtn icon="copy" className="edit-only" title="Duplicate" onClick={() => setDialog({ type: 'copy', m })} />
                  <IconBtn icon="pencil" className="edit-only" title="Rename" onClick={() => setDialog({ type: 'rename', m })} />
                  <IconBtn icon="trash" className="edit-only" title="Delete" onClick={() => setDialog({ type: 'delete', m })} />
                </td>
              </tr>
              <tr className="sub">
                <td className="r">{m.current?.price != null && <MomCum {...m.current} />}</td>
                <td className="r">{m.future?.price != null && <MomCum {...m.future} />}</td>
                <td className="r">{m.latest_baseline && <span className="ym-tag below">{{ qoq: 'QoQ from', hoh: 'HoH from', yoy: 'YoY from' }[m.latest_baseline.kind] || 'Effective from'} {m.latest_baseline.ym.replace('-', '/')}</span>}</td>
              </tr>
            </tbody>
          ))}
        </table>
        {list && !list.length && <div className="empty">No materials yet. Add one to start tracking prices.</div>}
      </div>

      {openId && <MaterialModal id={openId} onClose={() => { setOpenId(null); load(); }} />}
      {dialog?.type === 'import' && <ImportModal onClose={() => setDialog(null)} onDone={() => { setDialog(null); load(); }} />}
      {dialog?.type === 'add' && <NamePrompt title="Add material" label="Material name" submit="Add" onSubmit={add} onClose={() => setDialog(null)} />}
      {dialog?.type === 'copy' && <NamePrompt title="Duplicate material" label="Name of the copy" initial={`${dialog.m.name} (copy)`} submit="Duplicate" onSubmit={(n) => copy(dialog.m, n)} onClose={() => setDialog(null)} />}
      {dialog?.type === 'rename' && <NamePrompt title="Rename material" label="Material name" initial={dialog.m.name} onSubmit={(n) => rename(dialog.m, n)} onClose={() => setDialog(null)} />}
      {dialog?.type === 'delete' && (
        <Confirm title="Delete material" danger yes="Delete" no="Cancel"
          text={`Delete "${dialog.m.name}" and all of its prices? This cannot be undone.`}
          onYes={() => remove(dialog.m)} onNo={() => setDialog(null)} />
      )}
    </section>
  );
}
