# Koala Estimator

This is the estimating and quoting app for **Koala Insulation of Newark, DE**. Estimators
use it on their phones, including with no signal in attics and crawlspaces. It produces
good/better/best quotes from owner-controlled pricing, emails a branded PDF to the
customer, and the customer signs online. Crews record what each job actually took, and a
nightly learning run tunes the pricing coefficients from those actuals.

See [PLAN.md](PLAN.md) for the full design and roadmap.

**Status: Phases 1 and 2 built** (estimator and quotes; crew actuals and the learning loop).
Phase 3 adds photo takeoff. Phase 4 adds leads, follow-up, scheduling, rebates and the
weekly report.

---

## What's in Phase 1

| Area | Where |
|---|---|
| Pricing engine (pure, deterministic, property-tested) | `lib/pricing/` |
| Database schema, row-level security, audit log, offline sync function | `supabase/migrations/` |
| Database tests (roles, sync idempotency and conflicts, audit, coefficient rollback) | `tests/sql/`, `scripts/test-db.sh` |
| Offline field app (IndexedDB plus an outbox that syncs automatically) | `app/field/`, `lib/offline/`, `public/sw.js` |
| Sync API (the server always re-prices; idempotent; checks row versions) | `app/api/sync`, `lib/sync/` |
| Quote PDF, email, customer signing page | `lib/quotes/`, `app/api/quotes`, `app/q/[token]`, `app/api/public/` |
| Admin pricing tables, team invites, estimate list | `app/admin/`, `app/estimates/` |
| Sign-in with an emailed code (no passwords) | `app/login`, `app/auth/`, `proxy.ts` |

## What's in Phase 2

| Area | Where |
|---|---|
| Learning loop (pure, ~100% test coverage): weighted fits, shrinkage, guardrails, backtest, win model, deviation flags | `lib/learning/` |
| Nightly run (Vercel Cron, 07:15 UTC) and **Run learning now** | `app/api/cron/nightly`, `lib/learning/nightly.ts` |
| Learning dashboard: coefficients with sample size and confidence, candidate diff, approve, reject, restore, changelog, accuracy, win rates | `app/admin/learning/` |
| Crew app: today's jobs (no prices), start/complete, actuals entry that works offline | `app/crew/`, `lib/offline/crew*`, `app/api/crew/` |
| Office jobs: schedule and assign crews, actuals vs estimate, costs, verify, exclude from learning | `app/jobs/`, `lib/jobs/` |
| Estimator line changes (quantity or hours, with a reason) and deviation flags that must be explained before sending | `app/field/OptionLines.tsx`, `lib/field/` |
| Win chance and a recommended price on each option (once there are enough decided quotes) | `app/field/OptionsStep.tsx`, `lib/field/priceAdvice.ts` |
| Migration: jobs from signed quotes, crew access through functions, actuals sync, flags | `supabase/migrations/20261021000001_phase2.sql` |

### Crew load list and notes for the crew
Clear direction from the estimator to the crew, and the right materials on the truck the first
time (no drive back to the shop, no call to the owner to bring what was missed).
- **Notes for the crew.** The estimator writes them on the Customer step, under "Notes for the
  quote". They are never printed on the quote, its PDF or its emails. After booking, the office
  adds its own on the job page (the signed estimate is locked). The crew sees both, with any price
  taken out, at the top of the job and under the job on the load list.
- **Load list.** At the top of the crew app, for Today and Tomorrow: every material of every job
  that starts that day, added up over areas and jobs and then rounded up once to whole units
  (exactly what the estimate calculated, which already has the waste factor; nothing extra). A
  material the estimator set to 0 is not listed (nothing of it is installed); one that some area
  gives no quantity for says so ("Amount not on the estimate", or "plus an amount not on the
  estimate" next to the others' sum). Then the owner's always-bring list (Pricing, "Load list")
  and a blower door kit for each job whose test-out is still to do. Each line is a box to tick
  while loading; ticks stay on the phone, work with no signal and start over each day. A material
  is ticked at its amount: if the day's amount changes after the tick (a job moved onto or off the
  day), the line is unticked again and says what changed. A job over several days loads on its
  first day.
- Where: `lib/jobs/loadList.ts` (pure), `app/crew/LoadList.tsx`, `app/crew/JobDetail.tsx`,
  `app/jobs/[id]/page.tsx` ("Notes for the crew", "What the crew loads"), and
  `supabase/migrations/20261121000002_crew_load_list.sql`.

