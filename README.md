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
| Crew app: today's jobs with the customer's prices (never Koala's costs or margins), start/complete, actuals entry that works offline. Every staff role has a button for it: a crew its own jobs; the owner and the office every crew's; an estimator every crew's, to look only. Each job's tech sheet has a Roof card: the satellite lookup of the house, looked up once by itself when the job has none (`docs/crew-app-roof.md`) | `app/crew/`, `lib/offline/crew*`, `app/api/crew/`, `lib/roof/jobRoof.ts` |
| Office jobs: schedule and assign crews, actuals vs estimate, costs, verify, exclude from learning | `app/jobs/`, `lib/jobs/` |
| Quote check, for the owner only: every ServiceMinder quote next to what the same work costs, and what is left ([docs/quote-check.md](docs/quote-check.md)) | `app/admin/quote-check/`, `lib/quoteCheck/` |
| Garage screen: today's jobs on a TV in the garage, by a private link with no sign-in, with a ticker and the office's messages; never a price or a phone number ([docs/garage-screen.md](docs/garage-screen.md)) | `app/garage/`, `app/admin/garage-screen/`, `components/garage/`, `lib/garage/` |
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
- **Crew app for everyone, and the roof on every tech sheet.** "Crew app" is in the owner's, the
  office's and the estimator's menu (an estimator looks only), and every job's tech sheet shows the
  satellite roof lookup of the house: the picture with the outline, the attic floor, the roof surface,
  the pitch, and whether someone checked the house. A job with no lookup yet gets one by itself, once
  (a paid request, limited on the server), and the phone keeps it for no signal. See
  `docs/crew-app-roof.md`; it needs `20261224000001_crew_app_roof_sheet.sql`.
- **Load list.** At the top of the crew app, for Today and Tomorrow: every material of every job
  that starts that day, added up over areas and jobs and then rounded up once to whole units
  (exactly what the estimate calculated, which already has the waste factor; nothing extra). A
  material the estimator set to 0 is not listed (nothing of it is installed); one that some area
  gives no quantity for says so ("Amount not on the estimate", or "plus an amount not on the
  estimate" next to the others' sum). Then the owner's always-bring list (Pricing, "Load list")
  and a blower door kit for each job whose blower door work is still to do (its test-out, or air
  sealing the ticket says is blower door assisted, or a test sold). Each line is a box to tick
  while loading; ticks stay on the phone, work with no signal and start over each day. A material
  is ticked at its amount: if the day's amount changes after the tick (a job moved onto or off the
  day), the line is unticked again and says what changed. A job over several days loads on its
  first day.
- Where: `lib/jobs/loadList.ts` (pure), `app/crew/LoadList.tsx`, `app/crew/JobDetail.tsx`,
  `app/jobs/[id]/page.tsx` ("Notes for the crew", "What the crew loads"), and
  `supabase/migrations/20261121000002_crew_load_list.sql`.

### The customer's proposal, and a printed copy of a ServiceMinder proposal
The customer's quote page (`app/q/[token]`) follows the proposal design the owner approved: the
band with the Koala Insulation logo, the house with the koala on the roof and a numbered marker on
each spot of the chosen option's work, the options as cards, "What we'll do in your home" numbered
like the markers, financing (the quote's own figures, and a "Check your rate with Wisetack" link
when the owner sets one on the Business profile), and the signing form as before. Nothing a sent
quote says changes. The office can print a job's ServiceMinder proposal in the same design for the
customer (Print proposal on the job's "Sold in ServiceMinder" card: `app/jobs/[id]/proposal`),
with the sold card's lines and totals and never a line ServiceMinder marks internal. Details:
[docs/customer-proposal.md](docs/customer-proposal.md).

### Jobs follow ServiceMinder; signed quotes wait for their booking
When the franchise schedules installs in ServiceMinder (the app setting `schedule.source` is
`serviceminder`; the booked jobs migration turns it on when a ServiceMinder download is already in
Koala), ServiceMinder decides what a job is, and Koala never guesses. Without the setting, Koala
works as before: signing makes the job and the office dates it. (`docs/booked-jobs.md` has the
whole picture, and each case the reviews raised with the test that shows it.)
- **Jobs come from ServiceMinder.** Each install booked in ServiceMinder is a job on Jobs and on
  the crew app ("Booked in ServiceMinder"). Bookings of the same ServiceMinder customer and
  service at the same house (unit included) within 7 days of one another are one job: a
  multi-day install, a weekend or holiday between its days, a second crew. An import (by hand, or
  an automatic update) puts its bookings on jobs when it is saved, oldest first, so the file's row
  order never matters. A
  completed job, or one the office cancelled, never takes a new booking: a return visit is a job
  of its own. The date, days and crew follow the bookings and are read-only in Koala (change
  them in ServiceMinder: they come in with the next update or import). A booking that lasts "2
  days" is two days; a Friday and a Monday are a Friday and a Monday.
- **When ServiceMinder changes.** Before the crew starts, the job follows the booking. After the
  crew started, the job keeps its dates and the office sees "Booking moved". A booking removed in
  ServiceMinder cancels a job not started (it comes back if the booking does, or if the install is
  booked again within 7 days); a started one is flagged. A job the office cancelled while
  ServiceMinder still has it can be reopened (**Reopen job**), and a change to its booking in
  ServiceMinder reopens it.
- **Signing makes no job.** The signed quote waits on Jobs under **Signed, waiting for a booking**
  (no crew sees it) until it is on its booked job. Koala puts it there by itself only when the
  estimate was made from (is linked to) the customer's ServiceMinder estimate visit, the install
  is the same ServiceMinder customer at the same house as that visit, it starts on the visit's day
  or later, and it is the only such job (and the quote the only such quote). Otherwise Jobs shows
  each **Possible match** (the same ServiceMinder customer, phone, email or house) with a one-tap
  **Link**. On a booked job's page, **Unlink** takes the quote off again; Koala never puts that
  quote back on that job by itself. Link and Unlink change only the job's quote, estimate and
  price: no job is ever merged, deleted or cancelled by them, so a crew phone's job never
  disappears.
- **The crew app** shows each house once, with what the booking says (service, parts with how
  many, notes, answers; never a price) on the days booked, and the signed scope once the quote is
  linked. A job with no quote takes whole-job person-hours as its actuals; the office sees them on
  the job page and verifies once they are in. A crew phone still running the app from before
  (open for hours after a release) gets the booking's words in the job's notes and can complete
  the job without the person-hours field it lacks. Learning leaves out jobs with no Koala quote.
- **Visits.** The estimator's phone lists their visits from this week through 31 days ahead, and
  the past week's visits that still have no estimate; a visit someone else made the estimate for
  says so and offers no second one. On the Schedule, the owner and the office get **Start
  estimate** and **Link an estimate** on each visit with no estimate. A new estimate started
  without a visit links itself on its first sync to the one unlinked visit from 7 days before to
  30 days after whose customer matches at the same house (a phone or email alone only when one of
  the two has no street), with none or two or more, to none.
- Appointments and quotes are only read by the job logic: the one write to appointments outside
  the imports is the empty-to-set estimate link (`link_appointment_estimate`), and a quote is
  never changed (`tests/sql/80_booked_jobs.test.sql`, `81_visit_links.test.sql` and
  `82_booked_job_defects.test.sql` check every row of both before and after).
- Where: `supabase/migrations/20261205000001_booked_jobs.sql` and `20261205000002_visit_links.sql`,
  `lib/jobs/waiting.ts` (Possible match), `lib/jobs/booked.ts`, `lib/jobs/crewBooked.ts`,
  `lib/appointments/matchKeys.ts`, `lib/server/appointmentLink.ts`, `lib/field/appointments.ts`,
  `lib/office/visitLinks.ts`, `app/jobs/` (`Waiting.tsx`), `app/crew/`, `app/appointments/`,
  `app/estimates/BookedVisits.tsx`.

### Booked appointments from ServiceMinder, automatically
The owner connects ServiceMinder once and the booked estimate visits and installs come in on their
own; nobody downloads and imports the CSV by hand (that still works, any time). Full owner steps,
what each message means and the settings: [docs/serviceminder-sync.md](docs/serviceminder-sync.md).
1. In ServiceMinder: Control Panel → **API Keys** → Add (scope **Org**), and the id of a user who can
   see **Reports** (Control Panel → Users → open the user).
2. In Koala: **Schedule → Import from ServiceMinder → Connect ServiceMinder**: paste the key and
   the user id, **Save** (only the key's last 4 characters are shown from then on), **Test
   connection** (the import's preview of the days an update covers, 14 back to 180 ahead; nothing
   is saved), then **Turn on
   automatic updates**.
3. From then on an update runs when anyone opens the app and the last one is over an hour old
   (one at a time), every night as a backstop, and on **Sync now**. The Schedule page says
   "Last updated 10:32 AM", anything that went wrong in plain words, and names new in ServiceMinder
   that need a choice (never guessed). Updates read 14 days back to 180 days ahead through the same
   import as the CSV, and mark an appointment removed only when they know they read everything.
4. Synced installs become jobs, as after a manual import: a new install is a job on Jobs and the
   crew's phone, a moved booking moves its job, and a booking ServiceMinder no longer has cancels a
   job no crew started (a started one is flagged).
- Where: `lib/appointments/sync/`, `app/appointments/import/ServiceMinderConnect.tsx`,
  `app/appointments/SyncBar.tsx`, `supabase/migrations/20261206000001_serviceminder_sync.sql`.
5. Each update also reads ServiceMinder's proposals in bulk, so nobody downloads them one by one: a
   booked job shows **Sold in ServiceMinder** (every line, rebates as negatives, the total and the
   customer's copy) for the owner and the office, the Jobs list its sold price, Estimates the open
   and accepted proposals, and the crew's phone the scope at the customer's prices (every line, the
   rebates as minus amounts, each proposal's total). Work written on a "Sales" line (baffles at the
   eaves, a bath fan vent run) is work on the crew's card; a Sales line that takes money off or talks
   about money (a rebate, a discount, financing, a fee, tax) is a money line. Which proposal is on which
   job comes from ServiceMinder's own record (each appointment names the proposal it was booked
   from, read in the same update) or from the office's one tap (**Use for this job**, or **No
   proposal for this job**). Koala never guesses: a job ServiceMinder names no proposal for asks the
   office, and so does one whose proposal ServiceMinder no longer has or will not send. A job's
   proposals are worked out from the bookings it holds now, so moves, merges, splits, cancels and
   rebooks need no rule of their own. A proposal on two jobs is counted once (on the earlier job; the
   other says where). The owner's first Test connection says how many installs name their proposal.
   An accepted change order that takes work off changes the crew's scope too: the crew reads
   "Taken off: ..." at its amount, and a line taken off whole is no longer work on the card (it stays
   listed, crossed out, at its price, so the lines add up to the total). Koala reads a change
   order's line by what its words say of the work: removed (even beside a credit or a refund) takes
   it off; a discount or work given free stays money; any other words leave the work with them beside
   it ("Changed by a change order: ..."); a price cut is never "Taken off" (a take-off line written
   with the part alone fits on the part and the amount). On a job of two crews, each crew reads the scope of its own bookings (a crew whose own
   days were all booked by hand reads the whole job's; a day by hand beside its own named day, or a
   day with no crew, adds no other crew's work; the office's choice is every crew's; a day whose link
   is not read yet brings nothing until it is). A booking whose link the update could not read yet
   waits ("being read"): neither its job nor the customer's other jobs ask or offer meanwhile. Koala says
   "being read" only when an update will read it: before the owner connects ServiceMinder (and after
   a disconnect, or with automatic updates off) the jobs show as they did before proposals were read,
   nothing asks, and what was read before stays as it was read, said plainly. When the read of the
   links does not work (the first time, or twice in a row after it did), nothing waits: the job says
   it could not be read and asks the office. Once ServiceMinder's record is read again (by an update
   that saved its appointments) it wins over a tap made meanwhile: a proposal it booked the
   customer's other install from (that install cancelled and booked again meanwhile too) counts
   there, and the tapped job says so (the office removes its tap), even after ServiceMinder cancels
   that install; the overruled tap holds nothing, so the proposal is offered again for the install
   booked again by hand. Only an install that could have made Koala refuse the tap counts: never one
   cancelled before it, a visit of another kind, or a second visit booked beside the customer's other
   installs. A tap made while every link was known, or one the next whole read did not overrule,
   stands: an appointment booked later from the same proposal is a proposal on two jobs, counted once
   on the earliest. Each update reads the links
   first, whatever the proposals do.
   A proposal whose lines ServiceMinder refuses to send is named; the job shows the part Koala knows.
   Details: [docs/serviceminder-sync.md](docs/serviceminder-sync.md) (Proposals); code in
   `lib/proposals/`, `supabase/migrations/20261207000001_serviceminder_proposals.sql` and the fixes on
   top of it, `supabase/migrations/20261210000001_serviceminder_proposals_fixes.sql`.
   What a job sold in ServiceMinder earns: the rebate program (Energize Delaware) pays the business
   the rebates, so the job's revenue is what the customer pays plus those rebates. The job page and
   Jobs show both, for the owner and the office only; the owner says which lines the program pays on
   Admin > Rebate programs. Details: [docs/rebate-revenue.md](docs/rebate-revenue.md).

### How learning works
1. A signed quote becomes a job. The office assigns a crew and a start date on **Jobs**. (When
   installs are scheduled in ServiceMinder, the job is the booked install, and the signed quote
   goes on it: by itself through the estimate's visit, else with **Link**.)
2. On site, the crew taps **Start job**, enters material used and person-hours per area plus
   drive time, days and crew size, then **Complete job**. This works without signal; it
   syncs when the phone reconnects. Crews see the customer's prices on their own jobs (what was
   sold, the rebates, the price signed), never Koala's own costs, margins or crew pay.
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
| `ROOF_TAKEOFF_KEY`, `ROOF_TAKEOFF_URL` | the satellite roof takeoff (optional), on each area ("Look up from the address": attic floor or roof deck, crawlspace floor, garage ceiling, wall run with the wall height and stories, or a rim joist's band length), from the top of the Areas step ("House from above": one lookup fills the attic, garage, walls, rim joist and crawlspace in one pass) and on the Roof lookup page (`/field/roof`: any address, with roofing squares, waste, bundles, roof edges, materials, a one-page print and recent lookups). Only Roof Takeoff's `/api` is used, server to server (contract 1.3: Google's own photo of the house as the map's base photo, other buildings on the lot, eave and ridge heights, warning codes; v1.2 and older answers still work, on the map photo); its own page is retired. A finished lookup of the same house is used again for a day instead of paying Google again. The key is Roof Takeoff's `PARTNER_KEY`; the URL defaults to `https://roof-takeoff-ten.vercel.app`. Without the key the button and the page say the lookup isn't set up. The same key pays for the one automatic lookup a job's tech sheet may cause (its Roof card, `docs/crew-app-roof.md`); without it the card says the roof lookup is not set up. |
| `CRON_SECRET` | the nightly learning run. Vercel Cron sends it automatically; without it the run is disabled. Any long random string. |
| `OWNER_REPORT_EMAIL` | where the nightly run sends "a new pricing candidate is waiting" (optional) |
| `SERVICEMINDER_KEY_SECRET` | automatic appointment updates from ServiceMinder (Production only, never Preview: previews share the production database; server only; a long random string of at least 32 characters, e.g. `openssl rand -base64 32`). The owner's ServiceMinder API key is stored locked with it and only its last 4 characters are ever shown. Without it the owner is told the updates are not set up. Changing it makes the saved key unreadable: the owner pastes it again. See [docs/serviceminder-sync.md](docs/serviceminder-sync.md). |
| `SERVICEMINDER_API_URL` | leave unset in production (ServiceMinder itself, `https://serviceminder.com`); only the tests point it at their stand-in |
| `SERVICEMINDER_SYNC_ENABLED` | leave unset on Vercel: automatic updates run only on the production deployment, never on a preview (previews share the production database). Off Vercel, `true` lets a copy with its own database (the tests) run them. |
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
Automatic appointment updates from ServiceMinder need `20261206000001_serviceminder_sync.sql` (new tables
and functions only) and `SERVICEMINDER_KEY_SECRET`; the nightly cron also runs one as a backstop.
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
   actuals and complete it (and see the price the customer signed, never a cost or margin). As the
   office, verify the actuals.
7. Run the nightly learning job through its cron endpoint (and check it refuses a request
   without the secret), then open the Learning page and press **Run learning now**.
8. Load list: notes for the crew on an estimate that is signed and scheduled for today; the
   crew's load list (summed, rounded up, always-bring, blower door kit, notes) with ticks that
   survive a reload and no signal, and a tick made at another amount shown unticked with what
   changed; an office note the crew gets after a sync; no cost or margin on the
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
- Scheduled in ServiceMinder, a signed quote whose estimate was not made from a ServiceMinder
  estimate visit always waits for the office's Link (Jobs suggests the booked jobs it may be for).
  A quote already on a job signed in Koala before the setting was turned on stays on that job.
- The database reads a booking's day in New York time (`business_time_zone()` in
  `20261205000001_booked_jobs.sql`). The app's `NEXT_PUBLIC_BUSINESS_TIME_ZONE` can name another
  zone; set both together if the business ever moves.
- The learning loop needs verified jobs before it changes anything: a coefficient moves only
  with the equivalent of at least 3 recent jobs behind it (older jobs count for less), and
  the win model trains after 40 decided quotes. Until then the starting values and win
  rates by price bucket are used. All of these are settings on the Learning page.
