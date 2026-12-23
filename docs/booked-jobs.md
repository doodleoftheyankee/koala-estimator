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

An import here is the office's CSV import or an automatic update from ServiceMinder
(`docs/serviceminder-sync.md`): an update goes through the same database import, so its installs
become jobs, and its changes move and cancel them, exactly as a manual import's do.

`app_settings` key `schedule.quote_services` (optional): the ServiceMinder services a signed quote
goes on by itself, as a JSON array of names (`["Residential Retrofit"]`; spaces and capitals do not
matter). Not set: a service named as an install, a retrofit, insulation or a project, and not as a
return, a trip, a touch-up, a warranty visit or a repair. A Return Trip or an Air Sealing day on its
own never takes a quote by itself (see the chain below).

## What a job is

A job is an install booked in ServiceMinder. Nothing else makes one. A booking of an install service
that only estimators are on (no crew member) is the estimator's visit to give an estimate, not an
install: it shows on Schedule and on the estimator's phone, and never becomes a job.

- One job per install. Bookings of the same ServiceMinder customer (contact id) and service, at the
  same house and unit, within 7 days of one another, are one job: a multi-day install, a weekend or
  a holiday between its days, a second crew on the same day. One crew's bookings of other services
  at the house on days that touch (Air Sealing at 7 AM and Residential Retrofit at 11 AM, or the next
  day) are that job too: one house, one card. Two crews on two services are two jobs, each crew's.
- A job is at one place: one ServiceMinder customer, one house, one unit. A booking with no unit
  (Air Sealing booked for a whole duplex) joins one unit's job, never two units', so Unit B's day is
  never on Unit A's card.
