// Docket in the corner of the sites a hiring manager already uses.
//   • A launcher bubble (bottom right) with a count of decisions waiting on you.
//   • Click it: a small Docket window pops open, with what's waiting, who is holding things up,
//     and which of your candidates are mentioned on the page you're looking at.
//   • Actions go where they belong: decisions save to Greenhouse (Harvest v3, via the background),
//     reminders open a prefilled Gmail draft you send yourself, decision time opens a prefilled
//     Google Calendar event you save yourself. Docket never sends anything on its own.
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

  // ---------- DOM (shadow root so the host site's styles can't touch it) ----------
  const el = document.createElement('div');
  el.id = 'docket-host';
  el.style.cssText = 'position:fixed;z-index:2147483646;right:0;bottom:0;width:0;height:0;';
  const root = el.attachShadow({ mode: 'open' });
  root.innerHTML = `<link rel="stylesheet" href="${chrome.runtime.getURL('panel.css')}">
    <button class="launcher" type="button" aria-expanded="false" aria-controls="docket-win" aria-label="Open Docket">
      <span class="mark" aria-hidden="true">d<i>.</i></span><b class="count" hidden></b><span class="ping" hidden></span></button>
    <section class="win" id="docket-win" role="dialog" aria-label="Docket" hidden></section>
    <div class="toast" role="status"></div>`;
  document.documentElement.append(el);
  if (!document.getElementById('docket-fonts')) {
    document.head.append(Object.assign(document.createElement('link'), { id: 'docket-fonts', rel: 'stylesheet',
      href: 'https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@500;600;700&display=swap' }));
  }
  // sit above Gmail's compose windows and Slack's composer
  const lift = () => el.style.setProperty('--lift', /Gmail|Outlook|Mail/.test(site()) ? '76px' : /Slack|Chat/.test(site()) ? '92px' : '0px');
  lift();

  const $ = (q) => root.querySelector(q);
  const launcher = $('.launcher'), win = $('.win'), toastEl = $('.toast');
  let s = null, open = false, onPage = [];

  // ---------- open / close ----------
  function setOpen(v, focus = true) {
    open = v; win.hidden = !v; launcher.setAttribute('aria-expanded', String(v));
    launcher.setAttribute('aria-label', v ? 'Close Docket' : 'Open Docket');
    if (v) { draw(); if (focus) win.querySelector('.close').focus({ preventScroll: true }); }
  }
  launcher.addEventListener('click', () => setOpen(!open));
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { setOpen(false); launcher.focus(); } });
  chrome.runtime.onMessage.addListener((m) => {
    if (m.type === 'docket:toggle') setOpen(!open, !m.quiet);   // quiet: opened by the page itself, so don't move focus
    if (m.type === 'docket:changed') { load(); window.postMessage({ source: 'docket-ext', type: 'changed' }, location.origin); }
  });

  // ---------- data ----------
  async function load() {
    try { s = await ask({ type: 'docket:summary' }); if (!isDemoAts && s.atsUrl) ATS_URL = s.atsUrl; scan(); badge(); if (open) draw(); }
    catch (e) { s = null; if (open) { win.innerHTML = frame(`<p class="empty">Docket couldn't load: ${esc(e.message)}</p>`); wire(); } }
  }
  // which of your candidates are on this page (local text match only)
  function scan() {
    if (!s) return;
    const text = (document.body.innerText || '').toLowerCase();
    onPage = s.known.filter((k) => text.includes(k.name.toLowerCase()));
    $('.ping').hidden = !onPage.length;
    launcher.title = onPage.length ? `Docket: ${onPage.map((k) => k.name).join(', ')} on this page` : 'Docket';
  }
  function badge() {
    const n = s ? s.decisions.filter((d) => d.needsDecision).length : 0;
    const c = $('.count'); c.hidden = !n; c.textContent = n;
    c.classList.toggle('late', !!s && s.decisions.some((d) => d.needsDecision && d.days > d.goal));
  }

  // ---------- window ----------
  const frame = (body) => `
    <header><span class="logo" aria-hidden="true">d<i>.</i></span><span class="wm" aria-label="Docket">docket<i>.</i></span>
      <div class="who"><small>${s && s.me ? `${esc(s.me.name)} · on ${esc(site())}` : esc(site())}</small></div>
      <button class="close" type="button" aria-label="Close Docket">×</button></header>
    <div class="scroll">${body}</div>
    <footer><label>Test mode, signed in as <select id="who">${s ? s.people.map((p) => `<option value="${p.id}"${s.me && p.id === s.me.id ? ' selected' : ''}>${esc(p.name)} · ${esc(roleName(p.role))}</option>`).join('') : ''}</select></label></footer>`;

  function draw() {
    if (!s) { win.innerHTML = frame('<p class="empty">Loading…</p>'); wire(); return; }
    const owed = s.decisions.filter((d) => d.needsDecision);
    const others = s.decisions.filter((d) => !d.needsDecision);
    const parts = [];
    if (onPage.length) parts.push(`<section><h3>On this page</h3><ul class="here">${onPage.map((k) => `
      <li><span><b>${esc(k.name)}</b> <span class="meta">${esc(k.job)} · ${esc(k.stage)}</span></span>
        <span class="st ${k.status === 'Waiting on you' ? 'you' : ''}">${esc(k.status)} · ${days(k.days)}</span></li>`).join('')}</ul></section>`);
    if (!s.jobs.length) parts.push(`<p class="empty">${esc(s.me ? s.me.name : 'You')} isn't the hiring manager on an open job, so there are no decisions to show. Switch to Jordan Park or Dana Kim below.</p>`);
    else {
      parts.push(`<section><h3>${owed.length ? `${owed.length} ${owed.length === 1 ? 'decision' : 'decisions'} waiting on you` : 'Nothing is waiting on you'}</h3>${owed.map(card).join('') || '<p class="empty">Docket will let you know when a candidate is ready for you.</p>'}</section>`);
      if (s.chase.length) parts.push(`<section><h3>Holding things up</h3><ul class="chase">${s.chase.map((c, i) => `
        <li><div><b>${esc(c.interviewer ? c.interviewer.name : 'Someone')}</b> owes ${esc(c.round)} feedback on ${esc(c.candidate)}
          <span class="meta">${days(c.days)} ${tag(c.days, c.goal)}</span></div>
          <div class="acts">${c.interviewer && c.interviewer.email ? `<button type="button" class="go small" data-remind="${i}">Remind ${esc(c.interviewer.first)} in Gmail</button>` : ''}
            <button type="button" class="no small" data-copy="${i}">Copy message</button></div></li>`).join('')}</ul></section>`);
      if (others.length) parts.push(`<details><summary>Also in the final round (${others.length})</summary>${others.map((d) => `<p class="later"><b>${esc(d.name)}</b> · ${esc(d.stage)} · ${days(d.days)} <a href="${atsLink(d.appId)}" target="_blank" rel="noopener">Open</a></p>`).join('')}</details>`);
    }
    win.innerHTML = frame(parts.join(''));
    wire();
  }

  function card(d) {
    return `<article class="card">
      <div class="r"><b class="nm">${esc(d.name)}</b>${d.interviews.total ? `<span class="meta">${d.interviews.done}/${d.interviews.total} interviews</span>` : ''}</div>
      <div class="meta">${esc(d.job)} · ${esc(d.stage)} · waiting ${days(d.days)} ${tag(d.days, d.goal)}</div>
      ${d.tally ? `<div class="meta">${esc(d.tally)}</div>` : ''}
      ${d.interviews.pending ? '<div class="partial">One interview or scorecard is still to come, so this can still change.</div>' : ''}
      <ul class="why">${d.plus ? `<li><span class="p">+</span> ${esc(d.plus)} <cite>${esc(d.plusBy || '')}</cite></li>` : ''}${d.minus ? `<li><span class="m">−</span> ${esc(d.minus)} <cite>${esc(d.minusBy || '')}</cite></li>` : ''}</ul>
      <div class="acts">
        ${d.next ? `<button type="button" class="go" data-move="${d.appId}" data-from="${d.stageId}" data-to="${d.next.id}" data-to-name="${esc(d.next.name)}">Move to ${esc(d.next.name)}</button>` : ''}
        <button type="button" class="no" data-reject="${d.appId}" data-name="${esc(d.name)}">Not moving forward</button>
        <button type="button" class="link" data-block="${d.appId}">Block 15 min to decide</button>
        <a class="link" href="${atsLink(d.appId)}" target="_blank" rel="noopener">Open in ATS</a>
      </div></article>`;
  }

  function wire() {
    win.querySelector('.close').addEventListener('click', () => { setOpen(false); launcher.focus(); });
    const who = win.querySelector('#who');
    if (who) who.addEventListener('change', () => ask({ type: 'docket:set-user', userId: who.value }).catch((e) => say(e.message)));
    win.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', () => act(b, { type: 'docket:move', appId: Number(b.dataset.move), from: Number(b.dataset.from), to: Number(b.dataset.to) }, `Moved to ${b.dataset.toName}. Saved in Greenhouse.`)));
    win.querySelectorAll('[data-reject]').forEach((b) => b.addEventListener('click', () => {
      // two-step: the first click asks, the second one saves
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = `Confirm: reject ${b.dataset.name.split(' ')[0]}`; b.classList.add('danger'); return; }
      act(b, { type: 'docket:reject', appId: Number(b.dataset.reject) }, 'Marked as not moving forward. Saved in Greenhouse.');
    }));
    win.querySelectorAll('[data-remind]').forEach((b) => b.addEventListener('click', () => {
      const c = s.chase[Number(b.dataset.remind)];
      // opens a draft in Gmail; the hiring manager reads it and presses Send themselves
      const url = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(c.interviewer.email)}&su=${encodeURIComponent(`Feedback for ${c.candidate}`)}&body=${encodeURIComponent(reminder(c))}`;
      window.open(url, '_blank', 'noopener');
      say('Draft opened in Gmail. Nothing is sent until you press Send.');
    }));
    win.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
      const c = s.chase[Number(b.dataset.copy)];
      try { await navigator.clipboard.writeText(reminder(c)); say(/Slack|Chat/.test(site()) ? 'Copied. Paste it into a DM.' : 'Message copied.'); }
      catch (e) { say("Couldn't copy here. Use the Gmail draft instead."); }
    }));
    win.querySelectorAll('[data-block]').forEach((b) => b.addEventListener('click', () => {
      const d = s.decisions.find((x) => x.appId === Number(b.dataset.block));
      const start = new Date(); start.setMinutes(Math.ceil((start.getMinutes() + 5) / 15) * 15, 0, 0);
      const end = new Date(start.getTime() + 15 * 60000);
      const f = (t) => t.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
      const url = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`Decide: ${d.name} (${d.job})`)}&dates=${f(start)}/${f(end)}&details=${encodeURIComponent(`Docket: ${d.name} has waited ${days(d.days)} for your decision.\n${d.tally}\n\nOpen in ATS: ${atsLink(d.appId)}`)}`;
      window.open(url, '_blank', 'noopener');
      say('Event opened in Google Calendar. Save it there if you want it.');
    }));
  }
  const reminder = (c) => `Hi ${c.interviewer ? c.interviewer.first : ''}, could you submit your ${c.round} scorecard for ${c.candidate} (${c.job})? It's been ${days(c.days)} and the team goal is ${c.goal} days. Thanks!`;

  async function act(btn, msg, ok) {
    btn.disabled = true; const label = btn.textContent; btn.textContent = 'Saving…';
    try { await ask(msg); say(ok); load(); }
    catch (e) { btn.disabled = false; btn.textContent = label; say(`Couldn't save: ${e.message}`); }
  }

  // ---------- helpers ----------
  let tt;
  function say(t) { toastEl.textContent = t; toastEl.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => toastEl.classList.remove('on'), 3400); }
  function esc(x) { return String(x ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }
  function days(n) { return n === 0 ? 'today' : n === 1 ? '1 day' : `${n} days`; }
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
