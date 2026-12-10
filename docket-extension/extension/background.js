// Docket background: stands in for Docket's server.
// In a real build this is a small server that holds the Greenhouse OAuth secret and calls
// harvest.greenhouse.io. In the MVP it runs the mock Harvest v3 API (mock/harvest-mock.js) right here,
// so Docket works on any site the hiring manager uses: Gmail, Calendar, Slack, Outlook, the ATS.
importScripts('mock/data.js', 'mock/harvest-mock.js', 'mock/harvest-client.js');

const MOCK = 'https://harvest.mock';                       // fake origin: requests never leave the extension
const mockFetch = (url, init) => self.HarvestMock.handle(new Request(url, init), '');
const config = (sub) => ({ authUrl: `${MOCK}/token`, baseUrl: `${MOCK}/v3`, clientId: self.HarvestMock.CLIENT_ID, clientSecret: self.HarvestMock.CLIENT_SECRET, sub, fetchImpl: mockFetch });
const admin = self.HarvestClient(config());
const FINAL = ['Hiring Manager Review', 'Reference Check', 'Offer'];
const RANK = { strong_yes: 4, yes: 3, no_decision: 2, no: 1, strong_no: 0 };
const RATING = { strong_yes: 'Strong yes', yes: 'Yes', no: 'No', strong_no: 'Strong no', no_decision: 'No decision' };
const DEFAULT_USER = 4001;                                 // Jordan Park, hiring manager (test mode)

async function me() { const { userId } = await chrome.storage.local.get('userId'); return Number(userId) || DEFAULT_USER; }
const cf = (o, k) => (o && o.custom_fields && o.custom_fields[k] ? o.custom_fields[k].value : null);
const pick = (notes, label) => { const m = new RegExp(label + ':\\s*(.*)', 'i').exec(notes || ''); return m ? m[1] : null; };
const chunks = (a) => { const o = []; for (let i = 0; i < a.length; i += 50) o.push(a.slice(i, i + 50)); return o; };

