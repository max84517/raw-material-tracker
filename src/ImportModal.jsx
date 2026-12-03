import { useState } from 'react';
import { api } from './api.js';
import { attempt, fmtPrice, fmtYm, Modal, toast } from './ui.jsx';

export default function ImportModal({ onClose, onDone }) {
  const [file, setFile] = useState(null);
  const [p, setP] = useState(null);
  const [busy, setBusy] = useState(false);

  const choose = async (f) => {
    setFile(f || null);
    setP(null);
    if (!f) return;
    setBusy(true);
    await attempt(async () => setP(await api.upload('/materials/import/preview', f)));
    setBusy(false);
  };

  const apply = async () => {
    setBusy(true);
    await attempt(async () => {
      const r = await api.upload('/materials/import/apply', file);
      if (!r.applied) return setP(r);
      toast(`Import finished: ${r.added} price${r.added === 1 ? '' : 's'} added, ${r.updated} updated.`, 'ok');
      onDone();
    });
    setBusy(false);
  };

  const blocked = !p || busy || p.errors.length > 0 || p.nothing;

  return (
    <Modal title="Import raw material prices" onClose={onClose} size="medium">
      <ol className="steps">
        <li>
          <a className="btn" href="/api/materials/template">Download template</a>
          <span className="muted small">Pre-filled with your current materials, incidents and prices.</span>
        </li>
        <li>
          <label className="field">
            <span>Fill it in, then choose the file (.xlsx)</span>
            <input type="file" accept=".xlsx" aria-label="Import file" onChange={(e) => choose(e.target.files[0])} />
          </label>
        </li>
      </ol>

      {busy && <p className="muted">Reading the file…</p>}

      {p && (
        <div className="import-preview">
          {p.errors.length > 0 && (
            <div className="note error">
              <b>Fix these in the file, then choose it again. Nothing has been imported.</b>
              <ul>{p.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
            </div>
          )}
          {!p.fatal && (
            <>
              <div className="stats">
                <span><b>{p.added}</b> new prices</span>
                <span><b>{p.updated}</b> changed prices</span>
                <span><b>{p.unchanged}</b> unchanged</span>
              </div>
              {p.newMaterials.length > 0 && <p><b>New materials:</b> {p.newMaterials.join(', ')}</p>}
              {p.newIncidents.length > 0 && <p><b>New incidents:</b> {p.newIncidents.map((x) => `${x.material} / ${x.incident}`).join(', ')}</p>}
              {p.extensions.length > 0 && <p><b>Months added:</b> {p.extensions.map((x) => `${x.material} (${x.from} → ${x.to})`).join(', ')}</p>}
              {p.warnings.length > 0 && <div className="note warn"><ul>{p.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
              {p.nothing && !p.errors.length && <p className="muted">The file matches the current data. There is nothing to import.</p>}
              {p.changes.length > 0 && (
                <div className="change-list">
                  <table className="list compact">
                    <thead><tr><th>Material</th><th>Incident</th><th>Month</th><th>Current</th><th>New</th></tr></thead>
                    <tbody>
                      {p.changes.map((c, i) => (
                        <tr key={i}>
                          <td>{c.material}</td><td>{c.incident}</td><td>{fmtYm(c.ym)}</td>
                          <td className="num muted">{c.old == null ? '—' : fmtPrice(c.old)}</td>
                          <td className="num">{fmtPrice(c.new)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {p.totalChanges > p.changes.length && <p className="muted small">Showing the first {p.changes.length} of {p.totalChanges} changes.</p>}
                </div>
              )}
            </>
          )}
        </div>
      )}

      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" disabled={blocked} onClick={apply}>Import</button>
      </div>
    </Modal>
  );
}
