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

Under Actuals an estimator reads what was entered, or "No actuals entered yet.", never an empty form or
what is still needed to complete the job.

The empty list says why for each person: a crew member on no crew is told to ask the office; a crew with
no job that jobs come once the office gives the crew one; everyone else that no crew has a job.

**Offline.** A phone keeps one copy of the crew app (the service worker, `public/sw.js`). An owner, an
office person or an estimator who looks at the crew app keeps their own field app with no signal: the
crew app's page says whose it is, and only a crew's own makes the phone "a crew's phone". With no signal an estimator
reads "Showing the jobs saved on this phone.", never that something is saving; with an expired session, that
these are the jobs saved on the phone and to sign in again to see the latest, never of actuals waiting.

## The Roof card

Every job's tech sheet has a **Roof** card under the Job card, for everyone who can open the sheet (a
crew too). Read only:

- a small picture of the house from the satellite photo, with the roof outline and the face numbers
  (parts not counted in the attic floor are striped, and the card says so; when Google gave no shape for
  such a part the picture cannot stripe it, and the card says some parts are not counted instead);
- the attic floor, the roof surface, the pitch (and a second pitch that covers a tenth of the roof or
  more), the number of roof faces, and the eaves, ridges, rakes and stories when the lookup has them;
- "Google matched this address:" with that address, or that Google gave none (a roof picked on the photo; the
  job's own address is never shown there), and the month of the photo;
- the confidence in the lookup's own words (High, Check or Low, always with why) and about how far off
  the sizes may be. What the Roof lookup tool says about its own controls (a question to answer, faces
  to pick, the list of roof parts) is said here as what it means on site: "A lower roof (a garage or
  porch?) is not counted in the attic floor. Check it on site.";
- whether someone checked it is the right house: "Right house: checked by Pat.", or "Not checked on
  site: confirm this is the right house." When Google matched the address to the house itself the card
  adds that, and still asks to confirm it: Google matching an address is not a person looking.

With no roof to show it says why: looking it up now, the address is missing, not set up, too many
lookups in the last hour, why the last try failed, or that the server did not answer ("The roof could not
be loaded. Open this job again to try once more."). A Try again that got no answer says the try did not go
through, not just the old reason. A finished job opened with no signal and nothing kept on the phone does not
say none was saved: the phone cannot know. The owner and the office are told what to put right;
a crew and an estimator are told to ask the office.

It says "These are satellite estimates. Check sizes on site." There is no price in it.

The owner, the office and an estimator also get **Open in Roof lookup**, which opens the Roof lookup
tool on that lookup (to look the house up again or correct it). The link carries the job's own address, so
the tool warns when Google found another house, and looking it up again looks up the job's house, not the
road or the neighbour Google matched. The job's card then follows the newer lookup. A crew has no such link (a crew cannot open that page). A
lookup of a roof tapped on the photo has no address, so the card follows it only once an estimate uses it.
An estimator opening a lookup someone else made finds the job's address in the box and taps Look up (a lookup
from the last day comes back free). A link that does not open for another reason says that reason.

### Which lookup a job shows

Decided on the server, each time the sheet is opened with signal (`lib/roof/jobRoof.ts`):

1. a lookup an estimate of the job already took a number from, the newest first, until the house is
   looked up again after it: the card then follows the newer lookup. A roof the estimator tapped on the
   photo stays the job's, since the address had found another roof;
2. else the newest finished lookup of the same house by anyone (the address as typed, or as Google
   matched it: the same rule the tool uses to give a saved lookup back);
3. else none yet: the job's address is looked up **once**, automatically.

**Whose house a lookup is** (`houseMatch`). A lookup is the job's when it was typed for the job's address, or
when Google matched it to that address, house number and all. Three things it never is:

- another house on the road: when Google matched only the road ("Elkton Rd, Newark"), that says nothing
  about which house, so only the address as typed counts;
- another unit: Apt A and Apt B of one building are two homes (`lib/roof/unit.ts`), though Google often answers
  both with the building's address. When only one of the two addresses names a unit the lookup may be shown,
  but without its house check, with "Check on site that it is the right unit.", and never in place of one
  looked up for the very home or used by the job's estimate. A booking's second address line (Address2) is
  part of the job's address when it is a unit;
- the house next door: when 12 was typed, Google found 14, and someone tapped Right house, the outline is
  number 12's. A job at 14 does not get it.

**When a job's address is corrected** the saved lookup is looked at again. If it is not of the new address,
the old house's roof is no longer shown, on any phone (the stamp a phone compares follows the address). The
job is then as one with no roof: another lookup of the new address is shown free; else its one automatic
lookup runs, if it was never used; else the card says the address changed and offers Try again. The same
address written another way (Road for Rd, a ZIP+4) keeps its lookup. A lookup the job's estimate used stays,
unless there is one of the new address, but the card says which address it was found at and never calls it
the checked house.

The server saves which lookup belongs to the job (`job_roof_lookups`), so every phone shows the same one.

### The automatic lookup (a paid call)

Each lookup is a paid request to the Roof Takeoff service. The rules are the server's and the database's:

- It is for a job the person can see (a crew member: a job of their own crew). The address is the job's,
  read on the server. A request cannot name an address.
- **One automatic lookup per job, ever**, and never two at once for the same job or the same house: two
  phones opening the sheet together, a double tap, a retry, two jobs at one house are one paid call
  (`job_roof_claim`, under the job's row lock, with a unique index on the house being looked up). While
  someone looks the same house up with the Roof lookup tool, the sheet waits for that lookup.
- One house is one house however its ZIP is written: 19711 and 19711-1234 are never both looked up at once
  (`houseKey`).
- A try that failed, a lookup that could not be saved, or a house Google cannot find, is remembered. The sheet says why in plain words and
  offers **Try again**, at most twice per job per day. So does a saved lookup this version of the app can no
  longer read.
- A lookup of the same house that exists already is shown instead of paying. When the server cannot read
  whether there is one, or whether one is running, it does not pay: the card says the roof could not be
  loaded, and the next open asks again (when it was the very last check, the card offers Try again).
- A job with no full address (street, town, state and ZIP) is not looked up: the card says the address is
  missing.
  A booked job's ZIP comes from ServiceMinder's "Zip" column, or "Postal Code" as its automatic download
  names it (`lib/appointments/serviceminder.ts` OTHER_NAMES).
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
the saved roofs of a few jobs after each round (it never causes a lookup), beside the sync and not part of it:
typed actuals and Sync now never wait for a picture. With no signal and nothing saved the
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

Tests: `tests/sql/9k_crew_app_roof_sheet.test.sql`, `lib/roof/jobRoof.test.ts`, `lib/roof/unit.test.ts`,
`lib/roof/jobCard.test.ts`, `lib/offline/crewRoofCore.test.ts`, `app/crew/RoofCard.test.tsx`, and `tests/e2e/roofsheet.mjs`.

The steps on production, the checks and how to undo it:
[docs/release/crew-app-roof-sheet/release-notes.txt](release/crew-app-roof-sheet/release-notes.txt).
