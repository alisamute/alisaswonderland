/* A small Harvest v3 client, the same code a real integration would use:
   client-credentials token (cached, renewed on 401), Bearer auth, and list() that follows
   Link: <...>; rel="next" cursors until the last page. */
self.HarvestClient = function HarvestClient({ authUrl, baseUrl, clientId, clientSecret, sub, fetchImpl }) {
  let token = null, expires = 0;
  const doFetch = fetchImpl || ((u, o) => fetch(u, o));   // swappable: the extension answers from its own background

  async function getToken(force) {
    if (!force && token && Date.now() < expires - 30000) return token;
    const form = new URLSearchParams({ grant_type: 'client_credentials' });
    if (sub) form.set('sub', String(sub));
    const r = await doFetch(new URL(authUrl, self.location.href).href, { method: 'POST', headers: { Authorization: 'Basic ' + btoa(`${clientId}:${clientSecret}`), 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
    if (!r.ok) throw new Error(`Token request failed (${r.status})`);
    const j = await r.json();
    token = j.access_token; expires = Date.now() + j.expires_in * 1000;
    return token;
  }

  async function call(method, url, body, retried) {
    const r = await doFetch(url, { method, headers: { Authorization: `Bearer ${await getToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401 && !retried) { await getToken(true); return call(method, url, body, true); }
    if (r.status === 429 && !retried) { await new Promise((ok) => setTimeout(ok, (Number(r.headers.get('Retry-After')) || 1) * 1000)); return call(method, url, body, true); }
    const text = await r.text();
    const data = text ? JSON.parse(text) : null;
    if (!r.ok) { const e = new Error((data && (data.errors || [data.message]).join(' ')) || `HTTP ${r.status}`); e.status = r.status; throw e; }
    return { data, link: r.headers.get('Link'), status: r.status };
  }

  const abs = (path) => new URL(baseUrl.replace(/\/$/, '') + path, self.location.href).href;

  async function list(path, params = {}) {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v)]));
    let url = abs(path) + (q.toString() ? `?${q}` : '');
    const out = [];
    while (url) {
      const { data, link } = await call('GET', url);
      out.push(...data);
      const m = link && /<([^>]+)>;\s*rel="next"/.exec(link);
      url = m ? m[1] : null;
    }
    return out;
  }
  const get = async (path) => (await call('GET', abs(path))).data;
  const post = async (path, body) => (await call('POST', abs(path), body)).data;
  const patch = async (path, body) => (await call('PATCH', abs(path), body)).data;

  return { list, get, post, patch, getToken };
};
