// Docket in the corner of the sites a hiring manager already uses.
//   • A launcher bubble (bottom right) with a count of decisions waiting on you.
//   • Click it (or press Alt+Shift+D): a small Docket window pops open, with what's waiting, who is holding
//     things up, and which of your candidates are mentioned on the page you're looking at.
//   • Actions go where they belong: decisions save to Greenhouse (Harvest v3, via the background) and can be
//     undone for a few seconds; reminders open a prefilled Gmail draft you send yourself; decision time opens a
//     prefilled Google Calendar event you save yourself. Docket never sends anything on its own.
// Page text is only scanned here, locally, for names Docket already knows. Nothing from the page is stored or sent.

(() => {
  // once per tab, never inside other sites' iframes (the try-it demo, which marks itself, may be embedded)
  if ((window.top !== window && !document.documentElement.dataset.docketSite) || document.getElementById('docket-host')) return;

  const host = location.hostname;
  const HOST_SITE = host === 'mail.google.com' ? 'Gmail' : host === 'calendar.google.com' ? 'Google Calendar' : host === 'app.slack.com' ? 'Slack'
    : /outlook\.(office|live)\.com$/.test(host) ? 'Outlook' : 'your ATS';
  // the try-it demo page sets data-docket-site to say which pretend app is on screen
  const site = () => document.documentElement.dataset.docketSite || HOST_SITE;
  const isDemoAts = /\/docket-extension\/demo-ats\//.test(location.pathname);
  // "Open in ATS" goes to the ATS address Docket last saw you use (local or live), so it never points at a page that isn't there
  let ATS_URL = isDemoAts ? location.origin + location.pathname : 'http://localhost:8000/docket-extension/demo-ats/';
  const atsLink = (appId) => `${ATS_URL}#app/${appId}`;

  const ask = (msg) => new Promise((resolve, reject) => chrome.runtime.sendMessage(msg, (r) => {
    if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
    r && r.ok ? resolve(r.data) : reject(new Error((r && r.error) || 'No answer from Docket'));
  }));

  /* ---------- safe HTML ----------
     Gmail and Google Calendar enforce Trusted Types, which can block innerHTML. Docket only ever renders its
     own markup (all data is escaped first), so if innerHTML is refused it builds the same nodes by hand. */
  const VOID = new Set(['br', 'hr', 'img', 'input', 'link', 'meta']);
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ', darr: '↓', rarr: '→' };
  const unent = (t) => t.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => (ENT[e] != null ? ENT[e] : e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : m));
  function build(parent, html) {
    const stack = [parent], re = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[\w:-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/g;
    let m;
    while ((m = re.exec(html))) {
      const top = stack[stack.length - 1];
      if (m[5] != null) { top.append(document.createTextNode(unent(m[5]))); continue; }
      const [, close, tag, attrs, selfClose] = m;
      if (close) { if (stack.length > 1) stack.pop(); continue; }
      const node = document.createElement(tag);
      (attrs.match(/[\w:-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g) || []).forEach((a) => {
        const i = a.indexOf('='); const k = i < 0 ? a : a.slice(0, i).trim();
        const v = i < 0 ? '' : a.slice(i + 1).trim().replace(/^["']|["']$/g, '');
        node.setAttribute(k, unent(v));
      });
      top.append(node);
      if (!selfClose && !VOID.has(tag.toLowerCase())) stack.push(node);
    }
  }
  function setHTML(node, html) {
    try { node.innerHTML = html; } catch (e) { node.replaceChildren(); build(node, html); }
  }

  // ---------- DOM (shadow root so the host site's styles can't touch it) ----------
  const el = document.createElement('div');
  el.id = 'docket-host';
  el.style.cssText = 'position:fixed;z-index:2147483646;right:0;bottom:0;width:0;height:0;';
  const root = el.attachShadow({ mode: 'open' });
  setHTML(root, `<link rel="stylesheet" href="${chrome.runtime.getURL('panel.css')}">
    <button class="launcher" type="button" aria-expanded="false" aria-controls="docket-win" aria-label="Open Docket" aria-keyshortcuts="Alt+Shift+D">
      <span class="mark" aria-hidden="true">d<i>.</i></span><b class="count" hidden></b><span class="ping" hidden></span></button>
    <section class="win" id="docket-win" role="dialog" aria-label="Docket" hidden></section>
    <div class="toast" role="status"></div>
    <div class="sr" aria-live="polite"></div>`);
  document.documentElement.append(el);
  if (!document.getElementById('docket-fonts')) {
    document.head.append(Object.assign(document.createElement('link'), { id: 'docket-fonts', rel: 'stylesheet',
      href: 'https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@500;600;700&display=swap' }));
  }
  // sit above Gmail's compose windows and Slack's composer
  const lift = () => el.style.setProperty('--lift', /Gmail|Outlook|Mail/.test(site()) ? '76px' : /Slack/.test(site()) ? '92px' : '0px');
  lift();

  const $ = (q) => root.querySelector(q);
  const launcher = $('.launcher'), win = $('.win'), toastEl = $('.toast'), live = $('.sr');
  let s = null, open = false, onPage = [], lastCount = null;

  // ---------- open / close / keyboard ----------
  function setOpen(v, focus = true) {
    if (!v && open) { commitAll(); unstick(); }   // closing Docket saves anything still staged; Revert stays a few seconds more
    open = v; win.hidden = !v; launcher.setAttribute('aria-expanded', String(v));
    launcher.setAttribute('aria-label', v ? 'Close Docket' : 'Open Docket');
    if (v) { draw(); if (focus) win.querySelector('.close').focus({ preventScroll: true }); }
  }
  launcher.addEventListener('click', () => setOpen(!open));
  root.addEventListener('keydown', (e) => {
    if (!open) return;
    if (e.key === 'Escape') { setOpen(false); launcher.focus(); return; }
    if (e.key === 'Tab') {   // keep Tab inside the window while it's open
      const f = [...win.querySelectorAll('button:not([disabled]), a[href], select, summary, [tabindex="0"]')].filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1], cur = root.activeElement;
      if (e.shiftKey && (cur === first || !win.contains(cur))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
    }
  });
  // Alt+Shift+D (Option+Shift+D on a Mac) anywhere on the page; the toolbar shortcut does the same in the installed extension
  const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const KEYS = MAC ? '⌥ Option + Shift + D' : 'Alt + Shift + D';
  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.code === 'KeyD' || /^[dDÎ∂]$/.test(e.key))) { e.preventDefault(); setOpen(!open); if (!open) launcher.focus(); }
  }, true);
  window.addEventListener('message', async (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'docket-page') return;
    if (e.data.type === 'open') setOpen(true);
    // the page is about to switch person (test mode): send anything still held back first
    if (e.data.type === 'commit') { await commitAll(); window.postMessage({ source: 'docket-ext', type: 'committed' }, location.origin); }
  });
  chrome.runtime.onMessage.addListener((m) => {
    if (m.type === 'docket:toggle') setOpen(!open, !m.quiet);   // quiet: opened by the page itself, so don't move focus
    if (m.type === 'docket:changed') { load(); window.postMessage({ source: 'docket-ext', type: 'changed' }, location.origin); }
  });

  // ---------- data ----------
  let loadSeq = 0;
  async function load() {
    const n = ++loadSeq;
    try {
      const prev = s && s.me && s.me.id;
      const next = await ask({ type: 'docket:summary' });
      if (n !== loadSeq) return;   // an older answer arriving late never overwrites a newer one
      s = next;
      if (prev && s.me && s.me.id !== prev) revealed = {};   // a new person doesn't see the last person's reveal
      if (!isDemoAts && s.atsUrl) ATS_URL = s.atsUrl; scan(); badge(); if (open) draw();
    }
    catch (e) { s = null; if (open) { setHTML(win, frame(`<p class="empty">Docket couldn't load: ${esc(e.message)}</p>`)); wire(); } }
  }
  // which of your candidates are on this page (local text match only)
  function scan() {
    if (!s) return;
    const text = (document.body.innerText || '').toLowerCase();
    onPage = s.known.filter((k) => text.includes(k.name.toLowerCase()));
    $('.ping').hidden = !onPage.length;
    launcher.title = onPage.length ? `Docket: ${onPage.map((k) => k.name).join(', ')} on this page` : `Docket (${KEYS})`;
  }
  const waiting = () => (s ? s.decisions.filter((d) => d.needsDecision && !d.snoozed && !staged[d.appId]) : []);
  const owedCards = () => (s ? s.scorecards : []);
  const recStuck = () => (s && s.rec ? s.rec.chase.length + s.rec.waiting.filter((w) => w.days >= w.goal).length : 0);
  let revealed = {};   // appId → the other scorecards, once you've submitted yours
  function badge() {
    const n = waiting().length + owedCards().length + recStuck();
    const c = $('.count'); c.hidden = !n; c.textContent = n;
    c.classList.toggle('late', waiting().some((d) => d.days > d.goal) || owedCards().some((x) => x.days > x.goal));
    if (lastCount !== null && n !== lastCount) live.textContent = `Docket: ${n} ${n === 1 ? 'thing' : 'things'} waiting on you.`;
    lastCount = n;
  }

  // ---------- window ----------
  const frame = (body) => `
    <header><span class="logo" aria-hidden="true">d<i>.</i></span><span class="wm" aria-label="Docket">docket<i>.</i></span>
      <div class="who"><small>${s && s.me ? `${esc(s.me.name)} · on ${esc(site())}` : esc(site())}</small></div>
      <button class="close" type="button" aria-label="Close Docket">×</button></header>
    <div class="scroll">${body}</div>
    <footer><label>Test mode, signed in as <select id="who">${s ? s.people.map((p) => `<option value="${p.id}"${s.me && p.id === s.me.id ? ' selected' : ''}>${esc(p.name)} · ${esc(roleName(p.role))}</option>`).join('') : ''}</select></label></footer>`;

  function draw() {
    if (!s) { setHTML(win, frame('<p class="empty">Loading…</p>')); wire(); return; }
    const owed = waiting();
    const snoozed = s.decisions.filter((d) => d.needsDecision && d.snoozed);
    const others = s.decisions.filter((d) => !d.needsDecision);
    const onPageIds = new Set(onPage.map((k) => k.appId));
    const cardIds = new Set(owed.map((d) => d.appId));
    const pageOnly = onPage.filter((k) => !cardIds.has(k.appId) && !staged[k.appId]);   // people already shown as a decision get a tag instead
    const parts = [];

    if (!s.flags.seenIntro) parts.push(`<section class="intro"><b>Docket keeps hiring moving.</b>
      <p>It shows which candidates are waiting on you, and for how long, right where you work. Decisions save to your ATS.</p>
      <p class="conn"><span class="dot" aria-hidden="true"></span>Connected to Greenhouse <span class="meta">· test mode, made-up data</span></p>
      <p class="meta">Docket looks for candidate names on the page only on your computer. Nothing from the page is sent or stored.</p>
      <button type="button" class="go small" data-intro>Got it</button></section>`);

    if (s.scorecards.length) parts.push(`<section><h3>${s.scorecards.length === 1 ? 'Your scorecard is' : `${s.scorecards.length} scorecards are`} due</h3>${s.scorecards.map((c, i) => `
      <form class="card sc-form" data-sc="${i}">
        <div class="r"><b class="nm">${esc(c.candidate)}</b>${onPageIds.has(c.appId) ? '<span class="here-tag">On this page</span>' : ''}</div>
        <div class="meta">${esc(c.round)} · ${esc(c.job)} · waiting ${days(c.days)} ${tag(c.days, c.goal)}</div>
        <fieldset class="rate"><legend>Your recommendation</legend>
          ${[['strong_yes', 'Strong yes'], ['yes', 'Yes'], ['no', 'No'], ['strong_no', 'Strong no']].map(([v, l]) => `<label><input type="radio" name="rating-${i}" value="${v}" required> ${l}</label>`).join('')}
        </fieldset>
        <label class="fld">What went well<textarea name="strengths" rows="2" required placeholder="One or two specifics"></textarea></label>
        <label class="fld">Main concern<textarea name="concerns" rows="2" required placeholder="What would you want the next interviewer to probe?"></textarea></label>
        <p class="rbr">Other interviewers' scorecards stay hidden until you submit yours, so your rating is your own.</p>
        <div class="preview" data-preview hidden><div class="meta">How ${c.goesTo.map((g) => esc(g.name.split(' ')[0])).join(' and ') || 'the hiring team'} will see it</div><div class="pv"></div></div>
        <p class="goes">Goes to ${c.goesTo.map((g) => `<b>${esc(g.name)}</b> (${esc(g.role)})`).join(' and ') || 'the hiring team'}, and is saved on ${esc(c.candidate.split(' ')[0])}'s record in the ATS.</p>
        <div class="acts"><button type="submit" class="go">Submit scorecard</button><span class="meta timer" data-clock>about 2 minutes</span></div>
      </form>`).join('')}</section>`);
    Object.entries(revealed).forEach(([appId, r]) => parts.push(`<section class="reveal"><h3>Now you can read the other scorecards</h3>
      <div class="card"><div class="r"><b class="nm">${esc(r.candidate)}</b><button type="button" class="link" data-hide-reveal="${appId}">Hide</button></div>
      ${r.cards.length ? r.cards.map((c) => `<div class="other"><div><b>${esc(c.by)}</b> <span class="meta">· ${esc(c.round)}</span> <span class="vote ${c.positive ? 'pos' : 'neg'}">${esc(c.rating)}</span></div>
        ${c.strengths ? `<p><span>What went well:</span> ${esc(c.strengths)}</p>` : ''}${c.concerns ? `<p><span>Main concern:</span> ${esc(c.concerns)}</p>` : ''}</div>`).join('')
        : '<p class="meta">You\'re the first to submit. The others will show here as they come in.</p>'}</div></section>`));

    if (s.rec) {
      const late = (x) => x.days > x.goal;
      const lateChase = s.rec.chase.filter((c) => c.interviewer && c.interviewer.email);
      parts.push(`<section><h3>Holding things up · your ${s.rec.jobs.length === 1 ? 'job' : `${s.rec.jobs.length} jobs`}</h3>
        ${s.rec.chase.length ? `${lateChase.length > 1 ? `<button type="button" class="go small remind-all" data-remind-all>Remind all ${lateChase.length} in one email</button>` : ''}
        <ul class="chase">${s.rec.chase.map((c, i) => `<li><div><b>${esc(c.interviewer ? c.interviewer.name : 'Someone')}</b> owes ${esc(c.round)} feedback on ${esc(c.candidate)}
          <span class="meta">· ${esc(c.job)} · ${days(c.days)} ${tag(c.days, c.goal)}</span></div>
          <div class="acts">${c.interviewer && c.interviewer.email ? `<button type="button" class="go small" data-rec-remind="${i}">Remind ${esc(c.interviewer.first)}</button>` : ''}</div></li>`).join('')}</ul>`
        : '<p class="empty">No feedback is overdue on your jobs.</p>'}</section>`);
      if (s.rec.waiting.length) parts.push(`<section><h3>Waiting on hiring managers</h3><ul class="chase">${s.rec.waiting.map((w, i) => `
        <li><div><b>${esc(w.candidate)}</b> is waiting on ${esc(w.hm.name)}'s decision <span class="meta">· ${esc(w.stage)} · ${days(w.days)} ${tag(w.days, w.goal)}</span></div>
          <div class="acts"><button type="button" class="${late(w) ? 'go' : 'no'} small" data-nudge="${i}">Nudge ${esc(w.hm.first)}</button></div></li>`).join('')}</ul></section>`);
    }

    if (pageOnly.length) parts.push(`<section><h3>On this page</h3><ul class="here">${pageOnly.map((k) => `
      <li><span><b>${esc(k.name)}</b> <span class="meta">${esc(k.job)} · ${esc(k.stage)}</span></span>
        <span class="st">${esc(k.status)} · ${days(k.days)}</span></li>`).join('')}</ul></section>`);

    if (!s.jobs.length) { if (!s.scorecards.length && !s.rec && !Object.keys(revealed).length) parts.push(`<p class="empty">Nothing is waiting on you right now. Docket will let you know when a scorecard or decision is yours.</p>`); }
    else {
      parts.push(`<section><h3>${owed.length ? `${owed.length} ${owed.length === 1 ? 'decision' : 'decisions'} waiting on you` : 'Nothing is waiting on you'}</h3>${owed.map((d) => card(d, onPageIds.has(d.appId))).join('') || '<p class="empty">Docket will let you know when a candidate is ready for you.</p>'}</section>`);
      if (s.chase.length) parts.push(`<section><h3>Holding things up</h3><ul class="chase">${s.chase.map((c, i) => `
        <li><div><b>${esc(c.interviewer ? c.interviewer.name : 'Someone')}</b> owes ${esc(c.round)} feedback on ${esc(c.candidate)}
          <span class="meta">${days(c.days)} ${tag(c.days, c.goal)}</span></div>
          <div class="acts">${c.interviewer && c.interviewer.email ? `<button type="button" class="go small" data-remind="${i}">Remind ${esc(c.interviewer.first)} by email</button>` : ''}
            <button type="button" class="no small" data-copy="${i}">Copy message</button></div></li>`).join('')}</ul></section>`);
      if (snoozed.length) parts.push(`<details><summary>Snoozed (${snoozed.length})</summary>${snoozed.map((d) => `<p class="later"><b>${esc(d.name)}</b> · back ${esc(when(d.snoozedUntil))} <button type="button" class="link" data-unsnooze="${d.appId}">Show now</button></p>`).join('')}</details>`);
      if (others.length) parts.push(`<details><summary>Also in the final round (${others.length})</summary>${others.map((d) => `<p class="later"><b>${esc(d.name)}</b> · ${esc(d.stage)} · ${days(d.days)} <a href="${atsLink(d.appId)}" target="_blank" rel="noopener">Open</a></p>`).join('')}</details>`);
    }
    const scroller = win.querySelector('.scroll'); const y = scroller ? scroller.scrollTop : 0;
    setHTML(win, frame(parts.join('')));
    win.querySelector('.scroll').scrollTop = y;
    wire();
  }

  // the main buttons sit right under the name so they're visible without scrolling
  function card(d, here) {
    return `<article class="card">
      <div class="r"><b class="nm">${esc(d.name)}</b>${here ? '<span class="here-tag">On this page</span>' : d.interviews.total ? `<span class="meta">${d.interviews.done}/${d.interviews.total} interviews</span>` : ''}</div>
      <div class="meta">${esc(d.stage)} · waiting ${days(d.days)} ${tag(d.days, d.goal)}${d.tally ? ` · ${esc(d.tally)}` : ''}</div>
      <div class="acts">
        ${d.next ? `<button type="button" class="go" data-move="${d.appId}" data-from="${d.stageId}" data-to="${d.next.id}" data-to-name="${esc(d.next.name)}">Move to ${esc(d.next.name)}</button>` : ''}
        <button type="button" class="no" data-reject="${d.appId}" data-name="${esc(d.name)}">Not moving forward</button>
      </div>
      ${d.interviews.pending ? '<div class="partial">One interview or scorecard is still to come, so this can still change.</div>' : ''}
      ${d.cards && d.cards[0] ? `<div class="latest"><div class="meta">Latest · <b>${esc(d.cards[0].by)}</b> · ${esc(d.cards[0].round)} <span class="vote ${d.cards[0].positive ? 'pos' : 'neg'}">${esc(d.cards[0].rating)}</span></div>
        ${d.cards[0].strengths ? `<p><span>What went well:</span> ${esc(d.cards[0].strengths)}</p>` : ''}${d.cards[0].concerns ? `<p><span>Main concern:</span> ${esc(d.cards[0].concerns)}</p>` : ''}</div>
      ${d.cards.length > 1 ? `<details class="allsc"><summary>All ${d.cards.length} scorecards</summary>${d.cards.slice(1).map((c) => `<div class="other"><div><b>${esc(c.by)}</b> <span class="meta">· ${esc(c.round)}</span> <span class="vote ${c.positive ? 'pos' : 'neg'}">${esc(c.rating)}</span></div>
        ${c.strengths ? `<p><span>What went well:</span> ${esc(c.strengths)}</p>` : ''}${c.concerns ? `<p><span>Main concern:</span> ${esc(c.concerns)}</p>` : ''}</div>`).join('')}</details>` : ''}`
      : `<ul class="why">${d.plus ? `<li><span class="p">+</span> ${esc(d.plus)} <cite>${esc(d.plusBy || '')}</cite></li>` : ''}${d.minus ? `<li><span class="m">−</span> ${esc(d.minus)} <cite>${esc(d.minusBy || '')}</cite></li>` : ''}</ul>`}
      <div class="more">
        <button type="button" class="link" data-snooze="${d.appId}" data-name="${esc(d.name)}">Remind me tomorrow</button>
        <button type="button" class="link" data-block="${d.appId}">Block 15 min</button>
        <a class="link" href="${atsLink(d.appId)}" target="_blank" rel="noopener">Open in ATS</a>
      </div></article>`;
  }

  function wire() {
    win.querySelector('.close').addEventListener('click', () => { setOpen(false); launcher.focus(); });
    const who = win.querySelector('#who');
    if (who) who.addEventListener('change', () => { commitAll(); ask({ type: 'docket:set-user', userId: who.value }).catch((e) => say(e.message)); });
    const intro = win.querySelector('[data-intro]');
    if (intro) intro.addEventListener('click', async () => { await ask({ type: 'docket:set-flag', key: 'seenIntro', value: true }).catch(() => {}); s.flags.seenIntro = true; draw(); });

    win.querySelectorAll('form.sc-form').forEach((f) => {
      const c = s.scorecards[Number(f.dataset.sc)], clock = f.querySelector('[data-clock]'); let t0 = 0, tick;
      // live preview: exactly what the hiring manager and recruiter will read, as you type
      const pv = f.querySelector('[data-preview]'), RL = { strong_yes: 'Strong yes', yes: 'Yes', no: 'No', strong_no: 'Strong no' };
      const showPreview = () => {
        const fd = new FormData(f), r = fd.get(`rating-${f.dataset.sc}`), a = String(fd.get('strengths') || '').trim(), b = String(fd.get('concerns') || '').trim();
        pv.hidden = !(r || a || b); if (pv.hidden) return;
        pv.querySelector('.pv').replaceChildren();
        const head = document.createElement('div'); head.className = 'meta';
        head.append(document.createTextNode(`${s.me.name} · ${c.round} `));
        if (r) { const v = document.createElement('span'); v.className = `vote ${/yes/.test(r) ? 'pos' : 'neg'}`; v.textContent = RL[r]; head.append(v); }
        pv.querySelector('.pv').append(head);
        [['What went well:', a], ['Main concern:', b]].forEach(([l, t]) => { if (!t) return; const p = document.createElement('p'); const sp = document.createElement('span'); sp.textContent = l + ' '; p.append(sp, document.createTextNode(t)); pv.querySelector('.pv').append(p); });
      };
      f.addEventListener('input', showPreview); f.addEventListener('change', showPreview);
      f.addEventListener('focusin', () => { if (t0) return; t0 = Date.now(); tick = setInterval(() => { const x = Math.round((Date.now() - t0) / 1000); clock.textContent = `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; }, 1000); });
      f.addEventListener('submit', async (e) => {
        e.preventDefault(); clearInterval(tick);
        const fd = new FormData(f), btn = f.querySelector('button[type="submit"]'), secs = t0 ? Math.round((Date.now() - t0) / 1000) : 0;
        btn.disabled = true; btn.textContent = 'Sending…';
        try {
          await ask({ type: 'docket:scorecard', appId: c.appId, kitId: c.kitId, interviewedAt: c.interviewedAt, round: c.round, rating: fd.get(`rating-${f.dataset.sc}`), strengths: String(fd.get('strengths')).trim(), concerns: String(fd.get('concerns')).trim() });
          try { const o = await ask({ type: 'docket:others', appId: c.appId }); if (!o.locked) revealed[c.appId] = { candidate: c.candidate, cards: o.cards }; } catch (er) {}
          await load(); if (!open) setOpen(true, false); draw();
          const to = c.goesTo.map((g) => g.name.split(' ')[0]).join(' and ') || 'the hiring team';
          say(`Sent to ${to}${secs ? ` in ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : ''}. It's on ${c.candidate.split(' ')[0]}'s record in the ATS.`, { label: 'View in ATS', run: () => window.open(atsLink(c.appId), '_blank', 'noopener') });
        } catch (err) { btn.disabled = false; btn.textContent = 'Submit scorecard'; say(`Couldn't send: ${err.message}`); }
      });
    });
    win.querySelectorAll('[data-hide-reveal]').forEach((b) => b.addEventListener('click', () => { delete revealed[b.dataset.hideReveal]; draw(); }));
    const mail = (to, su, body) => { window.open(`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(su)}&body=${encodeURIComponent(body)}`, '_blank', 'noopener'); say('Draft opened. Nothing is sent until you press Send.'); };
    win.querySelectorAll('[data-rec-remind]').forEach((b) => b.addEventListener('click', () => { const c = s.rec.chase[Number(b.dataset.recRemind)]; mail(c.interviewer.email, `Feedback for ${c.candidate}`, reminder(c)); }));
    const all = win.querySelector('[data-remind-all]');
    if (all) all.addEventListener('click', () => {
      const list = s.rec.chase.filter((c) => c.interviewer && c.interviewer.email);
      mail([...new Set(list.map((c) => c.interviewer.email))].join(','), `Scorecards still due (${list.length})`,
        `Hi all, these scorecards are still open. Could you submit yours today?\n\n${list.map((c) => `• ${c.interviewer.name}: ${c.round} for ${c.candidate} (${c.job}), ${days(c.days)}`).join('\n')}\n\nThanks!`);
    });
    win.querySelectorAll('[data-nudge]').forEach((b) => b.addEventListener('click', () => {
      const w = s.rec.waiting[Number(b.dataset.nudge)];
      mail(w.hm.email, `Decision needed: ${w.candidate}`, `Hi ${w.hm.first}, ${w.candidate} (${w.job}) has been waiting ${days(w.days)} for your decision. The team goal is ${w.goal} days. You can decide right from Docket.\n\nThanks!`);
    }));
    win.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', () => {
      const appId = Number(b.dataset.move), from = Number(b.dataset.from), to = Number(b.dataset.to);
      const d = s.decisions.find((x) => x.appId === appId);
      stage(appId, d ? d.name : 'Candidate', `Moved to ${b.dataset.toName}`, { type: 'docket:move', appId, from, to }, { type: 'docket:move', appId, from: to, to: from, undo: true });
    }));
    win.querySelectorAll('[data-reject]').forEach((b) => b.addEventListener('click', () => {
      // two-step: the first click asks, the second one saves (and can still be undone)
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = `Confirm: reject ${b.dataset.name.split(' ')[0]}`; b.classList.add('danger'); return; }
      const appId = Number(b.dataset.reject);
      stage(appId, b.dataset.name, 'Marked as not moving forward', { type: 'docket:reject', appId }, { type: 'docket:unreject', appId });
    }));
    win.querySelectorAll('[data-snooze]').forEach((b) => b.addEventListener('click', () => {
      const appId = Number(b.dataset.snooze);
      const until = new Date(); until.setDate(until.getDate() + 1); until.setHours(9, 0, 0, 0);
      act(b, { type: 'docket:snooze', appId, until: until.getTime() }, `Snoozed ${b.dataset.name.split(' ')[0]} until tomorrow, 9 AM.`, { type: 'docket:snooze', appId, until: 0 });
    }));
    win.querySelectorAll('[data-unsnooze]').forEach((b) => b.addEventListener('click', () => act(b, { type: 'docket:snooze', appId: Number(b.dataset.unsnooze), until: 0 }, 'Back in your list.')));
    win.querySelectorAll('[data-remind]').forEach((b) => b.addEventListener('click', () => {
      const c = s.chase[Number(b.dataset.remind)];
      // opens a draft in Gmail; the hiring manager reads it and presses Send themselves
      const url = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(c.interviewer.email)}&su=${encodeURIComponent(`Feedback for ${c.candidate}`)}&body=${encodeURIComponent(reminder(c))}`;
      window.open(url, '_blank', 'noopener');
      say('Draft opened. Nothing is sent until you press Send.');
    }));
    win.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
      const c = s.chase[Number(b.dataset.copy)];
      try { await navigator.clipboard.writeText(reminder(c)); say(/Slack|Chat/.test(site()) ? 'Copied. Paste it into a DM.' : 'Message copied.'); }
      catch (e) { say("Couldn't copy here. Use the email draft instead."); }
    }));
    win.querySelectorAll('[data-block]').forEach((b) => b.addEventListener('click', () => {
      const d = s.decisions.find((x) => x.appId === Number(b.dataset.block));
      const start = new Date(); start.setMinutes(Math.ceil((start.getMinutes() + 5) / 15) * 15, 0, 0);
      const end = new Date(start.getTime() + 15 * 60000);
      const f = (t) => t.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
      const url = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`Decide: ${d.name} (${d.job})`)}&dates=${f(start)}/${f(end)}&details=${encodeURIComponent(`Docket: ${d.name} has waited ${days(d.days)} for your decision.\n${d.tally}\n\nOpen in ATS: ${atsLink(d.appId)}`)}`;
      window.open(url, '_blank', 'noopener');
      say('Event opened in your calendar. Save it there if you want it.');
    }));
  }
  const reminder = (c) => `Hi ${c.interviewer ? c.interviewer.first : ''}, could you submit your ${c.round} scorecard for ${c.candidate} (${c.job})? It's been ${days(c.days)} and the team goal is ${c.goal} days. Thanks!`;

  // ---------- staged decisions ----------
  // Move and reject take the candidate off your list straight away, with Revert in the message bar. The change is held back from the ATS
  // for a few minutes (or until you close Docket), so a misclick can be reverted before anyone else sees it.
  const HOLD = 5 * 60 * 1000;
  const staged = {};   // appId → { appId, name, done, msg, undo, at }
  const saved = {};    // decisions already sent, kept so Revert still works after Docket is closed
  function stage(appId, name, done, msg, undo) {
    commitAll();   // only the latest decision is held back; anything before it goes through now
    delete saved[appId];
    const as = s && s.me ? s.me.id : undefined;   // saved as you, even if test mode switches person before it goes through
    msg = { ...msg, as }; undo = undo && { ...undo, as };
    staged[appId] = { appId, name, done, msg, undo, at: Date.now() };
    badge(); draw();
    say(`${name.split(' ')[0]} ${done.charAt(0).toLowerCase() + done.slice(1)}.`, { label: 'Revert', run: () => revert(appId), sticky: true });
  }
  async function revert(appId) {
    if (staged[appId]) { delete staged[appId]; badge(); if (open) draw(); say('Reverted.'); return; }
    const x = saved[appId]; if (!x) return;   // already sent (Docket was closed): undo it in the ATS
    delete saved[appId];
    try { await ask(x.undo); await load(); say('Reverted.'); }
    catch (e) { say(`Couldn't revert: ${e.message}`); }
  }
  async function commit(appId) {
    const x = staged[appId]; if (!x) return;
    delete staged[appId];
    try { await ask(x.msg); saved[appId] = x; await load(); }
    catch (e) { staged[appId] = x; badge(); if (open) draw(); say(`Couldn't save ${x.name.split(' ')[0]}: ${e.message}`); }
  }
  function commitAll() { return Promise.all(Object.keys(staged).map(Number).map((id) => commit(id))); }
  setInterval(() => { Object.values(staged).forEach((x) => { if (Date.now() - x.at >= HOLD) { commit(x.appId); unstick(); } }); }, 5000);
  window.addEventListener('pagehide', commitAll);   // leaving the page counts as closing Docket

  // every save shows what happened, with Undo for a few seconds when it can be reversed
  async function act(btn, msg, ok, undoMsg) {
    btn.disabled = true; const label = btn.textContent; btn.textContent = 'Saving…';
    try {
      await ask(msg); await load();
      say(ok + (msg.type === 'docket:snooze' ? '' : ' Saved in Greenhouse.'), undoMsg && { label: 'Undo', run: async () => { try { await ask(undoMsg); await load(); say('Undone.'); } catch (e) { say(`Couldn't undo: ${e.message}`); } } });
    } catch (e) { btn.disabled = false; btn.textContent = label; say(`Couldn't save: ${e.message}`); }
  }

  // ---------- helpers ----------
  let tt;
  function unstick() { if (toastEl.classList.contains('on')) { clearTimeout(tt); tt = setTimeout(() => toastEl.classList.remove('on'), 6500); } }
  function say(t, action) {
    toastEl.replaceChildren(document.createTextNode(t));
    toastEl.classList.toggle('has-action', !!action);
    if (action) {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'undo', textContent: action.label });
      b.addEventListener('click', () => { toastEl.classList.remove('on'); action.run(); });
      toastEl.append(b);
    }
    toastEl.classList.add('on'); clearTimeout(tt); if (!(action && action.sticky)) tt = setTimeout(() => toastEl.classList.remove('on'), action ? 6500 : 3400);
  }
  function esc(x) { return String(x ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }
  function days(n) { return n === 0 ? 'today' : n === 1 ? '1 day' : `${n} days`; }
  function when(t) { const d = new Date(t); const tom = new Date(); tom.setDate(tom.getDate() + 1); return (d.toDateString() === tom.toDateString() ? 'tomorrow' : d.toLocaleDateString(undefined, { weekday: 'short' })) + ', ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); }
  function tag(n, goal) { return n > goal ? '<span class="tag late">Late</span>' : n === goal ? '<span class="tag due">Due today</span>' : ''; }
  function roleName(r) { return { 'hiring-manager': 'Hiring manager', recruiter: 'Recruiter', interviewer: 'Interviewer' }[r] || ''; }

  // re-check the page when it changes (new email opened, new channel, new calendar event), at most every 1.5s
  let st;
  new MutationObserver((muts) => { if (muts.every((m) => el.contains(m.target))) return; clearTimeout(st); st = setTimeout(() => { lift(); scan(); if (open) draw(); }, document.documentElement.dataset.docketSite ? 300 : 1500); })
    .observe(document.body, { childList: true, subtree: true, characterData: true });

  // ---------- demo ATS: use Docket's data instead of the page's own copy, so both stay in sync ----------
  if (isDemoAts) {
    document.documentElement.dataset.docketApi = '1';
    ask({ type: 'docket:ats-seen', url: ATS_URL }).catch(() => {});
    window.addEventListener('message', async (e) => {
      const m = e.data;
      if (e.source !== window || !m || m.source !== 'docket-ats' || m.type !== 'fetch') return;
      try {
        const r = await new Promise((resolve, reject) => chrome.runtime.sendMessage({ type: 'docket:raw', path: m.path, method: m.method, headers: m.headers, body: m.body, base: m.base },
          (x) => (chrome.runtime.lastError ? reject(new Error(chrome.runtime.lastError.message)) : resolve(x))));
        window.postMessage({ source: 'docket-ext', type: 'fetch-result', id: m.id, status: r.status, headers: r.headers, body: r.body }, location.origin);
      } catch (err) { window.postMessage({ source: 'docket-ext', type: 'fetch-result', id: m.id, status: 502, headers: {}, body: JSON.stringify({ message: err.message }) }, location.origin); }
    });
  }

  load();
})();
