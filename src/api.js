async function send(method, url, headers, body) {
  const r = await fetch('/api' + url, { method, headers, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(j.error || r.statusText);
    e.data = j;
    throw e;
  }
  return j;
}
const json = (method, url, body) =>
  send(method, url, body ? { 'Content-Type': 'application/json' } : undefined, body ? JSON.stringify(body) : undefined);

export const api = {
  get: (u) => json('GET', u),
  post: (u, b) => json('POST', u, b || {}),
  put: (u, b) => json('PUT', u, b || {}),
  patch: (u, b) => json('PATCH', u, b || {}),
  del: (u) => json('DELETE', u),
  upload: (u, file) => send('POST', u, { 'Content-Type': 'application/octet-stream' }, file),
};
