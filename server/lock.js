// Single-editor lock shared through the synced data folder (data/lock.json).
// Whoever holds the lock can edit; everybody else runs in view-only mode.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR, openDb, closeDb, get, run } from './db.js';

const LOCK = path.join(DATA_DIR, 'lock.json');
const STALE_MS = 10 * 60 * 1000; // an editor silent for 10 minutes no longer blocks others
const BEAT_MS = 60 * 1000;

const host = os.hostname();
export const me = { user: process.env.TRACKER_USER || os.userInfo().username, host, session: `${host}:${process.pid}:${Date.now()}` };
export const state = { mode: 'view' };
let timer = null;

const now = () => new Date().toISOString();
function read() {
  try { return { ok: true, lock: JSON.parse(fs.readFileSync(LOCK, 'utf8')) }; }
  catch (e) { return { ok: e.code === 'ENOENT', lock: null }; }
}
const write = (o) => fs.writeFileSync(LOCK, JSON.stringify(o, null, 2));
const active = (l) => !!l && !l.released;
const stale = (l) => active(l) && Date.now() - Date.parse(l.heartbeat) > STALE_MS;
/** A lock left behind by an earlier run on this same PC and account. */
const leftover = (l) => active(l) && l.user === me.user && l.host === me.host;

const dbVersion = () => get("SELECT value FROM meta WHERE key='data_version'")?.value ?? null;

function demote() {
  clearInterval(timer);
  timer = null;
  state.mode = 'view';
  closeDb();
}

function beat() {
  const { ok, lock } = read();
  if (ok && lock && lock.session !== me.session) return demote(); // somebody took over
  if (!ok) return; // file busy (syncing) - try again next time
  write({ ...(lock || {}), user: me.user, host: me.host, session: me.session, since: lock?.since || now(), heartbeat: now(), released: false });
}

/**
 * Tries to become the editor.
 * force: take over even though another editor looks active.
 * ignoreSync: start even though the local data is not the last saved version.
 */
export function acquire({ force = false, ignoreSync = false } = {}) {
  if (state.mode === 'edit') return { ok: true };
  const { lock } = read();
  if (active(lock) && !stale(lock) && !leftover(lock) && !force)
    return { ok: false, reason: 'locked', error: `${lock.user} is editing right now.` };
  openDb(false);
  const version = dbVersion();
  if (lock?.dataVersion && lock.dataVersion !== version && !ignoreSync) {
    closeDb();
    return { ok: false, reason: 'syncing', error: 'The latest data has not finished syncing to this PC yet. Wait for OneDrive to finish and try again.' };
  }
  write({ user: me.user, host: me.host, session: me.session, since: now(), heartbeat: now(), released: false, dataVersion: lock?.dataVersion ?? version ?? undefined });
  state.mode = 'edit';
  clearInterval(timer);
  timer = setInterval(beat, BEAT_MS);
  timer.unref();
  return { ok: true };
}

/** Gives the lock back and stamps the data so the next editor can tell it is complete. */
export function release() {
  if (state.mode !== 'edit') return;
  const { lock } = read();
  const mine = !lock || lock.session === me.session;
  const version = String(Date.now());
  try {
    if (mine) run("INSERT INTO meta (key, value) VALUES ('data_version', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", version);
  } finally {
    demote();
  }
  if (mine) write({ user: me.user, host: me.host, since: lock?.since, released: true, releasedAt: now(), dataVersion: version });
}

export function status() {
  if (state.mode === 'edit') beatCheck();
  const { lock } = read();
  return {
    mode: state.mode,
    me: { user: me.user, host: me.host },
    lock: lock && { user: lock.user, host: lock.host, since: lock.since, heartbeat: lock.heartbeat, released: !!lock.released, releasedAt: lock.releasedAt },
    stale: stale(lock),
    mine: leftover(lock),
  };
}

/** Notices quickly (not only on the minute) when another PC has taken over. */
function beatCheck() {
  const { ok, lock } = read();
  if (ok && lock && lock.session !== me.session) demote();
}
