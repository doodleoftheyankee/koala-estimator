# The crew app for every role, and the roof on every tech sheet

Two things the owner asked for (Dec 2026): a button for the crew app for everyone, and the roof lookup
on every field tech sheet.

## The Crew app button

| Role | In the menu | What they see in the crew app | What they can do there |
| --- | --- | --- | --- |
| Crew | "Jobs" (a phone tab), as before | Their own crew's jobs | Start, complete, actuals, ticks, the blower door test-out |
| Owner, office | "Crew app", beside Jobs in the side menu; under More on a phone | Every crew's jobs, as before | The same as a crew, as before |
| Estimator | "Crew app", under More on a phone | Every crew's jobs | **Look only** |

An estimator looking at the crew app has no Start, Complete or Undo start, no actuals to type, no box to
tick on the work order, the truck or the Load list (the lists are there to read), and no blower door reading to save to a job. The
screens show none of these (`lib/jobs/crewApp.ts canWorkJobs`), and the server refuses them too: the
start/complete and actuals routes ask for crew, owner or office, and the database functions behind them
(`crew_set_job_status`, `sync_job_actuals`) refuse an estimator.

Nobody sees Koala's costs, margins or crew pay in the crew app: it has none. An estimator sees the
customer's prices on a job as a crew does, and, like a crew, never a line ServiceMinder marks internal
(where a franchise may write its crew's labor) nor a total that would show one.

The empty list says why for each person: a crew member on no crew is told to ask the office; a crew with
no job that jobs come once the office gives the crew one; everyone else that no crew has a job.

**Offline.** A phone keeps one copy of the crew app (the service worker, `public/sw.js`). An owner, an
office person or an estimator who looks at the crew app keeps their own field app with no signal: the
crew app's page says whose it is, and only a crew's own makes the phone "a crew's phone".

## The Roof card

Every job's tech sheet has a **Roof** card under the Job card, for everyone who can open the sheet (a
crew too). Read only:

- a small picture of the house from the satellite photo, with the roof outline and the face numbers
  (parts not counted in the attic floor are striped, and the card says so);
- the attic floor, the roof surface, the pitch (and a second pitch that covers a tenth of the roof or
  more), the number of roof faces, and the eaves, ridges, rakes and stories when the lookup has them;
- the address Google matched and the month of the photo;
- the confidence in the lookup's own words (High, Check or Low, with why) and about how far off the
  sizes may be;
- whether someone checked it is the right house ("Right house: checked by Pat." or "Not checked on
  site: confirm this is the right house.").

It says "These are satellite estimates. Check sizes on site." There is no price in it.

The owner, the office and an estimator also get **Open in Roof lookup**, which opens the Roof lookup
tool on that lookup (to look the house up again or correct it). When they look the same house up again,
the job's card follows the newer lookup. A crew has no such link (a crew cannot open that page). A
lookup of a roof tapped on the photo has no address, so the card follows it only once an estimate uses it.
An estimator opening a lookup someone else made finds its address in the box and taps Look up (a lookup
from the last day comes back free).

### Which lookup a job shows

Decided on the server, each time the sheet is opened with signal (`lib/roof/jobRoof.ts`):

1. a lookup an estimate of the job already took a number from, the newest first, until the house is
   looked up again after it: the card then follows the newer lookup. A roof the estimator tapped on the
   photo stays the job's, since the address had found another roof;
2. else the newest finished lookup of the same house by anyone (the address as typed, or as Google
   matched it: the same rule the tool uses to give a saved lookup back);
3. else none yet: the job's address is looked up **once**, automatically.

The server saves which lookup belongs to the job (`job_roof_lookups`), so every phone shows the same one.

### The automatic lookup (a paid call)

Each lookup is a paid request to the Roof Takeoff service. The rules are the server's and the database's:

- It is for a job the person can see (a crew member: a job of their own crew). The address is the job's,
  read on the server. A request cannot name an address.
- **One automatic lookup per job, ever**, and never two at once for the same job or the same house: two
  phones opening the sheet together, a double tap, a retry, two jobs at one house are one paid call
  (`job_roof_claim`, under the job's row lock, with a unique index on the house being looked up). While
  someone looks the same house up with the Roof lookup tool, the sheet waits for that lookup.
- A try that failed, or a house Google cannot find, is remembered. The sheet says why in plain words and
  offers **Try again**, at most twice per job per day.
- A lookup of the same house that exists already is shown instead of paying.
- A job with no full address (street, town, state and ZIP) is not looked up: the card says the address is
  missing.
- A job completed or cancelled is never looked up: it shows a saved lookup if there is one, else a plain line.
- With the lookup switched off (no `ROOF_TAKEOFF_KEY`) the card says the roof lookup is not set up.
- It is logged under the person who opened the sheet and counts toward their hourly limit (30), like a
  lookup made with the tool. A crew can cause only this lookup: the tool's own lookup stays the owner's,
  the office's and the estimators'.

### Who reads what

A crew member reads a lookup only through a job of their own crew, and only the card: `crew_job_roof_view`
gives each job the reader may open its address and where its roof stands (never a figure, the outline or
the photo), and the crew API sends the card for a job that view gives them. A crew reads no `roof_lookups`
row itself, even one logged under its own name.

### On the phone, with no signal

The card's words and numbers and one small painted picture are kept with the job on the phone
(`lib/offline/crewRoofCore.ts`), so the sheet shows the roof with no signal. The background sync brings
the saved roofs of a few jobs each round (it never causes a lookup). With no signal and nothing saved the
card says the roof is looked up the next time the job is opened with signal.

**Size.** The picture is painted on the phone at 640 px or smaller and kept only when it is at most
150,000 characters (about 110 KB). With about 30 jobs on a phone that is 4.5 MB at the very most, about
2 MB as they usually come. The lookup's own photo (a few hundred KB) is never kept. A copy kept by another
version of the app that does not read is fetched again, never a crash.

**Shared phones.** The kept roofs of other people go when someone else signs in, as the jobs do.

### Print

The tech sheet has no print layout of its own. Printed from the browser, the Roof card prints as it shows:
the picture and the figures.

## Database

`supabase/migrations/20261224000001_crew_app_roof_sheet.sql` (safe to run twice):

- the crew views (`crew_job_view`, `crew_booked_job_view`, `crew_appointment_view`,
  `crew_serviceminder_scope_view`, `crew_signed_quote_view`, `crew_actuals_view`) let an estimator read
  what the office reads, less the internal lines; the same columns as before;
- an estimator reads the always-bring list setting, as a crew does;
- `job_roof_lookups`, `job_roof_claim()` and `crew_job_roof_view` (above);
- a crew reads no `roof_lookups` row itself.

Tests: `tests/sql/9k_crew_app_roof_sheet.test.sql`, `lib/roof/jobRoof.test.ts`, `lib/roof/jobCard.test.ts`,
`lib/offline/crewRoofCore.test.ts`, `app/crew/RoofCard.test.tsx`, and `tests/e2e/roofsheet.mjs`.
