/* Lets the real Docket extension code (../extension/background.js and content.js) run on a normal web page,
   so visitors can try it without installing anything. It stands in for the parts of Chrome's extension API
   Docket uses: messaging between background and page, storage, the badge, and tabs.
   Load order on the page: this file, the mock, background.js (with __docketCtx = 'bg'), then content.js ('cs'). */
(() => {
  const listeners = { bg: [], cs: [] };
  const store = (() => { try { return JSON.parse(localStorage.getItem('docket-try:storage')) || {}; } catch (e) { return {}; } })();
  const saveStore = () => { try { localStorage.setItem('docket-try:storage', JSON.stringify(store)); } catch (e) {} };
  // "Open in ATS" should open the demo ATS on this same site
  if (!store.atsUrl) { store.atsUrl = new URL('../demo-ats/', location.href).href; saveStore(); }

  const deliver = (list, msg, sender) => new Promise((resolve) => {
    let answered = false;
    const reply = (r) => { if (!answered) { answered = true; resolve(r); } };
    let async = false;
    list.forEach((fn) => { if (fn(msg, sender, reply) === true) async = true; });
    if (!async) setTimeout(() => reply(undefined), 0);
  });

  const ev = () => ({ addListener() {} });
  window.importScripts = () => {};   // the mock scripts are loaded with <script> tags instead
  window.chrome = {
    runtime: {
      lastError: null,
      getURL: (p) => new URL('../extension/' + p + (p.endsWith('.css') ? '?v=0.6.7' : ''), location.href).href,
      onMessage: { addListener: (fn) => listeners[window.__docketCtx === 'bg' ? 'bg' : 'cs'].push(fn) },
      sendMessage: (msg, cb) => { const p = deliver(listeners.bg, msg, { tab: { id: 1 } }); if (cb) p.then(cb); return p; },
      onInstalled: ev(), onStartup: ev(),
    },
    tabs: {
      query: async () => [{ id: 1 }],
      sendMessage: (id, msg) => deliver(listeners.cs, msg, {}),
    },
    storage: { local: {
      get: async (k) => (typeof k === 'string' ? { [k]: store[k] } : { ...store }),
      set: async (o) => { Object.assign(store, o); saveStore(); },
    } },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, onClicked: ev() },
  };
})();