- An import puts its new bookings on jobs when it is saved, oldest first, then joins two jobs of one
  install that now come within 7 days of one another (below). The order of the rows in the file
  never changes the result, and the first import of a file gives the same jobs as the migration's
  backfill (production's past bookings, imported before the release).
- When ServiceMinder moves a booking to another house, unit or customer (the office corrects
  Tuesday to the landlord's other rental, or to the other John Smith), the next import takes it off
  its job: it goes on the job of its own install, or a job of its own, with the crew's card for that
  day at that house. The job keeps its other days. The day a started job began on stays on it; the
  job is flagged for the office, and each day of the crew's card names its own house.
- A completed job, or one the office cancelled, never takes a new booking: a return visit after an
  install is a job of its own, with its own card. Neither does a job under way take a booking that
  came in after it: a job the crew started, or one whose booked days were all over when the new
  booking was imported (production's past installs nobody taps Complete on), takes only a day that
  carries the install on, within 2 working days after its last booked day (a Saturday and Sunday in
  between do not count: a Friday install finished on the Monday is one job). A return visit is its
  own job.
- Completing or cancelling a job lets go of a booking that does not carry the work on (the last day
  booked up to today; for Complete, the day it was completed at least): it becomes a job of its own,
  so the crew keeps a card for it. A cancelled job none of whose days has come keeps all of them (the
  whole install is off), and a job always keeps at least one booking.
- When ServiceMinder moves a completed job's booking past its work, or changes it after the crew
  tapped Complete so that it runs past the day of the work (moved to the next day, made 2 days
  instead of 1, given another crew), the next import does the same: the booking is a job of its
  own, with the crew's card for that day. When it is the job's only booking, the job keeps it (its
  customer and house) and is flagged for the office, and the crew's phone shows the booking as a
  booked install on its days. A change that stays on the day of the work (a new arrival time) is
  still part of it.
- An install booked as crew A on one day and crew B on another is one job, and each crew's card and
  load list have the house on its own days only, with its own parts. When crew A taps Complete
  before crew B's day, crew B's booking becomes a job of its own, which crew B starts and completes,
  with its booking's parts (a signed quote stays on crew A's completed job); crew A's own next day
  stays on crew A's job, as above.
- Two jobs of one install become one, as a first import would make them, when ServiceMinder moves a
  booking so they are within 7 days of one another, or when a job comes back (Reopen job, or a change
  in ServiceMinder) beside a job of the install booked meanwhile: while neither is started and at
  most one has a quote. A started job also takes a later job of its install once a day booked
  between carries it on (Monday started, Thursday booked, then Tuesday: one job), whatever order the
  days came in, and takes a job not started that falls on its days (one the office cancelled in
  Koala, brought back beside the job the crew started meanwhile), whichever begins first. The later
  job's bookings go on the earlier one (on the started one; on the one with
  the quote; on the one the office reopened), its notes for the crew with them, and the emptied job,
  which has no actuals and no blower door test on the server, is removed. Audited ("job.merged"). The
  job that stays remembers it: a crew phone that still has the old card, with actuals or a blower
  door test typed with no signal, sends them to the job that stays, then drops the old card.
- Two signed quotes for one house booked the same week (the attic, then the crawlspace two days
  later) are one job with room for one quote. On the job's page, **Make it a job of its own** on the
  second quote's booking gives it a job; link the second quote there. Koala never puts the two back
  together. A job keeps at least one booking, and a started job keeps the day it began on.
- The date, the days and the crew follow the bookings and are read-only in Koala ("change them in
  ServiceMinder: they come in with the next update or import"). A booking that lasts "2 days" covers two days; a Friday and a Monday
  are a Friday and a Monday on the crew's card and load list.

## When ServiceMinder changes

| In ServiceMinder | The job |
|---|---|
| The booking moves (date, crew, length) before the crew starts | Moves with it |
| A day is added or taken off after the crew started (or the booking lengthened) | Its days follow; no flag |
| The first day moves, or the crew changes, after the crew started | The crews' phones follow the booking: the house is on the days still booked, on the phone of the crew booked for them (the crew that started it keeps the job, on no day, for its actuals). On Jobs the job keeps its first day and crew; the office sees "The booking moved after the crew started" and **Set back to Scheduled (follow ServiceMinder)** |
| The booking is removed, the job not started | Cancelled; no crew sees it. A quote on it waits on Jobs again |
| The booking is removed, the job started | Flagged "The booking is no longer in ServiceMinder" and kept open, set back to scheduled too (only the office can set it back; the crew's Undo start is gone). Never cancelled for it, and its quote stays |
| A completed job's booking moves past the work to another crew (the next day too) | That crew has the booking as a booked install, never the first crew's completed job, its signed scope or its actuals |
| The removed booking comes back, or the install is booked again within 7 days | The same job comes back (with its quote) |
| The install is booked again later, as a new appointment | A new job; the waiting quote goes on it by itself (in the same import too) when it is the customer's only install there since the visit and the office had not linked the quote by hand; else with Link |
| A booking moves past the work after the crew tapped Complete, or is moved to the next day, lengthened or given another crew after it | A job of its own, with a card for its day; the job's only booking stays on it (flagged: "The booking changed after the crew tapped Complete") and reaches the crew's phone as a booked install |
| A booking moves to another house, unit or customer | It leaves its job for the job of its own install, or a job of its own, with a card at that house; the day a started job began on stays, flagged |
| The office cancelled the job, and ServiceMinder no longer has it | Its quote waits on Jobs again, for the install booked again |
| A day moves within 7 days of another job of the install | The two jobs become one (neither started) |
| A return visit is booked after the install began | A job of its own |

A job the office cancels in Koala while ServiceMinder still has it booked shows a warning and a
**Reopen job** button. If the customer really cancelled, cancel the booking in ServiceMinder too:
a later change to that booking in ServiceMinder (a new date or crew) brings the job back, because
ServiceMinder still has it. Once ServiceMinder no longer has it either, its signed quote waits on
Jobs for the install booked again (the job's page says so).

## Signed quotes wait for their booking

Signing a quote in Koala makes no job. The signed estimate shows on **Jobs** under **Signed,
waiting for a booking**. It is not a job, and no crew sees it.

It goes on its booked job by itself only through an exact chain:

1. the estimate is linked to the customer's ServiceMinder estimate visit (made from the visit with
   Start estimate, linked on the Schedule, or linked by itself on the estimate's first sync), and
2. the install is booked for the same ServiceMinder customer, at the same house as that visit (both
   as ServiceMinder writes them, so a unit's Address2 or a street the estimator corrected does not
   matter), and starts on the visit's day or later, and the estimate's own house is that house too
   (the same house number, ZIP, unit and street: a street name one or two letters off still
   matches, a landlord's other house never does, even on another street with the same number,
   through a visit linked to the wrong estimate), and the install is the first of that customer at
   that house since the visit (an install already done with no quote leaves it to the office: a
   return visit never takes the install's quote), and
3. it is the only such open job (scheduled or in progress, with no quote), and the quote is the only
   such quote, and
4. the job was booked for that quote: one of its bookings is of a service quotes go on (an install,
   a retrofit or insulation, or the owner's list in `schedule.quote_services`: a Return Trip or an Air
   Sealing day on its own never takes the quote by itself, and still counts as one of the customer's
   installs, so the quote waits for the office); it was not already in Koala when the estimate was started (an
   air sealing job booked before the attic estimate is another project of the customer; a quote
   signed in Koala before installs followed ServiceMinder is the exception). For a quote whose job
   closed (its booking removed, or cancelled by the office once ServiceMinder no longer has it), only
   the install booked again, imported since then and of the same service, takes it, never the
   customer's other install already booked (a crawlspace a month later). A quote the office linked
   by hand waits for the office again.

Every install the chain leads to counts: with two (an attic booked before the estimate and a
crawlspace after it, or the attic booked again beside the crawlspace), the quote waits for the
office, which links the right one.

Koala checks when the quote is signed, when the visit is linked, and when an import makes, moves or
reopens a job. Anything less certain is left to the office. On the Schedule, Link an estimate lists
the estimates for the same house first and picks one only when it is for the visit's house: a phone
or an email alone picks nothing, as a visit's link cannot be undone.

**Possible match.** Each waiting quote lists the booked jobs it may be for: the same ServiceMinder
customer as its visit, or the same phone, email or house. A phone or an email alone is only a
suggestion: a landlord with two rentals, or a family, shares them across houses. Check the house,
then tap **Link**. Jobs completed in the last 60 days with no quote are listed too ("done"): the
install a quote was for, done before its visit was linked. A job that already has a quote is listed
when it has more than one booking, with **Open the job**: make the right booking a job of its own
there, then Link.

**Link** puts the quote on the job: its scope, estimate and price. **Unlink** (on the job's page)
takes it off again: the quote waits again, and Koala never puts it back on that job by itself. The
job keeps its booking, date and crew either way. No booked job is ever merged, deleted or cancelled
by a link, so a crew phone's job never disappears, and actuals the crew typed offline still arrive
(a job merged into another, or the job signed before the release that a Link replaced, leads to the
job that took it).
A crew phone that had the quote's scope when it was unlinked keeps what the crew typed for its areas,
shown as "Not part of this job any more" and never sent (the server skips such a row); the rest of
its actuals arrive, and its whole job asks for the person-hours again. Once a quote is linked, the
whole job's person-hours the crew entered before stay on the job (the phone sends them back as they
are), and the crew's form keeps them in view under the whole job ("Entered before the quote went on
this job"), never asking for them, so the crew can put them on the areas and clear them. While both
are entered, the job page says so; they are never added together (the Google Sheets export counts
the areas' person-hours, and the whole job's only when no area has any).

**Signed before installs followed ServiceMinder.** A quote signed in Koala before the release (or
while the setting was "koala") made a job with no booking. Until a crew starts it (and while it has
no actuals), its quote still waits on Jobs, which links to that job: Link, or the visit's chain at
the release, puts the quote on the booked job, which takes the old job's place with its notes for
the crew and any blower door test, so the crew has the house once. Its page says so; giving it a date
instead would show the crew the house twice. A job the crew already started keeps its quote, and the
office sorts it out by hand; the release prints how many of each there are (expected 0 and 0).

A quote can be linked to a job the crew already started (signed at the door, or by link that
afternoon). A quote the crew already entered area actuals against cannot be unlinked.

## The crew app

**Prices on the crew's phone.** Crews see the customer's prices on their own jobs: what was sold in
ServiceMinder, line by line with the rebates as minus amounts and each proposal's total (see
docs/serviceminder-sync.md), and, on a job with Koala's own quote, each item the customer signed
for and the price signed (a price change the estimator made shows as its own line). Koala's own
costs, margins, crew pay, the price approvals, the money on the Jobs list and any job the crew is
not on stay with the owner and the office, and a crew can never change a price. A booking's own
words (its notes, parts and answers) still show no dollar amounts, and the parts the office hides
from crews on **Schedule → Import** stay hidden on the booking.

**The Roof card and the Crew app button (Dec 2026).** The tech sheet has a Roof card under the Job card: the
satellite roof lookup of the job's house, for everyone who opens the sheet, kept on the phone for no
signal. And every staff role has a button for the crew app; an estimator looks only. Both are in
`docs/crew-app-roof.md`.

**The job screen is the field tech sheet** (the owner's approved design, Dec 2026; app/crew/TechSheet.tsx,
lib/jobs/techSheet.ts). Top to bottom on a phone:

- The band: the Koala Insulation logo (public/brand/koala-logo.png: replace that one file to change
  it; the service worker keeps it for no signal), "Install sheet" ("Return visit sheet" for a
  warranty or return visit), the service and the town, the day, the arrival time and the arrival
  window (on a job of several days, the booking for today), the planned days as the job list writes
  them ("1.5 days"). The crew members' names are not on the phone (the crew app never learns who is
  on a crew), so the sheet does not list the team. A job of several bookings reads only the words of
  the crew's own bookings and those with no crew (the service, "Ask on arrival", the parts), as the
  booking card does: never the shown booking's when that is another crew's.
- The house: a cutaway with a numbered marker on each spot of the work (the attic, the air sealing,
  the rim joists, the attic stairs or hatch, the bath fans, the baffles at the eaves, the walls,
  the kneewalls, the crawl space, the basement walls, the garage), and a legend. The numbers are the
  work order's. Where a line goes is read from its subject, never a word in passing
  (lib/jobs/workSpots.ts): insulation goes to the place it names ("Blow fiberglass in the attic, cover
  the bath fan housings" is the attic, not the bath fans), a line under "Sales" is what its words are
  ("Vent two bath fans ..." is the bath fans), air sealing at the attic floor is the air sealing and
  air sealing of the basement rim joists is the rim joists; the place is the line's subject's (its
  part's, else the clause that says the work), never one a clause leaves out ("garage attic not
  included") or names to say how to get in ("attic access is in the garage", "enter through the
  basement", "keep the basement door closed"), and a place in a later clause never beats the attic or
  walls the part names unless it says which ("garage walls", "attic over the garage"; "exterior walls,
  garage side too" is the walls), and once the words name the house's attic or walls, or say the work
  at the attic or walls the part names or a material puts it in (blown: the attic; dense pack: the
  walls), a later garage attic or garage walls that says more work of its own (it adds, "also",
  "including", "too", says work, or an amount of the kind the work's clause said) is more work beside
  them ("R-49 house attic, R-30 garage attic", "Attic Insulation: blow R-49 fiberglass. Garage attic
  R-30.", "Install fiberglass blown-in to R-49 1050SQFT, garage attic 300SQFT", "blown cellulose to
  R-49 including attic over garage" are the attic), while one that only says where, or comes first,
  says which ("Blow R-38, garage attic 600SQFT", "Garage attic: blow R-38" are the garage); the
  kneewalls of a room over the garage are the kneewalls. Insulation of a feature at the attic, or
  naming no place, is that feature ("insulate the attic hatch", "insulate and weatherstrip the attic
  pull-down stairs", "insulate the hatch cover": the attic stairs), never one beside it or where it
  goes ("R-38 batts with baffles", "baffles included": no marker; "blow cellulose over the attic floor
  around the bath fans": the attic). A hatch, a door or stairs is the attic stairs only at the house's
  attic (a crawl space hatch is the crawl space; a garage attic's hatch is the garage, while the house's
  attic hatch in the garage ceiling is still the attic stairs; a kneewall attic's door is the
  kneewalls; a bulkhead hatch is on no spot), stairs only with the attic, a pull-down or a ladder
  named, and a stairway wall is a wall; a dryer's, a range hood's, a kitchen's or another room's
  exhaust (a laundry's, a utility room's, a mudroom's; "garage exhaust fan", "exhaust fan in the
  basement": the garage, no spot) is never the bath fans, nor is an attic's ventilation fan ("attic
  exhaust fan", "gable vent fan", "solar powered attic vent fan", "power vent fan in attic"); a bath
  fan vented past a place ("out the gable on the garage side") is still the bath fans. "Closed Cell 2" LP"
  alone says nowhere, nor does a place the drawing does not have (a basement or cathedral ceiling, the
  basement with no walls named, a floor over a porch or an overhang, a bay window's floor, a
  cantilever, a mobile home's belly, a flat roof, the slopes, a sunroom), whatever the material says
  ("Blow cellulose into the floor over the porch" is on no spot; the attic's floor, a crawl space's or
  the floor over the garage are theirs). A
  line that does not say where keeps its number on the work order, with no marker. A third or later
  line on one spot sits beside it, clear of every other marker and inside the drawing, with a leader
  to a spot off the house. Pointing at a line lights its marker. The legend names each spot once with
  the numbers of its lines (three or more in a row as one badge, "1–12", the numbers wrapping in a
  column of their own so the name stays whole), and reads every chip's numbers to a screen reader
  ("3: Air sealing"). The attic's chip says "Attic insulation" only when every line on it insulates the
  attic itself; with removal, duct sealing, wrapping ducts or pipes, or other work there it says the
  place, "Attic". The band is a section named "Install sheet", not a second banner beside the Back
  bar.
- Start or Complete (with Undo start, and what each said). The band fills most of a phone's first
  screen, so while that button is not fully on screen (below the Back bar, above the tab bar) the Back
  bar carries a short "Start" or "Complete" in its place of the status: a tap brings the card on
  screen, where the answer shows (or why not: no signal, actuals still to fill in), and does it. From
  1024 px there is no tab bar, so with the card's button on screen the Back bar shows the status. Then
  the Job card: when to arrive (the booked start, else the day planned; a job begun or done with no
  date has no Arrive row, its Started or Completed row says when), the address with Directions and
  Call (side by side where each has room, else one above the other; a long first name is cut short
  inside its button, and the button's name reads it in full), the service, the customer, the notes
  for the crew,
  and "Ask on arrival" when the flash message or a note asks something at the door (its own words: a
  question, a line that says to ask or find out, or to check or confirm with the customer; never a
  step of the work, "verify the duct run before cutting", the office's errand, "confirm the arrival
  time the day before", a line that says not to ask, "do not ask about financing", or the customer's
  own question, "customer will ask about the tax credit"; nothing is made up). Six lines at most, the
  questions kept first, in the notes' order.
- What the booking says, as before.
- Price and rebates, short as the design has it: for each proposal what the work and add-ons come to,
  each take-off, change order note ("Changed by a change order: Fiberglass", the money it takes off,
  never counted as work) and rebate by name (minus amounts in green), the other items, the tax and the total
  (a sum with a line whose amount ServiceMinder does not give says "Not known", never the sum of the rest)
  ("Not shown" for a total that is the office's only, "Counted on the job of ...", the card's sold
  total), and every line at its price as the crew saw it before, folded under "Each line at its
  price". A job on Koala's own quote shows the Price card (what the customer signed for). A copy from
  before prices came says they come with the next sync.
- Load the truck: this job's materials from Koala's estimate (rounded up), each a box that is the
  Load list's own tick for the day the job loads (one tick for both screens; a day already gone keeps
  none), the always-bring list and the blower door kit that day ("From the estimate"; a long word, an
  item written with slashes or a long street, wraps inside its row, on the Load list too); with no Koala
  quote, the work sold in ServiceMinder and how much the ticket says ("From the ticket", never a
  price), each named by what is loaded (a part two lines share with the place, "Closed Cell 2" LP · Rim
  joists"; a line under "Sales" by its words, "Blow R-49 fiberglass in the attic"). The blower door kit
  goes on the truck (and on the day's Load list) while the job's blower door work is still to do: its
  test-out after a test-in, or air sealing the ticket says is blower door assisted, or a blower door
  test sold, with no reading needed; with nothing sold either, the parts of the booking for the day the crew is on, as that day's
  Load list has them ("From the booking").
- The work order: every line of work sold in ServiceMinder (a line a change order took off crossed
  out, never ticked or numbered, and said once: the line it took off, never that line and the change
  order's own take-off line both, matched at its amount to the cent whatever order the lines come in;
  a take-off with no such line on the card, part of a line taken off or an older app's copy, crossed
  out once on its own, never hidden on a line another take-off took off whole; a change order's words beside the work a note
  under the line it changes, never numbered or ticked; of two lines of its part, under the one at the
  place it names, and naming neither, under the work order), each product of each area of Koala's quote under its area (with the area's
  access, hazards, removal and prep), or a booking's parts (with how many when its bookings agree);
  each line to do numbered from 1 with no gap (the drawing's markers, the legend and "N of M done" use
  the same numbers, and the card says they match the drawing only when the band shows one; a line
  taken off has a grey struck mark in place of a number), with its words, how
  much and, where the crew already sees it, its price (never on
  Koala's own quote's lines: its Price card is item by item). A line under the ticket's catch-all
  part ("Sales") is titled by what it is: its spot's name only when that says the work ("Bath fans"
  for venting them, "Attic insulation" for insulating the attic), else its own words ("Remove the old
  insulation from the attic", "Install a dehumidifier in the basement"); a line under a part two lines
  share by its place ("Rim joists", "Crawl space"). Each says "On the ticket as Sales" (or its part).
  A line a change order took off is crossed out with its amount (its size and its price, grey).
  Each line has a "done" box, kept on the phone per person and job
  (crewDb, like the Load list's ticks): it works with no signal and stays after a reload. It is not
  sent anywhere. A tick is the line's own (its proposal, part, words and amount), never where it sits
  among the others: a line taken off, or another proposal leaving the card, never moves a tick.
- Safety, only when the work calls for it: two-part spray foam (closed or open cell, SPF, two-part
  foam, or "spray foam" as insulation; never the single component foam of air sealing, canned "spray
  foam" around penetrations and top plates included): "Everyone and pets out during the foam work and
  for 24 hours after."; the blower door when the air sealing is blower door assisted or a test is on the job;
  each area's hazards. Never for what a line rules out: "no spray foam", "batts instead of closed
  cell", "customer declined spray foam", "blower door test not included", "(no blower door test)",
  "blower door test by others" call for no rule and put no blower door kit on the truck or the Load
  list; a "no" about something else beside it ("closed cell foam with no gaps", "closed cell foam,
  fiberglass not included") leaves the rule.
- The blower door test and the actuals, as before. From 1024 px wide the work order sits on the left
  beside the job, the price and the truck; the page's order (the keyboard's and a screen reader's)
  is the screen's at each width: the job first on a phone, the work order first beside it.

A job a phone cached with an older app (no booking, notes or prices) still opens: the sheet shows
what the copy has.

- One card per house, with what the booking says (service, parts with how many, flash message,
  notes, answers; no dollar amounts in its words); the signed scope once a quote is linked, with
  its items and the price the customer signed. A job of several bookings
  (a day booked on its own, or a second crew) shows what each one says under its day; a crew reads
  its own crew's bookings (and those with no crew) and sees its own first. The load list gives a
  booked job's parts for the day from that day's booking.
- A job of two crews is on each crew's own days: its card ("Tomorrow", Day 1 of 1) and its load list
  have the house only on the days that crew is booked, older phones too. The office reads the whole
  job.
- A job with no quote takes the whole job's person-hours, drive minutes, days and crew size. The
  office sees the person-hours on the job page, and Verify actuals waits until they are in.
- Phones still running the app from before (a crew can keep it open for hours after a release):
  they get the booking's words in the job's notes ("From the estimator: From the ServiceMinder
  booking ...") and can complete a booked job without the person-hours field their screen lacks.
  Their edits never erase the whole job's person-hours another phone entered: the server leaves
  the person-hours out of their whole-job row. A row they hold for an area the office took off the
  job (Unlink) comes back to them as saved (nothing is stored for it), so they never stay at
  "Syncing…" and can complete the job. The service worker's new version gives them the new app at
  their next launch.
- A started job ServiceMinder moved is on the days still booked, on the phone of the crew booked
  for them; its booking card says the day ("Booked on Wed, Dec 9"), a one-day booking too. The crew
  that started it keeps it under In progress on no day ("Started Fri, Dec 4"), for its actuals.
- A day of a job at another house than the job's (the day a started job began on, moved there) says
  so under its day ("At 48 Birch Ln"), and the load list has the house that day.
- Start tapped by mistake and undone, with nothing entered (no actuals, no blower door test), leaves
  the job not started: the install's next day booked later joins it, one card.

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

A third review found 9 more, each fixed at its cause:

| Defect | How | Test |
|---|---|---|
| A return visit booked before the install was tapped Complete joined that job, and the crew lost it | A job under way takes only a day that carries the install on; Complete or Cancel lets a later booking go to a job of its own | `tests/sql/83_booked_job_round3.test.sql` R3 a return visit |
| The Schedule picked another house's estimate on a phone alone; the chain then put that quote on this house's install | The chain also needs the estimate's own house; the picker picks only the same house | 83 R3 a visit linked to another house's estimate; `lib/office/visitLinks.test.ts`, `app/appointments/parts.test.tsx` |
| One install split across two jobs after a move or a Reopen | Two jobs of one install within 7 days become one (merge_booked_job) | 83 R3 two jobs of one install |
| A crew card showed only the first booking's parts and notes | Each booking on the card, the crew's own first; the load list per day | 83 R3 a crew card; `lib/jobs/crewBooked.test.ts`, `lib/jobs/loadList.test.ts` |
| A quote signed before the release could never be joined to its booked job | Its quote still waits, and Link replaces the old job | 83 R3 a quote signed before the release; `app/jobs/data.test.ts`, e2e |
| Unlink while a crew phone held area actuals offline: the whole batch was refused | Such a row is skipped and named, the rest saved | 83 R3 a row of an area the job no longer has; `lib/jobs/crew.test.ts` |
| After Unlink, the whole job's person-hours were never sent, and the phone re-sent forever | The phone sends from the job: empty rows of the old scope go, the old areas' numbers stay on the phone | `lib/offline/crewSyncCore.test.ts`, `app/crew/ActualsForm.test.tsx`, e2e |
| After Link, the crew's next edit wiped the person-hours on the server | The whole-job row is sent as the phone holds it, never blank | `lib/offline/crewSyncCore.test.ts`, e2e |
| On a phone, a job page with a Possible match scrolled sideways; the reason was cut off on Jobs | Tags that say why wrap; the cards never widen the page | `components/daymark/daymark.test.tsx`, e2e at 390 px |

A fourth review found 9 more, each fixed at its cause:

| Defect | How | Test |
|---|---|---|
| A Monday day booked after the crew started a Friday install became a second job and card; the result depended on import order | A job under way takes a day within 2 working days of its last (booking_carries_on, for Complete and Cancel too); a started job takes a later job once a day between carries it on | `tests/sql/84_booked_job_round4.test.sql` R4 a carry-on day after a weekend |
| A second signed quote for the same house, booked the same week, could never go on any job | The office makes that booking a job of its own (split_job_booking), never merged back; Possible match points to it | 84 R4 the office gives a second quote's booking a job of its own; `lib/jobs/booked.test.ts`, `lib/jobs/waiting.test.ts`, `app/jobs/data.test.ts` |
| Cancelled in Koala and in ServiceMinder, then rebooked: the quote was stuck on the cancelled job | A cancelled job ServiceMinder no longer has lets its quote wait (job_lets_quote_wait) | 84 R4 a quote on a job the office cancelled; `app/jobs/data.test.ts` |
| Cancelled and rebooked in one import: the new job never got the quote | The quote a cancellation lets go is offered to the chain in the same import, and on the office's Cancel | 84 R4 cancelled and booked again in one import |
| A visit linked to the estimate for 12 Elm Street put it on the install at 12 Oak St | The chain needs the same street too, spelled another way at most | 84 R4 the same house number on another street |
| A late visit link put the install's quote on a return visit, the install being done | The chain takes only the first install since the visit; completed jobs are offered in Possible match | 84 R4 a late visit link; `lib/jobs/waiting.test.ts` |
| A day added to a started job set a "Booking moved" flag nobody could clear | Only a moved first day or another crew is flagged; added days follow | 84 R4 a day added to a started job |
| A Reopen or an import merged away the job a crew was working offline: its actuals never arrived | The job that stays remembers the merged job; its actuals and blower door tests land there | 84 R4 a merged job's offline actuals and tests |
| A phone on the old crew app erased the whole job's person-hours with its next edit | The server leaves them out of an old app's whole-job row and keeps them | 84 R4 a row without the person-hours; `app/api/crew/actuals/route.test.ts` |

A fifth review found 6 more, each fixed at its cause:

| Defect | How | Test |
|---|---|---|
| A signed quote moved by itself onto another install of the customer (a crawlspace weeks later, an air sealing job), even one the office linked by hand; the crew loaded the attic scope on the wrong day | Every install the chain leads to counts; one takes the quote by itself only when booked for it: not one already in Koala when the estimate was started, for a quote its closed job let go only the install booked again (since then, same service), never a quote the office linked (jobs.quote_linked_by) | `tests/sql/85_booked_job_round5.test.sql` R5 D1 |
| An install with crew A on day 1 and crew B on day 2: each crew's phone listed the house on both days, and crew A's Complete closed crew B's day | Each crew reads its own days (crew_booked_job_view, withBookedJobs); another crew's later day goes to a job of its own on Complete | 85 R5 D2 D6 and R5 D2 D5; `lib/jobs/crewBooked.test.ts` |
| A booking ServiceMinder moved after the crew tapped Complete disappeared from the crew's phone | A booking past a completed job's work is a job of its own at the import; the job's only booking reaches the phone as a booked install | 85 R5 D3 |
| An office-cancelled job brought back by a ServiceMinder change beside the started job of its install was never joined: two cards for one house on one day | A started job takes a job not started that falls on its days, whichever begins first (merge_booked_job) | 85 R5 D4 |
| Crew A completing a two-crew install closed crew B's later day: off crew B's phone, no Start, no warning | Same cause as the second row: crew B's day becomes its own job, which crew B starts | 85 R5 D2 D5 |
| On a two-crew install crew B got the job, and its parts on the load list, on crew A's day | Same cause as the second row: each crew reads its own first day, days and booked days | 85 R5 D2 D6; `lib/jobs/crewBooked.test.ts` |

A sixth review found 6 more, each fixed at its cause:

| Defect | How | Test |
|---|---|---|
| ServiceMinder moved a started job's booking to another day or crew: the phones kept the old day (a 2-day job showed a phantom day after it), the new day had no card | The crew view gives a job not completed the days its bookings still book, started or not, each crew its own; the crew that started it keeps it on no day; the office's banner offers Set back to Scheduled (follow ServiceMinder); a one-day booking card says its day | `tests/sql/86_booked_job_round6.test.sql` R6 D1; `lib/jobs/crewBooked.test.ts`, `lib/jobs/loadList.test.ts`, `lib/jobs/booked.test.ts` |
| One house, one day, Air Sealing and Residential Retrofit: two jobs, two cards, the quote on neither; the office's Cancel of the extra one undone by a time change | One crew's bookings of other services at the house on days that touch are one job (booking_same_install): no extra job to cancel | 86 R6 D2 |
| The visit's chain put the signed quote on a Return Trip or an Air Sealing day booked before the install | A quote goes on a job by itself only with a booking of a service quotes go on (booking_takes_quote; the owner's `schedule.quote_services`); the other still counts, so the quote waits for the office | 86 R6 D3 |
| ServiceMinder moved a completed job's booking to another crew: that crew read and overwrote the first crew's actuals | A booking after a completed job's work makes no crew a crew of the job (is_crew_job, crew_job_view) | 86 R6 D4 |
| Undo start on a started job whose booking left ServiceMinder cancelled it for good, its quote back to waiting | A started job (or one with actuals) is never cancelled for its booking's removal; a crew cannot set it back; actuals on the quote's areas keep the quote | 86 R6 D5; `lib/jobs/status.test.ts`, `app/api/crew/jobs/[id]/status/route.test.ts` |
| A phone on main's app stuck at "Syncing…" after Unlink, never able to Complete | The answer to that app reports a skipped row as saved | `app/api/crew/actuals/route.test.ts` (with main's own answer handling) |

A seventh review found 6 more, each fixed at its cause:

| Defect | How | Test |
|---|---|---|
| A booking ServiceMinder moved to another house (a landlord's other rental, the other customer of the same name) stayed on the old house's job; the crew's card sent them to the wrong house | A job's bookings are at one place (booking_same_place); a booking moved elsewhere leaves its job at the import (split_booking_elsewhere), the day a started job began on stays, flagged; each booking on the card names its street and unit | `tests/sql/87_booked_job_round7.test.sql` R7 D1; `lib/jobs/crewBooked.test.ts`, `lib/jobs/loadList.test.ts` |
| A booking moved to the next day, or lengthened, after the crew tapped Complete left the crew no card for that day | A booking ServiceMinder changed after Complete (job_bookings.changed_at) whose days run past the work is no day of it (booking_after_work, crew_job_view): a job of its own, or the job's only booking as a booked install, flagged; the office's banner says what the crews see | 87 R7 D2; `lib/jobs/booked.test.ts` |
| A booking with no unit joined two units' installs into one job; Unit B's day showed at Unit A | sync_booked_jobs and merge_booked_job never put bookings of two units on one job | 87 R7 D3 |
| The migration's backfill gave other jobs than a first import of the same file (two jobs and two cards for one install) | sync_booked_jobs runs the import's merge pass, so the backfill and a booking let go on Complete or Cancel do too | 87 R7 D4 (runs the migrations again, as the release does) |
| Start then Undo start left the job started for good: the install's next day became a second job | Undo start with nothing recorded clears started_at | 87 R7 D5 |
| After the office linked a quote, the whole job's person-hours the crew entered vanished from its form but stayed on the job, and the export added them to the areas' | The form keeps them in view while held (jobHoursShown); the export counts the areas' hours, the whole job's only when no area has any; the job page flags the overlap | `lib/offline/crewSyncCore.test.ts`, `app/crew/ActualsForm.test.tsx`, `lib/google/export.test.ts`, `lib/jobs/office.test.ts` |