### Booked installs are jobs; visits connect to estimates
The Schedule (`/appointments`, the import from ServiceMinder) and Jobs are one picture: every
install booked in ServiceMinder is a job, one per house, and every estimate visit leads to its
estimate.
- **An install is a job.** Each install the import saves becomes a job on Jobs and on the crew
  app, with no quote yet ("Booked in ServiceMinder"). Its date, days and crew follow the booking:
  the first booked day (New York date), the number of days booked (a booking lasting "2 days" is
  its date and the next; a day two bookings cover counts once), and the crew of the earliest
  booking that names one. They are read-only in Koala; change them in ServiceMinder and import.
  Bookings of the same ServiceMinder contact and service, at the same street, within 7 days of
  each other are one job (a multi-day install, a weekend or holiday between its days too, a second
  crew, the same booking read twice), whatever order the download lists them in and whichever
  download brings them: a day booked later between two jobs of that install joins them into one,
  unless work was recorded on one or the office split them.
- **A Koala quote joins the job.** A quote signed in Koala for a house whose install is booked
  (the address of the quote's visit for the same contact, both as ServiceMinder has them, so a
  street the estimator corrected still joins; else the same street and ZIP, with the same unit,
  or a unit on one side only: Address2, or what follows a comma, "#", apt, unit, suite or ste; or,
  with no address on one side, the ServiceMinder contact of the quote's visit) joins that job when
  the quote was sent before the install's first booked day or on it (New York date): it gets the
  quote, the estimate and the price, and the date and crew still follow the booking. That holds
  for a job the crew already started or finished too (the quote written at the door, or signed by
  link once the job is done): the job keeps its dates and the work recorded. A quote sent after
  the install's first day is other work, a job of its own, also when that install was never
  marked done in Koala; the install booked for it joins it, also within 7 days of the old one.
  When it is not other work, Link on the signed job's page puts the quote on the booked job and
  the signed job goes. An install booked after the quote was
  signed joins the signed job the same way, even when the crew already started it on a date the
  office typed (a booking within 7 days of that date; the job keeps its dates and the office sees
  "Booking moved" if ServiceMinder has another date or crew). A booking that shares only a phone or an email (a
  landlord, a family) joins nothing on its own: the job page's Link lists it first, saying what
  matches, for the office to link. A job signed in Koala with no
  booking reaches the crews only once the office gives it a date.
- **When the booking changes.** Before the crew starts, the job follows it. After the crew
  started, the job keeps its dates and the office sees "Booking moved". A booking no longer in
  ServiceMinder cancels a job with no quote that has not started (it reopens if the booking comes
  back) and takes the date off a signed one, which then waits for its booking again: the install
  booked again for the house joins it, as a new ServiceMinder appointment on any day too. A quote
  signed while the house's install is cancelled is that house's job: the install booked again, or
  the cancelled booking back, joins the signed job, and the cancelled job goes into it. The job page's Link and Unlink correct a wrong
  grouping, audited; a signed job not started whose last booking is taken off has no date again
  (the quote's crew days, the estimate's crew), so no crew goes there until the office dates it.
- **The crew app** shows each house once: a booking that is part of a job is that job's card,
  with what the booking says (service, parts with how many, notes, answers; never a price), on the
  days booked (a Friday and a Monday: the card says both, the load list has day 2 on the Monday and
  nothing on the Saturday). A job
  with no quote takes whole-job person-hours as its actuals. Learning leaves out jobs with no
  Koala quote (there is no prediction to compare with).
- **Visits.** The estimator's phone lists their visits from this week through 31 days ahead, and
  the past week's visits that still have no estimate. On the Schedule, the owner and the office
  get **Start estimate** (the field app on that visit, even one booked for someone else) and
  **Link an estimate** (the estimates from the last 30 days with no visit, the ones with the
  customer's phone, email or address first) on each visit with no estimate. The owner's and the
  office's Estimates page lists the visits of the next 30 days with no estimate yet. A new
  estimate started without a visit links itself on its first sync to the one unlinked visit from
  7 days before to 30 days after it was started whose customer matches; with none or two or more,
  it links to none.
- **A ServiceMinder email feed** may later add rows with source `serviceminder.email`. Such a row
  is an appointment like any other: the job logic reads only its kind, status, start, crew,
  contact, service and address, and groups by the source's first part (`serviceminder`), the
  ServiceMinder contact and service, the street and a 3-day window. So an emailed booking of a
  contact whose install is already on a job joins that job, and an email row later adopted by the
  CSV import is the same row (same job). Nothing about jobs needs to change for it.
- Appointments and quotes are only read by the job logic: the one write to appointments outside
  the import is the empty-to-set estimate link (`link_appointment_estimate`), and a quote is
  never changed (`tests/sql/80_booked_jobs.test.sql` and `81_visit_links.test.sql` check every
  row of both tables before and after).
- Where: `supabase/migrations/20261205000001_booked_jobs.sql` and `20261205000002_visit_links.sql`,
  `lib/jobs/booked.ts`, `lib/jobs/crewBooked.ts`, `lib/appointments/matchKeys.ts` (the same
  matching as the database), `lib/server/appointmentLink.ts`, `lib/field/appointments.ts`,
  `lib/office/visitLinks.ts`, `app/jobs/`, `app/crew/`, `app/appointments/`, `app/estimates/BookedVisits.tsx`.

### How learning works
1. A signed quote becomes a job. The office assigns a crew and a start date on **Jobs**.
2. On site, the crew taps **Start job**, enters material used and person-hours per area plus
   drive time, days and crew size, then **Complete job**. This works without signal; it
   syncs when the phone reconnects. Crews never see prices or costs.
3. The office checks the numbers on the job page, adds costs if it wants margins, and taps
   **Verify actuals**. Verified rows are locked for the crew. Rows from callbacks or rework
   can be excluded from learning.
4. Each night the learning run fits waste factors, hours per unit, access multipliers and
   the drive factor from verified jobs. Recent jobs count more. Thin data is pulled toward
   the current value. Every candidate must pass four gates (enough evidence, at most ±10%
   per night, within bounds, sane values) and a backtest against recent jobs. A candidate
   that passes waits for the owner on **Learning** unless auto-promote is turned on.
5. Approving switches pricing right away. Any earlier set can be restored from History.
   Every change is in the changelog with who, when and why.

When an estimator changes a line by more than 15% from the model, the app explains what
the model assumed and asks for a note. A quote cannot be sent until every flag has one.
After the job, each flag records whether the estimator or the model was closer.

### How a price is made
For each area and each tier (good, better, best), the engine works out:
- the R-value still needed, then the thickness, then the design quantity;
- the material quantity, which is the design quantity × the learned **waste factor**;
- labor hours: setup + units × learned **hours per unit** × learned **access multiplier**.

It then adds removal, disposal, and drive cost. Drive cost is minutes × trips × crew
size × the learned **drive factor**.

`price = direct cost × (1 + overhead) / (1 − target margin)`. The result is never below
the minimum job price and is rounded *up* to the nearest $5 (or whatever rounding the owner
sets).

All rates, margins and coefficients come from the database and are editable on
**Pricing**. Nothing is hardcoded. The full formulas are in PLAN.md §5.

### Guardrails
- An estimator may move a price at most ±10% (configurable) from the model price, and
  must give a reason.
- Only the owner can send a price below the floor margin.
- When a phone syncs, the server re-prices the estimate and stores its own numbers.
- Before a quote goes out, the server checks that the prices the phone showed still match
  the current pricing.
- Sent quotes cannot be changed. Editing a sent quote creates a new version.
- Every change to settings, materials, crews, tiers or coefficients, every price change on
  an estimate, and every quote sent or signed is written to `audit_log` with who did it.

---

## Setup

### 1. Supabase
1. Create a project at supabase.com (Postgres 15 or newer).
2. Apply the migrations in order. Either:
   - with the Supabase CLI: `supabase link --project-ref <ref>` then `supabase db push`, or
   - paste each file from `supabase/migrations/` into the SQL Editor, oldest first.
3. **Authentication → Sign In / Providers → Email:** turn **off** "Allow new users to sign
   up". Only invited users can sign in.
4. **Authentication → URL Configuration:** set the Site URL to your app URL and add
   `https://<your-domain>/auth/confirm` to the Redirect URLs.
5. **Authentication → Email Templates → Magic Link:** include both the code and a link
   that goes through `/auth/confirm`:
   ```html
   <h2>Your Koala Estimator sign-in code</h2>
   <p style="font-size:24px;font-weight:bold">{{ .Token }}</p>
   <p>Or <a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email">sign in on this device</a>.</p>
   ```
   Do the same for the **Invite user** template, using `type=invite`.

### 2. Environment
Copy `.env.example` to `.env.local` and fill it in. In Vercel, set the same variables
under Project → Settings → Environment Variables.

| Variable | Needed for |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | everything |
| `SUPABASE_SERVICE_ROLE_KEY` | creating quotes and PDFs, the signing page, invites (server only) |
| `APP_URL` | links in quote emails |
| `RESEND_API_KEY`, `QUOTE_FROM_EMAIL`, `OFFICE_NOTIFY_EMAIL` | email. Without these, quotes still work: the estimator gets a link to share by hand. |
| `GOOGLE_MAPS_API_KEY` | the drive-time lookup button (optional) |
| `ROOF_TAKEOFF_KEY`, `ROOF_TAKEOFF_URL` | the satellite roof takeoff (optional), on each area ("Look up from the address": attic floor or roof deck, crawlspace floor, garage ceiling, wall run with the wall height and stories, or a rim joist's band length), from the top of the Areas step ("House from above": one lookup fills the attic, garage, walls, rim joist and crawlspace in one pass) and on the Roof lookup page (`/field/roof`: any address, with roofing squares, waste, bundles, roof edges, materials, a one-page print and recent lookups). Only Roof Takeoff's `/api` is used, server to server (contract 1.3: Google's own photo of the house as the map's base photo, other buildings on the lot, eave and ridge heights, warning codes; v1.2 and older answers still work, on the map photo); its own page is retired. A finished lookup of the same house is used again for a day instead of paying Google again. The key is Roof Takeoff's `PARTNER_KEY`; the URL defaults to `https://roof-takeoff-ten.vercel.app`. Without the key the button and the page say the lookup isn't set up. |
| `CRON_SECRET` | the nightly learning run. Vercel Cron sends it automatically; without it the run is disabled. Any long random string. |
| `OWNER_REPORT_EMAIL` | where the nightly run sends "a new pricing candidate is waiting" (optional) |
| `PIN_SECRET` | signing in with a name and a 4-digit PIN, for staff with no work email (server only; a long random string, e.g. `openssl rand -base64 32`). Each PIN person's Supabase password is derived from their PIN with it, so nobody can try PINs against Supabase directly. Without it the sign-in page says PIN sign-in is off and only the email code works. Changing it stops every PIN until the owner resets each one on Team. Keep Supabase's **Password requirements** (Authentication → Providers → Email) at the default or "letters and digits": the derived passwords are 43 letters, digits, `-` and `_`. |

### 3. First owner account
```bash
NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
  npm run bootstrap:owner -- --email you@koala.example --name "Owner Name"
```
After that, add everyone else from **Team** in the app: **Add a person** for someone with no work
email (they tap their name on the sign-in page and type a 4-digit PIN, 1234 unless you set another;
they can change it in their menu, and **Reset PIN** on their row sets a new one and clears a lockout
after 5 wrong PINs), or **Invite someone by email** for someone who signs in with an email code.
5 wrong PINs in a row lock a name for 15 minutes on every phone the person has not signed in on;
a phone they have signed in on keeps its own count, so nobody else can lock them out of it.

### 4. Replace the placeholders (owner)
The seed data is clearly marked **placeholder**. The Pricing page shows a banner until
each item is filled in:
- Material costs and coverage, crew rates, overhead, target and floor margin, minimum job
  price, disposal and vehicle cost.
- **Energy code edition.** Newark and New Castle County enforce the 2018 IECC, so the seed
  uses zone 4A attic R-49 (the 2024 IECC, adopted by the state in April 2026, keeps R-49 for
  attics but raises walls). Better and Best attic options go to R-60.
- Financing: the quote line is off until you sign up with a lender and enter its terms.
- Branding (license number, phone, colors), quote terms, warranty text, shop address.
- The learned coefficients start from industry rules of thumb. The nightly learning run
  replaces them with your own job data as crews enter actuals.

### 5. Deploy
Import the repository in Vercel (framework: Next.js) and set the environment variables.
`vercel.json` schedules the nightly learning run; the Hobby plan allows one run a day.
Vercel deploys `main` as soon as it changes, but migrations are applied by hand: apply any new
migration in Supabase **before** merging the code that uses it (each one is safe for the code
already running). The roof takeoff on the Roof lookup page needs `20261118000001_roof_lookups_matched.sql`;
its recent lookups read the numbers `20261201000042_roof_lookups_summary.sql` keeps with each lookup
(before it, they still show, reading each lookup's whole result). The satellite lookup waits up to
75 s on Roof Takeoff (its own limit is 60 s) in a 90 s function: within what the photo reads (300 s)
already use.
keeping Google's own photo with a saved lookup needs `20261201000005_roof_lookup_photo.sql` (without it the
lookup is still saved, and opens again on the map photo).
Then on your phone, open `/field` (estimators) or `/crew` (crews) once with signal and use
**Add to Home Screen**.

To run the learning job by hand: `curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://<app>/api/cron/nightly`,
or press **Run learning now** on the Learning page.

---

## Development

```bash
npm install
npm run dev            # http://localhost:3000
npm run typecheck
npm run lint
npm test               # unit and property tests
npm run test:coverage  # fails if pricing/learning coverage drops below 95% lines
DATABASE_URL=postgres://postgres@localhost:5432/postgres npm run test:db   # migrations + SQL tests
```

`npm run test:db` creates a throwaway database, applies a small stand-in for Supabase's
`auth` schema (`tests/sql/00_supabase_stub.sql`), runs every migration, then runs
`tests/sql/*.test.sql` as each role.

### End-to-end test (local)
`scripts/e2e.sh` runs the real app against real Postgres and PostgREST. A ~100-line
stand-in (`tests/e2e/mock-supabase.mjs`) covers Supabase Auth and Storage. Playwright then
drives a phone-sized browser through these steps:
1. Create an estimate, change a line by 20% and explain the flag, sync, and send the quote.
2. As the customer, open the link, draw a signature and sign.
3. Check the database and audit log.
4. Create an estimate with the network cut, then reconnect and confirm it synced.
5. Confirm the owner can edit pricing (with an audit entry) and an estimator is kept out
   of admin.
6. As the office, assign the job to Crew A. As the crew, on a phone, start the job, enter
   actuals and complete it (and see no prices). As the office, verify the actuals.
7. Run the nightly learning job through its cron endpoint (and check it refuses a request
   without the secret), then open the Learning page and press **Run learning now**.
8. Load list: notes for the crew on an estimate that is signed and scheduled for today; the
   crew's load list (summed, rounded up, always-bring, blower door kit, notes) with ticks that
   survive a reload and no signal, and a tick made at another amount shown unticked with what
   changed; an office note the crew gets after a sync; no price on the
   crew's screens and no crew note on the customer's quote page or PDF.

```bash
DATABASE_URL=postgres://postgres@localhost:5432/postgres \
POSTGREST_BIN=/path/to/postgrest NODE_PATH=$(npm root -g) \
  bash scripts/e2e.sh   # needs `playwright` + Chromium installed
```

### Offline model
- Estimates are saved to IndexedDB on every change. Each edit gets a new `mutationId`.
- The outbox syncs on reconnect, when the app comes back to the foreground, every 60
  seconds, and a few seconds after an edit. The server dedupes by `mutationId`.
- If an estimate changed on another device in the meantime, the server returns a conflict
  instead of writing. The estimator chooses **Keep mine** or **Use the other version**.
- Sending a quote and the drive-time lookup need a connection. Everything else works
  offline once `/field` has been opened online at least once.

### Known limits
- The public quote and signing endpoints are protected by 256-bit unguessable tokens but
  have no rate limiting yet. Add Vercel Firewall rate-limit rules for
  `/api/public/*` before launch.
- The app icons are a placeholder "K". Swap in Koala's logo in `public/icons/`.
- A satellite lookup another person paid for that day is used again for free, but it shows only
  in their Recent lookups (row-level security), not in the list of the estimator it was reused for.
- Rebates, lead scoring, follow-ups and scheduling suggestions are not built yet (Phase 4).
- A quote sent after a house's booked install began (its first booked day), whether or not the crew
  marked it started, makes a job of its own; when it was for that install after all, the office
  links the booking on the signed job's page and the quote moves onto the booked job.
- The database reads a booking's day in New York time (`business_time_zone()` in
  `20261205000001_booked_jobs.sql`). The app's `NEXT_PUBLIC_BUSINESS_TIME_ZONE` can name another
  zone; set both together if the business ever moves.
- The learning loop needs verified jobs before it changes anything: a coefficient moves only
  with the equivalent of at least 3 recent jobs behind it (older jobs count for less), and
  the win model trains after 40 decided quotes. Until then the starting values and win
  rates by price bucket are used. All of these are settings on the Learning page.
