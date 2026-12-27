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
2. **Choose the ServiceMinder user the downloads run as.** A user who can see **Reports**: the
   owner's own user is fine. You only need that user's **email** (the one they sign in to
   ServiceMinder with). Koala asks ServiceMinder for its users with the key and keeps that user's
   id, never the email. (Their user id, a whole number, works too, and Koala checks that it is an
   active user's. A number read off a page's address in ServiceMinder may be some other number: that
   is how "UserId not valid" happened on Dec 11, so type the email.)
3. **Paste them in Koala.** Schedule → **Import from ServiceMinder** → **Connect ServiceMinder**:
   paste the API key, type the user's email in **ServiceMinder user's email (or user id)**, tap
   **Save**. Koala says which user it found ("Saved the key ending in 3333, as ServiceMinder user
   4242 (the active user with that email)"). If ServiceMinder has no active user with that email, or
   two, nothing is saved and Koala says so. Koala locks the key on the server; from then on it shows
   only its last 4 characters ("the key ending in 3333") and the user's id.
4. **Test connection.** Koala asks ServiceMinder for the days an update covers (14 days back to 180
   days ahead) and shows the same preview the manual import shows: how many appointments the first
   update would add, change, leave as they are and mark removed, every appointment, the rows that
   have a problem, and the names that need a choice. **Nothing is saved by a test.** Check especially:
   - "ServiceMinder answered … read from its download": good. If it says the **appointment list**
     was read instead, the banner under it says why. "ServiceMinder did not accept the user id"
     ("UserId not valid"): ServiceMinder does not know the saved user id; tap **Replace key**, paste
     the key again, type the email of a user who can see Reports, **Save**, and test again (saving
     turns automatic updates off: turn them on again as in step 5). Otherwise
     the user probably cannot see Reports (fix it in ServiceMinder, or use another user, and test
     again), or the download was not ready in time (testing again later may get it). A test the list answered does not know the download's columns: the first update that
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

- **Before ServiceMinder is connected.** Koala says a proposal or a link is "being read" only when an
  update will read it. An update reads ServiceMinder only while it is connected (a key saved) and
  automatic updates are on: then the app opening (once the last update is over an hour old), the
  nightly run and **Sync now** run one, on the live app only (a preview shares the database but never
  runs an update, and automatic updates can only be turned on where updates run). An update reads
  nothing while the last one stopped on something only a person can fix: ServiceMinder refused the
  key (no update tries it again on its own), the server cannot open the saved key, or the server is
  not set up. In any other state (before the owner connects ServiceMinder, with a key saved but
  automatic updates still off, after a disconnect, or while such a stop lasts):
  - nothing is "being read", no job asks ("Choose the proposal"), nothing is offered, and the office
    cannot choose a proposal (it can still **Remove** its own choice);
  - a job Koala has read nothing for shows as it did before proposals were read: on **Jobs**, "No
    quote yet" and the service; on its page, "No quote on this job yet" and one plain line, "What this
    job was sold for in ServiceMinder shows here once automatic updates from ServiceMinder run"; no
    scope on the crew's phone; nothing on **Estimates** or the **Schedule** page. This is production
    at this release: its 13 booked jobs came from the office's CSV import, and no key is saved yet;
  - what Koala read before (after a disconnect) stays as it was read: the job's proposals, lines and
    sold price, the price on **Jobs**, the crew's scope, the **Estimates** list. The job page and
    Estimates say plainly "This is what Koala last read from ServiceMinder. Automatic updates are not
    running, so it is not kept up to date." A proposal ServiceMinder named that Koala never read (or
    whose lines it never read) is "Total not known", never "being read". A booking Koala never read
    the link of (imported by hand since) holds nothing back and asks nothing.

  Once the owner turns automatic updates on, every booked job whose link Koala has not read is
  "being read" (the Jobs list says "Total being read") until the first update reads ServiceMinder's
  appointment list a moment later; then each job shows ServiceMinder's own record, or asks the office.
