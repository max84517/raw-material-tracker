import { useEffect, useState } from 'react';
import { api } from './api.js';
import MaterialsTab from './MaterialsTab.jsx';
import CompositeTab from './CompositeTab.jsx';
import { Confirm, IconBtn, toast, Toasts } from './ui.jsx';

const TABS = [
  ['materials', 'Raw material'],
  ['components', 'Key component'],
  ['fvs', 'Feature Value'],
];
const CLIENT = Math.random().toString(36).slice(2);
const when = (iso) =>
  iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'unknown time';

export default function App() {
  const [tab, setTab] = useState('materials');
  const [s, setS] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [ended, setEnded] = useState(false);

  const [down, setDown] = useState(0);
  const refresh = async () => {
    try { setS(await api.get('/session?client=' + CLIENT)); setDown(0); }
    catch { setDown((n) => n + 1); }
  };
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 5000);
    // Closing the tab or window tells the program to stop.
    const bye = () => navigator.sendBeacon('/api/session/bye?client=' + CLIENT);
    window.addEventListener('pagehide', bye);
    return () => { clearInterval(t); window.removeEventListener('pagehide', bye); };
  }, []);

  const takeover = async (opts = {}) => {
    try {
      setS(await api.post('/session/takeover', opts));
      setDialog(null);
    } catch (e) {
      if (e.data?.reason === 'locked') setDialog({ type: 'force', opts });
      else if (e.data?.reason === 'syncing') setDialog({ type: 'sync', opts });
      else { setDialog(null); toast(e.message); }
    }
  };
  const logout = async () => {
    try { await api.post('/session/logout'); } catch { /* already stopped */ }
    setEnded(true);
  };

  if (ended)
    return (
      <div className="bye">
        <h1>Logged out</h1>
        <p>The program has stopped{s?.mode === 'edit' ? ' and editing is free for the next person' : ''}. You can close this tab.</p>
        <p className="muted">Run start.bat to open it again.</p>
      </div>
    );
  if (down >= 2)
    return (
      <div className="bye">
        <h1>The program is not running</h1>
        <p>This page cannot reach the program. Close this tab and run start.bat again.</p>
        <p className="muted">If it keeps happening, close every other Raw Material Tracker window first.</p>
      </div>
    );
  if (!s) return null;

  const canEdit = s.mode === 'edit';
  const lock = s.lock;
  const busy = lock && !lock.released && !s.stale;

  return (
    <div className={'app' + (canEdit ? '' : ' view-only')}>
      {!canEdit && (
        <div className="banner" role="status">
          <span>
            <b>View only.</b>{' '}
            {!lock
              ? 'Nobody is editing.'
              : lock.released
                ? <>Last edited by <b>{lock.user}</b>, who logged out on {when(lock.releasedAt)}.</>
                : <>
                    <b>{lock.user}</b> {s.stale ? 'was editing' : 'is editing'} (started {when(lock.since)}, last active {when(lock.heartbeat)}).
                    {s.stale && ' No activity for over 10 minutes.'}
                  </>}
          </span>
          <button className="btn" onClick={() => (busy ? setDialog({ type: 'force', opts: {} }) : takeover())}>
            {busy ? 'Take over editing' : 'Start editing'}
          </button>
        </div>
      )}
      <header className="top">
        <h1>Raw Material Tracker</h1>
        <div className="seg" role="tablist">
          {TABS.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <span className="user-chip">
          {s.me.user} · <b className={canEdit ? 'up' : 'muted'}>{canEdit ? 'Editing' : 'View only'}</b>
        </span>
        <IconBtn icon="logout" className="boxed" title="Log out and close the program" onClick={() => setDialog({ type: 'logout' })} />
      </header>
      <main key={s.mode}>
        {tab === 'materials' ? <MaterialsTab /> : <CompositeTab key={tab} kind={tab} />}
      </main>

      {dialog?.type === 'logout' && (
        <Confirm title="Log out" yes="Log out" no="Cancel"
          text={canEdit
            ? 'Log out and close the program? Your changes are saved, and other people will be able to edit.'
            : 'Close the program?'}
          onYes={logout} onNo={() => setDialog(null)} />
      )}
      {dialog?.type === 'force' && (
        <Confirm title="Take over editing" danger yes="Take over" no="Cancel"
          text={`${lock?.user || 'Someone'} may still be editing. If you both make changes, one set can be lost. Take over anyway?`}
          onYes={() => takeover({ ...dialog.opts, force: true })} onNo={() => setDialog(null)} />
      )}
      {dialog?.type === 'sync' && (
        <Confirm title="Data is still syncing" danger yes="Edit anyway" no="Wait"
          text="The data on this PC is not the latest saved version yet. OneDrive is probably still syncing. Wait a minute and try again. Editing now can overwrite the newer data."
          onYes={() => takeover({ ...dialog.opts, ignoreSync: true })} onNo={() => setDialog(null)} />
      )}
      <Toasts />
    </div>
  );
}
