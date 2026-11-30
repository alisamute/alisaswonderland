# Docket for Greenhouse (MVP)

A Chrome extension that puts Docket in the **corner of the sites a hiring manager already uses**:
- Gmail
- Google Calendar
- Slack
- Outlook
- the ATS

A small "d." launcher shows how many decisions are waiting on you. Click it and a Docket window pops open.

The data comes from a mock of **Greenhouse's Harvest API v3**, with real request and response shapes and test data
for a made-up company, Halden Group. No Greenhouse account is needed.

> Unlisted: nothing on the site links here, and the demo page has `noindex`. It's public to anyone with the URL
> once pushed.

## What it does on each site

- **Counts what's waiting.** The launcher badge counts decisions waiting on you, and turns red when one is past the team's goal.
- **Spots candidates on the page.** "On this page" lists the candidates mentioned in the email, invite or Slack channel you're looking at. The launcher gets a soft ring when there are any. This is a local text match against names Docket already knows. Nothing from the page is stored or sent.
- **Decisions save to Greenhouse:** `POST /v3/applications/{id}/move` and `/reject`. Reject asks for confirmation first.
- **"Remind Rae in Gmail"** opens a prefilled Gmail draft. You read it and press Send yourself.
- **"Block 15 min to decide"** opens a prefilled Google Calendar event. You save it yourself.
- **"Copy message"** copies the reminder for Slack or anywhere else.

Docket never sends, saves or posts anything on another site by itself.

## How it fits together

| Piece | Role |
|---|---|
| `extension/background.js` | Stands in for **Docket's server**. It runs the mock Greenhouse API (`extension/mock/`), works out what's waiting on whom, and sets the badge. A real build would be a small server holding the Greenhouse OAuth secret. |
| `extension/content.js` | The corner launcher and pop-up window on each site. It talks only to the background. |
| `demo-ats/` | A stand-in ATS you can sign in to as a test employee. With the extension installed, it sends its API calls through Docket, so moves made in either place show up in both. Without the extension, its own service worker answers (`sw.js`), which keeps the public link working. |
| `demo-ats/data.js` | Test data: 8 employees, 3 jobs, 16 candidates, interviews and scorecards. |

`extension/mock/` holds copies of `demo-ats/data.js`, `harvest-mock.js` and `harvest-client.js`, because Chrome
loads an extension folder on its own. After editing those files, copy them across again.

## Try it

1. Serve the repo: `python -m http.server 8000` (Windows) or `python3 -m http.server 8000` (Mac), from the repo folder.
2. Load the extension: go to `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose `docket-extension/extension`. Pin it from the puzzle-piece menu.
3. Open Gmail, Google Calendar or Slack. The launcher shows up bottom right, above Gmail's compose windows.
4. To see "On this page", open any email or invite that mentions a test candidate, such as "Hannah Okafor" or "Priya Nair".
5. Switch who you are at the bottom of the Docket window. It's test mode, so there are no passwords.
   - **Jordan Park** owes 2 decisions.
   - **Dana Kim** has a late one.
   - Interviewers have no decisions.
6. The demo ATS is at http://localhost:8000/docket-extension/demo-ats/. Sign in as the same person to see both sides.

## The mock Greenhouse API

The mock matches the official v3 reference at harvestdocs.greenhouse.io (read November 2026).

**Auth.** `POST /token` uses the client-credentials grant with HTTP Basic auth, and takes an optional `sub` to act
as a user. It returns `{ token_type: "Bearer", access_token, expires_in: 3600 }`. Every call after that carries a
Bearer token. Without a valid one you get a 401.

**Lists.** `GET /v3/users`, `/v3/jobs`, `/v3/candidates`, `/v3/applications`, `/v3/job_interview_stages`,
`/v3/application_stages`, `/v3/interviews`, `/v3/scorecards`, `/v3/rejection_reasons` and `/v3/interviewers`.
They behave like Greenhouse's:
- They return top-level JSON arrays, ordered by `id` descending.
- They take `per_page` (1–500) and id filters of at most 50 values.
- Pages come through `Link: <…>; rel="next"`.
- Sending `cursor` together with any other parameter gets a **422**.
- Every response carries `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset` headers, on a fixed 30-second window.

**Writes.**
- `POST /v3/applications/{id}/move` with `{ from_stage_id, to_stage_id }` returns **204**. A `from_stage_id` that doesn't match the current stage gets a 422.
- `POST /v3/applications/{id}/reject` with `{ rejection_reason_id }` returns **204**.
- `POST /v3/scorecards` returns **201**.
- `PATCH /v3/interviews/{id}` with `{ starts_at, ends_at }` returns **200** and reschedules the interview. Dragging an interview on the try-it calendar uses it. The docs list this endpoint, but the request format is inferred. When a scorecard comes in, the interview flips from `awaiting_feedback` to `complete`, as it does in Greenhouse.

**Inferred** because the docs didn't spell them out, so check before a real build:
- the shapes of `/v3/interviewers` and `/v3/rejection_reasons`, and the request formats for `PATCH /v3/interviews/{id}` and `POST /v3/applications/{id}/unreject`;
- how the hiring manager is attached to a job (carried here as user-type `custom_fields` on the job);
- the rate limit of 75, which comes from the docs' example (the real number isn't published).

## Design findings from building on the real API

- **Scorecards have one overall `candidate_rating`** (`strong_yes` / `yes` / `no` / `strong_no` / `no_decision`) plus notes.
  The per-criterion numbers in the case study's "19.0 / 20" score aren't in the list response. So Docket shows
  votes and quotes, not a made-up total.
- **`needs_decision` and `days_in_stage` exist**, so "waiting on you, for how long" comes straight from
  Greenhouse. Nothing has to be guessed.
- **The OAuth secret can't live in an extension.** In a real build, Docket's server holds it and calls
  `harvest.greenhouse.io`, and the extension talks only to Docket's server. In this MVP the extension's background
  script plays that server's role.
- **Every list endpoint needs a Site Admin token.** So the real Docket server would act as an integration user
  and filter to the signed-in hiring manager itself.

## Pointing it at a real Greenhouse sandbox later

Greenhouse sandboxes are available to customers on the Pro plan. Then:

1. Change `config.js` to `https://auth.greenhouse.io/token` and `https://harvest.greenhouse.io/v3`.
2. Move the credentials to a small server, since they must not be in browser code.
3. Have the extension call that server instead of the bridge.

The API calls themselves don't change.