// ---------- what the hiring manager needs to know, from the Harvest API ----------
async function summary() {
  const userId = await me();
  const api = self.HarvestClient(config(userId));
  const by = async (path, key, ids, extra) => (await Promise.all(chunks(ids).map((c) => api.list(path, { [key]: c, ...extra })))).flat();
  const [users, jobsAll] = await Promise.all([admin.list('/users'), api.list('/jobs', { status: 'open' })]);
  const user = (id) => users.find((u) => u.id === id) || null;
  const meUser = user(userId);
  const jobs = jobsAll.filter((j) => cf(j, 'hiring_manager') === userId);
  const people = users.filter((u) => cf(u, 'demo_role')).map((u) => ({ id: u.id, name: u.name, first: u.first_name, title: u.job_title, role: cf(u, 'demo_role'), email: u.primary_email }));
  const { atsUrl, flags, snoozes } = await chrome.storage.local.get(['atsUrl', 'flags', 'snoozes']);
  const snoozed = snoozes || {};
  const base = { atsUrl: atsUrl || null, flags: flags || {}, me: meUser && { id: meUser.id, name: meUser.name, first: meUser.first_name, title: meUser.job_title, role: cf(meUser, 'demo_role'), email: meUser.primary_email },
    people, jobs: jobs.map((j) => ({ id: j.id, name: j.name })), decisions: [], chase: [], known: [], scorecards: [], calendar: [] };
  await mine(api, by, base, userId, users, jobsAll);
  base.rec = await recruiterView(api, by, userId, users, jobsAll);
  if (base.rec) base.known = base.known.concat(base.rec.known).filter((k, i, arr) => arr.findIndex((x) => x.appId === k.appId) === i);
  if (!jobs.length) return base;

  const apps = await api.list('/applications', { job_ids: jobs.map((j) => j.id), status: 'in_process' });
  if (!apps.length) return base;
  const ids = apps.map((a) => a.id);
  const [stages, cands, cur, ivs, cards] = await Promise.all([
    api.list('/job_interview_stages', { job_ids: jobs.map((j) => j.id), active: true }),
    by('/candidates', 'ids', [...new Set(apps.map((a) => a.candidate_id))]),
    by('/application_stages', 'application_ids', ids, { current: true }),
    by('/interviews', 'application_ids', ids),
    by('/scorecards', 'application_ids', ids, { status: 'complete' }),
  ]);
  const owedIvs = ivs.filter((i) => i.status === 'awaiting_feedback');
  const ivPeople = owedIvs.length ? await by('/interviewers', 'interview_ids', owedIvs.map((i) => i.id)) : [];

  const days = (a) => (cur.find((s) => s.application_id === a.id) || {}).days_in_stage || 0;
  const cand = (a) => cands.find((c) => c.id === a.candidate_id);
  const job = (a) => jobs.find((j) => j.id === a.job_id);
  const goal = (a) => cf(job(a), 'decision_goal_days') || 2;
  const stageName = (id) => (stages.find((s) => s.id === id) || {}).name;

  base.decisions = apps.filter((a) => a.needs_decision || FINAL.includes(a.stage_name)).map((a) => {
    const c = cand(a), sc = cards.filter((s) => s.application_id === a.id), mine = ivs.filter((i) => i.application_id === a.id);
    const best = [...sc].sort((x, y) => RANK[y.candidate_rating] - RANK[x.candidate_rating])[0];
    const worst = [...sc].sort((x, y) => RANK[x.candidate_rating] - RANK[y.candidate_rating])[0];
    const jobStages = stages.filter((s) => s.job_id === a.job_id).sort((x, y) => x.sort_order - y.sort_order);
    const here = jobStages.findIndex((s) => s.id === a.job_interview_stage_id);
    // the hiring manager is the one deciding, so "Hiring Manager Review" is never the next step to offer them
    const next = jobStages.slice(here + 1).find((s) => s.name !== 'Hiring Manager Review');
    const tally = Object.entries(sc.reduce((m, s) => ((m[s.candidate_rating] = (m[s.candidate_rating] || 0) + 1), m), {}))
      .sort((x, y) => RANK[y[0]] - RANK[x[0]]).map(([k, n]) => `${n} ${RATING[k]}`).join(' · ');
    return {
      appId: a.id, name: `${c.first_name} ${c.last_name}`, job: job(a).name, stage: a.stage_name, stageId: a.job_interview_stage_id,
      needsDecision: !!a.needs_decision, days: days(a), goal: goal(a), tally,
      interviews: { done: mine.filter((i) => i.status === 'complete').length, total: mine.length, pending: mine.some((i) => i.status !== 'complete' && i.status !== 'skipped') },
      plus: best && pick(best.notes, 'Strengths'), plusBy: best && (user(best.interviewer_id) || {}).first_name,
      minus: worst && pick(worst.notes, 'Concerns'), minusBy: worst && (user(worst.interviewer_id) || {}).first_name,
      next: next ? { id: next.id, name: next.name } : null,
      snoozed: (snoozed[a.id] || 0) > Date.now(), snoozedUntil: snoozed[a.id] || 0,
      cards: [...sc].sort((x, y) => new Date(y.submitted_at || 0) - new Date(x.submitted_at || 0)).map((x) => {
        const st2 = stages.find((t) => t.id === Math.floor(x.interview_kit_id / 10));
        return { by: (user(x.interviewer_id) || {}).name || 'Someone', round: st2 ? st2.name : 'Interview', rating: RATING[x.candidate_rating], positive: /yes/.test(x.candidate_rating),
          strengths: pick(x.notes, 'Strengths'), concerns: pick(x.notes, 'Concerns'), at: x.submitted_at };
      }),
    };
  }).sort((x, y) => (y.needsDecision - x.needsDecision) || (y.days - x.days));

  base.chase = owedIvs.map((i) => {
    const a = apps.find((x) => x.id === i.application_id), c = cand(a);
    const who = user((ivPeople.find((p) => p.interview_id === i.id) || {}).user_id);
    const since = days(a);   // Greenhouse's days_in_stage: the same number the ATS shows
    return { appId: a.id, candidate: `${c.first_name} ${c.last_name}`, job: job(a).name, round: stageName(Math.floor(i.job_interview_id / 10)) || 'Interview',
      interviewer: who ? { name: who.name, first: who.first_name, email: who.primary_email } : null, days: since, goal: goal(a) };
  }).sort((x, y) => y.days - x.days);

  // everyone in your pipelines, so Docket can spot them on Gmail, Calendar, Slack…
  base.known = base.known.concat(apps.map((a) => {
    const c = cand(a), owed = base.chase.find((x) => x.appId === a.id), dec = base.decisions.find((x) => x.appId === a.id);
    return { appId: a.id, name: `${c.first_name} ${c.last_name}`, job: job(a).name, stage: a.stage_name, days: days(a), goal: goal(a),
      status: dec && dec.needsDecision ? 'Waiting on you' : owed && owed.interviewer ? `Waiting on ${owed.interviewer.first}'s feedback` : `${a.stage_name}` };
  })).filter((k, i, arr) => arr.findIndex((x) => x.appId === k.appId) === i);
  // the hiring manager's calendar: every interview on their jobs
  base.calendar = base.calendar.concat(await calendarFor(api, by, ivs, apps, cands, jobs, stages, users)).filter((e, i, arr) => arr.findIndex((x) => x.id === e.id) === i);
  return base;
}

