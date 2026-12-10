/* Test data for the demo ATS. Everything here is made up: Halden Group is not a real company and these
   are not real people. Days are stored as "days ago" so the demo always looks current.
   Reset in the app (header → Reset demo data) to go back to exactly this.
   The mock Greenhouse API (harvest-mock.js) turns this into Harvest v3 objects. */
self.SEED = {
  company: 'Halden Group',
  goalDays: 2,

  employees: [
    { id: 'jordan', name: 'Jordan Park',   title: 'Design Director',            role: 'hiring-manager', note: 'Hiring manager for Senior Product Designer. Owes 2 decisions.' },
    { id: 'dana',   name: 'Dana Kim',      title: 'Engineering Manager',        role: 'hiring-manager', note: 'Hiring manager for Staff Frontend Engineer. One decision is late.' },
    { id: 'omar',   name: 'Omar Haddad',   title: 'Head of Product',            role: 'hiring-manager', note: 'Hiring manager for Product Manager, Admin. Owes his own scorecard for Elena.' },
    { id: 'sam',    name: 'Sam Ortiz',     title: 'Senior Recruiter',           role: 'recruiter',      note: 'Recruits for design and product. Two scorecards are overdue on his jobs.' },
    { id: 'tess',   name: 'Tess Moreau',   title: 'Technical Recruiter',        role: 'recruiter',      note: 'Recruits for engineering.' },
    { id: 'rae',    name: 'Rae Lindqvist', title: 'Staff Product Designer',     role: 'interviewer',    note: 'Interviewer. Two scorecards due, one of them 3 days late.' },
    { id: 'marcus', name: 'Marcus Webb',   title: 'Senior Software Engineer',   role: 'interviewer',    note: 'Interviewer on design and engineering panels.' },
    { id: 'ken',    name: 'Ken Ito',       title: 'Principal Engineer',         role: 'interviewer',    note: 'Interviewer. One scorecard due today.' },
  ],

  jobs: [
    { id: 'REQ-2291', title: 'Senior Product Designer', team: 'Design', hiringManager: 'jordan', recruiter: 'sam',
      criteria: ['Design craft', 'Communication', 'Collaboration', 'Role experience'] },
    { id: 'REQ-2304', title: 'Staff Frontend Engineer', team: 'Engineering', hiringManager: 'dana', recruiter: 'tess',
      criteria: ['Technical depth', 'System design', 'Collaboration', 'Role experience'] },
    { id: 'REQ-2310', title: 'Product Manager, Admin', team: 'Product', hiringManager: 'omar', recruiter: 'sam',
      criteria: ['Product sense', 'Execution', 'Communication', 'Role experience'] },
  ],

  /* stage order for the pipeline */
  stages: ['Applied', 'Recruiter screen', 'Scheduling', 'Interviewing', 'Ready for review', 'Passed panel', 'Offer extended', 'Hired', 'Not moving forward'],
  finalStages: ['Ready for review', 'Passed panel', 'Offer extended'],

  /* waitingOn: an employee id, or a plain label like "references" or "candidate".
     interviews[].status: done (scorecard in) · due (interview happened, scorecard missing) · scheduled */
  candidates: [
    /* ---------- REQ-2291 Senior Product Designer ---------- */
    { id: 'CAND-0412', job: 'REQ-2291', name: 'Priya Nair', background: '10 yrs · ex-Linear', location: 'Brooklyn, NY',
      stage: 'Ready for review', waitingOn: 'jordan', waitingDays: 2, appliedDays: 24,
      quote: "I'd like to do admin work somewhere it's treated as the product, not an afterthought.",
      interviews: [
        { round: 'Recruiter screen', by: 'sam', status: 'done', daysAgo: 18, scores: [4, 5, 5, 5], vote: 'Yes',
          plus: 'Has shipped two B2B admin products from zero.', minus: 'Wants a principal title. This req is senior.' },
        { round: 'Portfolio review', by: 'jordan', status: 'done', daysAgo: 12, scores: [4, 5, 5, 5], vote: 'Strong yes',
          plus: 'Her audit-log case study is basically our problem.', minus: 'Visual craft is solid but not a standout.' },
        { round: 'Design exercise', by: 'rae', status: 'done', daysAgo: 6, scores: [4, 5, 5, 5], vote: 'Yes',
          plus: 'Drove the session. Wrote the constraints on the board before sketching.', minus: "Went straight to a table. Didn't explore alternatives first." },
        { round: 'Team panel', by: 'marcus', status: 'done', daysAgo: 3, scores: [4, 5, 5, 5], vote: 'Yes',
          plus: 'Engineers wanted to keep talking to her.', minus: 'Might get frustrated by our release pace.' } ] },

    { id: 'CAND-0398', job: 'REQ-2291', name: 'Maya Chen', background: '8 yrs · ex-Figma', location: 'Oakland, CA',
      stage: 'Ready for review', waitingOn: 'jordan', waitingDays: 1, appliedDays: 21, nextStage: 'Team panel',
      quote: 'The part I liked most was the unglamorous part: permissions, history, who changed what.',
      interviews: [
        { round: 'Recruiter screen', by: 'sam', status: 'done', daysAgo: 15, scores: [5, 5, 4, 4], vote: 'Yes',
          plus: 'Clear on why she is leaving: wants to own a product area end to end.', minus: 'Comp expectations sit at the top of the band.' },
        { round: 'Portfolio review', by: 'jordan', status: 'done', daysAgo: 9, scores: [5, 4, 5, 4], vote: 'Strong yes',
          plus: 'Showed the three directions she killed and why.', minus: 'Less B2B admin experience than we want.' },
        { round: 'Design exercise', by: 'rae', status: 'done', daysAgo: 1, scores: [5, 5, 4.5, 4], vote: 'Yes',
          plus: 'Asked about the permissions model before drawing anything.', minus: 'Ran out of time before edge cases.' },
        { round: 'Team panel', by: 'marcus', status: 'scheduled', inDays: 2 } ] },

    { id: 'CAND-0405', job: 'REQ-2291', name: 'Leo Brandt', background: '6 yrs · ex-Stripe', location: 'Chicago, IL',
      stage: 'Passed panel', waitingOn: 'references', waitingDays: 1, appliedDays: 30,
      quote: 'I like products where getting it wrong has a cost.',
      interviews: [
        { round: 'Recruiter screen', by: 'sam', status: 'done', daysAgo: 22, scores: [5, 4, 3, 5], vote: 'Yes',
          plus: 'Payments and compliance background maps well to permissions work.', minus: 'Answers ran long. Needed redirecting twice.' },
        { round: 'Portfolio review', by: 'jordan', status: 'done', daysAgo: 16, scores: [5, 4, 3, 5], vote: 'Yes',
          plus: 'Dense, careful work. Every screen had a reason.', minus: 'Struggled to say what he would do differently.' },
        { round: 'Design exercise', by: 'rae', status: 'done', daysAgo: 10, scores: [5, 4, 3, 5], vote: 'Strong yes',
          plus: 'Best handling of edge cases this round, by a lot.', minus: 'Worked mostly alone. Checked in with us late.' },
        { round: 'Team panel', by: 'marcus', status: 'done', daysAgo: 5, scores: [5, 4, 4.2, 5], vote: 'Yes',
          plus: 'Very strong with engineers on feasibility.', minus: 'PM on the panel felt he brushed off a product question.' } ,
        { round: 'Reference check', by: 'sam', status: 'due', daysAgo: 1 } ] },

    { id: 'CAND-0420', job: 'REQ-2291', name: 'Hannah Okafor', background: '7 yrs · ex-Atlassian', location: 'Austin, TX',
      stage: 'Interviewing', waitingOn: 'rae', waitingDays: 3, appliedDays: 19,
      interviews: [
        { round: 'Recruiter screen', by: 'sam', status: 'done', daysAgo: 14, scores: [4, 5, 5, 4], vote: 'Yes',
          plus: 'Calm, specific answers about past trade-offs.', minus: 'Has not worked on admin tools before.' },
        { round: 'Portfolio review', by: 'jordan', status: 'done', daysAgo: 8, scores: [5, 4, 5, 4], vote: 'Yes',
          plus: 'Great research-to-design story in the onboarding project.', minus: 'Visual polish uneven across projects.' },
        { round: 'Design exercise', by: 'rae', status: 'due', daysAgo: 3 },
        { round: 'Team panel', by: 'marcus', status: 'scheduled', inDays: 4 } ] },

    { id: 'CAND-0431', job: 'REQ-2291', name: 'Tomás Alvarez', background: '5 yrs · ex-Duolingo', location: 'Remote (Mexico City)',
      stage: 'Interviewing', waitingOn: 'rae', waitingDays: 1, appliedDays: 12,
      interviews: [
        { round: 'Recruiter screen', by: 'sam', status: 'done', daysAgo: 7, scores: [4, 4, 4, 4], vote: 'Yes',
          plus: 'Strong motion and interaction work.', minus: 'Mostly consumer apps so far.' },
        { round: 'Design exercise', by: 'rae', status: 'due', daysAgo: 1 } ] },

    { id: 'CAND-0437', job: 'REQ-2291', name: 'Devon Ruiz', background: '5 yrs · ex-Notion', location: 'Seattle, WA',
      stage: 'Scheduling', waitingOn: 'sam', waitingDays: 1, appliedDays: 6, interviews: [] },

    { id: 'CAND-0388', job: 'REQ-2291', name: 'Aisha Rahman', background: '9 yrs · ex-Shopify', location: 'Toronto, ON',
      stage: 'Offer extended', waitingOn: 'candidate', waitingDays: 2, appliedDays: 40, interviews: [] },

    { id: 'CAND-0441', job: 'REQ-2291', name: 'Ben Whitaker', background: '3 yrs · agency', location: 'Denver, CO',
      stage: 'Not moving forward', waitingOn: '', waitingDays: 0, appliedDays: 20, interviews: [] },

    { id: 'CAND-0450', job: 'REQ-2291', name: 'Grace Kim', background: '4 yrs · ex-Asana', location: 'San Francisco, CA',
      stage: 'Applied', waitingOn: 'sam', waitingDays: 1, appliedDays: 1, interviews: [] },

    /* ---------- REQ-2304 Staff Frontend Engineer ---------- */
    { id: 'CAND-0502', job: 'REQ-2304', name: 'Noah Fischer', background: '11 yrs · ex-Vercel', location: 'Berlin (remote)',
      stage: 'Ready for review', waitingOn: 'dana', waitingDays: 4, appliedDays: 26,
      interviews: [
        { round: 'Recruiter screen', by: 'tess', status: 'done', daysAgo: 20, scores: [5, 4, 4, 5], vote: 'Yes',
          plus: 'Led a framework migration across 40 engineers.', minus: 'Needs visa support decision early.' },
        { round: 'Coding', by: 'ken', status: 'done', daysAgo: 12, scores: [5, 5, 4, 5], vote: 'Strong yes',
          plus: 'Cleanest solution this quarter. Talked through trade-offs unprompted.', minus: 'A little quick to dismiss the simpler approach.' },
        { round: 'System design', by: 'marcus', status: 'done', daysAgo: 6, scores: [5, 4.5, 4, 5], vote: 'Yes',
          plus: 'Strong on rendering performance and caching.', minus: 'Less depth on accessibility testing.' } ] },

    { id: 'CAND-0507', job: 'REQ-2304', name: 'Sofia Marquez', background: '9 yrs · ex-Airbnb', location: 'Los Angeles, CA',
      stage: 'Ready for review', waitingOn: 'dana', waitingDays: 1, appliedDays: 18,
      interviews: [
        { round: 'Recruiter screen', by: 'tess', status: 'done', daysAgo: 14, scores: [4, 4, 5, 4], vote: 'Yes',
          plus: 'Built the design-system bridge between design and code.', minus: 'Wants a hybrid schedule.' },
        { round: 'Coding', by: 'ken', status: 'done', daysAgo: 8, scores: [4, 4, 5, 4], vote: 'Yes',
          plus: 'Excellent test coverage habits.', minus: 'Slower on the second problem.' },
        { round: 'System design', by: 'marcus', status: 'done', daysAgo: 2, scores: [4, 4.5, 5, 4], vote: 'Strong yes',
          plus: 'Best collaboration signal of the loop.', minus: 'Less experience with very large codebases.' } ] },

    { id: 'CAND-0511', job: 'REQ-2304', name: 'Arjun Mehta', background: '7 yrs · ex-Datadog', location: 'New York, NY',
      stage: 'Interviewing', waitingOn: 'ken', waitingDays: 0, appliedDays: 10,
      interviews: [
        { round: 'Recruiter screen', by: 'tess', status: 'done', daysAgo: 6, scores: [4, 4, 4, 4], vote: 'Yes',
          plus: 'Deep observability background.', minus: 'Has not led a team yet.' },
        { round: 'Coding', by: 'ken', status: 'due', daysAgo: 0 } ] },

    { id: 'CAND-0515', job: 'REQ-2304', name: 'Lena Vogel', background: '6 yrs · ex-Spotify', location: 'Stockholm (remote)',
      stage: 'Recruiter screen', waitingOn: 'tess', waitingDays: 2, appliedDays: 4, interviews: [] },

    /* ---------- REQ-2310 Product Manager, Admin ---------- */
    { id: 'CAND-0603', job: 'REQ-2310', name: 'Elena Rossi', background: '8 yrs · ex-Okta', location: 'Boston, MA',
      stage: 'Interviewing', waitingOn: 'candidate', waitingDays: 2, appliedDays: 9,
      interviews: [
        { round: 'Recruiter screen', by: 'sam', status: 'done', daysAgo: 5, scores: [5, 4, 5, 5], vote: 'Strong yes',
          plus: 'Owned admin console for 3 years at an identity company.', minus: 'Notice period is 6 weeks.' },
        { round: 'Product sense', by: 'omar', status: 'due', daysAgo: 2 } ] },

    { id: 'CAND-0608', job: 'REQ-2310', name: 'Marcus Lee', background: '5 yrs · ex-Gusto', location: 'Remote (Portland)',
      stage: 'Scheduling', waitingOn: 'sam', waitingDays: 0, appliedDays: 5, interviews: [] },

    { id: 'CAND-0611', job: 'REQ-2310', name: 'Ines Duarte', background: '4 yrs · ex-Rippling', location: 'Miami, FL',
      stage: 'Applied', waitingOn: 'sam', waitingDays: 2, appliedDays: 2, interviews: [] },
  ],
};