- **When the read of the links does not work.** A link is "being read" only while an update will
  read ServiceMinder and its read of ServiceMinder's appointment list works. It works until it fails:
  before it ever got through whole, the first update that does not read it says it does not (its
  proposals step failed, or the list did not answer); after that, two updates in a row that do not
  read it say so (one is taken as passing: ServiceMinder asked Koala to slow down, or the time was
  up). Then no link is "being read": a job whose booking's link Koala does not know says plainly
  **Koala could not read which proposal this install was booked from: the automatic updates do not
  get through ServiceMinder's appointment list right now**, holds nothing back, and asks the office
  like a job booked by hand (the customer's accepted proposals, **Use for this job**, **No proposal
  for this job**); the Jobs list says **Choose the proposal**, and the office's tap works. When the
  customer has another job whose link Koala could not read either, the proposals offered say plainly
  that one of them may be that install's. Once an update reads the list whole again, ServiceMinder's
  own record is back, and it wins over a tap made meanwhile (see "ServiceMinder's record wins" below):
  a proposal the office used that ServiceMinder says was booked for the customer's other install
  counts there, and the tapped job says so; one ServiceMinder does not name elsewhere (an add-on, a
  job booked by hand) stays until the office removes it. Each update reads the links first, whatever the
  proposals do: when ServiceMinder refuses its proposal lists (for example "Proposals are not enabled
  for this organization"), the links are still read and kept, and a proposal a booking names that
  Koala does not have is asked for and, refused too, said once ("ServiceMinder says this job was
  booked from proposal #N, but refused to send it"), never "being read" for good. While an update
  that starts on its own leaves the proposals alone after failures, it still reads the links (not
  when ServiceMinder asked Koala to slow down or refused the key).

- **Where it shows.** On a booked job's page, the owner and the office see **Sold in ServiceMinder**:
  where the proposal came from ("Booked from this proposal in ServiceMinder", or "Added by the
  office"), its title, its status as ServiceMinder writes it, the day it was accepted, every line
  (Item, Description, Price; rebates are negative lines), the tax and the total, and **Open the
  customer's copy** (the customer's own link to the proposal in ServiceMinder), and **Print proposal**
  when a proposal is sold on the job: a branded copy for the customer in Koala's proposal design, with
  the same lines and totals and never a line ServiceMinder marks internal (see
  [customer-proposal.md](customer-proposal.md)). The job's **About this
  job** says what it was sold for, and its costs use that price for the margin. On **Jobs**, a booked
  job with no quote in Koala shows that price, marked ServiceMinder ("Total being read" while a
  proposal on it is still being read; "Counted on the job of Sun, Dec 13" when its proposal counts on
  the customer's other job; the part Koala knows, marked "Part only", or "Total not known", when
  ServiceMinder refuses to send a proposal's lines; never "No quote yet" for a job sold in
  ServiceMinder). On **Estimates**, **From
  ServiceMinder** lists the open and accepted proposals, newest first, with their totals and a link to
  the job one is on.
- **What the crew sees: the customer's prices.** On the crew's phone, the job has a **Scope** card
  that reads like ServiceMinder's field ticket: for each proposal on that crew's card, every line at
  its price (how much, "1,050 sq ft" read from words such as 1050SQFT, and what to do; "2 × $150, less
  $50" when a line has its own discount, shown only when those numbers make the line's price), the rebates,
  discounts and other money lines as minus amounts (a "Bonus Rebate" under Sales too), the tax and the
  proposal's total, the same numbers as the job page. A line a change order took off stays listed,
  crossed out, at its price, so the lines always add up. A proposal priced on its service line alone
  (a Blower Door Test bundled with the sale, a sale with no lines) is on the card too, with that line
  and its total. When a proposal's price counts on another job, the card says "Counted on the job of
  ..."; the card's **Sold total** shows only when it is the whole job's sold price, never while the
  Jobs list says "Total being read" (a proposal or a day's link not read yet). Never the customer's
  link, and never Koala's own costs, margins or crew pay: those, the price approvals and the money on
  the Jobs list stay with the owner and the office, and a crew can never change a price. The office's
  choices on **Schedule → Import** (which parts crews see on a booking) still work on the booking card
  as before; on the Scope card they never hide a rebate, a Sales line or any other money line: a line
  that takes money off or talks about money shows with its name and amount whatever its part is
  called ("Mass Save Incentive", "Instant Savings"). A part of work the office hides there keeps its
  name off the Scope card, as before prices came, and its amount shows as "Other items" so the total
  still adds up. A line ServiceMinder marks **internal** (kept off the customer's proposal: where a
  franchise may write its crew's labor or pay) never reaches a crew at all: not its words, hours,
  rate or amount. Its proposal's total counts it, so when it has an amount the Scope card shows no
  total for that proposal ("Total: Not shown. Some items on this proposal are for the office only")
  and no Sold total: a crew can never work out the labor by taking the lines from the total, and no
  number on the card differs from the job page. The office still sees those lines and the total on
  the job page. An option the customer did not choose is left out (it is not in the total). A phone
  still on an older app gets the work only, as before, until it opens the new app. On a phone or
  tablet several people sign in on, a job someone left there (hours typed with no signal, not sent
  yet) opens only for that person, never for the next one, even from a link to it.
- **Work written under "Sales".** Salespeople often put real add-on work on a line whose item is
  **Sales**: "Baffle attic space at the eaves", a bath fan duct and vent run to the outside, foam board
  over the attic hatch. They also put money there: "Bonus Rebate (Valid Until 12/31)", a discount,
  financing. So Koala reads each Sales line by its own words, not by the word Sales:
  - **Work** (item "Sales", how much, the words and its price) when it takes no money off and its
    words say what to do and say nothing about money. A Sales line of work included at 0.00 is work
    too.
  - **Money** (shown at its amount, never as work to do) when it takes money off (any negative amount,
    whatever its words), or its words are about money: a rebate, a discount, a credit, a bonus or
    promo, financing ("12 months same as cash"), a fee, a deposit, tax, a payment or payment plan, a
    charge, "% off", "$100 off", an offer "valid until" a date, "No charge", "Free", a gift card. Also
    when it has no words that say what to do: no words at all, only a count or size ("2 EA",
    "130LNFT"), or just "Sales".
  - The office's **Sales** choice on **Schedule → Import** (hidden from crews, as it starts) stays as it
    is and still hides the word "Sales" among a booking's parts. It does not decide the proposal's
    Sales lines: they are always on the Scope card, work as work, money as money.
  - Words this list does not know ("Holiday special", say) on a Sales line at a positive price read as
    work. If one of those is really money, the office can ask the salesperson to put a word such as
    "promo" or "discount" in it, or write it as a negative line.
- **Two crews on one job.** When the attic is booked on Crew A and the crawl space on Crew B at the
  same house, the two days are one job, and each crew's card has the house on its own days only. The
  Scope card follows: each crew reads the proposals its own bookings were booked from, with their
  change orders. Crew A reads the attic, Crew B the crawl space. What the office chose for the job
  (**Use for this job**) is the whole job's: every crew on it reads it, with no second tap. Once
  ServiceMinder names that proposal on a day of the job (the office tapped it, then linked the
  appointment to it in ServiceMinder), it is that day's, as any proposal a day was booked from: Crew
  B's crawl space day booked from its own proposal never reads Crew A's attic as its work. A crew
  whose own days on the job were all booked by hand (ServiceMinder names no proposal for them) reads
  the whole job's scope, so a helper crew added by hand is never sent out without one. Once one of
  the crew's own days names its proposal, a day added by hand (the attic runs over) adds nothing:
  Crew A never reads Crew B's crawl space as its own work. A day whose link Koala has not read yet
  (new, or changed since the last whole read of ServiceMinder's appointment list) brings nothing
  until it is read: that crew never reads the other crew's proposal as its own work meanwhile,
  connected or not. A day with no crew yet (an unassigned technician) is no crew's own: it brings
  the proposal it was booked from to every crew on the job, and nothing when it was booked by hand.
  This goes by the same days the job's proposals come from: a day ServiceMinder cancels after the
  crew's Start, whose work was begun, still counts, so the other crew's card never picks up its scope.
  A crew with no day of its own left on the job reads only what the office chose (and what a day
  with no crew was booked from). The owner and the office read the whole job.
- **A change order that takes work off.** The customer drops the crawl space walls, or swaps R-38
  for R-49, and accepts a change order in ServiceMinder. Its line that takes money off is then a
  change of scope, not money: the crew reads **Taken off: Closed Cell 2" LP**, the line's words and
  its amount (in red on the Scope card). When that line fits one line of work whole (the same part and
  the same amount, and the same size when its words say one, such as 210SQFT) of the proposal it
  changes or of an earlier change order of it, that line of work is no longer the crew's work: it
  stays listed, crossed out, at its price, so the proposal still adds up.
  A take-off line written with the part alone, or with words that do not repeat the size ("Customer
  removed crawl space walls"), fits on the part and the amount. So a swap shows only R-49, and the
  crawl space walls are no longer work. Only a line of work can be taken off: a line of a part about
  money (Rebate, Discount and the like, even when the office shows it) never is. For a line under a
  part of work, Koala goes by what its own words say of the work, never by a list of ways to say
  "free" alone:
  - **Taken off** when its words say the work is removed (removed, deleted, declined, cancelled,
    omitted, dropped, "take off", not needed, no longer, out of scope, the customer will do it
    themselves, a customer who waived the work: "Homeowner waived the removal of the old insulation
    1050SQFT", "Customer waived the air sealing"), even beside words about money: "Credit - customer
    removed the air sealing from the job", "Removed from scope (credit)", "Air sealing removed, price
    adjusted" and "Customer declined the air sealing, refund" take the air sealing off the crew's
    card. Words that remove money are not words that remove the work ("Removal fee waived", "Waived
    the charge", "Waived" alone, "Waived per office"). It is taken off too when it fits a line of work
    whole and says nothing else: no words, that line's own words (ServiceMinder fills a line's words
    from the part's default text: "Fiberglass -2,700.00 Install formaldehyde-free fiberglass blown-in
    to R-49 1050SQFT" takes the attic fiberglass off), or only its size.
  - **Money** (at its amount on the Scope card, never work to do or take off) when its words are about money (a rebate, a discount, a
    credit, a bonus, a reduction, an adjustment, savings, a percentage such as "20% Reduction";
    financing, a fee, a deposit, tax, a payment, a charge, interest, a loan, a balance, an invoice, an
    offer "valid until" a date, "same as cash", "cash back", "$100 off"; or the work given free in its
    money sense: "No charge", "Waived", "Goodwill", "Complimentary", "N/C", "free of charge", "for
    free", "at no cost", "On the house"), when it has no words of its own, or when it repeats a line of
    work's own words at another amount (a price cut of that line):
    "Home Air Sealing -1,850.00 No charge" lowers the total and leaves the air sealing on the crew's
    card as work, never "Taken off". Those words count only in their money sense:
    "formaldehyde-free" says what the product is, and "on the house side of the garage" names a
    place. "Home Air Sealing -370.00 20% Reduction" leaves the air sealing as work, and the discount
    shows as a money line.
  - **A note beside the work** otherwise: words Koala reads as neither removed work nor money ("On
    us", "Comp", "Covered by the utility program", "Paid by the utility", "Covered under warranty",
    "Gratis", "Zero cost to customer", "Half the attic 525SQFT"). The crew keeps the work and reads
    **Changed by a change order: Home Air Sealing** with the change order's words under it and its
    amount (in the caution colour on the Scope card, never an item of work on the job card), so words
    Koala cannot read never take work off the card silently, nor leave it there unsaid.
  - **Under Sales**, where money lines sit beside the work, a change order's line takes Sales work
    off only when its words say so and say nothing about money: the work line's own words at its
    amount ("Sales -150.00 Bath fan duct and vent run to the exterior"), or words that say the work is
    removed ("Customer will seal the attic hatch themselves"). The crew reads **Taken off: Sales**, the
    words and the amount. Anything else under Sales is money (shown at its amount, never a note):
    "Holiday bonus", or no words at all, at exactly the foam board's price never takes the foam board
    off the crew's card. A Sales line of work a change order adds is shown like any other.

  A change order is a change order even when ServiceMinder books a day from it (the extra
  half day for the R-49): on the same job it goes with the proposal it changes, so the swap still
  shows only R-49 and "Taken off: ... R-38". When a take-off fits two lines alike (two walls, the same part, amount and
  size), Koala does not guess which: both stay, and the crew reads what was taken off. A change
  order not accepted yet changes nothing. The owner's and the office's job page shows every line with
  its price, as before. Phones on an older app read the same words ("Taken off: ...", "Changed by a
  change order: ...").
- **What an estimator sees.** On **All my estimates**, the proposals of the customers of the estimate
  visits assigned to them, with their totals (they wrote them). Never the customer's link, and never
  a job (estimators do not open Jobs). Any other proposal, none.
- **Which job a proposal is on: ServiceMinder's own record, else the office's one tap.** Koala never
  guesses. ServiceMinder's appointment list names, for each appointment, the customer proposal it
  was booked from (`RootProposalId`). Each update reads it for the update's days (the same days as
  the appointments) and keeps it, one row per booking. A job's proposals are:
  - the proposal each booking it holds was booked from. A booking the job holds is one still
    booked. Once the crew started the job, it also holds a day ServiceMinder cancelled after the
    crew tapped Start, if that day is on or before the day of the tap: the work on it was begun. A
    day cancelled for later than that, or before the tap, is no day of the work: its proposal leaves
    the job, as the day leaves the crew's card. Two days booked from one proposal show it once;
  - the proposals the office used for the job (below).

  Their change orders and bundled proposals come with them, and count only once the customer
  accepted them (their own accepted date): one not accepted yet, declined, or a bundled alternative
  the customer did not choose is listed, not counted, and not on the crew's scope. A proposal counts
  once it is accepted (its accepted date; ServiceMinder's status words are shown as they are).
  Nothing is kept per job: the job's proposals are worked out from its bookings each time a page is
  opened. So when ServiceMinder moves a booking (another day, even months out), two jobs become one,
  the office splits a job, a crew's Complete sends a second crew's day to a job of its own, or
  ServiceMinder cancels a day, each proposal goes with the bookings it came from. Nothing needs to
  follow it, and nothing can be left behind on the wrong job.
- **Counted once.** A proposal can be on two jobs at once: two appointments booked from one proposal
  (the attic one week, the crawl space a month later), a job split in two, or a second crew's day.
  It is listed on each job, and its scope is on each crew's card, but its price counts only on the
  job with the earliest first day. The other job says **Counted on the job of Mon, Dec 14**, with a
  link, on its card and in its About this job; on the Jobs list it says the same instead of a price
  (never "No quote yet"). The Jobs list counts the price once, and the figures do not count that job
  among the jobs without a price.
- **A proposal ServiceMinder named that Koala does not have yet** (accepted more than 180 days ago, or
  not listed): the next update reads it on its own, first, within the same limit. Until then the job
  says **Proposal #N is being read** and the Jobs list "Total being read". It never shows another
  proposal meanwhile. If ServiceMinder refuses to send it (often it was deleted there before Koala
  read it), the job says so, and Koala asks again once a day. Meanwhile it holds nothing back, as a
  proposal ServiceMinder no longer has: it is not counted and not "being read", the job's other
  proposals count, and the Jobs list names it ("ServiceMinder refused to send proposal #N"). If it was
  the job's only proposal, the job asks the office (the customer's accepted proposals, **Use for this
  job**, or **No proposal for this job**) and the Jobs list says **Choose the proposal**. If
  ServiceMinder sends it later after all, it is the job's as any proposal it was booked from; a
  proposal the office used meanwhile stays until the office removes it.
- **The office's one tap.** On a job ServiceMinder names no proposal for (an install booked by hand),
  the job lists the customer's accepted proposals that are on no other job, newest first, each with
  **Use for this job**, and the Jobs list says **Choose the proposal**. One tap, and it is the job's:
  its lines, its price, the crew's scope. **No proposal for this job** says there is none (a return
  trip, a warranty visit): the Jobs list stops asking. A job that has a proposal lists the customer's
  other accepted proposals on no job as **Also accepted**, each with **Use for this job** (an add-on
  proposal that is not a change order), without asking. The office can **Remove** its own choice:
  it is off the job for good. A day of the job ServiceMinder cancelled and books again, or the
  crew's Start, never brings it back. It stays only on another job that shows it now (the same
  install split in two). ServiceMinder's record is not the office's to remove. Only the owner and the office choose, only
  an accepted proposal ServiceMinder still has, of the job's customer, and not a change order or a
  bundled one (those come with their proposal). A proposal already on another live job is refused
  with a plain message naming that job's day (the job ServiceMinder booked from it first): open that
  job first. Every choice is in the audit log. Open proposals are not offered: they are on Estimates.
- **ServiceMinder's record wins over a tap made without it.** While the read of the links does not
  work, the office can tap a proposal that ServiceMinder in fact booked the customer's other install
  from (Koala could not read it then). The tap keeps which of the customer's other bookings Koala did
  not know the link of at that moment, and waits for the next update that reads the list whole with
  its appointments saved (an update whose appointments Koala could not save, or whose download lost a
  column, reads the list all the same but decides nothing: a move ServiceMinder made meanwhile comes in
  with the next one). What Koala learns of the customer's bookings up to that read is what
  ServiceMinder's record says of the tap, and only an install that could have made Koala refuse the
  tap counts: when ServiceMinder names the proposal on one of those bookings, or on an install it
  booked in place of one of them (ServiceMinder moves an install by cancelling it and booking it
  again: the new booking names the proposal, Koala had it only after the tap, and the old one is no
  longer booked and was never on the list), its record wins. An install of the customer cancelled
  before the tap (it was on no live job then: the tap was right, as for an install booked again by
  hand), a visit of another kind booked from the proposal (a test-out is no job), or a second visit
  ServiceMinder books from the proposal beside the customer's other installs still booked never
  overrules it: the last is a proposal on two jobs (below). Until then, the office's **Use for this
  job** says so when it saves: the crew sees the scope, and ServiceMinder's record wins once an update
  reads it, if it says the other install was booked from this proposal (never "every update keeps
  your choice" then). The proposal
  counts on the job ServiceMinder booked from it, and that crew's card has its scope. The tapped job
  lists the office's choice with **ServiceMinder booked it for the job of Wed, Dec 30** (and a link),
  does not count it, does not put it on its crew's card, and asks again when the customer has another
  accepted proposal on no job; the Jobs list says **ServiceMinder booked proposal #N for the job of
  Wed, Dec 30** on that row. **Remove** takes the choice off; tapping that proposal again is refused,
  naming ServiceMinder's job. This is for good: when ServiceMinder later cancels that install (or
  moves it away), the tap does not come back on its own. It stays listed, not counted and off the
  crew's card, and the job and the Jobs list say **ServiceMinder booked it for an install no longer
  booked**. An overruled tap holds nothing anywhere: the proposal is on no job by it, so once
  ServiceMinder no longer books it, every live job of the customer is offered it again (**Choose the
  proposal** on a job with none, **Also accepted** on one with a proposal). The office uses it for the
  job it was sold for: the install booked again by hand, say, never refused as "already on another
  job". Used on the tapped job itself, the new tap takes the overruled one's place. When the install
  is booked again from it in ServiceMinder, the new install counts it. Only a tap made without knowing
  a link is ever overruled, and only by what the first whole read after it finds. A tap made while
  every link of the customer was known stands, and so does one that whole read did not overrule: when
  ServiceMinder books another appointment from the same proposal (a second phase, a return visit),
  before that read beside the customer's other installs or after it, that is a proposal on two jobs:
  listed on each, its scope on each crew's card, counted once on the job with the earliest first day,
  as above. The same holds when ServiceMinder names the
  proposal on one of the very bookings the office tapped for (the job was split since, or the
  appointment linked in ServiceMinder, or a day it added to that job, cancelled since): the two agree,
  nothing is overruled. When ServiceMinder names
  the office's proposal on a day of the same job, the job shows it as ServiceMinder's ("Booked from
  this proposal in ServiceMinder") with **Also chosen by the office** beside it and **Remove the
  office's choice**.
- **Where the office's choice stays.** It is kept on the bookings the job held when the office tapped,
  and the customer. It is on whichever job holds any of those bookings while they are still that
  customer's: when two jobs become one, the one job has both jobs' choices; when the office splits a
  job, the choice is on both parts (counted once). When ServiceMinder cancels all of those bookings,
  or moves them to another customer, the choice is on no job: the install booked again asks again
  (the office taps once more, or ServiceMinder names its proposal this time). A choice is never
  moved to another install by itself.
- **When the customer or ServiceMinder changes things after booking.** A proposal the customer
  declined is listed on its job, not counted, not on the crew's scope; the customer's other accepted
  proposals are offered beside it. A proposal ServiceMinder deleted (below) is listed as "No longer
  in ServiceMinder", never counted, with no link to the customer's copy (it would open nothing); if
  it was the job's only proposal, the job asks again, offering the corrected one, exactly when the
  Jobs list says **Choose the proposal**. A booking ServiceMinder moves to another customer while still naming the old
  customer's proposal shows no proposal of the old customer: the job asks, with its new customer's.
- **The first Test connection** says how many install bookings in its days name their proposal
  ("8 of 13 installs name their ServiceMinder proposal"). The others ask the office. If none do,
  this franchise books without the link: every job asks the office, one tap each. Its words say what
  the jobs will then do: when ServiceMinder's proposals could not be read, it does not promise that
  a job asks (there is nothing to choose from) but says the jobs show no sold proposal until they can
  be read; when the links could not be read, it says each job asks the office to choose from the
  customer's accepted proposals.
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
  lines", its total "Not known", and the Schedule page has nothing more to say. A refused proposal
  is never "being read" for good: the job's price is the part Koala knows ("Known so far" on the job
  page, "Part only" on the Jobs list), or "Total not known" when that proposal is all the job has,
  and the Jobs list names it ("ServiceMinder refused to send proposal #N's lines"). Once ServiceMinder
  sends the lines, the job has its whole price. Koala stops asking for the rest of that run
  only when ServiceMinder as a whole is the problem: it asks Koala to slow down (HTTP 429, or words
  like "too many requests" or "rate limit"; "generate" or "unlimited" are not such words), refuses
  the key, cannot be reached, the time is up, or two proposals in a row fail (it may be down).
- **Proposals deleted in ServiceMinder.** A complete daily read lists every open proposal and every
  one accepted or changed in the last 180 days. One Koala has that it would have listed (open, or
  accepted in those 180 days) and that it did not list, ServiceMinder no longer has (deleted there),
  whether or not its lines were read: Koala says so once ("ServiceMinder no longer has proposal N:
  Koala stops reading it and counts it on no job"). It leaves the Estimates list, is never counted
  (as a job's proposal, a change order or a bundled one), is not on a crew's scope, and is never
  offered. On a job it was on, it stays listed, tagged "No longer in ServiceMinder"; if it was the
  job's only proposal, the job asks again, offering the customer's accepted ones (a corrected one).
  If ServiceMinder lists it again, it is back. A read of changes only never decides this.
- **When it runs, and when it fails.** In the same update as the appointments, right after them. The
  appointments' result is recorded first; the proposals are read after, under a lock of their own
  (no two updates read them at once), within at most 40 seconds, and within what is left of the
  update's 100 seconds (no request starts after that, and none may run past it). Which proposal each
  booking was booked from is read first in the same time, before the proposal lists and their
  details, whatever they do; if that read does not work, everything else still does, the jobs keep
  what was read before, and the Schedule page says "Proposal links were not read this time". A
  booking whose link was not read yet (new, or changed since the last whole read of the list) is
  never taken for "none named": while the read of the list works, its job says **Which proposal this
  install was booked from is being read**, its total is being read, it does not ask and offers
  nothing, and the office cannot choose for it until an update reads the list (when the read does
  not work, see "When the read of the links does not work" above). The customer's other jobs wait too: the accepted proposal they could be offered may
  be the one this booking was booked from. They keep their own proposals and prices, but ask nothing,
  offer nothing (not even **Also accepted**), and refuse the office's tap; a job with no proposal says
  **Which proposal this customer's other install was booked from is being read**. So a tap made
  meanwhile can never count on top of ServiceMinder's own record, on this job or on the customer's
  other one. With less than 10
  seconds left, they wait for the next update, and Sync now says so. A slow or failing ServiceMinder
  never stops or delays the appointments, or changes what they did: the Schedule page says "Proposals
  last read 10:32 AM" and, when the proposals did not work, what went wrong in plain words. It says
  "The appointments came in as usual" only when the appointments' own update worked. When
  ServiceMinder refuses the key, cannot be reached, or asks Koala to slow down for the appointments,
  the update reads no proposals (they would fail the same way); the same when it asks Koala to slow
  down for its appointment list (the links). When ServiceMinder is down for its proposal lists, no
  details are asked for (they would fail too); when it refuses them, the details still are. After a
  failure, an update that starts on its own leaves the proposals alone for a while (5 minutes, then
  longer after each failure in a row, at most 4 hours), but still reads the links; **Sync now**
  always tries.
- **Test connection** also counts the proposals the first update would bring (how many are open and
  accepted, how many it would add and change), and how many install bookings in its days name their
  proposal. It saves none and asks for no details. The test's own result is recorded before these
  counts, so they never hold it back. They share one short time limit: what is left of 100 seconds after the
  appointments, 40 seconds at most (the page allows 120). With less than 10 seconds left, they say
  "Not checked", and updates read the proposals as usual.
- **What Koala keeps.** Each proposal (its ServiceMinder number, customer name and service address,
  dates, status, title, service, tax and total) and each line as ServiceMinder sends it, with every
  cost taken out (a line's unit cost is never stored or shown); for each booking, the proposal
  ServiceMinder says it was booked from; and the office's choices. No email or phone. The audit log
  gets counts only (and, for a choice, the proposal number and who chose).
- **Known limits.** ServiceMinder does not document its status words, so Koala shows them as they
  are and goes by the accepted date. Where each booking came from is read for the update's days (two
  weeks back, six months ahead): a booking older than that keeps what was read while it was on them,
  and one never read (a job finished before this release) asks the office once a whole read of the
  list began after ServiceMinder last changed it. Before the owner connects ServiceMinder nothing is
  being read (the jobs show as before this release); from the moment automatic updates are turned on
  until the first whole read of the list (the first update, right away), every install's link is
  being read. If ServiceMinder's appointment list does not answer (the first time, or twice in a row
  after it did), no link is being read: those installs ask the office and say why, and the Schedule
  page says why each time. A proposal deleted in
  ServiceMinder that was accepted more than 180 days ago is not in the daily read, so Koala cannot
  tell it was deleted: it stays as it was last read. The service line's price is its base price plus
  its unit price times its quantity (0.00 in the owner's sample); a line's total is ServiceMinder's
  ExtendedTotal. If a total looks wrong against ServiceMinder's own, tell us with the proposal number.

### What a job earns: the rebates the program pays

A proposal's total is what the customer pays: its rebates are lines that take money off. The rebate
program (Energize Delaware) pays the business those rebates later (the owner's decision, 2026-12-23),
so a job's revenue is the customer's total plus the rebates the program pays, sales tax left out. The
job page and Jobs show both for the owner and the office; crews and customers see the customer's
prices as before. By default a line whose part name contains "rebate", or a "Sales" line whose words say
"rebate" (a "Bonus Rebate"), is paid by the program, unless it is named a fee; any other line that takes
money off (a coupon) is the business's own discount. The owner changes that part by part on Admin >
Rebate programs, the bonus rebates apart from the other Sales lines. Koala does not track whether the program has
paid. The whole of it: [rebate-revenue.md](rebate-revenue.md).

## What the messages mean

| Message | What to do |
|---|---|
| ServiceMinder did not accept the API key | The key was deleted or mistyped in ServiceMinder. Create a new one, **Replace key**, test, turn on. Koala does not try that key again on its own (not on an app opening, not at night); if it works again in ServiceMinder, **Sync now** tries it. |
| ServiceMinder did not accept the user id ("UserId not valid") | ServiceMinder does not know the saved user id (on Dec 11 it answered every download request with the request itself, ResultCode 0 and "UserId not valid", and no download). Koala reads the appointment list instead meanwhile, so new bookings come without Notes, Parts, the arrival window and the business's own questions until it is fixed (appointments already in Koala keep what they have). Fix: **Connect ServiceMinder** → **Replace key**, paste the key again, type the email of a ServiceMinder user who can see Reports (the owner, for example), **Save**, **Test connection** (it should say "read from its download"), then **Turn on automatic updates**: saving turns them off, so without this last step no update runs at all. |
| ServiceMinder has no active user with that email | Shown when saving: no active ServiceMinder user signs in with that email (or that user is no longer active). Nothing was saved. Check the email in ServiceMinder (Control Panel → Users), or type the user's id. |
| More than one active ServiceMinder user has that email | Shown when saving: Koala cannot tell which one the downloads should run as. Nothing was saved. Type that user's id instead. |
| ServiceMinder has no active user with id N | Shown when saving a number: ServiceMinder's users have no active one with that id. Nothing was saved. Type the user's email instead. (If ServiceMinder cannot list its users at that moment, the number is saved as typed and **Test connection** checks it.) |
| Koala could not look up that email in ServiceMinder | Shown when saving: ServiceMinder did not answer, or would not list its users with that key (the message says which). Nothing was saved. Try again in a minute, check the key, or type the user's id. |
| The ServiceMinder user cannot run downloads | ServiceMinder knows the user but would not run the download as them: they cannot see Reports. Koala reads the appointment list instead meanwhile. The list has none of the business's own questions, and no parts, arrival window, notes, constraints or flash message: each appointment already in Koala keeps what it has for those, and a new one gets them once the download is used. It marks nothing removed unless it is complete. If automatic updates were turned on with a download that has a status column and the list has none, the list cannot tell a cancelled appointment, so one marked removed stays removed. **Replace key** and type the email of a user who can see Reports. |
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
| Some proposals' lines could not be read | ServiceMinder refused a proposal's details, or its answer for that one proposal failed (the message says what it said): Koala asks again once a day, after the others, and says nothing more meanwhile. Or ServiceMinder no longer has it (deleted there): Koala stops reading it and counts it on no job. Said once. If the proposal matters, look at it in ServiceMinder. |
| Proposal links were not read this time | ServiceMinder's appointment list (which names the proposal each booking was booked from) did not answer, or answered part way. The proposals and the appointments came in as usual; the jobs keep the links read before. The next update reads them again. Nothing to do. |
| What this job was sold for in ServiceMinder shows here once automatic updates from ServiceMinder run | ServiceMinder is not connected yet (or was disconnected, or automatic updates are off), and Koala has read nothing for this job. Nothing to do until the owner connects ServiceMinder and turns on automatic updates; the job is as it was before proposals were read. |
| This is what Koala last read from ServiceMinder. Automatic updates are not running, so it is not kept up to date. | ServiceMinder was disconnected, automatic updates are off, or ServiceMinder refused the key. What was read stays, but nothing is read again and nothing is asked until automatic updates run (connect, test, turn on). |
| Automatic updates from ServiceMinder are not running, so Koala reads no proposal now | The office tapped **Use for this job** or **No proposal for this job** while no update reads ServiceMinder. Choose once automatic updates run. |
| Total not known (no update reads ServiceMinder) | ServiceMinder named a proposal for this job that Koala never read (or never read its lines), and no update reads ServiceMinder now. It is read once automatic updates run. |
| Proposal #N is being read | ServiceMinder says this job was booked from a proposal Koala does not have yet (an old one, outside the 180 days). The next update reads it. If ServiceMinder refuses to send it, the job says so and Koala asks again once a day. |
| Which proposal this install was booked from is being read | The update brought this booking (or ServiceMinder changed it), but its read of the appointment list (which names the proposal each booking was booked from) did not get through. The job waits: its total is "being read", it asks nothing and offers nothing. The next update that reads the list says. If a page opened before shows **Use for this job**, the tap is refused with this message: reload after the next update. |
| Koala could not read which proposal this install was booked from | The updates do not get through ServiceMinder's appointment list (it never answered whole, or not twice in a row). The job does not wait: choose its proposal (**Use for this job**) or **No proposal for this job**. Once an update reads the list, ServiceMinder's own record shows too, and it wins: a proposal ServiceMinder booked the customer's other install from counts there, not here. Remove your choice if it was not an add-on. |
| ServiceMinder booked proposal #N for the job of Wed, Dec 30 | The office chose that proposal for this job while Koala could not read ServiceMinder's appointment list, and ServiceMinder says the customer's other job was booked from it. ServiceMinder's record wins: the price counts on that job and the scope is on that crew's card; here it is listed only. Open this job and **Remove** the office's choice, then choose the proposal sold here (or **No proposal for this job**). |
| ServiceMinder booked proposal #N for an install no longer booked | The same, and ServiceMinder has since cancelled that install (or moved it away). The proposal stays out of this job's price and off its crew's card: it does not come back on its own. It is offered again on the customer's jobs: **Use for this job** on the job it was sold for (on this job, the new tap takes the old one's place). When the install is booked again from it in ServiceMinder, that job counts it. |
| Which proposal this customer's other install was booked from is being read | The same, for another job of this customer. The proposal this job could be offered may be that install's, so this job asks nothing and offers nothing until the next update reads the list. Its own proposals and price stay. A tap from a page opened before is refused with this message. |
| ServiceMinder refused to send proposal #N | ServiceMinder says this job was booked from that proposal but will not send it (often it was deleted there). It is not counted and holds nothing back: the job's other proposals count. If it was the job's only one, the job asks: tap **Use for this job** on the one sold here (a corrected proposal), or **No proposal for this job**. Koala asks ServiceMinder again once a day. |
| ServiceMinder refused to send proposal #N's lines | ServiceMinder lists the proposal (it has it) but will not send its lines, so its price is not known. The job shows the part Koala knows ("Part only", "Known so far"), or "Total not known" when that proposal is all the job has. Koala asks again once a day; once the lines come, the job has its whole price. If it lasts, look at the proposal in ServiceMinder. |
| Choose the proposal | ServiceMinder does not say which proposal this install was booked from (it was booked by hand), or the one it names cannot count (ServiceMinder no longer has it, or will not send it), and the customer has accepted proposals on no other job. Open the job and tap **Use for this job** on the one sold here, or **No proposal for this job**. Every update keeps it. |
| That proposal is already on another job | A proposal is put on one job by a tap. Open that job (its day is in the message) and **Remove** it there first, or leave it: a proposal on two jobs counts on the earlier one only. |
| Counted on the job of … | This proposal is on two jobs (two appointments booked from it, or a job split in two). Its price counts on the earlier job only; its scope is on both crews' cards. On the Jobs list the other job says this instead of a price: it is sold, and not among the jobs without a price. Nothing to do. |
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
  open and accepted ones, and the crew its scope (and, since the follow-up below, the customer's
  prices). Which proposal is on which job comes
  from ServiceMinder's own record (the proposal each booking was booked from, read in the same
  update) or from the office's one tap; Koala never guesses, so moves, merges, splits, cancels and
  rebooks need no rule of their own. A proposal on two jobs is counted once. Release: run
  `supabase/migrations/20261207000001_serviceminder_proposals.sql` after the sync migration (it adds
  tables, views and functions only, no trigger; it writes no appointment, quote, job or booking). No
  new setting or environment variable: the same key, the same server secret. Until the owner connects
  ServiceMinder, the jobs show exactly as before the release: nothing is "being read" and nothing
  asks (the release check counts it: 0 of the 8 jobs). After the release, the owner's first **Test
  connection** says how many installs name their proposal (see "What is confirmed on the owner's
  first run"); once automatic updates are on, the first update reads them right away.
- **Proposals: ServiceMinder's record wins** (`supabase/migrations/20261210000001_serviceminder_proposals_fixes.sql`,
  on top of `20261207000001`, which is in production and never edited or run again). A tap the office
  made while the links could not be read, of the proposal ServiceMinder booked the customer's other
  install from, no longer counts on the tapped job or reaches its crew once ServiceMinder's record is
  read, and does not come back when ServiceMinder cancels that install: the tapped job says where
  ServiceMinder booked it and asks again. A tap made while every link was known stands: another
  appointment ServiceMinder books later from the same proposal is a proposal on two jobs (listed on
  each, counted once on the earliest). The office's tap of a proposal ServiceMinder also names on the
  same job stays visible (Remove) and no longer puts that proposal on the other crew's card. A change
  order giving work free ("No charge", "Waived", "Goodwill", "Removal fee waived", "On the house") is
  money, never "Taken off"; those words count only in their money sense: a bare "free"
  ("formaldehyde-free"), a customer who waived the work ("Homeowner waived the removal ...") and "on
  the house side" are not, and a take-off line copying the work's own line is always a take-off. A tap
  made while the links could not be read is weighed against everything the first whole read after it
  finds, a booking ServiceMinder cancelled and booked again meanwhile included; a booking read later
  (a second phase) is a proposal on two jobs. An overruled tap holds nothing: once ServiceMinder no
  longer books its proposal, the customer's jobs are offered it again and the office can use it for
  the install booked again by hand. Only an install that could have made Koala refuse the tap
  overrules it (one whose link Koala did not know then, or one ServiceMinder booked in its place):
  never an install cancelled before the tap, a visit of another kind, or a second visit booked from
  the proposal beside the customer's other installs still booked; and only the first whole read in
  an update that saved its appointments decides it. A change order's line under a part of work reads
  by what its words say of the work: removed (even beside money words: "Credit - customer removed
  the air sealing") takes it off the crew's card; money words leave the work; any other words ("On
  us", "Covered by the utility program") leave the work with the change order's words beside it
  ("Changed by a change order: ...", the crew view's new `changed` column); a price cut is never
  "Taken off". The work written under "Sales" is work on the crew's card. Crews see the customer's
  prices and rebates on their own jobs (the Scope card, and Koala's own signed quote's items and
  price: the new `crew_signed_quote_view`); the crew view's first columns stay the work on the card,
  so the app from before reads the same until the new one is deployed. A line ServiceMinder marks
  internal never reaches a crew (no row: no words, hours, rate or amount), and a proposal whose total
  counts one with an amount shows no total on the crew's card (`total_office_only`), so the labor
  cannot be worked out from it; a line's own discount comes with its price (`discount`). The crew's older views (`crew_job_view`,
  `crew_actuals_view`) lose the write rights the database gave them by default: a crew still reads
  them, and nobody can write actuals through them any more (they could have been written, already
  verified, with the public key). Two columns added to the
  office's choices (`unknown_bookings`, empty for every choice made before; `settled_at`), views and
  two functions made again (columns only appended, the same arguments), two new views; it writes no
  appointment, quote, job or booking, and running it twice changes nothing. Release: run it in the
  SQL Editor before merging the code (step 1 below).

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
   `select count(*) from serviceminder_appointment_roots` (0); `select count(*) from serviceminder_job_choices` (0);
   `select source, last_status from serviceminder_proposal_sync` (serviceminder, null: never read yet).
   Then `20261210000001_serviceminder_proposals_fixes.sql` (production already has every file
   before it: run only this one; two columns added to `serviceminder_job_choices`, views and two
   functions made again with the same arguments, two new views; it writes no appointment, quote, job
   or booking, and running it twice changes nothing). It is bigger than the SQL Editor takes at once:
   run it in five parts, between a fingerprint before and after and with the post-checks, exactly as
   [docs/release/proposals-fixes/release-notes.txt](release/proposals-fixes/release-notes.txt) says
   (every post-check must say ok). Then also check:
   `select count(*) from serviceminder_job_summary where overruled_proposal is not null or customer_links_not_read` (0);
   `select count(*) from serviceminder_job_choices where unknown_bookings <> '{}' or settled_at is not null` (0).
   Before that, on a local copy: `git fetch`, then `bash scripts/release-migrations.sh`. It builds a
   database shaped like production (every migration on origin/main, once, as production ran them),
   applies this branch's new files in order, twice (the second run must change nothing), and runs
   these checks, the first update and the first read of the proposals. It must end with `done`.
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

- The owner pastes the key once, with the email of the ServiceMinder user the downloads run as (or
  that user's id). The server asks ServiceMinder for its users with the key (before it is locked) and
  stores only the id of the active user with that email: the email is compared and dropped, never
  stored, logged or audited. The server locks the key with `SERVICEMINDER_KEY_SECRET` before it is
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
  The live download names the ZIP "Postal Code"; Koala reads it as Zip (serviceminder.ts OTHER_NAMES),
  and the check of the columns updates were turned on with takes the two names as one.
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
- That a ResultCode of 0 means success (any other ResultCode, with its Message, is an error). Not
  always: on Dec 11 the download request came back with ResultCode 0, no download id and the Message
  "UserId not valid". So an answer to the download request with no download id but a Message is
  taken as ServiceMinder refusing it in those words (a Message about the user id says to type the
  user's email); only an answer with neither says what it looked like (field names and types).
- That `/api/user/all` lists the account's staff users with their `Id`, `Email` and `Active` (as the
  documentation says). Koala reads only those (never a name), to find the user id for the email the
  owner types.
- That the appointment list names the proposal each install was booked from (`RootProposalId`,
  documented as "Customer proposal the appointment came from"). The test says how many installs in
  its days name theirs ("8 of 13 installs name their ServiceMinder proposal"). Those jobs show their
  proposal on their own; the others ask the office (one tap each, or "No proposal for this job"). If
  none of them name one, this franchise books installs without the link: every job asks the office,
  and nothing is guessed. Tell us if the numbers look wrong against ServiceMinder.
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
  Database: `supabase/migrations/20261207000001_serviceminder_proposals.sql` and, on top of it,
  `supabase/migrations/20261210000001_serviceminder_proposals_fixes.sql`
  (`serviceminder_proposals`, `serviceminder_proposal_lines`, `serviceminder_proposal_urls`,
  `serviceminder_proposal_sync`; `serviceminder_appointment_roots`, ServiceMinder's record of the
  proposal each booking was booked from, one row per booking, written only by
  `serviceminder_roots_apply`; `serviceminder_job_choices`, the office's one tap, kept on the bookings
  the job held and the customer's contact id, with `unknown_bookings` (the customer's other bookings
  whose link Koala did not know when the office tapped), written only by `serviceminder_office_choose`
  and `serviceminder_office_remove`, and `settled_at` (for such a tap, when the first whole read of the
  list after it was recorded by an update whose appointments were saved, complete, before it: the
  update records its appointments first, and `serviceminder_proposals_finish` reads that record of
  the same run), stamped only by `serviceminder_proposals_finish`; `serviceminder_root_refusals`, a root Koala does not have yet whose
  details ServiceMinder refused. A job's proposals are views, nothing stored per job and no trigger:
  `serviceminder_held_bookings` (the bookings each live job holds: still booked, or, once started,
  a day taken off after the Start that is on or before the day of the Start),
  `serviceminder_job_main_bookings` (which booking brings which proposal: its root, of the booking's
  customer, or an office choice made on it) and `serviceminder_job_mains` (the same per job),
  `serviceminder_job_tree` (with change orders and bundled proposals, a change order named as a root
  too going with the proposal it changes on the same job, `in_scope` once accepted, `in_total` on the
  job with the earliest first day only: counted once, `refused` for a root or lines ServiceMinder
  refused, and `path`; each main once, ServiceMinder's root over the office's choice of the same
  proposal on the job with the choice carried in `choice_id`; an office choice
  `serviceminder_job_overruled` lists, `overruled`, never in scope, with nothing under it,
  `overruled_on` and `overruled_on_day` naming ServiceMinder's live job, null when that install is no
  longer booked),
  `serviceminder_job_overruled` (the office's choices ServiceMinder's record overrules: made with
  `unknown_bookings`, the proposal is the root, as read by `settled_at`, of an install of the
  customer (`kind` install, in `job_bookings`), not one of the choice's own nor of its job (held now
  or not), that could have made Koala refuse the tap: in `unknown_bookings`, or created after the
  tap (`appointments.created_at` after `made_at`) while one of `unknown_bookings` is no longer held
  and its own root was never read; booked now or not; the choice's job has none booked from it, and
  ServiceMinder names it on none of the choice's own bookings),
  and over them `serviceminder_job_listed`, `serviceminder_job_offers` (possible or also: the
  customer's accepted proposals on no live job, an overruled office choice putting it on none; a gone
  proposal or a refused root Koala does not have does not hold the office back), `serviceminder_job_summary` (the Jobs list: sold price, being
  read (a refused root or refused lines are not), asks, no proposal, `counted_on` and
  `counted_on_day` when its proposals count only on another job, `refused_proposal`,
  `lines_refused`, `overruled_proposal`, `overruled_on`, `overruled_on_day` for an office choice
  ServiceMinder's record overrules (no job when that install is no longer booked), `customer_links_not_read` while the links read fails
  and a booking of the customer on another job has a link Koala could not read), all three owner and
  office only, and `crew_serviceminder_scope_view` (what a crew reads, its own jobs once they have a
  date or have started. Its first columns, `part`, `quantity`, `description`, `taken_off` and
  `changed`, are the work on the card, as before: in-scope lines of work, never a negative line or a
  line about money as work, what an accepted change order takes off as scope as "Taken off: ..." with
  `taken_off`, and a line it takes off whole not as work. The columns appended after them carry the
  customer's prices: every counted line of every proposal on the card once, with `kind` (`work`;
  `removed`: the line a change order took off whole, listed at its price; `taken_off`; `changed`;
  `money`: a rebate, a discount, a credit, a fee, financing or any line about money, named, whatever
  the office hides on bookings; `other`: a line of a part of work the office hides from crews, for
  the owner and the office a line ServiceMinder marks internal (`IsInternal`: kept off the customer's
  proposal, where a franchise may write its crew's labor or pay), or a line with no words, its amount
  only with no `item` or `words`; `proposal`: a proposal with no counted line the reader reads, its
  head columns only), `item`, `words`, `unit_price` and `line_total` (a rebate is negative), and each
  proposal's `title`, `service_name`, `service_price`, `tax`, `total`, `counted_here`,
  `counted_on_day` (the first day of the job it counts on, when it counts on another) and
  `job_counted` (how many proposals count on the job; null while the office reads the job's sold
  price as being read), then `total_office_only` and `discount` (what ServiceMinder took off the line
  itself; none for `other`). A proposal's lines add up to its total, as on the office's job page. A
  crew never reads a line ServiceMinder marks internal (no row), and a proposal whose total counts one
  that carries an amount has no `total` for a crew (`total_office_only` true), so that labor or pay
  cannot be worked out by subtraction. Never Koala's own costs, margins or pay, never the customer's link;
  `serviceminder_quantity_words` reads the quantity in a line's words for the take-offs; on a job of two
  crews, decided over the bookings the job holds, a crew's rows are those its own bookings and those
  with no crew bring (the proposal each was booked from), nothing for one whose link is not known,
  the whole job's for a crew whose own days all name no proposal, and the office's choices the tree
  shows as the office's: not one ServiceMinder also names on a day of the job, nor one it overrules;
  an accepted change order's line that takes money off under a part of work is a take-off when its
  words say the work is removed (beside money words too, once words that remove money are set
  aside) or it fits a line of work whole with no words, that line's own words or only its size;
  money when its words are about money (only in their money sense), it has none, or it repeats a
  line's words at another amount; else a note beside the work, "Changed by a change order: ..."
  with `changed`), `crew_signed_quote_view` (Koala's own signed quote on a crew's job, on the same
  jobs: the option signed, its items from the customer's document with their prices, a price
  adjustment as a negative item, and the price signed; never the quote's costs or margin). Signed-in
  users only read these two views, the public nothing, and a crew never writes a price. The crew app
  reads the scope view in job order, read after read past Supabase's limit of 1,000 rows a read, each
  job's lines all from one read: a busy crew's card never loses a line (a rebate) that its total
  counts, and a read that fails part way gives no scope rather than part of it. The crew's
  older views, `crew_job_view` and `crew_actuals_view`, are read only the same way (signed-in users
  read them, the public nothing): a crew writes its actuals only through `sync_job_actuals()`.
  `serviceminder_links_unknown` (a held booking with no record of where it came from that
  ServiceMinder changed after the last whole read of the list began, `serviceminder_proposal_sync.roots_read_from`,
  which `serviceminder_proposals_finish` moves when `counts.roots_read`: never "names none", on a
  crew's scope or anywhere) and `serviceminder_links_unread` (those, while an update will read the
  list and that read works, `serviceminder_links_read()`: `serviceminder_updates_read()` and
  `serviceminder_proposal_sync.roots_failures`, the updates in a row that did not read the list whole,
  below 1 before any whole read, below 2 after one; the job's total is being read, `links_reading` on
  the summary; when the read does not work, `links_not_read` on the summary: said plainly, nothing
  waits, the job asks);
  `serviceminder_jobs_waiting` (the jobs holding such a booking, `own`, or holding a booking of a
  customer who has one on another live job, `customers`: nothing offered, `asks` false,
  `customer_links_reading` on the summary, and `serviceminder_office_choose` refuses with 55000);
  `serviceminder_updates_read()` (signed-in users may call it: `loadUpdatesRead`): an update will
  read ServiceMinder (`appointment_sync_state` connected and `auto_sync`, and the last update not
  failed with `bad_key`, `key_unreadable`, `not_set_up` or `not_connected`). When false,
  `serviceminder_links_unread` and `serviceminder_job_offers` are empty, the summary's `reading` is
  false and `not_read` names a proposal on the job Koala never read (or never read the lines of),
  `serviceminder_office_choose` refuses with 55000 ("not running"), and the pages (`JobSold.updating`,
  `EstimateProposals.updating`, `describeProposals({ updating })`) show what was last read, said
  plainly, and a job read for nothing as before;
  `serviceminder_roots_to_read`, the roots the next update reads with their details;
  `serviceminder_proposals_apply`, `serviceminder_roots_apply` and `serviceminder_proposals_finish`,
  which refuse a run that holds neither lock; `serviceminder_proposals_finish` with `mode` `roots`
  records the links' read alone, leaving the proposals' status). The step reads ServiceMinder's
  appointment list for the update's days first, before the proposal lists (`queryAppointmentRoots`:
  pages of 500 while ServiceMinder has more; 0, null or missing names none) and keeps it; a failure
  there is said (`roots_unread`) and fails nothing else; busy or a refused key there stops the rest.
  Proposal lists refused whole still go on to the details (recorded as failed); lists down or busy do
  not. While an update that starts on its own waits after failures, it reads the links alone
  (`mode: roots`), not after busy or a refused key. Each run
  also loads the proposals Koala has without their lines and not gone (`ProposalStore.loadUnread`,
  those refused in the last day apart) and the roots Koala does not have
  (`ProposalStore.loadMissingRoots`), and asks for their details, the roots first (`proposalDetails`
  says whether a failure is that proposal's own: `record`); `serviceminder_proposals_apply`'s meta
  `details_refused`, `full_read_since` and `window_from` keep `details_refusals`,
  `details_refused_at`, `gone_at` and the roots' refusals. The crew API puts each job's scope on
  `soldScope` for the app that sends `x-koala-crew-scope: serviceminder`, and in the notes for one
  that does not (`lib/jobs/crewScope.ts`). Tests: `lib/proposals/*.test.ts`,
  `tests/sql/92_serviceminder_proposals.test.sql` (saving, roles, totals),
  `tests/sql/93_serviceminder_proposal_roots.test.sql` (ServiceMinder's record; a link not read yet),
  `tests/sql/94_serviceminder_proposal_office.test.sql` (the office's tap),
  `tests/sql/95_serviceminder_proposal_jobs.test.sql` (merges, splits, Complete, cancels, rebooks,
  each crew's scope on a job of two crews: a day cancelled after the Start, a day booked by hand,
  the office's choice; a day added by hand, or with no crew, beside a crew's own named day),
  `tests/sql/96_serviceminder_proposal_followers.test.sql` (change orders, bundles, declined and
  deleted proposals), `tests/sql/97_serviceminder_proposal_held_back.test.sql` (a refused root or
  refused lines hold nothing back; a job whose proposal counts on another job says where),
  `tests/sql/98_serviceminder_proposal_removed_days.test.sql` (a day ServiceMinder no longer books),
  `tests/sql/99_serviceminder_proposal_change_orders.test.sql` (a change order that takes work off or
  swaps an item, booked from or not, and money in a change order: the crew's scope),
  `tests/sql/9a_serviceminder_proposals_before_connect.test.sql` (production's shape: 13 booked jobs
  from the CSV import with no key saved, nothing being read or asked; a key saved; automatic updates
  on, being read; a refused key; the first whole read; a disconnect; connected again),
  `tests/sql/9b_serviceminder_proposal_links_wait.test.sql` (a link not read yet: the customer's
  other jobs ask and offer nothing and refuse the tap; a second crew's day brings nothing onto its
  scope until read, after a disconnect too),
  `tests/sql/9c_serviceminder_proposal_links_fail.test.sql` (the read of the links does not work: a
  first update that fails before it, the list down; nothing being read, the jobs ask and the tap
  works; one failure after a whole read taken as passing, two not; the links read alone while the
  proposals wait; a disconnect),
  `tests/sql/9d_serviceminder_proposal_record_wins.test.sql` (ServiceMinder's record over the office's
  tap: a tap made while the links could not be read, on production's shape and after two failed
  reads; a tap of the proposal ServiceMinder also names on the job, two crews; the tap and the record
  agreeing after a split; a change order giving work free),
  `tests/sql/9e_serviceminder_proposal_overrule_scope.test.sql` (a tap made with every link known,
  then a second appointment booked from the same proposal: counted once on the earliest, on both
  crews' cards, started or not; an overruled tap whose install ServiceMinder cancels stays overruled,
  Remove then use it, a tap again takes its place, booked again; a change order copying the work's own
  line with "formaldehyde-free", "Dust-free", "(formaldehyde free)" or "at no extra charge" words is a
  take-off, "free of charge" and "for free" are money),
  `tests/sql/9f_serviceminder_proposal_rebook_overrule.test.sql` (a tap made while the links could
  not be read, the other install cancelled and booked again before the next whole read, on the same
  job or a job of its own, on production's shape and after two failed reads: ServiceMinder's record
  wins; a tap that whole read did not overrule stands when a second phase is booked from it later; an
  overruled tap whose install is cancelled holds nothing: offered on the customer's jobs, used for the
  install booked again by hand, or tapped again on its own job; a day ServiceMinder adds to the tapped
  job from the tapped proposal and cancels never overrules it; "Homeowner waived the removal" and "on
  the house side" take the work off, "Removal fee waived", "Waived the charge", "Waived per office"
  and "On the house" are money),
  `tests/sql/9g_serviceminder_proposal_settle_scope.test.sql` (a tap made while the links could not
  be read stands against an install cancelled before it and a visit of another kind booked from its
  proposal, and against a second visit booked from it before the next whole read beside the
  customer's other install (R4, with the control a read later); an update whose appointments were
  not saved, or lost a column, settles nothing, the next one that saves the move does; a change
  order's words: "On us", "Covered by the utility program" and the like leave the work with a note,
  "Credit - customer removed ..." and "..., refund" take it off, a price cut is never "Taken off"),
  with
  `tests/sql/proposal_links_helpers.psql`, and the end-to-end run's "proposals" steps (and the checks
  in "booked jobs: on Jobs each install is one job" before ServiceMinder is connected, and in "the
  owner disconnects").
- A stand-in for ServiceMinder's API, `tests/mocks/serviceminder.mjs`, follows the documented shapes
  (HTTP 200 errors with a ResultCode, a download not ready yet or ready only minutes after it was
  asked for, paging by RowId, the business's own questions only with `IncludeCustomFields`, a missing
  column, a status column, JSON and zip downloads, the CSV sent as a file to save (application/octet-stream),
  the appointment list with Skip and Take and each appointment's `RootProposalId`, the proposal
  list and details, and the account's users, `/api/user/all`, made up, one no longer active). With
  `unknownUserEcho` it answers a download asked for as a UserId none of its users has as production
  did on Dec 11: the request echoed back, ResultCode 0, "UserId not valid", no DownloadId.
- The user box (`syncActions.ts` `saveServiceMinderConnection`): an email is looked up with
  `fetchServiceMinderUsers` (`api.ts`) and the id of the one active user with it (trimmed, any letter
  case) is saved; none or several refuse, as does a look-up that does not work. A number is refused
  only when the look-up works and it is no active user's id; when the look-up does not work it is
  saved as typed (saving never waits on ServiceMinder's list of users). An update that read the
  appointment list because ServiceMinder does not know the user id records `error_kind` `bad_user`
  (status `ok`), which the status line shows as a warning. The unit tests
  start it on a free port; the end-to-end run serves it under `/serviceminder` on the Supabase
  stand-in (`SERVICEMINDER_API_URL`). The real host is used only in production.