// the recruiter's side: everything stuck across their jobs, worst first
async function recruiterView(api, by, userId, users, jobsAll) {
  const jobs = jobsAll.filter((j) => cf(j, 'recruiter') === userId);
  if (!jobs.length) return null;
  const apps = await api.list('/applications', { job_ids: jobs.map((j) => j.id), status: 'in_process' });
  if (!apps.length) return { jobs: jobs.map((j) => j.name), chase: [], waiting: [], known: [] };
  const ids = apps.map((a) => a.id);
  const [cands, cur, ivs, stages] = await Promise.all([
    by('/candidates', 'ids', [...new Set(apps.map((a) => a.candidate_id))]),
    by('/application_stages', 'application_ids', ids, { current: true }),
    by('/interviews', 'application_ids', ids),
    api.list('/job_interview_stages', { job_ids: jobs.map((j) => j.id) }),
  ]);
  const owed = ivs.filter((i) => i.status === 'awaiting_feedback');
  const panel = owed.length ? await by('/interviewers', 'interview_ids', owed.map((i) => i.id)) : [];
  const u = (id) => users.find((x) => x.id === id) || {};
  const job = (a) => jobs.find((j) => j.id === a.job_id);
  const name = (a) => { const c = cands.find((x) => x.id === a.candidate_id); return `${c.first_name} ${c.last_name}`; };
  const days = (a) => (cur.find((x) => x.application_id === a.id) || {}).days_in_stage || 0;
  const goal = (a) => cf(job(a), 'decision_goal_days') || 2;
  const chase = owed.map((i) => {
    const a = apps.find((x) => x.id === i.application_id), who = u((panel.find((p) => p.interview_id === i.id) || {}).user_id);
    const st = stages.find((x) => x.id === Math.floor(i.job_interview_id / 10));
    return { appId: a.id, candidate: name(a), job: job(a).name, round: st ? st.name : 'Interview', days: days(a), goal: goal(a),
      interviewer: who.name ? { name: who.name, first: who.first_name, email: who.primary_email } : null };
  });
  const waiting = apps.filter((a) => a.needs_decision).map((a) => {
    const hm = u(cf(job(a), 'hiring_manager'));
    return { appId: a.id, candidate: name(a), job: job(a).name, stage: a.stage_name, days: days(a), goal: goal(a), hm: { name: hm.name, first: hm.first_name, email: hm.primary_email } };
  });
  const late = (x) => x.days - x.goal;
  return { jobs: jobs.map((j) => j.name), chase: chase.sort((a, b) => late(b) - late(a)), waiting: waiting.sort((a, b) => late(b) - late(a)),
    known: apps.map((a) => ({ appId: a.id, name: name(a), job: job(a).name, stage: a.stage_name, days: days(a), goal: goal(a), status: a.needs_decision ? `Waiting on ${u(cf(job(a), 'hiring_manager')).first_name}` : a.stage_name })) };
}

