# Jobs follow ServiceMinder

How Jobs, the crew app and signed quotes work when the franchise schedules its installs in
ServiceMinder, for the owner and the office. The code is
`supabase/migrations/20261205000001_booked_jobs.sql` (the rules) and `app/jobs/` (the screens).

## The setting

`app_settings` key `schedule.source`:

- `"serviceminder"`: installs are scheduled in ServiceMinder. Everything below applies. The booked
  jobs migration sets it when a ServiceMinder download (or email) is already in Koala, as on
  production.
- not set, or `"koala"`: Koala works as before. Signing a quote makes the job with no date, the
  office gives it a date and a crew, and the crews see it once it has a date. A ServiceMinder
  booking stays a booking card on the crew app.

Turning it on later: set the value, and the next import (or `select sync_booked_jobs()` as the
server) puts every install still booked on a job.

## What a job is

A job is an install booked in ServiceMinder. Nothing else makes one.

- One job per install. Bookings of the same ServiceMinder customer (contact id) and service, at the
  same house and unit, within 7 days of one another, are one job: a multi-day install, a weekend or
  a holiday between its days, a second crew on the same day.
- An import puts its new bookings on jobs when it is saved, oldest first. The order of the rows in
  the file never changes the result, and the first import of a file gives the same jobs as the
  migration's backfill.
- A completed job, or one the office cancelled, never takes a new booking: a return visit after an
  install is a job of its own, with its own card.
