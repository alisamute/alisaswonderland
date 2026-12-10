/* Mock Greenhouse Harvest API v3, for the Docket MVP.
   Runs inside a service worker (sw.js), so it works on a static host like GitHub Pages.
   Shapes follow the official v3 reference at harvestdocs.greenhouse.io (read Nov 2026):
     auth      POST /token (client credentials, HTTP Basic), Bearer tokens on every call
     lists     top-level JSON arrays, ordered by id desc, per_page 1-500, cursor paging via
               Link: <...>; rel="next", cursor must be the only query param (else 422)
     writes    POST /v3/applications/{id}/move → 204, POST /v3/applications/{id}/reject → 204,
               POST /v3/scorecards → 201
   Marked "inferred" below: shapes the docs reader could not confirm (interviewers, rejection_reasons,
   how hiring managers attach to a job). Everything else matches the documented field names.
   Data comes from data.js (self.SEED) and is converted once, then kept in IndexedDB. */

self.HarvestMock = (() => {
  const CLIENT_ID = 'docket-demo-client';           // test credentials for the mock only (see config.js)
  const CLIENT_SECRET = 'docket-demo-secret';
  const SERVICE_USER = 4000;                         // the integration service user (a Site Admin)
  const RATE_LIMIT = 75;                             // example value from the docs; the real limit isn't published
  const DAY = 86400000;

  // ---------- seed → Harvest objects ----------
  function build(seed) {
    const now = Date.now();
    const iso = (daysAgo, h = 15) => new Date(now - daysAgo * DAY - (now % DAY) + h * 3600000).toISOString();
    const userId = {}, jobId = {}, appId = {}, candId = {};
    let seq = 1;

    const users = [{ id: SERVICE_USER, first_name: 'Docket', last_name: 'Integration', name: 'Docket Integration', job_title: 'Integration service user',
      primary_email: null, employee_id: null, agency_id: null, deactivated: false, site_admin: true, linked_candidate_ids: [], office_ids: [], department_ids: [],
      external_office_ids: [], external_department_ids: [], interviewer_tags: [], created_at: iso(400), updated_at: iso(400), custom_fields: null }];
    seed.employees.forEach((e, i) => {
      const id = 4001 + i; userId[e.id] = id;
      const [first, ...rest] = e.name.split(' ');
      users.push({ id, first_name: first, last_name: rest.join(' '), name: e.name, job_title: e.title,
        primary_email: `${first.toLowerCase()}.${rest.join('').toLowerCase()}@halden.example`, employee_id: `HG-${100 + i}`, agency_id: null,
        deactivated: false, site_admin: e.role === 'recruiter', linked_candidate_ids: [], office_ids: [1], department_ids: [],
        external_office_ids: [], external_department_ids: [], interviewer_tags: [],
        created_at: iso(300), updated_at: iso(30),
        // demo-only: which test-mode persona this is, so the demo ATS knows what to show
        custom_fields: { demo_role: { name: 'Demo role', type: 'short_text', value: e.role }, demo_note: { name: 'Demo note', type: 'long_text', value: e.note } } });
    });

    const departments = { Design: 11, Engineering: 12, Product: 13 };
    const jobs = [], stages = [], kits = [];
    const STAGES = {
      Design: ['Application Review', 'Recruiter Screen', 'Portfolio Review', 'Design Exercise', 'Team Panel', 'Hiring Manager Review', 'Reference Check', 'Offer'],
      Engineering: ['Application Review', 'Recruiter Screen', 'Coding', 'System Design', 'Hiring Manager Review', 'Reference Check', 'Offer'],
      Product: ['Application Review', 'Recruiter Screen', 'Product Sense', 'Execution', 'Hiring Manager Review', 'Reference Check', 'Offer'],
    };
    seed.jobs.forEach((j, i) => {
      const id = 7001 + i; jobId[j.id] = id;
      jobs.push({ id, name: j.title, requisition_id: j.id, notes: null, confidential: false, status: 'open',
        created_at: iso(60), updated_at: iso(2), opened_at: iso(58), closed_at: null, is_template: false, copied_from_id: null,
        department_id: departments[j.team], external_department_id: null, office_ids: [1], external_office_ids: [],
        // inferred: v3 keeps the hiring team elsewhere; the mock carries it as user-type custom fields
        custom_fields: {
          hiring_manager: { name: 'Hiring manager', type: 'user', value: userId[j.hiringManager] },
          recruiter: { name: 'Recruiter', type: 'user', value: userId[j.recruiter] },
          decision_goal_days: { name: 'Decision goal (days)', type: 'number', value: seed.goalDays },
        } });
      STAGES[j.team].forEach((name, k) => {
        const sid = id * 10 + k;
        stages.push({ id: sid, job_id: id, name, sort_order: k, active: true, dwell_time_days: name === 'Hiring Manager Review' ? seed.goalDays : null,
          created_at: iso(60), updated_at: iso(60) });
        kits.push({ id: sid * 10 + 1, job_id: id, job_interview_stage_id: sid, name: `${name} kit` });
      });
    });
    const stageOf = (jid, name) => stages.find((s) => s.job_id === jid && s.name.toLowerCase() === String(name).toLowerCase());

    const candidates = [], applications = [], appStages = [], interviews = [], interviewers = [], scorecards = [];
    const RATING = { 'Strong yes': 'strong_yes', Yes: 'yes', No: 'no', 'Strong no': 'strong_no' };
    seed.candidates.forEach((c) => {
      const jid = jobId[c.job], job = seed.jobs.find((j) => j.id === c.job);
      const cid = 30000 + Number(c.id.replace(/\D/g, '')), aid = 50000 + Number(c.id.replace(/\D/g, ''));
      candId[c.id] = cid; appId[c.id] = aid;
      const [first, ...rest] = c.name.split(' ');
      const company = (c.background.match(/ex-([^·]+)/) || [])[1];
      const years = Number((c.background.match(/(\d+)\s*yrs/) || [])[1]) || null;
      candidates.push({ id: cid, first_name: first, last_name: rest.join(' '), preferred_name: null,
        company: company ? company.trim() : 'Independent', title: job.title.replace(/^(Senior|Staff) /, ''),
        time_zone: null, created_at: iso(c.appliedDays), updated_at: iso(Math.min(c.appliedDays, 1)), last_activity_at: iso(c.waitingDays),
        can_email: true, private: false, tags: [], linked_user_ids: [],
        phone_numbers: [], addresses: [{ value: c.location, type: 'home' }],
        email_addresses: [{ value: `${first.toLowerCase()}.${rest.join('').toLowerCase().replace(/[^a-z]/g, '')}@example.com`, type: 'personal' }],
        website_addresses: [], social_media_addresses: [],
        custom_fields: { years_experience: { name: 'Years of experience', type: 'number', value: years }, quote: c.quote ? { name: 'In their words', type: 'long_text', value: c.quote } : undefined } });

      // which job stage the application sits on
      const firstOpen = c.interviews.find((iv) => iv.status !== 'done');
      const lastDone = [...c.interviews].reverse().find((iv) => iv.status === 'done');
      let stageName = {
        Applied: 'Application Review', 'Recruiter screen': 'Recruiter Screen', Scheduling: 'Recruiter Screen',
        'Passed panel': 'Reference Check', 'Offer extended': 'Offer', 'Not moving forward': lastDone ? lastDone.round : 'Application Review',
      }[c.stage];
      if (c.stage === 'Interviewing') stageName = firstOpen ? firstOpen.round : 'Recruiter Screen';
      if (c.stage === 'Ready for review') stageName = firstOpen ? (lastDone ? lastDone.round : 'Recruiter Screen') : 'Hiring Manager Review';
      const cur = stageOf(jid, stageName) || stageOf(jid, 'Application Review');
      const rejected = c.stage === 'Not moving forward';

      applications.push({ id: aid, created_at: iso(c.appliedDays), updated_at: iso(c.waitingDays), last_activity_at: iso(c.waitingDays),
        candidate_id: cid, job_id: jid, job_post_id: null, status: rejected ? 'rejected' : 'in_process',
        stage_id: null, job_interview_stage_id: cur.id, stage_name: cur.name, prospect: false,
        needs_decision: c.waitingOn === job.hiringManager,
        rejected_at: rejected ? iso(3) : null, rejection_reason_id: rejected ? 1 : null,
        recruiter_id: userId[job.recruiter], coordinator_id: null, referrer_id: null, source_id: 1, agency_note_id: null,
        location_address: c.location, answers: null, prospective_job_ids: [], custom_fields: null });

      // one application_stages row per job stage; days_in_stage on the current one is "how long it's waited"
      let entered = c.appliedDays;
      stages.filter((s) => s.job_id === jid).forEach((s) => {
        const reached = s.sort_order <= cur.sort_order, isCur = s.id === cur.id;
        const enteredAgo = isCur ? c.waitingDays : Math.max(entered, c.waitingDays);
        const row = { id: Number(`${aid}${s.sort_order}`), application_id: aid, job_interview_stage_id: s.id,
          entered_at: reached ? iso(enteredAgo) : null, exited_at: reached && !isCur ? iso(Math.max(enteredAgo - 1, c.waitingDays)) : null,
          days_in_stage: isCur ? c.waitingDays : reached ? 1 : 0, current: isCur && !rejected, created_at: iso(c.appliedDays), updated_at: iso(c.waitingDays) };
        if (reached && !isCur) entered = Math.max(c.waitingDays, entered - 2);
        appStages.push(row);
      });
      if (!applications.at(-1).stage_id) applications.at(-1).stage_id = appStages.find((r) => r.application_id === aid && r.job_interview_stage_id === cur.id).id;

      c.interviews.forEach((iv) => {
        const st = stageOf(jid, iv.round) || stageOf(jid, 'Recruiter Screen');
        const id = 60000 + seq++;
        const when = iv.status === 'scheduled' ? -iv.inDays : iv.daysAgo;
        const hr = 16 + (id % 6);   // spread interviews across the working day (UTC 16–21 is morning to mid-afternoon in the US)
        interviews.push({ id, application_id: aid, job_id: jid, job_interview_id: st.id * 10 + 2, organizer_id: userId[job.recruiter],
          starts_at: iso(when, hr), ends_at: iso(when, hr + 1), scheduled_at: iso(when + 3), availability_received_at: null,
          all_day_start_on: null, all_day_end_on: null, location: 'Video call', external_event_id: null, video_conferencing_url: `https://meet.halden.example/${id}`,
          status: iv.status === 'done' ? 'complete' : iv.status === 'due' ? 'awaiting_feedback' : 'scheduled',
          created_at: iso(when + 4), updated_at: iso(Math.max(when, 0)),
          _stage_id: st.id });   // mock-internal, stripped from responses
        let scId = null;
        if (iv.status === 'done') {
          scId = 80000 + seq++;
          scorecards.push({ id: scId, created_at: iso(iv.daysAgo), updated_at: iso(iv.daysAgo), application_id: aid,
            interview_kit_id: st.id * 10 + 1, interviewer_id: userId[iv.by], submitter_id: userId[iv.by],
            interviewed_at: iso(iv.daysAgo, 17), submitted_at: iso(iv.daysAgo, 19), status: 'complete',
            candidate_rating: RATING[iv.vote] || 'no_decision',
            notes: `Strengths: ${iv.plus}\nConcerns: ${iv.minus}`, notes_with_tags: null,
            private_notes: null, private_notes_with_tags: null, public_notes: null, public_notes_with_tags: null });
        }
        // inferred shape: one row per interviewer on an interview
        interviewers.push({ id: 90000 + seq++, interview_id: id, user_id: userId[iv.by], scorecard_id: scId });
      });
    });

    return {
      users, jobs, job_interview_stages: stages, interview_kits: kits, candidates, applications, application_stages: appStages,
      interviews, interviewers, scorecards,
      // inferred shape
      rejection_reasons: [
        { id: 1, name: 'Not the right fit for this role', type: { id: 1, name: 'We rejected them' } },
        { id: 2, name: 'Accepted another offer', type: { id: 2, name: 'They rejected us' } },
      ],
      _seq: 100000,
    };
  }

  // ---------- storage (IndexedDB: one JSON blob) ----------
  let state = null;
  const idb = () => new Promise((res, rej) => { const r = indexedDB.open('harvest-mock', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  async function load() {
    if (state) return state;
    try { const db = await idb(); state = await new Promise((res) => { const q = db.transaction('kv').objectStore('kv').get('state'); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); } catch (e) {}
    if (!state) { state = build(self.SEED); await persist(); }
    return state;
  }
  async function persist() { try { const db = await idb(); await new Promise((res) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(state, 'state'); t.oncomplete = res; t.onerror = res; }); } catch (e) {} }
  async function reset() { state = build(self.SEED); await persist(); }

  // ---------- tokens (JWT-shaped, unsigned: this is a mock) ----------
  const b64u = (s) => btoa(unescape(encodeURIComponent(s))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const unb64u = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
  function issue(sub) {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const payload = { iss: 'mock-auth.greenhouse', sub: String(sub), exp, scope: 'harvest:applications:list harvest:applications:move harvest:applications:reject harvest:candidates:list harvest:jobs:list harvest:users:list harvest:scorecards:list harvest:scorecards:create harvest:interviews:list harvest:application_stages:list harvest:job_interview_stages:list' };
    return `${b64u(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${b64u(JSON.stringify(payload))}.mock`;
  }
  function verify(header) {
    const m = /^Bearer (.+)$/.exec(header || ''); if (!m) return null;
    try { const p = JSON.parse(unb64u(m[1].split('.')[1])); return p.exp * 1000 > Date.now() ? p : null; } catch (e) { return null; }
  }

  // ---------- rate limit headers (fixed 30-second window) ----------
  let win = 0, used = 0;
  function rateHeaders() {
    const now = Math.floor(Date.now() / 1000), start = now - (now % 30);
    if (start !== win) { win = start; used = 0; }
    used++;
    return { 'X-RateLimit-Limit': String(RATE_LIMIT), 'X-RateLimit-Remaining': String(Math.max(0, RATE_LIMIT - used)), 'X-RateLimit-Reset': String(start + 30) };
  }

  // ---------- responses ----------
  const json = (status, body, extra = {}) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...rateHeaders(), ...extra } });
  const empty = (status) => new Response(null, { status, headers: rateHeaders() });
  const strip = (o) => { const c = { ...o }; Object.keys(c).forEach((k) => k.startsWith('_') && delete c[k]); return c; };

  // list endpoints: resource → { scope, filters(row, params) }
  const ids = (p, k) => (p.get(k) ? p.get(k).split(',').map(Number) : null);
  const bool = (p, k) => (p.has(k) ? p.get(k) === 'true' : null);
  const inIds = (v, list) => !list || list.includes(v);
  const LISTS = {
    users:                 (r, p) => inIds(r.id, ids(p, 'ids')) && (bool(p, 'deactivated') === null || r.deactivated === bool(p, 'deactivated')) && (p.get('show_service_accounts') === 'true' || r.id !== SERVICE_USER),
    jobs:                  (r, p) => inIds(r.id, ids(p, 'ids')) && (!p.get('status') || r.status === p.get('status')) && (!p.get('requisition_id') || r.requisition_id === p.get('requisition_id')),
    candidates:            (r, p) => inIds(r.id, ids(p, 'ids')) && (!p.get('email') || r.email_addresses.some((e) => e.value.toLowerCase() === p.get('email').toLowerCase())),
    applications:          (r, p) => inIds(r.id, ids(p, 'ids')) && inIds(r.candidate_id, ids(p, 'candidate_ids')) && inIds(r.job_id, ids(p, 'job_ids'))
                                     && inIds(r.job_interview_stage_id, ids(p, 'job_interview_stage_ids')) && (!p.get('stage_name') || r.stage_name === p.get('stage_name'))
                                     && (!p.get('status') || r.status === (p.get('status') === 'active' ? 'in_process' : p.get('status'))),
    job_interview_stages:  (r, p) => inIds(r.id, ids(p, 'ids')) && inIds(r.job_id, ids(p, 'job_ids')) && (bool(p, 'active') === null || r.active === bool(p, 'active')),
    application_stages:    (r, p) => inIds(r.id, ids(p, 'ids')) && inIds(r.application_id, ids(p, 'application_ids')) && inIds(r.job_interview_stage_id, ids(p, 'job_interview_stage_ids')) && (bool(p, 'current') === null || r.current === bool(p, 'current')),
    scorecards:            (r, p) => inIds(r.id, ids(p, 'ids')) && inIds(r.application_id, ids(p, 'application_ids')) && inIds(r.interviewer_id, ids(p, 'interviewer_ids')) && inIds(r.submitter_id, ids(p, 'submitter_ids')) && (!p.get('status') || r.status === p.get('status')),
    interviews:            (r, p) => inIds(r.id, ids(p, 'ids')) && inIds(r.application_id, ids(p, 'application_ids')) && inIds(r.job_id, ids(p, 'job_ids')) && (!p.get('status') || r.status === p.get('status')),
    interviewers:          (r, p) => inIds(r.id, ids(p, 'ids')) && inIds(r.interview_id, ids(p, 'interview_ids')) && inIds(r.user_id, ids(p, 'user_ids')),
    rejection_reasons:     (r, p) => inIds(r.id, ids(p, 'ids')),
  };

  function list(db, name, url) {
    let p = url.searchParams;
    const cursor = p.get('cursor');
    if (cursor) {
      if ([...p.keys()].length > 1) return json(422, { message: 'Unprocessable Content', errors: ['When passing a cursor, do not include other query params.'] });
      try { const c = JSON.parse(unb64u(cursor)); p = new URLSearchParams(c.q); p.set('_offset', c.o); } catch (e) { return json(422, { message: 'Unprocessable Content', errors: ['Invalid cursor.'] }); }
    }
    const per = Math.min(500, Math.max(1, Number(p.get('per_page') || 100)));
    for (const k of ['ids', 'candidate_ids', 'job_ids', 'application_ids']) if (p.get(k) && p.get(k).split(',').length > 50) return json(422, { message: 'Unprocessable Content', errors: [`${k} accepts at most 50 values.`] });
    const offset = Number(p.get('_offset') || 0);
    const rows = db[name].filter((r) => LISTS[name](r, p)).sort((a, b) => b.id - a.id);
    const page = rows.slice(offset, offset + per).map(strip);
    const fields = p.get('fields') ? p.get('fields').split(',') : null;
    const out = fields ? page.map((r) => Object.fromEntries(fields.filter((f) => f in r).map((f) => [f, r[f]]))) : page;
    const extra = {};
    if (offset + per < rows.length) {
      const q = new URLSearchParams(p); q.delete('_offset'); q.delete('cursor');
      const next = new URL(url.pathname, url.origin); next.searchParams.set('cursor', b64u(JSON.stringify({ q: q.toString(), o: offset + per })));
      extra.Link = `<${next.href}>; rel="next"`;
    }
    return json(200, out, extra);
  }

  // ---------- writes ----------
  function move(db, id, body, actor) {
    const app = db.applications.find((a) => a.id === id);
    if (!app) return json(404, { message: 'Not Found' });
    const allowed = ['from_stage_id', 'to_stage_id', 'to_job_id', 'email_from_user_id'];
    const bad = Object.keys(body || {}).filter((k) => !allowed.includes(k));
    if (bad.length) return json(422, { message: 'Unprocessable Content', errors: [`Unknown properties: ${bad.join(', ')}`] });
    if (!body || body.from_stage_id == null) return json(422, { message: 'Unprocessable Content', errors: ['from_stage_id is required.'] });
    if (body.from_stage_id !== app.job_interview_stage_id) return json(422, { message: 'Unprocessable Content', errors: ['from_stage_id does not match the application\'s current stage.'] });
    if (app.status !== 'in_process') return json(422, { message: 'Unprocessable Content', errors: ['Only active applications can be moved.'] });
    const jobStages = db.job_interview_stages.filter((s) => s.job_id === app.job_id && s.active).sort((a, b) => a.sort_order - b.sort_order);
    const curIdx = jobStages.findIndex((s) => s.id === app.job_interview_stage_id);
    const to = body.to_stage_id != null ? jobStages.find((s) => s.id === body.to_stage_id) : jobStages[curIdx + 1];
    if (!to) return json(422, { message: 'Unprocessable Content', errors: ['to_stage_id is not a stage on this job.'] });
    if (to.id === app.job_interview_stage_id) return empty(204);
    const t = new Date().toISOString();
    const curRow = db.application_stages.find((r) => r.application_id === id && r.current);
    // remember where it came from, so moving straight back (an undo) restores it exactly
    const back = app._prev && app._prev.stage === to.id ? app._prev : null;
    const prev = { stage: app.job_interview_stage_id, needs: app.needs_decision, days: curRow ? curRow.days_in_stage : 0, entered: curRow ? curRow.entered_at : t };
    db.application_stages.filter((r) => r.application_id === id && r.current).forEach((r) => { r.current = false; r.exited_at = t; r.updated_at = t; });
    let row = db.application_stages.find((r) => r.application_id === id && r.job_interview_stage_id === to.id);
    if (!row) { row = { id: db._seq++, application_id: id, job_interview_stage_id: to.id, created_at: t }; db.application_stages.push(row); }
    Object.assign(row, back ? { entered_at: back.entered, exited_at: null, days_in_stage: back.days, current: true, updated_at: t }
                            : { entered_at: t, exited_at: null, days_in_stage: 0, current: true, updated_at: t });
    Object.assign(app, { job_interview_stage_id: to.id, stage_id: row.id, stage_name: to.name,
      needs_decision: back ? back.needs : to.name === 'Hiring Manager Review', updated_at: t, last_activity_at: t, _prev: back ? null : prev });
    if (back) undoRound(db, back.round);
    else prev.round = startRound(db, app, to, actor, t);
    return empty(204);
  }

  // demo pipeline: moving into an interview round hands the candidate to that round's interviewer, whose
  // scorecard is then due (the interview counts as just held). Their scorecard sends the candidate back to the
  // hiring manager (see createScorecard). Reference checks go to the recruiter the same way.
  const ROUND_OWNER = {
    11: { 'Recruiter Screen': 'recruiter', 'Portfolio Review': 'hm', 'Design Exercise': 'Rae Lindqvist', 'Team Panel': 'Marcus Webb', 'Reference Check': 'recruiter' },
    12: { 'Recruiter Screen': 'recruiter', Coding: 'Ken Ito', 'System Design': 'Marcus Webb', 'Reference Check': 'recruiter' },
    13: { 'Recruiter Screen': 'recruiter', 'Product Sense': 'Rae Lindqvist', Execution: 'Ken Ito', 'Reference Check': 'recruiter' },
  };
  function startRound(db, app, to, actor, t) {
    const job = db.jobs.find((j) => j.id === app.job_id);
    const owner = (ROUND_OWNER[job.department_id] || {})[to.name];
    if (!owner) return null;
    const cfv = (k) => job.custom_fields && job.custom_fields[k] ? job.custom_fields[k].value : null;
    const userId = owner === 'recruiter' ? cfv('recruiter') : owner === 'hm' ? cfv('hiring_manager') : (db.users.find((u) => u.name === owner) || {}).id;
    if (!userId) return null;
    const ago = new Date(Date.now() - 3600000).toISOString(), end = new Date().toISOString();
    let iv = db.interviews.find((i) => i.application_id === app.id && i._stage_id === to.id && i.status === 'scheduled');
    if (iv) {
      const was = { id: iv.id, status: iv.status, starts_at: iv.starts_at, ends_at: iv.ends_at };
      Object.assign(iv, { status: 'awaiting_feedback', starts_at: ago, ends_at: end, updated_at: t });
      return { existing: was };
    }
    iv = { id: db._seq++, application_id: app.id, job_id: app.job_id, job_interview_id: to.id * 10 + 2, organizer_id: cfv('recruiter'),
      starts_at: ago, ends_at: end, scheduled_at: t, availability_received_at: null, all_day_start_on: null, all_day_end_on: null,
      location: 'Video call', external_event_id: null, video_conferencing_url: null, status: 'awaiting_feedback', created_at: t, updated_at: t, _stage_id: to.id };
    db.interviews.push(iv);
    const row = { id: db._seq++, interview_id: iv.id, user_id: userId, scorecard_id: null };
    db.interviewers.push(row);
    return { created: iv.id, row: row.id };
  }
  function undoRound(db, round) {
    if (!round) return;
    if (round.created) {
      db.interviews = db.interviews.filter((i) => i.id !== round.created);
      db.interviewers = db.interviewers.filter((r) => r.id !== round.row);
    } else if (round.existing) {
      const iv = db.interviews.find((i) => i.id === round.existing.id);
      if (iv) Object.assign(iv, round.existing);
    }
  }

  function reject(db, id, body) {
    const app = db.applications.find((a) => a.id === id);
    if (!app) return json(404, { message: 'Not Found' });
    const allowed = ['rejection_reason_id', 'notes', 'rejection_email', 'custom_fields'];
    const bad = Object.keys(body || {}).filter((k) => !allowed.includes(k));
    if (bad.length) return json(422, { message: 'Unprocessable Content', errors: [`Unknown properties: ${bad.join(', ')}`] });
    if (!body || !db.rejection_reasons.some((r) => r.id === body.rejection_reason_id)) return json(422, { message: 'Unprocessable Content', errors: ['rejection_reason_id is required and must exist.'] });
    if (app.status === 'rejected') return json(422, { message: 'Unprocessable Content', errors: ['Application is already rejected.'] });
    const t = new Date().toISOString();
    Object.assign(app, { status: 'rejected', rejected_at: t, rejection_reason_id: body.rejection_reason_id, _needsBefore: app.needs_decision, needs_decision: false, updated_at: t, last_activity_at: t });
    db.application_stages.filter((r) => r.application_id === id && r.current).forEach((r) => { r.current = false; r.updated_at = t; });
    return empty(204);
  }

  // unreject: puts a rejected application back in process, on the stage it was on (the docs list this endpoint;
  // the body wasn't read, so the mock accepts an empty one)
  function unreject(db, id) {
    const app = db.applications.find((a) => a.id === id);
    if (!app) return json(404, { message: 'Not Found' });
    if (app.status !== 'rejected') return json(422, { message: 'Unprocessable Content', errors: ['Application is not rejected.'] });
    const t = new Date().toISOString();
    Object.assign(app, { status: 'in_process', rejected_at: null, rejection_reason_id: null, needs_decision: app._needsBefore ?? app.stage_name === 'Hiring Manager Review', _needsBefore: undefined, updated_at: t, last_activity_at: t });
    db.application_stages.filter((r) => r.application_id === id).forEach((r) => { r.current = r.job_interview_stage_id === app.job_interview_stage_id; });
    return empty(204);
  }

  // reschedule an interview. The v3 reference lists PATCH /v3/interviews/{id}; its body wasn't read, so this
  // mock accepts { starts_at, ends_at } as ISO date-times (inferred).
  function patchInterview(db, id, body) {
    const iv = db.interviews.find((i) => i.id === id);
    if (!iv) return json(404, { message: 'Not Found' });
    const bad = Object.keys(body || {}).filter((k) => !['starts_at', 'ends_at', 'location', 'video_conferencing_url'].includes(k));
    if (bad.length) return json(422, { message: 'Unprocessable Content', errors: [`Unknown properties: ${bad.join(', ')}`] });
    const st = body.starts_at && new Date(body.starts_at), en = body.ends_at && new Date(body.ends_at);
    if ((st && isNaN(st)) || (en && isNaN(en)) || (st && en && en <= st)) return json(422, { message: 'Unprocessable Content', errors: ['starts_at and ends_at must be valid, with ends_at after starts_at.'] });
    const t = new Date().toISOString();
    if (st) iv.starts_at = st.toISOString();
    if (en) iv.ends_at = en.toISOString();
    if (body.location !== undefined) iv.location = body.location;
    iv.updated_at = t; iv.scheduled_at = t;
    return json(200, strip(iv));
  }

  function createScorecard(db, body) {
    const req = ['interview_kit_id', 'interviewer_id', 'interviewed_at', 'application_id', 'submitter_id'];
    const allowed = [...req, 'status', 'candidate_rating', 'notes', 'private_notes', 'public_notes', 'question_answers', 'candidate_attributes'];
    const bad = Object.keys(body || {}).filter((k) => !allowed.includes(k));
    if (bad.length) return json(422, { message: 'Unprocessable Content', errors: [`Unknown properties: ${bad.join(', ')}`] });
    const missing = req.filter((k) => body[k] == null);
    if (missing.length) return json(422, { message: 'Unprocessable Content', errors: [`Missing: ${missing.join(', ')}`] });
    const app = db.applications.find((a) => a.id === body.application_id);
    const kit = db.interview_kits.find((k) => k.id === body.interview_kit_id);
    if (!app || !kit || kit.job_id !== app.job_id) return json(422, { message: 'Unprocessable Content', errors: ['interview_kit_id must belong to the application\'s job.'] });
    if (body.candidate_rating && !['strong_no', 'no', 'yes', 'strong_yes', 'no_decision'].includes(body.candidate_rating)) return json(422, { message: 'Unprocessable Content', errors: ['candidate_rating is not valid.'] });
    const t = new Date().toISOString(), status = body.status || 'complete';
    let sc = db.scorecards.find((s) => s.application_id === app.id && s.interview_kit_id === kit.id && s.status === 'draft');
    if (!sc) { sc = { id: db._seq++, created_at: t, notes_with_tags: null, private_notes_with_tags: null, public_notes_with_tags: null }; db.scorecards.push(sc); }
    Object.assign(sc, { updated_at: t, application_id: app.id, interview_kit_id: kit.id, interviewer_id: body.interviewer_id, submitter_id: body.submitter_id,
      interviewed_at: body.interviewed_at, submitted_at: status === 'complete' ? t : null, status, candidate_rating: body.candidate_rating || 'no_decision',
      notes: body.notes ?? null, private_notes: body.private_notes ?? null, public_notes: body.public_notes ?? null });
    if (status === 'complete') {
      // what Greenhouse does next: the interview stops waiting for feedback
      const iv = db.interviews.find((i) => i.application_id === app.id && i._stage_id === kit.job_interview_stage_id && i.status === 'awaiting_feedback');
      if (iv) { iv.status = 'complete'; iv.updated_at = t; const row = db.interviewers.find((r) => r.interview_id === iv.id && r.user_id === body.interviewer_id); if (row) row.scorecard_id = sc.id; }
      app.last_activity_at = t;
      // with no other feedback still owed, the candidate goes back to the hiring manager to decide
      const stillOwed = db.interviews.some((i) => i.application_id === app.id && i.status === 'awaiting_feedback');
      if (!stillOwed && app.status === 'in_process' && !app.needs_decision) {
        app.needs_decision = true; app.updated_at = t;
        const cur = db.application_stages.find((r) => r.application_id === app.id && r.current);
        if (cur) { cur.days_in_stage = 0; cur.updated_at = t; }
      }
    }
    return json(201, strip(sc));
  }

  // ---------- router ----------
  async function handle(request, base) {
    const url = new URL(request.url);
    const path = url.pathname.slice(base.length).replace(/^\/+/, '/');
    const db = await load();

    if (path === '/token' && request.method === 'POST') {
      const m = /^Basic (.+)$/.exec(request.headers.get('Authorization') || '');
      let id = '', secret = '';
      try { [id, secret] = atob(m[1]).split(':'); } catch (e) {}
      if (id !== CLIENT_ID || secret !== CLIENT_SECRET) return json(401, { error: 'invalid_client' });
      const text = await request.text();
      let form = new URLSearchParams(text); if (!form.get('grant_type') && text.trim().startsWith('{')) try { form = new URLSearchParams(JSON.parse(text)); } catch (e) {}
      const grant = form.get('grant_type') || url.searchParams.get('grant_type');
      if (grant !== 'client_credentials') return json(400, { error: 'unsupported_grant_type' });
      const sub = Number(form.get('sub') || SERVICE_USER);
      if (!db.users.some((u) => u.id === sub)) return json(400, { error: 'invalid_request', error_description: 'sub is not a user in this organization.' });
      return json(200, { token_type: 'Bearer', access_token: issue(sub), expires_in: 3600 });
    }
    if (path === '/__mock/reset' && request.method === 'POST') { await reset(); return empty(204); }   // mock-only

    const who = verify(request.headers.get('Authorization'));
    if (!who) return json(401, { message: 'Unauthorized' });
    const actor = Number(who.sub);
    const parts = path.split('/').filter(Boolean);   // ['v3', resource, id?, action?]
    if (parts[0] !== 'v3') return json(404, { message: 'Not Found' });
    const [, resource, id, action] = parts;

    if (request.method === 'GET' && LISTS[resource] && !id) return list(db, resource, url);
    if (request.method === 'GET' && LISTS[resource] && id) {
      const row = db[resource].find((r) => r.id === Number(id));
      return row ? json(200, strip(row)) : json(404, { message: 'Not Found' });
    }
    if (request.method === 'PATCH' && resource === 'interviews' && id) {
      let body = {}; try { body = await request.json(); } catch (e) {}
      const res = patchInterview(db, Number(id), body);
      if (res.status < 300) await persist();
      return res;
    }
    if (request.method === 'POST') {
      let body = {}; try { body = await request.json(); } catch (e) {}
      let res;
      if (resource === 'applications' && action === 'move') res = move(db, Number(id), body, actor);
      else if (resource === 'applications' && action === 'reject') res = reject(db, Number(id), body);
      else if (resource === 'applications' && action === 'unreject') res = unreject(db, Number(id));
      else if (resource === 'scorecards' && !id) res = createScorecard(db, body);
      else return json(404, { message: 'Not Found' });
      if (res.status < 300) await persist();
      return res;
    }
    return json(405, { message: 'Method Not Allowed' });
  }

  return { handle, reset, CLIENT_ID, CLIENT_SECRET };
})();