// "rate before you read": the other scorecards on a candidate, shown only after you've submitted yours
async function othersFor(appId) {
  const userId = await me();
  const api = self.HarvestClient(config(userId));
  const mineIn = await api.list('/scorecards', { application_ids: [appId], interviewer_ids: [userId], status: 'complete' });
  if (!mineIn.length) return { locked: true, cards: [] };
  const [all, users, stages] = await Promise.all([api.list('/scorecards', { application_ids: [appId], status: 'complete' }), admin.list('/users'), api.list('/job_interview_stages')]);
  const label = { strong_yes: 'Strong yes', yes: 'Yes', no: 'No', strong_no: 'Strong no', no_decision: 'No decision' };
  return { locked: false, cards: all.filter((x) => x.interviewer_id !== userId).map((x) => {
    const st = stages.find((s) => s.id === Math.floor(x.interview_kit_id / 10));
    return { by: (users.find((u) => u.id === x.interviewer_id) || {}).name, round: st ? st.name : 'Interview', rating: label[x.candidate_rating], positive: /yes/.test(x.candidate_rating),
      strengths: pick(x.notes, 'Strengths'), concerns: pick(x.notes, 'Concerns') }; }) };
}

// what this person owes as an interviewer, and the interviews on their own calendar
async function mine(api, by, base, userId, users, jobsAll) {
  const rows = await api.list('/interviewers', { user_ids: [userId] });
  if (!rows.length) return;
  const ivs = await by('/interviews', 'ids', rows.map((r) => r.interview_id));
  const apps = await by('/applications', 'ids', [...new Set(ivs.map((i) => i.application_id))]);
  const [cands, cur, stages] = await Promise.all([
    by('/candidates', 'ids', [...new Set(apps.map((a) => a.candidate_id))]),
    by('/application_stages', 'application_ids', apps.map((a) => a.id), { current: true }),
    api.list('/job_interview_stages', { job_ids: [...new Set(apps.map((a) => a.job_id))] }),
  ]);
  const jobOf = (a) => jobsAll.find((j) => j.id === a.job_id) || { name: 'Job' };
  const candOf = (a) => cands.find((c) => c.id === a.candidate_id);
  const days = (a) => (cur.find((x) => x.application_id === a.id) || {}).days_in_stage || 0;
  base.scorecards = ivs.filter((i) => i.status === 'awaiting_feedback').map((i) => {
    const a = apps.find((x) => x.id === i.application_id), c = candOf(a), st = stages.find((x) => x.id === Math.floor(i.job_interview_id / 10));
    const u = (id) => users.find((x) => x.id === id);
    const hm = u(cf(jobOf(a), 'hiring_manager')), rec = u(cf(jobOf(a), 'recruiter'));
    return { appId: a.id, interviewId: i.id, candidate: `${c.first_name} ${c.last_name}`, job: jobOf(a).name, round: st ? st.name : 'Interview',
      kitId: st ? st.id * 10 + 1 : null, interviewedAt: i.starts_at, days: days(a), goal: cf(jobOf(a), 'decision_goal_days') || 2,
      goesTo: [hm && { name: hm.name, role: 'hiring manager' }, rec && { name: rec.name, role: 'recruiter' }].filter(Boolean) };
  });
  base.known = apps.filter((a) => a.status === 'in_process').map((a) => {
    const c = candOf(a), owe = base.scorecards.find((x) => x.appId === a.id);
    return { appId: a.id, name: `${c.first_name} ${c.last_name}`, job: jobOf(a).name, stage: a.stage_name, days: days(a), goal: 2,
      status: owe ? 'Your scorecard is due' : a.stage_name };
  });
  base.calendar = await calendarFor(api, by, ivs, apps, cands, jobsAll, stages, users);
}