- The date, the days and the crew follow the bookings and are read-only in Koala ("change them in
  ServiceMinder, then import"). A booking that lasts "2 days" covers two days; a Friday and a Monday
  are a Friday and a Monday on the crew's card and load list.

## When ServiceMinder changes

| In ServiceMinder | The job |
|---|---|
| The booking moves (date, crew, length) before the crew starts | Moves with it |
| The booking moves after the crew started | Keeps its dates; the office sees "The booking moved after the crew started" |
| The booking is removed, the job not started | Cancelled; no crew sees it. A quote on it waits on Jobs again |
| The booking is removed, the job started | Flagged "The booking is no longer in ServiceMinder" |
| The removed booking comes back, or the install is booked again within 7 days | The same job comes back (with its quote) |
| The install is booked again later, as a new appointment | A new job; the waiting quote goes on it (by itself or with Link) |

A job the office cancels in Koala while ServiceMinder still has it booked shows a warning and a
**Reopen job** button. If the customer really cancelled, cancel the booking in ServiceMinder too:
a later change to that booking in ServiceMinder (a new date or crew) brings the job back, because
ServiceMinder still has it.

## Signed quotes wait for their booking

Signing a quote in Koala makes no job. The signed estimate shows on **Jobs** under **Signed,
waiting for a booking**. It is not a job, and no crew sees it.

It goes on its booked job by itself only through an exact chain:

1. the estimate is linked to the customer's ServiceMinder estimate visit (made from the visit with
   Start estimate, linked on the Schedule, or linked by itself on the estimate's first sync), and
2. the install is booked for the same ServiceMinder customer, at the same house as that visit (both
   as ServiceMinder writes them, so a unit's Address2 or a street the estimator corrected does not
   matter), and starts on the visit's day or later, and
3. it is the only such open job (scheduled or in progress, with no quote), and the quote is the only
   such quote.

Koala checks when the quote is signed, when the visit is linked, and when an import makes or
reopens a job. Anything less certain is left to the office.

**Possible match.** Each waiting quote lists the booked jobs it may be for: the same ServiceMinder
customer as its visit, or the same phone, email or house. A phone or an email alone is only a
suggestion: a landlord with two rentals, or a family, shares them across houses. Check the house,
then tap **Link**.

**Link** puts the quote on the job: its scope, estimate and price. **Unlink** (on the job's page)
takes it off again: the quote waits again, and Koala never puts it back on that job by itself. The
job keeps its booking, date and crew either way. No job is ever merged, deleted or cancelled by a
link, so a crew phone's job never disappears, and actuals the crew typed offline still arrive.

A quote can be linked to a job the crew already started (signed at the door, or by link that
afternoon). A quote the crew already entered area actuals against cannot be unlinked.

## The crew app

- One card per house, with what the booking says (service, parts with how many, flash message,
  notes, answers), never a price; the signed scope once a quote is linked.
- A job with no quote takes the whole job's person-hours, drive minutes, days and crew size. The
  office sees the person-hours on the job page, and Verify actuals waits until they are in.
- Phones still running the app from before (a crew can keep it open for hours after a release):
  they get the booking's words in the job's notes ("From the estimator: From the ServiceMinder
  booking ...") and can complete a booked job without the person-hours field their screen lacks.
  The service worker's new version gives them the new app at their next launch.

## The estimator's phone

A visit someone else made the estimate for (the owner or the office linked one of theirs) says
"Someone else started the estimate for this visit." and offers no second estimate; it is not under
"Visited, no estimate yet". A new estimate started without a visit links itself to a visit only at
the same house (a phone or email alone only when one of the two has no street).

## What the reviews found, and the test that shows each

Two reviews of the first design (which joined quotes to bookings by itself on phone, email or
street, and merged jobs) found 20 defects. Each is now fixed by the design above or directly:

| Defect | How | Test |
|---|---|---|
| A multi-day install became 2 or 3 jobs, by file order | Design: grouping at commit, oldest first | `tests/sql/82_booked_job_defects.test.sql` R1 one multi-day install |
| A landlord's other house took the quote | Design (chain needs the same house), and a visit no longer auto-links across houses | 82 R1 landlord; `lib/server/appointmentLink.test.ts`, `app/api/sync/route.test.ts` |
| A dated, started signed job got a second job | Design: signing makes no job | 82 R1 a signed quote waits |
| Friday + Monday read as Friday + Saturday | Booked days on the crew view | 82 R1 Friday and Monday; `lib/jobs/loadList.test.ts` |
| A "2 days" booking was a 1-day job | Days from each booking's length | 82 R1 a booking lasting days |
| Unlinking left a phantom date | Design: Unlink takes off the quote only | 82 R1 unlinking leaves no phantom job |
| A return visit vanished into a completed job | Design: a completed job takes no booking | 82 R1 a return visit |
| Cancel, rebook, sign; an old install never marked done | Design | 82 R1 cancel, sign, rebook |
| An office-cancelled job could never be reopened | Reopen job; a change in ServiceMinder reopens | 82 R1 reopened; `lib/jobs/status.test.ts` |
| Older crew phones could not complete a booked job | Header, notes, no person-hours demand, service worker version | `lib/jobs/crewBooked.test.ts`, `lib/offline/crewSyncCore.test.ts` |
| The estimator's phone offered a second estimate | estimateElsewhere | `lib/field/appointments.test.ts`, `app/field/AppointmentList.test.tsx`, `app/api/field/appointments/route.test.ts` |
| Address2 or a corrected street never joined | Design (visit vs install), and units kept apart | 82 R2 a unit's Address2 |
| Cancelled and rebooked two weeks later: two cards | Design | 82 R2 cancelled and rebooked |
| Cancel, sign, rebook within 7 days: two jobs | Design | 82 R2 cancel, sign, rebook |
| Signed after the crew started: a second job | Design: Link on the started job | 82 R2 signed after the crew started |
| A past install never marked done took the new quote | Design: the job starts on the visit's day or later | 82 R2 a past install |
| Two installs: which took the quote depended on file order | Design: decided at commit, only when unique | 82 R2 two installs at the house |
| The office's merge deleted a job holding offline actuals | Design: a link never deletes a job | 82 R2 a link never deletes the crew's job |
| The documented remedy was refused | Design: Link and Unlink on the started job | 82 R2 Link and Unlink work on the started job |
| The office did not see a booked job's person-hours | Whole job person-hours row; Verify waits | `lib/jobs/office.test.ts` |
