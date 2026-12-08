# Automatic appointment updates from ServiceMinder

Koala reads the booked appointments from ServiceMinder on its own, so nobody downloads the
appointment CSV and imports it by hand. Every update goes through the same import as the CSV
(the same reader, the same saved choices, the same database import), so it gives exactly what a
manual import of a download for the same days gives. The manual import on
**Schedule → Import from ServiceMinder** still works, any time.

**Synced installs become jobs.** When installs are scheduled in ServiceMinder (the booked jobs
setting, `docs/booked-jobs.md`; on in production), each install an update brings in is a job on
**Jobs** and on the crew's phone, as after a manual import: the same rules, run by the same database
trigger when the update is saved. A date, crew or length ServiceMinder changed moves the job. A
booking ServiceMinder no longer has cancels a job no crew started (a started job, or one with the
crew's hours on it, stays and is flagged "Booking removed"), and it comes back if the booking does.
The days of one install that come in over several updates are one job. An update with nothing new
changes no job. Only an update whose data is complete marks a booking removed, so an update that
could not read everything never cancels a job.

## For the owner: turning it on (about 5 minutes)

1. **Create an API key in ServiceMinder.** Control Panel → **API Keys** → Add. Name it (for example
   *Koala Estimator*) and leave **Branding-scoped?** unchecked, so the key covers your own
   organization. Copy the key. (The key is free.)
2. **Find a ServiceMinder user id.** The downloads run as a ServiceMinder user who is allowed to see
   **Reports** (the owner's own user is fine). Control Panel → **Users** → open that user: the id is
   in the page's address (…/User/1234) or on the user's details.
3. **Paste them in Koala.** Schedule → **Import from ServiceMinder** → **Connect ServiceMinder**:
   paste the API key and the user id, tap **Save**. Koala locks the key on the server; from then on
   it shows only its last 4 characters ("the key ending in 3333").
4. **Test connection.** Koala asks ServiceMinder for the days an update covers (14 days back to 180
   days ahead) and shows the same preview the manual import shows: how many appointments the first
   update would add, change, leave as they are and mark removed, every appointment, the rows that
   have a problem, and the names that need a choice. **Nothing is saved by a test.** Check especially:
   - "ServiceMinder answered … read from its download": good. If it says the **appointment list**
     was read instead, the user id probably cannot see Reports (fix it in ServiceMinder, or use
     another user, and test again), or the download was not ready in time (testing again later may
     get it). A test the list answered does not know the download's columns: the first update that
     reads the download keeps its columns as the ones later updates expect. If that download lacks a
     column Koala uses (for example Parts, Notes or ServiceAgentName) or one of the business's own
     questions, and the appointments it updates have something for it, nothing is cleared: each
     appointment keeps what it has (its people, team member and crew together), no columns are kept
     as the ones to expect, and the status says to test the connection again.
   - "ServiceMinder did not send … columns the office's CSV has": if they are missing from the
     **download**, with automatic updates on Koala would clear those columns (for example Notes or
     Parts) on every appointment it updates. Turn automatic updates on only if that is fine;
     otherwise keep importing the CSV by hand and tell us. If they are missing from the **appointment
     list** (read when the download cannot be had), nothing is cleared: each appointment keeps what
     it already has for them, and new ones get them once the download is used. A list without one of
     the people columns (ServiceAgentName, AdditionalAgents) keeps each appointment's people, team
     member and crew together, so a new lead is never put with the old crew. It keeps each one's
     kind too (see "A visit booked under an install service" below).
   - "ServiceMinder did not send … of the business's own questions": appointments already in Koala
     have answers to questions (for example "Attic access") that ServiceMinder did not send. From the
     **download**, an update would clear those answers on every appointment it updates, so turn
     automatic updates on only if that is fine. From the **appointment list**, each appointment keeps
     its answers. Once turned on, a download that loses one of the questions the test saw updates
     nothing until the connection is tested again and turned on again with that test.
   - "Part of the download came: only the appointments in it would be checked": a big account's
     download comes in pages (see **Big accounts** below) and a later page was not ready in time.
     The preview marks removed only appointments whose ServiceMinder number is in the pages that came,
     as an update would (an update in that case keeps the page still being prepared and reads on from
     it next time), so nothing needs doing. "Not complete: nothing would be marked removed" means Koala could not tell that it
     read everything (for example the appointment list came in more than one part).
   - Names "waiting for a choice": see below.
5. **Turn on automatic updates.** The first update runs right away and says what it did.

Updates check ServiceMinder's download against the columns of the test they were turned on with. So
while they are on, a test that worked offers **Turn on again with this test**: it keeps them on, makes
that test's columns the ones updates expect, and runs an update right away. That is the way back
after "ServiceMinder's download changed" (a good test alone changes nothing), with no need to turn
them off first.

To change the key later: **Replace key** (then test and turn on again). A test counts only for the key
it tested: one still waiting for ServiceMinder when the key is replaced (in another tab, say) counts
for nothing and says so, so automatic updates never turn on with a key no test has tried. To stop:
**Turn off automatic updates** (the key stays) or **Disconnect** (the key is deleted). Only the owner
sees these buttons.

## Every day

- **When it runs.** When anyone on the team opens a page of the app (any page, the field app or the
  crew app) and the last successful update is more than an hour old; once a night (the nightly job at
  07:15 UTC) as a backstop; and whenever the owner or the office taps **Sync now** (on the Schedule,
  or on the import page). A phone that just sits on the field or crew app does not start updates:
  the app's own download of its list every minute never asks ServiceMinder for anything
  (ServiceMinder's API guidelines: no calls on every refresh, whether or not anyone is looking). Only
  one update runs at a time, even when several people open the app at once. Sync now runs at most
  once a minute (tapped sooner, it says so); turning automatic updates on (or on again with a test),
  and saving choices for names that wait, run one right away.
- **When it fails.** After a failed update, an app opening waits 5 minutes before trying again, then
  10, 20, 40 … minutes after each further failure in a row, at most 4 hours (ServiceMinder's API
  guidelines: back off on errors); the first update that works starts again from nothing. A key
  ServiceMinder refused is never tried again on its own (not by an app opening, not at night): only
  **Sync now** tries it, or a new key (**Replace key**, test, turn on).
- **What ServiceMinder sees.** Each update asks for one download of these days (start it, look
  whether it is ready a few times, fetch it), and each download is also listed in that ServiceMinder
  user's **Reports → Downloads** queue, where it can be fetched again. So expect at most about one an
  hour while the team uses the app, one a night, and one for each Sync now. A download ServiceMinder
  is still preparing when an update stops waiting (45 seconds) is kept, and the next update reads it
  (an app opening an hour later, the nightly run, or Sync now), never asking for another: it is
  kept for about a day (longer than the longest wait before the next update), and asked for again
  only when it is older or ServiceMinder no longer has it. The same goes for a page of a big
  download, so the newest bookings (the highest numbers, on the last page) always come in.
- **Where to see it.** The Schedule page (owner and office) says "Last updated 10:32 AM", what
  went wrong with the latest update in plain words, and which names need a choice. The office sees
  the same status on the import page, never the key. The jobs an update made or moved are on
  **Jobs** and on the crews' phones (their next sync, within a minute), as after a manual import.
- **Which days.** From 14 days back to 180 days ahead (business days, Eastern unless the business's
  time zone is set). Appointments on other days are left alone, except a booking Koala has on those
  days that ServiceMinder moved to another day (a customer who postponed to next summer): it is
  moved to its new day, as a manual import of the download moves it, never marked removed. The
  appointment list (read when the download cannot be had) holds only these days, so for a booking it
  no longer has on them Koala asks it for the two years after them too: found there, the booking is
  moved there; on none of them (or listed as cancelled), it is marked removed; if those days cannot
  be read, it is kept as it was and the status says which. A booking an earlier update marked removed
  that the download lists on another day is booked again on that day. The download, too, is asked
  only for these days and the two years after them, never for the account's whole history
  (ServiceMinder's API guidelines: no full dataset again and again), so a booking moved more than two
  years past these days, or to before them, is on no day Koala asks for and is marked removed, as with
  the appointment list.
- **A visit booked under an install service.** ServiceMinder books some estimate visits under an
  install service (for example Residential Retrofit) with only the estimator on them. An update makes
  such a booking the estimator's estimate visit, as a manual import does, also while its service
  waits for a choice. It shows on Schedule and on the estimator's phone, and never becomes a job.
  If someone on it waits for a choice (they may be on a crew), it stays an install until the office
  chooses. Data without one of the people columns (the appointment list without the lead or the
  helpers, or a first download without one) cannot say who is on a booking, so it never decides
  this. A booking Koala has keeps its kind with its people: an install the estimator leads with a
  crew on it stays an install on that crew (its job is never cancelled), and the estimator's visit
  stays the estimator's visit (it never becomes a job no crew sees). A booking new to Koala gets its
  service's kind until the next update with everyone on it.
- **New names are never guessed.** A service with no kind chosen yet, or a person who is not a team
  member's exact full name and has no choice saved, shows under **Needs a choice** (and the update
  says so as a warning). Until someone chooses, an appointment new to Koala with such a name is
  listed as Other (on nobody's phone, no crew) or with nobody assigned. An appointment Koala already
  has keeps what Koala still knows of it: a service renamed in ServiceMinder keeps the appointment's
  kind (an install stays on its crew's phones), and a new helper on it keeps its team member and
  crew. It shows ServiceMinder's names either way. When the new name now leads it (a visit given to
  a new estimator, an install to a new crew), it is never left on the old lead's or the old crew's
  phones: nobody is assigned, as a manual import of the download does, and an install keeps its
  crew only while the team members Koala knows on it are still on that crew (else it has no crew).
  Choose on the import page (**Needs a choice** → Save choices; "Not on the team"
  is a choice too); an update runs right away and applies it (even a moment after the update that
  listed the name), and the choice is kept for every later update and import. If an update was
  already running, or automatic updates are off, the answer says when the choice applies.
- **Removed appointments.** An appointment that ServiceMinder no longer lists on those days (or lists
  as cancelled, if its download has a status column) is marked **Removed from ServiceMinder**,
  exactly as a manual import marks it, but only when Koala knows it read everything that appointment
  could be in. An appointment whose row ServiceMinder sent but Koala could not read is never marked
  removed: it is kept as it was, and the status says which.
- **Big accounts.** ServiceMinder's download comes in pages of 25,000 appointments, in order of
  their ServiceMinder number (Id). When a later page is not ready in time, the pages that came are
  complete for their numbers: those appointments are all checked (and marked removed if gone), the
  page still being prepared is kept, and the next update reads on from there. So a cancellation is
  marked removed within a few updates however long ServiceMinder takes, and the status says "Part of
  ServiceMinder's download came in" meanwhile.
- **When not everything could be read** (the appointment list used instead and it came in more than
  one part, a page of the download whose numbers are not numbers, or a download whose status does not
  say how many appointments it holds), Koala brings in only new and changed appointments, marks
  nothing removed, and says so.
- **A download cut short.** ServiceMinder says how many appointments each download holds. A file
  that holds fewer (or more) is not used: it could mark real bookings removed. Koala reads the
  appointment list instead (or, for a later page of a big download, checks only the pages before it)
  and says so; the next update asks for the download again.

## Proposals: what each job was sold for

The franchise writes its proposals in ServiceMinder. With the same API key, each automatic update
also reads every proposal in bulk, so nobody downloads proposals one by one to know a job's scope
and price. Nothing to set up: once automatic updates are on, the proposals come with them.

- **Where it shows.** On a booked job's page, the owner and the office see **Sold in ServiceMinder**:
  the proposal's title, its status as ServiceMinder writes it, the day it was accepted, every line
  (Item, Description, Price; rebates are negative lines), the tax and the total, and **Open the
  customer's copy** (the customer's own link to the proposal in ServiceMinder). The job's **About this
  job** says what it was sold for, and its costs use that price for the margin. On **Jobs**, a booked
  job with no quote in Koala shows that price, marked ServiceMinder ("Total being read" while a sold
  proposal's lines are still coming, never "No quote yet"). On **Estimates**, **From
  ServiceMinder** lists the open and accepted proposals, newest first, with their totals and a link to
  the job an accepted one is on.
- **What the crew sees.** On the crew's phone, the job has a **Scope** card: each item, how much
  ("1,050 sq ft", read from the line's words such as 1050SQFT, 130LNFT, 210SQFT), and what to do.
  Never a price, a total or the customer's link. Rebates, Sales lines, discounts and any other line
  about money are left out (the same choice as the booking's parts: **Schedule → Import** lets the
  office show or hide each part by name), and so is any option the customer did not choose. A line
  that takes money off (a negative amount: a rebate, a "Bonus Rebate" under Sales) never reaches a
  crew, even when the office shows its part: showing a part brings back only its lines of work. A
  phone still on the app from before gets the same scope in its notes.
- **What an estimator sees.** On **All my estimates**, the proposals of the customers of the estimate
  visits assigned to them, with their totals (they wrote them). Never the customer's link, and never
  a job (estimators do not open Jobs). Any other proposal, none.
- **Which job a proposal goes on.** Koala never guesses. It looks at each customer's installs in
  date order (installs that take a quote: an install, a retrofit or insulation, not a return trip or
  an air sealing day on its own). A job is one install; a job made of two installs (below) is two,
  each worked out by its own days, as a job of its own would be. A proposal can be a job's when it is
  for the same ServiceMinder customer as the job's booking; it was accepted on or before the job's first booked day, or up to 3
  days after it (signed on the install day, entered later); it is not at another house than the
  booking's (when both have an address); it is not a change order or a proposal bundled into another;
  and it is not already sold on another job. Koala then says "sold" by itself only when:
  - exactly one such proposal is left (at the job's house, when Koala can tell; on or before the
    day, when one is), and it was accepted in the 90 days before the job's first day, and
  - no other such proposal was accepted more than 90 days before the first day, and
  - no newer proposal of the customer may be the job's own: one written since it was accepted that is
    still open, or one accepted since. A newer one is fine when the customer has another booked job
    still waiting for its proposal (the newer one is that job's). Once it is accepted in time for this
    job too (by its first day), Koala cannot tell which is which: both are possible on both jobs.

  Else every such proposal is possible, and the office chooses. Two accepted proposals that are not
  bundled are never a guess, however old one of them is: the older one may be this install's main
  proposal and the newer one an add-on (the office can put both on the job), or the older one a
  repeat customer's earlier work, or each the proposal of one of two installs. Nor is a proposal
  written before the customer's earlier install, when that install has no sale yet, and accepted only
  after it (a paper signature at the install, entered in ServiceMinder later): it may be that
  install's, so it is possible on both jobs, never sold on the later one by itself. A proposal accepted
  more than 90 days before the first day is only ever possible, never sold by itself. The two numbers
  are settings (`app_settings` key `serviceminder.proposal_links`, `{"stale_days": 90, "late_days":
  3}`). Its change orders and its bundled proposals come with it, and count only once the customer
  accepted them (their own accepted date): one not accepted yet, declined, or a bundled alternative
  the customer did not choose is listed, not counted, and is not on the crew's scope. A proposal sold
  on a job of its own stays counted there only, also when ServiceMinder later bundles it (or makes it
  a change order) with a proposal sold on another job. One that goes with sold proposals of two jobs
  (bundled with one, a change order of the other) is listed on both, counted on neither, and is on
  neither crew's scope until the office puts it on one: **Sold on this job** (tick **Take it off that
  job**).
- **A sale stays with its install.** Koala keeps each sale, and each choice the office makes, on the
  install's booking in ServiceMinder (its first booking still booked: a booking of a service quotes
  go on, then the earliest day), not on the job. A booking stays the same booking when ServiceMinder
  moves it, so:
  - **Moves.** ServiceMinder moving an install, even months out or past the customer's next install,
    keeps its sale, its price and its crew scope. So does a new accepted date after the install
    (accepted again after an edit, or a paper signature entered later). An install still to choose
    keeps its possible proposals when it moves, while each still could be its own. Koala checks its
    own sale again at each update with the same rule that made it, the sale's own dates set aside: it
    stays while a fresh read would still sell it (the proposal still accepted, at the house, not
    refused by the office, still in ServiceMinder, no other accepted proposal that could be the job's,
    and nothing newer accepted that may be the job's own). The 90 days and the 3 days are for the
    other proposals, not for the one Koala sold. A new quote that is only written (still open: the
    customer's next project, or one written on site) never takes a sale away, on a scheduled, started
    or completed job; it only stops Koala making a new sale by itself. So the order in which the
    updates saw things never matters, and the same data again changes nothing: a newer proposal
    accepted before the job's day, or an older one that reaches the customer later (two ServiceMinder
    contacts merged, an address fixed), makes both possible, as one read of the same data would.
    Nothing moves a sale to the customer's other install by itself.
  - **Two jobs that become one.** When ServiceMinder moves one booking next to another of the same
    install, Koala makes the two jobs one (booked jobs). For the proposals they stay two installs:
    Koala remembers which install each booking was of (the job it was on before), so the one job has
    both sales, each as who made it, and the sold price is both. Each install is worked out by
    itself: a new quote, or the other install's proposal, never drops its sale, and each still drops
    by itself when it no longer fits (the customer declines it in ServiceMinder). A **Not this job**
    the office said about one of the two does not hide what the other one sold. An install still to
    choose (two possible proposals) keeps them beside the other install's sale, so the job and the
    Jobs list still ask; once the office chooses for one install, the other takes the proposal left
    by itself. On the one job, a proposal the office puts on it says which install it is for (**Which
    install is it for?**, by any of its days): Koala never guesses it, and keeps it on that install's
    first day.
  - **One job made two again.** When bookings leave the one job (the office's **Split**, a second
    crew's later day that goes to a job of its own when the first crew taps **Complete**), each sale
    goes with its own install's booking: each job is back to its own sale, its own sold price and its
    own crew scope. A day the office split off is an install of its own from then on: it takes its
    own accepted proposal, but never by itself one the office passed over when it chose for the
    install it was split from.
  - **Cancelled in ServiceMinder.** A cancelled booking takes its sale off the job. When the install
    goes on (a day of a multi-day install cancelled, or cancelled and booked again within the week, on
    the same job), the next update puts its sales and the office's choices (sold, or not this job) on
    the same install's next day. On a job made of two installs, that is a day of the same install,
    whatever the order of the days: the other install's day never takes it, also when the other
    install has no sale yet, and neither does a day the office split off.
  - **Booked again.** When the whole install is cancelled, its sales and the office's choices wait on
    the cancelled booking (on no job). They go to the install booked in its place: the customer's one
    booked job at that house all booked in ServiceMinder after the sale or the choice was made,
    whatever its service is called, and whichever ServiceMinder showed first (the new appointment, or
    the cancel). Customers
    cancel and call back: the office never chooses twice, and Koala never sells the proposal the
    office passed over there (Koala's own pick there gives way). A "not this job" goes there as it
    is. A sale goes there only while nothing there is new to it: every other proposal that could be
    that job's was there when the office (or Koala) chose, and could have been the cancelled
    install's. A proposal new since then (the customer's next project) makes Koala ask: the old choice
    and the new proposal are both possible there, and Koala sells neither by itself. This is checked
    at every update, so a proposal accepted after the install was booked makes Koala ask too. With two
    such installs, or two cancelled installs for one, Koala asks on each. An install booked before the
    sale or the choice is another install: it keeps its own sale (and never takes a "not this job"
    said about the cancelled one), and so does one whose sale was accepted after the cancelled
    install's day. A sale only ever goes onto a booking of a service quotes go
    on, never onto an air sealing day; a job left with only an air sealing day takes no proposal by
    itself. With no install in its place (the install is off for good), the sale is on no job. A job
    ServiceMinder cancelled shows no sale, and nothing can be chosen on it until it is booked again.
  - **Moved to another house or another customer.** When ServiceMinder corrects a booking's address
    to the landlord's other house, or moves it to the right one of two customers, a sale or a choice
    made on it is no longer the job's: it goes to the same install's booking still at that house (of
    that customer), and else waits as when the install is cancelled. The job is then worked out as
    any other: its own house's and its own customer's proposals. So the other house's crew is never
    sent to its scope, and Koala never sells the proposal the office passed over there.
  - **The customer's address changed in ServiceMinder.** A proposal carries the customer's address
    (a zip fixed, a move, a mailing address); the booking keeps the address it was booked at. Koala
    checks the house when it makes a link; afterwards only the booking moving to another house takes
    it off. So a scheduled or a completed job keeps its sale, its sold price and its crew scope.
  - **"Not this job"** holds for every booking of the job, so it holds for each part when the office
    splits a booking off.
  - Koala needs no special step for any of this, and nothing in the audit log changes when jobs merge
    or split: the jobs' own entries (merged, split) say what happened.
- **One job per proposal.** A proposal is sold on one job only, so its price is never counted twice.
  In **This customer's other proposals**, one already sold on another job says so (**Sold on another
  job**, with that job's day and a link). Its button is **Move to this job**, and it asks first: tick
  **Take it off that job**. The move is in the audit log on both jobs.
- **Two accepted proposals for one job.** Both show as possible, each with **This is the one**: one
  tap and it is the job's. Every later update keeps that choice, and the customer's next install then
  takes the other one by itself (not a day split off this install). **Not this job** takes a proposal off a job, and Koala never puts it
  back there by itself; **This customer's other proposals** lists the rest, each with **Use for this
  job** (also the way back). On an install whose only sale is Koala's pick, a proposal the office
  uses for it takes the place of the one Koala picked (which is then free for the customer's other
  installs) when it could have been Koala's pick there (accepted by the install's day, or up to 3
  days after); one accepted later (an add-on, a change) goes beside it, and so does any proposal
  beside the office's own choices. Koala works out only its own links again at each
  update; the owner's and the office's choices stay.
- **How it reads them.** The first time, and once a day: every open proposal, and every one changed
  or accepted in the last 180 days, and also those changed since the last complete read. In between,
  only those changed since the last complete read (with a few hours of overlap, as ServiceMinder's
  clock and time zone are not documented), and, apart, those changed since it began. Pages of 500, one after another. The list may not carry
  each proposal's lines; then Koala asks for that proposal's details, for a proposal new to Koala,
  changed, or listed as changed since the last complete read began (a second, short list), so a
  price or a description changed on one line is read by the next update, whichever read sees it
  first. The overlap lists the same proposal again for hours: Koala reads it again then only when it
  read its lines more than six hours ago (ServiceMinder's clock is not documented), never at every
  update. A proposal whose lines are not read this time keeps its lines and its total while its head
  is the same; if ServiceMinder asked Koala to slow down for a read it was due, the next read of
  changes starts where this one did, so it lists it again. At most 100 requests a run (one that fails counts too), 0.1
  seconds apart: those the lists carry this time first, then the accepted ones of booked jobs, then
  the open ones. The rest come with the next update, and the job says "being read". Every
  update also asks for the lines of each proposal Koala has without them (left by an earlier update),
  whether or not a list carries it this time, until they are read; the Schedule page says "Part of the
  proposals came in" until then. The details only add the lines: a field they leave out or send empty
  (the customer, the address) keeps what the list said (or what Koala has, for a proposal no list
  carried this time). ServiceMinder's API guidelines: page one after another, never fetch the same
  record again and again, never re-read everything on a schedule, back off on errors.
- **Lines ServiceMinder will not send.** When ServiceMinder refuses a proposal's details, or its
  answer for that one proposal is an error (HTTP 500), cannot be read, or takes too long, Koala says
  so once ("… proposal N … Koala asks for its lines again tomorrow"), goes on with the next proposal,
  and asks for that one again at most once a day, after every other proposal. So one bad proposal
  never holds back the others' lines. Meanwhile the job says "ServiceMinder refused to send its
  lines" and the Schedule page has nothing more to say. Koala stops asking for the rest of that run
  only when ServiceMinder as a whole is the problem: it asks Koala to slow down (HTTP 429, or words
  like "too many requests" or "rate limit"; "generate" or "unlimited" are not such words), refuses
  the key, cannot be reached, the time is up, or two proposals in a row fail (it may be down).
- **Proposals deleted in ServiceMinder.** A complete daily read lists every open proposal and every
  one accepted or changed in the last 180 days. One Koala has that it would have listed (open, or
  accepted in those 180 days) and that it did not list, ServiceMinder no longer has (deleted there),
  whether or not its lines were read: Koala says so once ("ServiceMinder no longer has proposal N:
  Koala stops reading it and links it to no job by itself"). It leaves the Estimates list, Koala
  takes it off the job it had sold it on (the job's other accepted proposal, say a corrected one, is
  then the job's), never counts it as a change order or a bundled proposal, and never lets it hold
  another proposal back. One the office chose stays listed on its job, tagged "No longer in
  ServiceMinder", but is not counted in the sold price or sent to the crew, and the install's other
  accepted proposals are offered beside it (the office chooses again); the same for one the customer
  declined.
  If ServiceMinder lists it again, it is back. A read of changes only never decides this.
- **When it runs, and when it fails.** In the same update as the appointments, right after them. The
  appointments' result is recorded first; the proposals are read after, under a lock of their own
  (no two updates read them at once), within at most 40 seconds, and within what is left of the
  update's 100 seconds (no request starts after that, and none may run past it). With less than 10
  seconds left, they wait for the next update, and Sync now says so. A slow or failing ServiceMinder
  never stops or delays the appointments, or changes what they did: the Schedule page says "Proposals
  last read 10:32 AM" and, when the proposals did not work, what went wrong in plain words. It says
  "The appointments came in as usual" only when the appointments' own update worked. When
  ServiceMinder refuses the key, cannot be reached, or asks Koala to slow down for the appointments,
  the update reads no proposals (they would fail the same way). After a failure, an update that
  starts on its own leaves the proposals alone for a while (5 minutes, then longer after each failure
  in a row, at most 4 hours); **Sync now** always tries.
- **Test connection** also counts the proposals the first update would bring (how many are open and
  accepted, how many it would add and change). It saves none and asks for no details.
- **What Koala keeps.** Each proposal (its ServiceMinder number, customer name and service address,
  dates, status, title, service, tax and total) and each line as ServiceMinder sends it, with every
  cost taken out (a line's unit cost is never stored or shown). No email or phone. The audit log gets
  counts only.
- **Known limits.** ServiceMinder does not document its status words, so Koala shows them as they
  are and goes by the accepted date. A proposal deleted in ServiceMinder that was accepted more than
  180 days ago is not in the daily read, so Koala cannot tell it was deleted: it stays as it was last
  read (take it off a job with **Not this job**). The service line's price is its base price plus its
  unit price times its quantity (0.00 in the owner's sample); a line's total is ServiceMinder's
  ExtendedTotal. If a total looks wrong against ServiceMinder's own, tell us with the proposal number.

## What the messages mean

| Message | What to do |
|---|---|
| ServiceMinder did not accept the API key | The key was deleted or mistyped in ServiceMinder. Create a new one, **Replace key**, test, turn on. Koala does not try that key again on its own (not on an app opening, not at night); if it works again in ServiceMinder, **Sync now** tries it. |
| The ServiceMinder user cannot run downloads | The user id is wrong or cannot see Reports. Koala reads the appointment list instead meanwhile. The list has none of the business's own questions, and no parts, arrival window, notes, constraints or flash message: each appointment already in Koala keeps what it has for those, and a new one gets them once the download is used. It marks nothing removed unless it is complete. If automatic updates were turned on with a download that has a status column and the list has none, the list cannot tell a cancelled appointment, so one marked removed stays removed. Replace with a user who can see Reports. |
| ServiceMinder did not answer / is having trouble | ServiceMinder is down or slow. Nothing changed; Koala tries again (an app opening 5 minutes later, then longer after each failure in a row, up to 4 hours; or Sync now). |
| An update is already running, one ran less than a minute ago, or automatic updates are off | Sync now runs at most once a minute. Try again in a minute. |
| Part of ServiceMinder's download came in | A big download, read a part (a page) at a time: the appointments in the pages that came were all checked; the next update reads on from the page ServiceMinder was still preparing. Nothing to do. |
| ServiceMinder was still preparing the download | Big accounts take time. Koala reads the appointment list meanwhile and keeps the download: the next update (an app opening an hour later at the soonest, the nightly run, or Sync now) reads that same download instead of asking for another (it is kept for about a day). That download is as old as when it was asked for, so whatever changed in Koala since (an import by hand, or an update that read the appointment list meanwhile) is newer and is left as it is: a booking is never moved back to an older time or marked removed by it. |
| ServiceMinder's download changed | The download no longer has a column it had when automatic updates were turned on: a standard column or one of the business's own questions (an update would clear it on every appointment), or its status column (a cancelled appointment it still lists would be booked again). Nothing was updated, and every update stops here (automatic updates stay on) until the owner tests the connection again and, if the preview is right, taps **Turn on again with this test** under it. (Only the download is checked this way: when the appointment list is read instead, a column it lacks is kept as it was on each appointment, and the status says which.) |
| ServiceMinder's download lacks columns the appointments here have | Automatic updates were turned on after a test the appointment list answered, so the download's columns were not known, and the download has no column for something the appointments it updated have: a standard column (for example Parts, Notes or ServiceAgentName) or one of the business's own questions (for example "Attic access"). Nothing was cleared: each appointment kept what it has (and its people, team member and crew together), and the update counts as only partly done until the columns are known. Test the connection again: a test that reads the download says what an update would clear, and **Turn on again with this test** makes its columns the ones updates expect. |
| ServiceMinder's appointment list could not be read | The download could not be used (the message says why: often a user who cannot see Reports), and the appointment list read instead came without something every appointment needs (its number, service or start time). Nothing was changed. Fix why the download cannot be used, or tell us; meanwhile import a download by hand. |
| ServiceMinder sent no appointments | An empty download while appointments are booked: nothing was changed (it would have marked them all removed). Test connection says the same instead of previewing them as removed. |
| Some appointments from ServiceMinder could not be read | ServiceMinder sent a row Koala cannot read (a start that is not a date and time, no service, a comma out of place). That appointment was left out and kept as it was in Koala (never marked removed for it); the message gives its ServiceMinder Id. Fix it in ServiceMinder; the next update reads it. |
| "… rows ServiceMinder sent had a problem in the last update" | The count of rows that were left out or used without something (for example an install with no crew, which crews do not see). Importing a download of the same days by hand lists each one in its preview. |
| Automatic updates are not set up on the server | `SERVICEMINDER_KEY_SECRET` is missing in Vercel (see below). |
| Not on this copy of the app | A preview (or another copy that shares the live database) never connects, tests or runs updates. Use the live app. |
| The saved ServiceMinder key cannot be read | `SERVICEMINDER_KEY_SECRET` was changed. Paste the key again (**Replace key**), test, turn on. |
| The … read of the proposals did not work | ServiceMinder's proposals could not be read this time (the message says why). The appointments came in as usual. Koala tries again with the next update (Sync now tries at once); what it read before stays as it was. |
| Part of the proposals came in | Some proposals' lines come with the next update (ServiceMinder is read a little at a time: 100 a run), or a list was cut short. Each update reads more, until none is left; the message says how many. Nothing to do. |
| Some proposals' lines could not be read | ServiceMinder refused a proposal's details, or its answer for that one proposal failed (the message says what it said): Koala asks again once a day, after the others, and says nothing more meanwhile. Or ServiceMinder no longer has it (deleted there): Koala stops reading it and takes it off the job it had sold it on. Said once. If the proposal matters, look at it in ServiceMinder; on its job, **Not this job** takes it off. |
| N accepted proposals could be this job's | Koala does not guess: tap **This is the one** on the proposal that was sold here. Every update keeps it. A repeat customer's older proposal, or one with a newer proposal still open, also waits for this choice, and so does a proposal accepted after the customer's earlier install with no sale yet (it shows on both jobs: choose on the right one). So does an older proposal beside a newer one (the main proposal and an add-on): choose the main one, then **Use for this job** on the add-on under **This customer's other proposals**. |
| That proposal is already sold on another job | A proposal is sold on one job only. To move it here, tick **Take it off that job** and tap **Move to this job**. |
| The proposals were not read this time | Another update was still reading them, or the appointments took most of this update's time. They come with the next update. Nothing to do. |

## Release notes

- **New:** automatic appointment updates from ServiceMinder (this page). The owner connects once;
  updates run when someone opens the app, every night, and on **Sync now**.
- **Synced installs become jobs.** With installs scheduled in ServiceMinder (booked jobs, released
  just before this), an update makes, moves and cancels jobs exactly as a manual import does: a new
  install is a job, a moved booking moves its job, a removed booking cancels a job no crew started.
  The release check (`scripts/release-migrations.sh`) builds a database the way production got
  there: the bookings come in first, then the booked jobs migrations and this one, in order, twice.
  It checks the 8 jobs, then runs the first update over production's bookings: they come back
  unchanged and the 8 jobs stay as they are. It works the same whether main has booked jobs or not.
- **A visit booked under an install service** with only the estimator on it is the estimator's
  visit for updates too (booked jobs made it so for the manual import). An update from data without
  the lead's or the helpers' column keeps each booking's kind with its people: it never cancels an
  install's job, or makes a visit a job, for want of those columns.
- **Crew status and updates.** `crew_set_job_status` now takes the booked jobs lock first, so a
  crew's Complete at the moment an update changes that job's booking no longer fails (before, the
  database stopped one of the two). Nothing else changes for the crews.
- **The manual import** still works, any time, with the same result.
- **Proposals from ServiceMinder.** Each update also reads the proposals (see Proposals above): a
  booked job shows what it was sold for, line by line, the Jobs list its sold price, Estimates the
  open and accepted ones, and the crew its scope with no price. Release: run
  `supabase/migrations/20261207000001_serviceminder_proposals.sql` after the sync migration (it adds
  tables, views and functions only, and one trigger on its own links table; it writes no appointment,
  quote, job or booking). No
  new setting or environment variable: the same key, the same server secret.
- **Proposals, third review.** Two booked jobs that become one keep both sales, each as who made it
  (Koala's stays Koala's, and still drops when the customer declines it); a proposal bundled after it
  was sold is never counted on two jobs; lines ServiceMinder refuses are asked for at most once a day
  and said once, and a proposal ServiceMinder no longer has stops being asked for. All in the same
  migration (not yet run in production).
- **Proposals, fourth review.** One job made two again (Split, a second crew's day split off on
  Complete, a booking cancelled and booked again): each sale goes with its own install's bookings. A
  sold proposal accepted again after its install stays on it; one signed on paper and entered later is
  never sold on the customer's next install by itself. A proposal deleted in ServiceMinder after its
  lines were read leaves the job and the Estimates list. One proposal whose details always fail never
  holds back the others' lines. All in the same migration (not yet run in production).
- **Proposals, simpler links.** Each sale and each office choice is kept on the install's booking,
  not on the job, so moves, two jobs made one, and one job made two need no special step (the
  trigger on jobs is gone). A day of an install cancelled, or cancelled and booked again within the
  week, keeps the job's sale and the office's choice; "Not this job" holds for every part of a job.
  All in the same migration (not yet run in production).
- **Proposals, where a link belongs.** A link is on its booking's job while the booking is still
  booked, still the proposal's customer's, and still at its house (the customer's address changed in
  ServiceMinder moves nothing). A cancelled install's sale and the office's choice wait for the
  install booked again (the customer's one install at that house booked after it, any service name,
  in either order), and go there only while nothing there is new to them; else Koala asks. On a job
  made of two, a cancelled day's sale stays with its own install. All in the same migration (not yet
  run in production).
- **Proposals, each install its own.** Two installs made one job stay two installs for the
  proposals: each keeps its sale, its questions and its days (a cancelled day's sale goes to its own
  install's next day, never the other's), and a day the office split off is an install of its own. A
  quote only written (open) never takes a sale away; an office choice ServiceMinder deleted, or the
  customer declined, is no longer counted or sent to the crew; the install booked again is one booked
  after the sale or the choice. A read of changes no longer asks again and again for the lines of a
  proposal that did not change. All in the same migration (not yet run in production).

## Setting it up (whoever runs Vercel and Supabase)

1. **Database.** In Supabase (SQL Editor), **before** merging the code, in this order:
   `supabase/migrations/20261205000001_booked_jobs.sql` and `20261205000002_visit_links.sql` (they
   ship with booked jobs: skip them if that release already applied them), then
   `20261206000001_serviceminder_sync.sql`. The sync migration adds tables and functions, and
   changes one function: `crew_set_job_status` takes the booked jobs lock before the job's row, the
   order an import's trigger takes them in. The live app works the same with it applied, and
   running it twice changes nothing. Then check (expected values for production with booked jobs
   released: 8 jobs, one per booked install):
   `select count(*) from jobs` (8);
   `select count(*) from appointments a where a.kind = 'install' and a.status = 'scheduled' and not exists (select 1 from job_bookings b where b.appointment_id = a.id)` (0);
   `select source, connected, auto_sync from appointment_sync_state` (serviceminder, false, false).
   Then `20261207000001_serviceminder_proposals.sql` (the proposals: new tables, views and functions
   only; it writes no appointment, quote, job or booking, and running it twice changes nothing), and
   check: `select count(*) from serviceminder_proposals` (0);
   `select source, last_status from serviceminder_proposal_sync` (serviceminder, null: never read yet).
   Before that, on a local copy: `git fetch`, then `bash scripts/release-migrations.sh`. It applies
   the same files in the same order, twice, on a database shaped like production, and runs these
   checks, the first update and the first read of the proposals. It must end with `done`.
2. **Vercel → Project → Settings → Environment Variables**, for **Production only, never Preview**:
   previews use the production database, so a preview must never connect, test or run an update
   (it would record its own errors on the live status, or write the live appointments with code that
   is not released). Koala also checks this itself: on Vercel it runs updates, Test connection and
   the owner's connect buttons only on the production deployment (`VERCEL_ENV=production`); a
   preview's import page says so and shows the status only.

   | Variable | Value |
   |---|---|
   | `SERVICEMINDER_KEY_SECRET` | **Required.** A long random string, at least 32 characters: `openssl rand -base64 32`. Server only, never shown to anyone. The owner's API key is stored locked with it (AES-256-GCM). Changing it later makes the saved key unreadable: the owner pastes the key again. |
   | `SERVICEMINDER_API_URL` | Leave **unset** in production (ServiceMinder itself, `https://serviceminder.com`, is used). Only the tests set it, to their stand-in. |
   | `SERVICEMINDER_SYNC_ENABLED` | Leave **unset** on Vercel. Off Vercel (a local copy with its **own** database, the end-to-end tests) updates run only when it is `true`. Never set it on a copy that uses the live database. |

   `CRON_SECRET` (already set for the nightly learning job) also runs the nightly backstop update.
3. Redeploy, then the owner follows the steps above.

## How the key is kept

- The owner pastes the key once. The server locks it with `SERVICEMINDER_KEY_SECRET` before it is
  stored; the database never holds the key in the clear. The key is always posted to the server,
  never put in the page's address (where the browser's history and a request log would keep it), even
  when Save is tapped before the page has finished loading on a slow phone: the form then posts to its
  server action and the page comes back with the answer.
- It is stored in a table no signed-in user can read or write, not even the owner (only the server
  reads it, to call ServiceMinder). The owner's screen gets only its last 4 characters and the
  ServiceMinder user id; the office gets the status only; estimators, crews and the public get
  nothing (database rules, checked by `tests/sql/90_serviceminder_sync.test.sql`).
- Saving, replacing, disconnecting and turning automatic updates on or off are audited with who did
  it, never the key. Each update is audited with its counts only (how many added, changed, removed,
  the kind of any error): never a customer's details, never the key.
- The key is never logged and never put in an error message (ServiceMinder's own messages are
  cleaned of it before they are shown).

## What is confirmed on the owner's first run

ServiceMinder's public documentation describes the endpoints but not everything in their answers.
Koala reads them defensively; the owner's first **Test connection** shows what actually came:

- Whether the API's appointment download has the same columns as the office's CSV (Id, ContactId,
  Service, Parts, ScheduledStart, …, Notes). The test lists any column Koala uses that did not come.
- How a cancelled appointment appears. Koala asks the download without cancelled appointments
  (`Canceled` off: the office's CSV has no status column, so one in the file would read as booked), so
  a cancelled appointment drops out of the download, which a complete update marks removed. If the
  download has a Status (or Cancelled) column all the same, a row it calls cancelled, deleted or void
  is left out and, on a complete update, marked removed.
  The test records the status column and the business's own question columns with the standard ones
  (when the download answered it; else the first update that reads the download records them, if it
  lacks nothing the appointments it updates have); a download that later lacks one of them (renamed
  or dropped in ServiceMinder) updates nothing.
- That the download's status counts the appointments the file holds (Records, as the documentation
  says). Koala uses a download only when the file holds exactly that many; if the test says the
  download "held 8 appointments, but ServiceMinder said 9" every time, tell us (the count may include
  something else), and meanwhile the appointment list is read instead.
- How the download's file comes. ServiceMinder's documentation says the CSV file's contents, not
  JSON. Koala reads the CSV whatever it is labelled (text/csv, or a file to save,
  application/octet-stream, even an Excel label): it looks at what the file is, not what it is called.
  Only a zip or an Excel workbook (known by their first bytes) cannot be read yet; then the test says
  so and the appointment list is read instead.
- That the download keeps to the days asked for (`Appointments.ScheduledFrom` and `ScheduledThrough`,
  as the documentation describes them; Koala asks a day wider on each side). If ServiceMinder sent
  more, the download would only be bigger: Koala keeps to its own days either way.
- That the download holds what it is asked for, as the documentation's switches (the same as the
  web's Reports → Downloads form) describe them: the business's own questions as columns
  (`IncludeCustomFields`), and every appointment booked, queued, started or done (`Scheduled`,
  `Queued`, `Started` and `Completed` on; `Canceled` off), as the office's CSV has them. An install
  finished last week is still on the update's days: a download without it would mark it removed. The
  test lists any of the business's own questions the appointments here answer that still did not come.
- That a ResultCode of 0 means success (any other ResultCode, with its Message, is an error).
- The appointment list's fields (only used when the download cannot be had). Koala reads each
  appointment as ServiceMinder documents its AppointmentSlot: `AppointmentId`, `DateTime` (the start,
  in the business's own time), `Duration` (minutes, written as `DurationFormatted` when that says the
  same), `ServiceName`, `ServiceAgentName`, `AdditionalServiceAgents` (each helper's `ServiceAgent`
  name), `Contact` and `CancelReasonId` (an appointment with a cancel reason is cancelled). It has no
  parts (its `AddOnParts` carry no names), arrival window, notes, constraints or flash message, and
  none of the business's own questions: an update from the list keeps what each appointment has for
  those. Its `Status` codes are not documented, so Koala does not read them.

## For developers

- Code: `lib/appointments/sync/` (`api.ts` ServiceMinder's endpoints, `plan.ts` the import's rows,
  `run.ts` one update and the test, `sealKey.ts` the key at rest, `status.ts` the words, `server.ts`
  the live wiring), `app/appointments/import/ServiceMinderConnect.tsx` and `syncActions.ts`,
  `app/appointments/SyncBar.tsx`, the nightly cron (`app/api/cron/nightly`).
- Jobs: an update writes appointments only through `appointments_apply_sync`, which calls
  `appointments_apply_import`, so the booked jobs trigger (`appointments_booked_job`, deferred to
  commit, security definer) makes and moves the jobs as for a manual import, under the service
  role too. Lock order: the import's advisory lock, then (at commit) the booked jobs lock, then the
  jobs' rows; no booked jobs function takes the import's lock, and `crew_set_job_status` takes the
  booked jobs lock before the job's row. `tests/sql/91_sync_jobs_seam.test.sql` sends the same
  bookings both ways and checks the jobs match, and runs a Complete and an update at the same
  moment (two sessions, through dblink).
- Database: `supabase/migrations/20261206000001_serviceminder_sync.sql`
  (`serviceminder_connection`, `appointment_sync_state`, the lock `appointment_sync_claim` /
  `appointment_sync_finish`, which counts failures in a row in `failures`: the claim makes a run that
  starts on its own wait the retry time doubled for each, at most 4 hours, and never retries a key
  ServiceMinder refused on its own; the app's waits are in `lib/appointments/sync/claim.ts`; the
  test's result `appointment_sync_record_test`, recorded only for the key it tested (the
  connection's `saved_at`), with no columns when the appointment list answered it
  (then the first update that reads the download sends `download_columns`, which
  `appointment_sync_finish` keeps as `expected_columns`, unless the download lacks a column or a
  question the appointments it updates have values for: those fields are held as `p_hold.fields`,
  nothing is sent and the run ends `partial` with `columns_kept`), and `appointments_apply_sync`,
  which is `appointments_apply_import` for complete data and adds and changes only otherwise; its
  `p_hold` says what it leaves as it is:
  `as_of`, when the data was asked for by the database's clock (the run's lock time, carried by a
  kept download), so an appointment changed after it is neither changed nor marked removed;
  `fields`, the fields the appointment list does not carry, which a stored appointment keeps;
  `keep`, the Ids of rows that could not be read (and of bookings the appointment list no longer
  has on the update's days that could not be looked for on the days after them), which complete
  data does not mark removed;
  `from_id`/`to_id`, the Ids of the part of the download read, outside which nothing is marked
  removed; `keep_removed`, data that cannot tell a cancelled appointment, which books no removed
  appointment again). A download page still being prepared is kept in `appointment_sync_state.pending_download`
  (`{id, rowId, page, queuedAt, asOf}`), and the next update reads on from it.
- Proposals: `lib/proposals/` (`api.ts` the proposal list and details, `normalize.ts` a proposal as
  Koala keeps it, totals in whole cents, no cost, `scope.ts` the crew's words and quantities,
  `sync.ts` the read in an update and the test's count, `status.ts` the words, `data.ts` the pages'
  reads), called from `runServiceMinderSync` after `appointment_sync_finish`, with the same run id:
  before it records the appointments, the run takes the proposals' own lock
  (`serviceminder_proposals_claim`), and recording the proposals frees it
  (`serviceminder_proposals_finish`, or `serviceminder_proposals_release` when they were not read).
  Database: `supabase/migrations/20261207000001_serviceminder_proposals.sql`
  (`serviceminder_proposals`, `serviceminder_proposal_lines`, `serviceminder_proposal_urls`,
  `serviceminder_proposal_links` (each link kept on a booking, an appointment id, with the booking's
  house when the link was put on it (a trigger) and, for an office's sale Koala put on the install
  booked again, `carried_from`; one `sold` row per proposal at most), `serviceminder_proposal_sync`;
  `serviceminder_job_links`, the job each link is on (the job that holds its booking, while it is
  still booked or the job is started, of the proposal's customer, at the link's house or the
  proposal's: `serviceminder_link_at_house`), and `serviceminder_job_proposals`, one row per job and
  proposal over it, the app's read (owner and office); `serviceminder_proposals_apply` and
  `serviceminder_proposals_finish`, which refuse a run that holds neither lock;
  `serviceminder_relink`, Koala's links (step 1 keeps the possible links of an install still to
  choose beside the other install's sale on a job made of two; step 2 moves a link with no place
  (its booking cancelled, or moved to another customer or house) to its install's booking still
  there (`serviceminder_install_of` on a job made of two); step 3 lets go of an office's sale it
  carried where something new came, then carries each link still with no place to the one install
  booked again (`serviceminder_link_may_take`) when nothing there is new to it; step 4 keeps each of
  Koala's sales while `serviceminder_link_pick`, given the sale as `p_kept`, still picks it; step 5
  makes new ones with `serviceminder_link_pick` over `serviceminder_link_candidates`,
  `serviceminder_customer_jobs`, `serviceminder_link_days`, never selling by itself a proposal whose
  sale waits, and skips a job of the same install as a job holding the office's sale);
  `serviceminder_job_choice`, the office's (`p_move` to take a proposal off another job; `p_booking`,
  the install on a job made of two, required there; a "not this job" on each of
  `serviceminder_job_bookings`);
  `serviceminder_job_sold` and `crew_serviceminder_scope_view`, both over `serviceminder_job_sold_base`,
  which never counts a proposal on two jobs: `shared` marks one that goes with sales of two; the crew
  view never has a negative line). No trigger on jobs: merges and splits move bookings, and links
  follow their bookings. A kept sale's own dates and house do not count (`serviceminder_link_candidates`
  `p_kept`);
  `serviceminder_link_earlier` makes a proposal accepted after an earlier install with no sale only
  possible. Each run also loads the proposals Koala has without their lines and not gone
  (`ProposalStore.loadUnread`, those refused in the last day apart) and asks for their details,
  listed or not (`proposalDetails` says whether a failure is that proposal's own: `record`);
  `serviceminder_proposals_apply`'s meta `details_refused`, `full_read_since` and `window_from` keep
  `details_refusals`, `details_refused_at` and `gone_at`. The crew API puts each job's scope
  on `soldScope` for the app that sends `x-koala-crew-scope: serviceminder`, and in the notes for one
  that does not (`lib/jobs/crewScope.ts`). Tests: `lib/proposals/*.test.ts`,
  `tests/sql/92_serviceminder_proposals.test.sql`, `tests/sql/93_serviceminder_proposal_links.test.sql`,
  `tests/sql/94_serviceminder_proposal_merges.test.sql`, `tests/sql/95_serviceminder_proposal_dates.test.sql`,
  `tests/sql/96_serviceminder_proposal_installs.test.sql`, `tests/sql/97_serviceminder_proposal_rebooks.test.sql`,
  `tests/sql/98_serviceminder_proposal_places.test.sql`, the end-to-end run's "proposals" steps.
- A stand-in for ServiceMinder's API, `tests/mocks/serviceminder.mjs`, follows the documented shapes
  (HTTP 200 errors with a ResultCode, a download not ready yet or ready only minutes after it was
  asked for, paging by RowId, the business's own questions only with `IncludeCustomFields`, a missing
  column, a status column, JSON and zip downloads, the CSV sent as a file to save (application/octet-stream),
  the appointment list with Skip and Take, and the proposal list and details). The unit tests
  start it on a free port; the end-to-end run serves it under `/serviceminder` on the Supabase
  stand-in (`SERVICEMINDER_API_URL`). The real host is used only in production.