async function calendarFor(api, by, ivs, apps, cands, jobs, stages, users) {
  if (!ivs.length) return [];
  const viewer = await me();
  const people = await by('/interviewers', 'interview_ids', ivs.map((i) => i.id));
  const cards = await by('/scorecards', 'application_ids', [...new Set(ivs.map((i) => i.application_id))], { status: 'complete' });
  // you still owe a scorecard on these candidates, so you don't get to read anyone else's yet
  const owes = new Set(ivs.filter((i) => i.status === 'awaiting_feedback' && people.some((p) => p.interview_id === i.id && p.user_id === viewer)).map((i) => i.application_id));
  return ivs.filter((i) => i.starts_at).map((i) => {
    const a = apps.find((x) => x.id === i.application_id); if (!a) return null;
    const c = cands.find((x) => x.id === a.candidate_id), st = stages.find((x) => x.id === Math.floor(i.job_interview_id / 10));
    const u = (id) => users.find((x) => x.id === id) || {};
    const panel = people.filter((p) => p.interview_id === i.id).map((p) => u(p.user_id)).filter((x) => x.name);
    const job = jobs.find((j) => j.id === a.job_id) || {};
    const hm = u(cf(job, 'hiring_manager')), rec = u(cf(job, 'recruiter'));
    return { id: `iv-${i.id}`, interviewId: i.id, appId: a.id, round: st ? st.name : 'Interview', title: `${st ? st.name : 'Interview'} · ${c.first_name} ${c.last_name}`, candidate: `${c.first_name} ${c.last_name}`,
      job: job.name || '', start: i.starts_at, end: i.ends_at, status: i.status, people: panel.map((x) => x.name), location: i.location, video: i.video_conferencing_url,
      scorecard: (() => {
        const x = cards.find((c) => c.application_id === a.id && Math.floor(c.interview_kit_id / 10) === Math.floor(i.job_interview_id / 10));
        if (!x) return null;
        if (owes.has(a.id) && x.interviewer_id !== viewer) return { hidden: true };
        return { by: u(x.interviewer_id).name, rating: RATING[x.candidate_rating], positive: /yes/.test(x.candidate_rating), strengths: pick(x.notes, 'Strengths'), concerns: pick(x.notes, 'Concerns') };
      })(),
      // everyone who belongs in the call room: the panel, plus the hiring manager and recruiter if they want to look in
      room: [...panel.map((x) => ({ name: x.name, email: x.primary_email, role: 'interviewer' })),
        ...(hm.name && !panel.some((x) => x.id === hm.id) ? [{ name: hm.name, email: hm.primary_email, role: 'hiring manager' }] : []),
        ...(rec.name && !panel.some((x) => x.id === rec.id) ? [{ name: rec.name, email: rec.primary_email, role: 'recruiter' }] : [])] };
  }).filter(Boolean);
}

