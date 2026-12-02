/* Demo ATS, running on the mock Greenhouse Harvest v3 API (harvest-mock.js, answered by sw.js).
   Test mode: you sign in by picking a made-up employee, with no passwords. Each role sees what their job
   in hiring would show them:
     hiring manager → their jobs and the decisions waiting on them
     recruiter      → every candidate on the jobs they recruit for
     interviewer    → candidates they interview, and the scorecards they owe
   Every screen reads from the API and every change is an API call (move, reject, submit a scorecard).
   It also hosts the bridge the Docket extension uses to reach the API (see bottom). */
(async () => {
  const $ = (s, el = document) => el.querySelector(s);
  const app = $('#app');
  const WHO = 'demo-ats:user';
  const cfg = self.HARVEST_CONFIG;

  // ---------- start the in-browser API ----------
  if (!('serviceWorker' in navigator)) { app.innerHTML = '<main><p>This demo needs a browser with service workers.</p></main>'; return; }
  await navigator.serviceWorker.register('sw.js?v=0.6.1', { updateViaCache: 'none' });
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise((ok) => navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }));

  /* With the Docket extension installed, its content script sets data-docket-api and this page sends its
     API calls through the extension instead, so the ATS and Docket share one dataset. Without it, the page's
     own service worker answers (public demo). */
  await new Promise((ok) => setTimeout(ok, document.documentElement.dataset.docketApi ? 0 : 400));
  const viaDocket = !!document.documentElement.dataset.docketApi;
  const apiBase = new URL('./api', location.href).href;
  let rid = 0; const waiting = new Map();
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== window || !m || m.source !== 'docket-ext') return;
    if (m.type === 'fetch-result' && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    if (m.type === 'changed') render();
  });
  const relayFetch = async (url, init = {}) => {
    const path = new URL(url, location.href).href.slice(apiBase.length);
    const body = init.body == null ? null : typeof init.body === 'string' ? init.body : init.body.toString();
    const id = ++rid;
    const m = await new Promise((ok) => { waiting.set(id, ok); window.postMessage({ source: 'docket-ats', type: 'fetch', id, path, method: init.method || 'GET', headers: init.headers || {}, body, base: apiBase }, location.origin); });
    return new Response(m.status === 204 ? null : m.body, { status: m.status, headers: m.headers });
  };
  if (viaDocket) cfg.fetchImpl = relayFetch;
  const apiFetch = viaDocket ? relayFetch : (u, o) => fetch(u, o);

  const admin = self.HarvestClient({ ...cfg });           // the integration service user, for setup lists
  let me = null, api = null;

  // ---------- helpers ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const initials = (n) => String(n).split(' ').map((w) => w[0]).slice(0, 2).join('');
  const cf = (o, k) => (o && o.custom_fields && o.custom_fields[k] ? o.custom_fields[k].value : null);
  const role = (u) => cf(u, 'demo_role');
  const roleName = (r) => ({ 'hiring-manager': 'Hiring manager', recruiter: 'Recruiter', interviewer: 'Interviewer' }[r] || 'Employee');
  const daysTxt = (n) => (n === 0 ? 'today' : n === 1 ? '1 day' : `${n} days`);
  const day0 = (t) => { const x = new Date(t); x.setHours(0, 0, 0, 0); return x.getTime(); };
  const rel = (iso) => { const d = Math.round((day0(iso) - day0(Date.now())) / 86400000); return d === 0 ? 'today' : d === 1 ? 'tomorrow' : d === -1 ? 'yesterday' : d > 0 ? `in ${d} days` : `${-d} days ago`; };
  const RATING = { strong_yes: 'Strong yes', yes: 'Yes', no: 'No', strong_no: 'Strong no', no_decision: 'No decision' };
  const pill = (n, goal) => (n > goal ? '<span class="pill late">Late</span>' : n === goal ? '<span class="pill due">Due today</span>' : '');
  const name = (c) => `${c.first_name} ${c.last_name}`;
  const split = (notes) => { const s = /Strengths:\s*(.*)/i.exec(notes || ''), c = /Concerns:\s*(.*)/i.exec(notes || ''); return { plus: s ? s[1] : notes || '', minus: c ? c[1] : '' }; };
  let tt; const toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => (t.hidden = true), 2600); };
  const changed = () => {};   // Docket hears about changes from its own background when the extension is installed

  // ---------- data loading (a page's worth of API calls) ----------
  async function loadAll() {
    const [users, jobs] = await Promise.all([api.list('/users'), api.list('/jobs', { status: 'open' })]);
    const jobIds = jobs.map((j) => j.id);
    const [apps, stages] = await Promise.all([api.list('/applications', { job_ids: jobIds }), api.list('/job_interview_stages', { job_ids: jobIds })]);
    const chunks = (arr) => { const out = []; for (let i = 0; i < arr.length; i += 50) out.push(arr.slice(i, i + 50)); return out; };
    const appIds = apps.map((a) => a.id), candIds = [...new Set(apps.map((a) => a.candidate_id))];
    const by = async (path, key, idsArr, extra) => (await Promise.all(chunks(idsArr).map((c) => api.list(path, { [key]: c, ...extra })))).flat();
    const [cands, appStages, interviews, scorecards] = await Promise.all([
      by('/candidates', 'ids', candIds), by('/application_stages', 'application_ids', appIds, { current: true }),
      by('/interviews', 'application_ids', appIds), by('/scorecards', 'application_ids', appIds)]);
    const interviewers = await by('/interviewers', 'interview_ids', interviews.map((i) => i.id));
    return { users, jobs, apps, stages, cands, appStages, interviews, scorecards, interviewers };
  }

  function views(d) {
    const u = (id) => d.users.find((x) => x.id === id) || { name: 'Someone' };
    const cand = (id) => d.cands.find((c) => c.id === id);
    const job = (id) => d.jobs.find((j) => j.id === id);
    const waitDays = (a) => (d.appStages.find((s) => s.application_id === a.id) || {}).days_in_stage || 0;
    const ivsOf = (a) => d.interviews.filter((i) => i.application_id === a.id).map((i) => ({ ...i, people: d.interviewers.filter((p) => p.interview_id === i.id) }));
    const cardsOf = (a) => d.scorecards.filter((s) => s.application_id === a.id && s.status === 'complete');
    const waitingOn = (a) => {
      if (a.status !== 'in_process') return { label: 'Nobody', id: null };
      if (a.needs_decision) return { label: u(cf(job(a.job_id), 'hiring_manager')).name, id: cf(job(a.job_id), 'hiring_manager') };
      const owed = ivsOf(a).find((i) => i.status === 'awaiting_feedback');
      if (owed && owed.people[0]) return { label: u(owed.people[0].user_id).name, id: owed.people[0].user_id };
      if (ivsOf(a).some((i) => i.status === 'scheduled')) return { label: 'Candidate', id: null };
      if (a.stage_name === 'Reference Check') return { label: 'References', id: null };
      if (a.stage_name === 'Offer') return { label: 'Candidate', id: null };
      return { label: u(a.recruiter_id).name, id: a.recruiter_id };
    };
    const myJobs = () => d.jobs.filter((j) => (role(me) === 'hiring-manager' ? cf(j, 'hiring_manager') === me.id : role(me) === 'recruiter' ? cf(j, 'recruiter') === me.id
      : d.apps.some((a) => a.job_id === j.id && ivsOf(a).some((i) => i.people.some((p) => p.user_id === me.id)))));
    const myApps = () => d.apps.filter((a) => (role(me) === 'interviewer' ? ivsOf(a).some((i) => i.people.some((p) => p.user_id === me.id)) : myJobs().some((j) => j.id === a.job_id)));
    return { u, cand, job, waitDays, ivsOf, cardsOf, waitingOn, myJobs, myApps };
  }

  // ---------- routing (#home, #job/7001, #app/50412) ----------
  addEventListener('hashchange', render);
  $('#reset').addEventListener('click', async () => { await apiFetch(new URL('./api/__mock/reset', location.href).href, { method: 'POST' }); toast('Demo data reset.'); render(); });

  async function render() {
    const id = Number(localStorage.getItem(WHO) || 0);
    const users = await admin.list('/users');
    me = users.find((x) => x.id === id) || null;
    document.documentElement.dataset.harvestUser = me ? String(me.id) : '';
    if (!me) return renderSignIn(users);
    api = self.HarvestClient({ ...cfg, sub: me.id });
    const d = await loadAll(), v = views(d);
    const [view, key] = location.hash.slice(1).split('/');
    const page = view === 'job' && v.job(Number(key)) ? renderJob(d, v, v.job(Number(key)))
      : view === 'app' && d.apps.find((a) => a.id === Number(key)) ? renderApp(d, v, d.apps.find((a) => a.id === Number(key))) : renderHome(d, v);
    app.innerHTML = shell(v, view || 'home') + `<main>${page}</main>`;
    wire(d, v);
  }

  function shell(v, view) {
    return `<header class="top"><a class="brand" href="#home">Your ATS</a>
      <nav aria-label="Main"><a href="#home" class="${view === 'home' ? 'on' : ''}">My work</a>
        ${v.myJobs().map((j) => `<a href="#job/${j.id}" class="${location.hash === '#job/' + j.id ? 'on' : ''}">${esc(j.name)}</a>`).join('')}</nav>
      <div class="me"><span class="av" aria-hidden="true">${initials(me.name)}</span><span>${esc(me.name)} · ${roleName(role(me))}</span>
        <button type="button" data-switch>Switch user</button></div></header>`;
  }

  function renderSignIn(users) {
    const groups = [['hiring-manager', 'Hiring managers'], ['recruiter', 'Recruiters'], ['interviewer', 'Interviewers']];
    app.innerHTML = `<div class="signin">
      <div><h1>Sign in to Halden Group</h1>
        <p class="sub" style="margin:4px 0 0">Test mode: pick who to be. Everything on the next screens comes from a mock of Greenhouse's Harvest v3 API.</p></div>
      ${groups.map(([r, label]) => `<p class="role-h">${label}</p><div class="people">
        ${users.filter((p) => role(p) === r).map((p) => `
          <button type="button" class="person" data-login="${p.id}"><span class="av" aria-hidden="true">${initials(p.name)}</span>
            <b>${esc(p.name)}</b><span class="t">${esc(p.job_title)}</span><span class="n">${esc(cf(p, 'demo_note'))}</span></button>`).join('')}
      </div>`).join('')}
      <p class="sub" style="margin:0">Tip: sign in as <b>Jordan Park</b> with the Docket extension installed to see it at work.</p></div>`;
    app.querySelectorAll('[data-login]').forEach((b) => b.addEventListener('click', () => { localStorage.setItem(WHO, b.dataset.login); location.hash = '#home'; changed(); render(); }));
  }

  // ---------- my work ----------
  function renderHome(d, v) {
    const apps = v.myApps().filter((a) => a.status === 'in_process');
    const owed = apps.filter((a) => v.waitingOn(a).id === me.id).sort((a, b) => v.waitDays(b) - v.waitDays(a));
    const goalOf = (a) => cf(v.job(a.job_id), 'decision_goal_days') || 2;
    const list = (items, empty) => (items.length ? `<ul class="list">${items.join('')}</ul>` : `<p class="empty">${empty}</p>`);
    const owedItems = owed.map((a) => `<li><div><a href="#app/${a.id}"><b>${esc(name(v.cand(a.candidate_id)))}</b></a>
      <span class="meta">· ${esc(v.job(a.job_id).name)} · ${esc(a.stage_name)}</span></div><span>${daysTxt(v.waitDays(a))} ${pill(v.waitDays(a), goalOf(a))}</span></li>`);
    let second;
    if (role(me) === 'interviewer') {
      const mine = apps.flatMap((a) => v.ivsOf(a).filter((i) => i.people.some((p) => p.user_id === me.id)).map((i) => ({ a, i })));
      second = `<section class="card"><h2>Coming up</h2>${list(mine.filter((x) => x.i.status === 'scheduled').map(({ a, i }) => `<li><div><a href="#app/${a.id}"><b>${esc(name(v.cand(a.candidate_id)))}</b></a>
        <span class="meta">· ${esc(v.job(a.job_id).name)}</span></div><span>${rel(i.starts_at)}</span></li>`), 'Nothing scheduled.')}</section>`;
    } else {
      second = `<section class="card"><h2>Your jobs</h2>${list(v.myJobs().map((j) => {
        const js = d.apps.filter((a) => a.job_id === j.id && a.status === 'in_process');
        const late = js.filter((a) => v.waitingOn(a).id && v.waitDays(a) > (cf(j, 'decision_goal_days') || 2)).length;
        return `<li><div><a href="#job/${j.id}"><b>${esc(j.name)}</b></a> <span class="meta">· ${esc(j.requisition_id)} · ${js.length} active</span></div>
          <span>${late ? `<span class="pill late">${late} late</span>` : '<span class="pill ok">On track</span>'}</span></li>`; }), 'No jobs.')}</section>`;
    }
    return `<div><h1>Good morning, ${esc(me.first_name)}</h1><p class="sub">${esc(me.job_title)} · ${roleName(role(me))}</p></div>
      <div class="grid2"><section class="card"><h2>${role(me) === 'interviewer' ? 'Scorecards you owe' : 'Waiting on you'}</h2>${list(owedItems, 'Nothing is waiting on you.')}</section>${second}</div>`;
  }

  // ---------- job pipeline ----------
  function renderJob(d, v, j) {
    const goal = cf(j, 'decision_goal_days') || 2;
    const stages = d.stages.filter((s) => s.job_id === j.id).sort((a, b) => a.sort_order - b.sort_order);
    const apps = v.myApps().filter((a) => a.job_id === j.id).sort((a, b) => (b.status === 'in_process') - (a.status === 'in_process')
      || stages.findIndex((s) => s.id === b.job_interview_stage_id) - stages.findIndex((s) => s.id === a.job_interview_stage_id));
    const rows = apps.map((a) => {
      const c = v.cand(a.candidate_id), ivs = v.ivsOf(a), cards = v.cardsOf(a), w = v.waitingOn(a);
      const hide = ivs.some((i) => i.status === 'awaiting_feedback' && i.people.some((p) => p.user_id === me.id));
      const votes = hide ? 'Hidden until you submit' : Object.entries(cards.reduce((m, s) => ((m[s.candidate_rating] = (m[s.candidate_rating] || 0) + 1), m), {})).sort((x, y) => ['strong_yes', 'yes', 'no_decision', 'no', 'strong_no'].indexOf(x[0]) - ['strong_yes', 'yes', 'no_decision', 'no', 'strong_no'].indexOf(y[0])).map(([k, n]) => `${n} ${RATING[k]}`).join(' · ');
      return `<tr><td><a href="#app/${a.id}"><b>${esc(name(c))}</b></a><br><small>${esc(c.company)} · ${esc(c.addresses[0] ? c.addresses[0].value : '')}</small></td>
        <td><span class="stage">${a.status === 'rejected' ? 'Rejected' : esc(a.stage_name)}</span></td>
        <td>${ivs.length ? `${ivs.filter((i) => i.status === 'complete').length} of ${ivs.length}` : '—'}</td><td>${votes || '—'}</td>
        <td>${w.id || w.label !== 'Nobody' ? `${esc(w.label)} · ${daysTxt(v.waitDays(a))} ${w.id ? pill(v.waitDays(a), goal) : ''}` : 'Nobody'}</td></tr>`;
    }).join('');
    return `<div class="crumb"><a href="#home">My work</a> / ${esc(j.name)}</div>
      <div><h1>${esc(j.name)}</h1><p class="sub">${esc(j.requisition_id)} · Hiring manager: ${esc(v.u(cf(j, 'hiring_manager')).name)} · Recruiter: ${esc(v.u(cf(j, 'recruiter')).name)} · Decision goal: ${goal} days</p></div>
      <section class="card" data-harvest-job="${j.id}"><h2>Pipeline</h2>${rows ? `<div class="scroll"><table><thead><tr><th>Candidate</th><th>Stage</th><th>Interviews</th><th>Scorecards</th><th>Waiting on</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="empty">No candidates you can see.</p>'}</section>
      <section class="card"><h2>Stages on this job</h2><p class="sub" style="margin:0">${stages.map((s) => esc(s.name)).join(' → ')}</p></section>`;
  }

  // ---------- one application ----------
  function renderApp(d, v, a) {
    const c = v.cand(a.candidate_id), j = v.job(a.job_id), goal = cf(j, 'decision_goal_days') || 2;
    if (!v.myApps().includes(a)) return `<section class="card"><h2>You can't see this candidate</h2><p class="empty">${esc(me.name)} isn't on this hiring team. <a href="#home">Back to my work</a></p></section>`;
    const canMove = [cf(j, 'hiring_manager'), cf(j, 'recruiter')].includes(me.id) && a.status === 'in_process';
    const stages = d.stages.filter((s) => s.job_id === j.id).sort((x, y) => x.sort_order - y.sort_order);
    const cur = stages.findIndex((s) => s.id === a.job_interview_stage_id);
    const w = v.waitingOn(a), cards = v.cardsOf(a);
    // rate before you read: if you still owe a scorecard here, other people's ratings and notes stay hidden
    const owesHere = v.ivsOf(a).some((i) => i.status === 'awaiting_feedback' && i.people.some((p) => p.user_id === me.id));
    const rounds = v.ivsOf(a).map((i) => {
      const st = d.stages.find((s) => s.id * 10 + 2 === i.job_interview_id), who = i.people[0] ? v.u(i.people[0].user_id) : { name: '—' };
      const sc = cards.find((s) => s.interview_kit_id === (st ? st.id * 10 + 1 : 0));
      const mine = i.people.some((p) => p.user_id === me.id);
      const status = i.status === 'complete' ? '<span class="pill ok">Scorecard in</span>' : i.status === 'awaiting_feedback' ? `<span class="pill due">Scorecard due · interviewed ${rel(i.starts_at)}</span>` : `<span class="pill">Scheduled ${rel(i.starts_at)}</span>`;
      const notes = sc ? split(sc.notes) : null;
      const body = sc && owesHere && sc.interviewer_id !== me.id ? `<div class="sc">Hidden until you submit your scorecard, so your rating is your own.</div>`
        : sc ? `<div class="sc"><b>${RATING[sc.candidate_rating]}</b> · submitted ${rel(sc.submitted_at)}</div><div><span class="plus">+</span> ${esc(notes.plus)}</div>${notes.minus ? `<div><span class="minus">−</span> ${esc(notes.minus)}</div>` : ''}`
        : i.status === 'awaiting_feedback' && mine ? scorecardForm(st, i) : i.status === 'awaiting_feedback' ? `<div class="sc">Waiting on ${esc(who.name)}.</div>` : '';
      return `<div class="round"><div class="hd"><b>${esc(st ? st.name : 'Interview')} · ${esc(who.name)}</b>${status}</div>${body}</div>`;
    }).join('');
    const quote = cf(c, 'quote');
    return `<div class="crumb"><a href="#home">My work</a> / <a href="#job/${j.id}">${esc(j.name)}</a> / ${esc(name(c))}</div>
      <div class="cand-head"><span class="av" style="width:44px;height:44px;font-size:15px" aria-hidden="true">${initials(name(c))}</span>
        <div><h1>${esc(name(c))}</h1><p class="sub" style="margin:0">${esc(c.title)} · ${esc(c.company)} · ${cf(c, 'years_experience') ? cf(c, 'years_experience') + ' yrs · ' : ''}${esc(c.addresses[0] ? c.addresses[0].value : '')} · ${esc(c.email_addresses[0] ? c.email_addresses[0].value : '')}</p></div></div>
      <div class="grid2">
        <section class="card"><h2>Where things stand</h2>
          <p style="margin:0 0 6px"><span class="stage">${a.status === 'rejected' ? 'Rejected' : esc(a.stage_name)}</span> &nbsp;Waiting on <b>${esc(w.label)}</b>${w.id ? ` · ${daysTxt(v.waitDays(a))} ${pill(v.waitDays(a), goal)}` : ''}</p>
          ${quote ? `<p style="margin:10px 0 0;font-style:italic">“${esc(quote)}”</p>` : ''}
          ${canMove ? `<form class="row-actions" id="move" style="margin-top:12px"><label style="display:flex;gap:8px;align-items:center">Move to
              <select id="move-to">${stages.filter((s, k) => k !== cur).map((s, k) => `<option value="${s.id}"${s.sort_order === cur + 1 ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
              <button class="btn primary" type="submit">Move</button><button class="btn" type="button" id="reject">Reject</button></form>
            <p class="sub" style="margin:8px 0 0;font-size:13px">Calls POST /v3/applications/${a.id}/move or /reject.</p>`
          : `<p class="sub" style="margin:10px 0 0">${a.status === 'in_process' ? 'Only the hiring manager and recruiter can move this candidate.' : ''}</p>`}
        </section>
        <section class="card"><h2>Interviews</h2>${rounds ? `<div class="rounds">${rounds}</div>` : '<p class="empty">No interviews yet.</p>'}</section>
      </div>`;
  }

  /* the loop Docket's research found slow: four ratings and two notes. Here it's Greenhouse's real shape:
     one candidate_rating plus notes, submitted with POST /v3/scorecards. Timed, for the usability test. */
  function scorecardForm(st, i) {
    return `<form class="scorecard" data-kit="${st.id * 10 + 1}" data-interviewed="${i.starts_at}">
      <div class="timer">Takes about 2 minutes · <span data-clock>0:00</span></div>
      <label>Overall recommendation<select name="rating" required><option value="">Choose</option><option value="strong_yes">Strong yes</option><option value="yes">Yes</option><option value="no">No</option><option value="strong_no">Strong no</option></select></label>
      <label>Strengths<textarea name="plus" required></textarea></label>
      <label>Concerns<textarea name="minus" required></textarea></label>
      <div class="row-actions"><button class="btn primary" type="submit">Submit scorecard</button></div>
      <p class="sub" style="margin:0;font-size:13px">Calls POST /v3/scorecards.</p></form>`;
  }

  // ---------- events ----------
  function wire(d, v) {
    $('[data-switch]').addEventListener('click', () => { localStorage.removeItem(WHO); location.hash = ''; changed(); render(); });
    const [, key] = location.hash.slice(1).split('/');
    const a = d.apps.find((x) => x.id === Number(key));
    const mv = $('#move');
    if (mv && a) {
      mv.addEventListener('submit', async (e) => {
        e.preventDefault();
        try { await api.post(`/applications/${a.id}/move`, { from_stage_id: a.job_interview_stage_id, to_stage_id: Number($('#move-to').value) }); toast('Moved.'); changed(); render(); }
        catch (err) { toast(`Couldn't move: ${err.message}`); }
      });
      $('#reject').addEventListener('click', async () => {
        try { const [reason] = await api.list('/rejection_reasons'); await api.post(`/applications/${a.id}/reject`, { rejection_reason_id: reason.id }); toast('Rejected.'); changed(); render(); }
        catch (err) { toast(`Couldn't reject: ${err.message}`); }
      });
    }
    const sc = $('form.scorecard');
    if (sc && a) {
      const t0 = Date.now(), clock = $('[data-clock]', sc);
      const tick = setInterval(() => { if (!document.contains(sc)) return clearInterval(tick); const s = Math.round((Date.now() - t0) / 1000); clock.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 1000);
      sc.addEventListener('submit', async (e) => {
        e.preventDefault(); clearInterval(tick);
        const f = new FormData(sc), secs = Math.round((Date.now() - t0) / 1000);
        try {
          await api.post('/scorecards', { interview_kit_id: Number(sc.dataset.kit), interviewer_id: me.id, submitter_id: me.id, interviewed_at: sc.dataset.interviewed,
            application_id: a.id, status: 'complete', candidate_rating: f.get('rating'), notes: `Strengths: ${f.get('plus').trim()}\nConcerns: ${f.get('minus').trim()}` });
          toast(`Scorecard submitted in ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}.`); changed(); render();
        } catch (err) { toast(`Couldn't submit: ${err.message}`); }
      });
    }
  }

  render();
})();