// ---------- badge ----------
async function refreshBadge(s) {
  try {
    s = s || await summary();
    const owed = s.decisions.filter((d) => d.needsDecision && !d.snoozed);
    const n = owed.length + s.scorecards.length + (s.rec ? s.rec.chase.length + s.rec.waiting.filter((w) => w.days >= w.goal).length : 0);
    await chrome.action.setBadgeText({ text: n ? String(n) : '' });
    await chrome.action.setBadgeBackgroundColor({ color: owed.some((d) => d.days > d.goal) || s.scorecards.some((c) => c.days > c.goal) ? '#B0402F' : '#26251F' });
  } catch (e) {}
}
async function broadcast(event) {
  refreshBadge();
  const tabs = await chrome.tabs.query({});
  tabs.forEach((t) => t.id && chrome.tabs.sendMessage(t.id, { type: 'docket:changed', event }).catch(() => {}));
}
// describe a change in plain words, and who should hear about it (hiring manager, recruiter, people on the interview)
async function describe(kind, appId, extra = {}, actorId) {
  try {
    const actor = (await admin.list('/users', { ids: [actorId || await me()] }))[0];
    const app = await admin.get(`/applications/${appId}`);
    const [cand] = await admin.list('/candidates', { ids: [app.candidate_id] });
    const [job] = await admin.list('/jobs', { ids: [app.job_id] });
    const users = await admin.list('/users');
    const email = (id) => (users.find((u) => u.id === id) || {}).primary_email;
    const name = `${cand.first_name} ${cand.last_name}`, who = actor ? actor.first_name : 'Someone';
    const notify = [email(cf(job, 'hiring_manager')), email(cf(job, 'recruiter')), ...(extra.people || [])].filter(Boolean);
    const text = {
      move: `${who} moved ${name} to ${extra.stage} (${job.name}).${extra.owner ? ` ${extra.owner.first_name}'s scorecard is due.` : ''}`,
      undo_move: `${who} undid a move: ${name} is back in ${extra.stage}.`,
      reject: `${who} marked ${name} as not moving forward (${job.name}).`,
      unreject: `${who} undid the rejection: ${name} is back in ${app.stage_name}.`,
      scorecard: `${who} submitted a ${extra.round} scorecard for ${name}.${extra.ready ? ` ${name.split(' ')[0]} is ready for ${(users.find((u) => u.id === cf(job, 'hiring_manager')) || {}).first_name || 'the hiring manager'}'s decision.` : ''}`,
      reschedule: `${who} rescheduled ${extra.round} · ${name} to ${extra.when}.`,
    }[kind];
    // a hand-off to one person also lands in their inbox, so it shows up wherever they look
    const hm = users.find((u) => u.id === cf(job, 'hiring_manager'));
    const mail = kind === 'move' && extra.owner ? { to: [extra.owner.primary_email], subject: `Scorecard due: ${name} (${extra.stage})`,
        body: `Hi ${extra.owner.first_name},\n\n${who} moved ${name} to ${extra.stage} for ${job.name}. Your scorecard is due.\n\nOpen Docket to fill it in. It goes to ${hm ? hm.first_name : 'the hiring manager'} as soon as you submit.\n\nDocket` }
      : kind === 'scorecard' && extra.ready && hm ? { to: [hm.primary_email], subject: `Ready for your decision: ${name}`,
        body: `Hi ${hm.first_name},\n\n${who} submitted the ${extra.round} scorecard for ${name} (${extra.rating}). No other feedback is owed, so ${name.split(' ')[0]} is waiting on your decision.\n\nOpen Docket to move them forward or not.\n\nDocket` }
      : null;
    return { kind, text, mail, actor: actor && actor.primary_email, notify: [...new Set(notify)].filter((e) => !actor || e !== actor.primary_email),
      log: kind === 'reschedule' ? 'calendar' : 'hiring', appId, candidate: name, at: Date.now(), details: extra.details || null };
  } catch (e) { return null; }
}

// ---------- messages from content scripts ----------
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    try {
      if (msg.type === 'docket:summary') { const s = await summary(); refreshBadge(s); return reply({ ok: true, data: s }); }
      if (msg.type === 'docket:set-flag') {
        const { flags } = await chrome.storage.local.get('flags');
        await chrome.storage.local.set({ flags: { ...(flags || {}), [msg.key]: msg.value } }); return reply({ ok: true });
      }
      if (msg.type === 'docket:snooze') {   // until: a timestamp, or 0 to show it again now (personal, so not logged)
        const { snoozes } = await chrome.storage.local.get('snoozes');
        const next = { ...(snoozes || {}) }; if (msg.until) next[msg.appId] = msg.until; else delete next[msg.appId];
        await chrome.storage.local.set({ snoozes: next }); broadcast(); return reply({ ok: true });
      }
      if (msg.type === 'docket:scorecard') {
        const userId = await me();
        const api = self.HarvestClient(config(userId));
        await api.post('/scorecards', { interview_kit_id: msg.kitId, interviewer_id: userId, submitter_id: userId, interviewed_at: msg.interviewedAt,
          application_id: msg.appId, status: 'complete', candidate_rating: msg.rating, notes: `Strengths: ${msg.strengths}\nConcerns: ${msg.concerns}` });
        const label = { strong_yes: 'Strong yes', yes: 'Yes', no: 'No', strong_no: 'Strong no' }[msg.rating];
        const ready = !!(await admin.get(`/applications/${msg.appId}`)).needs_decision;
        broadcast(await describe('scorecard', msg.appId, { round: msg.round, rating: label, ready, details: { rating: label, positive: /yes/.test(msg.rating), strengths: msg.strengths, concerns: msg.concerns } })); return reply({ ok: true });
      }
      if (msg.type === 'docket:reschedule') {
        const api = self.HarvestClient(config(await me()));
        await api.patch(`/interviews/${msg.interviewId}`, { starts_at: msg.start, ends_at: msg.end });
        const people = (await api.list('/interviewers', { interview_ids: [msg.interviewId] })).map((p) => p.user_id);
        const users = await admin.list('/users');
        broadcast(await describe('reschedule', msg.appId, { round: msg.round, when: msg.when, people: people.map((id) => (users.find((u) => u.id === id) || {}).primary_email) })); return reply({ ok: true });
      }
      if (msg.type === 'docket:others') return reply({ ok: true, data: await othersFor(msg.appId) });
      if (msg.type === 'docket:unreject') {
        const uid = msg.as || await me(), api = self.HarvestClient(config(uid));
        await api.post(`/applications/${msg.appId}/unreject`, {});
        broadcast(await describe('unreject', msg.appId, {}, uid)); return reply({ ok: true });
      }
      if (msg.type === 'docket:ats-seen') { await chrome.storage.local.set({ atsUrl: msg.url }); return reply({ ok: true }); }
      if (msg.type === 'docket:set-user') { await chrome.storage.local.set({ userId: Number(msg.userId) }); broadcast(); return reply({ ok: true }); }
      if (msg.type === 'docket:move') {
        const uid = msg.as || await me(), api = self.HarvestClient(config(uid));
        await api.post(`/applications/${msg.appId}/move`, { from_stage_id: msg.from, to_stage_id: msg.to });
        const app = await api.get(`/applications/${msg.appId}`);
        // who owns the round they just moved into (their scorecard is now due)
        let owner = null;
        if (!msg.undo) {
          const due = (await admin.list('/interviews', { application_ids: [msg.appId] })).filter((i) => i.status === 'awaiting_feedback' && Math.floor(i.job_interview_id / 10) === app.job_interview_stage_id);
          const rows = due.length ? await admin.list('/interviewers', { interview_ids: due.map((i) => i.id) }) : [];
          if (rows[0]) owner = (await admin.list('/users', { ids: [rows[0].user_id] }))[0] || null;
        }
        broadcast(await describe(msg.undo ? 'undo_move' : 'move', msg.appId, { stage: app.stage_name, owner, people: owner ? [owner.primary_email] : [] }, uid)); return reply({ ok: true });
      }
      if (msg.type === 'docket:reject') {
        const uid = msg.as || await me(), api = self.HarvestClient(config(uid));
        const [reason] = await api.list('/rejection_reasons');
        await api.post(`/applications/${msg.appId}/reject`, { rejection_reason_id: reason.id });
        broadcast(await describe('reject', msg.appId, {}, uid)); return reply({ ok: true });
      }
      // the demo ATS page, when the extension is installed, sends its raw API calls here so both share one dataset
      if (msg.type === 'docket:raw') {
        const res = await self.HarvestMock.handle(new Request(MOCK + msg.path, { method: msg.method, headers: msg.headers, body: msg.body || undefined }), '');
        const headers = {}; res.headers.forEach((v, k) => { headers[k] = k.toLowerCase() === 'link' ? v.replace(MOCK, msg.base) : v; });
        const body = await res.text();
        if (msg.method !== 'GET' && res.status < 300 && !msg.path.startsWith('/token')) broadcast();
        return reply({ ok: true, status: res.status, headers, body });
      }
      reply({ ok: false, error: 'Unknown request' });
    } catch (e) { reply({ ok: false, error: e.message }); }
  })();
  return true;   // async reply
});

// toolbar button: open the Docket window on the current tab
chrome.action.onClicked.addListener((tab) => { if (tab.id) chrome.tabs.sendMessage(tab.id, { type: 'docket:toggle' }).catch(() => {}); });
chrome.runtime.onInstalled.addListener(() => refreshBadge());
chrome.runtime.onStartup.addListener(() => refreshBadge());
