# Rebate revenue: what a job sold in ServiceMinder earns

The owner's decision, 2026-12-23: **Energize Delaware (the utility rebate program) pays the business
the rebate.** The customer pays the proposal's total after rebates; the program pays the rebate amount
to the business later. So what the business earns on a job is what the customer pays **plus** the
rebates the program pays.

Until this change, Koala read the customer's total as the job's revenue, which left the rebates out.

## The owner's sample

| | |
|---|---|
| Work (six lines) | 8,010.00 |
| Air Seal Rebate, R-30 Rebate, Rim Joist Rebate, Foundation Wall Rebate | -2,800.00 |
| Sales: "Bonus Rebate (Valid Until 12/31)" | -700.00 |
| **The customer pays** | **4,510.00** |
| **Energize Delaware pays** | **2,800.00** |
| **Job revenue** | **7,310.00** |

The 700.00 bonus is the business's own discount. Nobody pays it back, so it is not revenue.

## What counts as revenue

For a job whose price comes from ServiceMinder proposals (every proposal counted on the job, change
orders included, each counted once, exactly as the sold price counts them):

- **Customer pays**: the sold total, unchanged. It is what the proposals add up to: the work, less
  every rebate and discount, plus any sales tax.
- **Energize Delaware pays**: the rebates on those proposals that the program pays the business, as
  a positive amount.
- **Sales tax collected (not revenue)**: the tax in the customer's total. Delaware has no sales tax,
  so this is 0.00 and the line is hidden. Where proposals carry tax, any tax counts the same way on
  every screen, above or below zero: on the job of a change order that takes taxed work off, the
  line reads **Sales tax given back (not revenue)** with the amount below zero, and Jobs says "$24
  of sales tax is given back" on that row.
- **Job revenue** = customer pays + the program pays - sales tax. The summary's rows always add up
  to it, and the Jobs figures are the sum of the revenues the job pages show.

When the customer's total is not known (a proposal still being read, or never read), there is no
program amount and no revenue either. When it is only the part Koala knows (ServiceMinder refused to
send one proposal's lines), the job's page says the amounts are "known so far" and the revenue "Not
known yet": Koala never shows a job's revenue built on a total it does not fully know. On Jobs, that
row keeps the part of the price Koala knows, marked "Part only", as it always has, and no rebate is
added to it, on the row or in the figures; the note under the figures says so.

A quote signed in Koala is not changed by any of this: its signed price is its revenue, as before
(Koala's own quotes carry no rebate lines paid to the business). A job that has both a quote signed
in Koala and a ServiceMinder proposal keeps the signed price as its revenue on Jobs and on the Costs
card; its "Sold in ServiceMinder" card still marks the rebate lines, shows no revenue of its own, and
says so in one sentence: "This job's revenue is the price signed in Koala, so the rebates marked
'Energize Delaware pays us' below are not added to it."

## Which lines are rebates the program pays

The rule, until the owner says otherwise:

- A line that takes money off whose **part name contains "rebate"** (in any letter case), and whose
  part is not "Sales", is paid by the program: "Air Seal Rebate", "R-30 Rebate".
- **Every other line that takes money off is the business's own discount**: a line under "Sales" (a
  bonus, a coupon), a discount, a "20% Reduction".

On a change order, each line is read with the other proposals counted with it: the proposal it
changes, the proposals bundled with that one, their other change orders, and the job's other
proposal when the office added one ("Also accepted").

- First Koala reads what the part is among those proposals. A part **holds money alone**, never
  work, when no proposal there (one that is no change order) prices it as work and one has it taking
  money off on the whole: "R-30 Rebate" at -1,100.00, also with "R-30 Rebate" at +100.00 beside it;
  a "Program Incentive" at -500.00. When no proposal there has a line under the part at all, the
  change order written first with a line under it decides (ServiceMinder numbers proposals as they
  are written: the lowest number): a "Program Incentive" at -500.00 given on a change order is such
  a part; "Home Air Sealing" at +1,850.00 or a "Rebate Paperwork Fee" at +50.00 added by a change
  order is not.
- A line that **takes money off under a part of work** is never a rebate, whatever the owner chose
  for that part. A part of work is one that another of those proposals prices as work (its lines
  under the part add up to money added: "Fiberglass" at 3,000.00 is work, and still is with a
  -200.00 promotion written under it), or, unless the part holds money alone, one that another
  change order added work under. So work taken off ("Home Air Sealing" at -1,850.00, wherever the
  air sealing was priced: on the proposal the change order changes, on a bundled proposal, on the
  job's other proposal, or added by an earlier change order) and a price cut written under the
  work's own part ("Home Air Sealing" at -370.00, "20% Reduction") change what the customer pays
  and nothing else. A rebate part is not a part of work even when the proposal also has a line
  adding some of the rebate back under it.
- A line that **adds money** is a rebate taken back only when there is a rebate to take back:
  - Under a part with "rebate" in its name: when the part holds money alone there. "Air Seal Rebate"
    at +900.00, where the proposal has "Air Seal Rebate" at -900.00, takes 900.00 off what the
    program pays. A "Rebate Paperwork Fee" at +50.00 that a change order adds is a fee: it changes
    what the customer pays and nothing else, and so does a later change order's line that takes the
    fee off again.
  - Under a part the owner set to "The program pays us this" that has no "rebate" in its name: when
    the part holds money alone there (a "Program Incentive" at +200.00, where the proposal or an
    earlier change order gave "Program Incentive" at -500.00, takes 200.00 back); or, for a part of
    work with a utility rebate written under it (say "Home Air Sealing"), only when the line fits a
    line that takes money off under that part on one of those proposals that is no change order
    (the same amount, or the same words). Any other line that adds money is **work added**: a
    change order that adds "Home Air Sealing" at +1,850.00 adds work, and a "Home Air Sealing" line
    at -370.00 written beside it is a rebate the program pays.
- The lines under **"Sales"**, where work (the baffles at 60.00) and money (a bonus at -700.00) are
  written side by side, are read with what is under Sales on those proposals:
  - A Sales line that takes money off is **never a rebate when there is Sales work it can be taking
    off** (a Sales line that adds money there), whatever the owner chose for Sales lines: "Sales" at
    -60.00, the baffles taken off. With no Sales work there, it follows the owner's choice, like any
    Sales line.
  - A Sales line that adds money is a **rebate taken back** only when the owner said the program
    pays Sales lines and it fits a Sales line that takes money off there: the same amount, or the
    same words ("Bonus Rebate (Valid Until 12/31)" at +700.00). Any other is Sales work added, and
    counts nothing.

On any other proposal, a line that adds money back under a rebate part does the same when that part
takes money off on the whole there: "R-30 Rebate" at -1,100.00 with "R-30 Rebate" at +100.00 is
1,000.00 from the program. A part that only adds money is nothing, whatever its name (a "Rebate
Paperwork Fee" at +50.00 is a fee).

What the program pays is **never below zero for everything counted on a job together**: the
proposal, its bundled proposals, a second proposal the office added, and all their change orders. A
change order that takes back a rebate nothing on the job gave takes nothing back. A rebate given on
one of them and taken back on another comes off: a bundled proposal's "Wall Rebate" at -300.00 and
the main proposal's change order with "Wall Rebate" at +300.00 leave nothing from the program.

**A change order counted on another job.** Nearly always a change order is counted on the same job
as the proposal it changes. When ServiceMinder books an install of its own from the change order, on
an earlier day, the sold price counts it on that other job. Its rebate taken back then comes off on
that job too, where its take-off is: that job shows "Rebate taken back: Energize Delaware pays
less" with an amount below zero (never more than the other job gives), and the two jobs together
give what the same proposals give on one job. Example: the sample on one job (4,510.00 from the
customer, 2,800.00 from the program) and its change order on another (-950.00 from the customer,
-900.00 from the program) come to 3,560.00 + 1,900.00 = 5,460.00.

An option the customer did not choose counts nothing, as in the total. A line ServiceMinder marks
internal counts as it does in the total.

## Where the owner changes it

**Admin > Rebate programs**, the card **Rebate lines from ServiceMinder**. It lists each part Koala
has seen on a ServiceMinder line that takes money off, and says on how many proposals it does:
"Takes money off on 3 proposals". A part of work that once carried a promotion is listed too
("Fiberglass, Takes money off on 1 proposal"); the card says that each row is a part with lines that
take money off, and that the choice is for those lines only, never for the work written under the
same part (work a change order adds or takes off under that part is still work). Before Koala has
read a proposal with a rebate or a discount line there are no rows, and the card says that instead
of pointing at rows; the office, who saves nothing here, reads "The owner says here which lines are
which". The lines under the part named "Sales" are one row: "Sales lines (your own discounts)"
(once the owner says the program pays them, the row reads "Sales lines", says that every Sales bonus
and coupon is then counted as a rebate, and that on a change order a Sales line that takes money off
is counted only when the proposal has no Sales work it could be taking off). Each row has one choice:

- **The program pays us this**: the line is added to the job's revenue.
- **Our own discount**: it is not.

The rule's answer is chosen until the owner saves another. A choice that differs from the rule is
marked "Your choice" for the owner and "The owner's choice" for the office; a choice that is the same
as the rule carries no mark.
The same card has a short field for **who pays you the rebates** (it starts as "Energize Delaware"):
that name shows beside the amounts everywhere. It is plain text of 60 characters at most, with at
least one letter or number; the signs < and > and characters that do not show are refused (the
"filler" letters that draw nothing too, so the app never shows a blank where the name should be). It is
saved as the owner types it, a generic name too ("The rebate program", for an owner paid by more
than one program).

Only the owner can save. The office reads the card. A choice takes effect at once on Jobs and on each
job's page, for past and future jobs alike. A choice is saved only for a part on the card (or one
saved before): nothing else posted to the form is kept. If the saved name cannot be read when the
page loads, the card says that in its own sentence ("The name of who pays you the rebates could not
be read, so nothing can be saved here yet"), still shows the lines it did load, and offers no name
field and no Save, so a stand-in name never replaces the owner's. A list that did not load is said
apart: "The rebate lines did not load". On a phone, the answer to Save ("Saved. ..." or why it was
refused) sits under the button when there is no room for a sentence beside it.

## Where it shows (owner and office only)

- **A job's page, "Sold in ServiceMinder"**: every line and the customer's total stay as they are.
  Each rebate line the program pays carries a quiet tag, "Energize Delaware pays us"; a change
  order's line that takes a rebate back says "Rebate taken back: Energize Delaware pays us less".
  Under the sold price, a small summary: Customer pays / Energize Delaware pays / Job revenue. The
  summary is hidden when the program pays nothing (revenue is the customer's total).
- **A job's page, Costs**: Revenue and Gross margin use the job's revenue, with "Includes $2,800 that
  Energize Delaware pays." under them. Where the price carries sales tax, the card also says how
  much it leaves out ("Sales tax of $24.50 in the customer's price is left out: tax is not
  revenue."), so the customer's total, plus what the program pays, less the tax, is the revenue it
  shows.
- **Jobs**: the row keeps the customer's price, with "+ $2,800 Energize Delaware" beside it. The
  figures for open jobs count each job at its revenue and say so: "$12,400 signed work, $3,100 of it
  from Energize Delaware". Sales tax in a price is left out of signed work, and the note under the
  figures says so whenever a price carries tax. A row marked "Part only" counts the part of its
  price Koala knows and no rebate.
- **When what the program pays cannot be read** (a failed read, or the app live before its
  migration): the job's page keeps every proposal, line and the customer's total and says, where the
  summary would be, that the revenue could not be read; the Costs card shows "Not read" and no
  margin; Jobs keeps each ServiceMinder price, counts what the customers pay, and says so under the
  figures. Nothing a customer or a crew sees depends on it.

## What does not change

- **Papers a customer sees**: the quote page, the quote PDF and the printed ServiceMinder proposal
  show the customer's own prices and total, exactly as before. The printed proposal does not ask the
  database for the revenue at all, so it prints whether or not the revenue can be read.
- **The crew app**: crews see the customer's prices, the rebates as lines that take money off and
  the customer's total, as before. They never see the business's revenue, costs or margins, nor what
  the program pays the business. No crew view or crew route carries any of it.
- **Estimates > From ServiceMinder**: each proposal is listed at its own total, the price the
  customer was offered. An estimator reads that list for their own visits' customers; revenue is the
  owner's and the office's.
- **The Google Sheet export**: its revenue column is the price signed in Koala, and stays empty for a
  job sold only in ServiceMinder, as before.

## What is not covered

- **Whether the program has actually paid.** Koala adds the rebates to revenue as soon as the
  proposal is accepted and counted on a job. It does not track when Energize Delaware pays, how much
  it paid, or what is still owed.
- **A rebate written under a part of work.** The rule reads the part's name, not the line's words:
  a line under "Home Air Sealing" that says "Utility rebate, paid by the program" starts as the
  business's own discount. The owner can set that part to "The program pays us this" on the card;
  the lines that take money off under it then count as rebates, and the work under it stays work.
  Two limits remain. On a change order, a line that takes money off under a part whose work is
  priced on the job, or was added by another change order, is always read as a price cut or a
  take-off, never a rebate. And a change order's line that adds money under such a part takes the
  rebate back only when it has the same amount or the same words as a rebate written on a proposal
  that is no change order; a rebate taken back in part, in other words, reads as work added, and so
  does one taken back that was itself given on a change order. Write rebates under a rebate part in
  ServiceMinder and none of this applies.
- **A part whose name says "rebate" but is the business's own.** A part named "Loyalty Rebate" starts
  as paid by the program. The owner sets it to "Our own discount" on the card.
- **A program rebate under "Sales".** Every line under "Sales" that takes money off is one row on the
  card. Setting it to "The program pays us this" would count every Sales bonus and coupon too.
- **With Sales lines set to the program, a change order's Sales lines are read by what they fit,
  not by their words.** A second bonus written on a change order is not counted when the proposal
  has Sales work (it could be that work taken off), and a bonus taken back only in part, in other
  words and at another amount than the bonus itself, is not read as taken back. Write a program
  rebate under a rebate part in ServiceMinder and none of this applies.
- **A rebate taken back under another part than the one that gave it.** A change order's line that
  adds money under a rebate part takes a rebate back only when that same part gave a rebate
  somewhere on the job (it is not matched to one line: what the program pays is added up for
  everything counted on the job). A rebate given under "Air Seal Rebate" and taken back under a
  part that never gave one reads as a fee added, and the program's amount stays too high. Take a
  rebate back under the part that gave it.
- **Change orders written out of order.** When a part is on change orders only, the one with the
  lowest ServiceMinder number says what the part is: money alone (it takes money off) or work (it
  adds money). A rebate first written as a line that adds money, and only later given, is read as
  work.

## For developers

One place reads which lines are rebates the program pays, and adds them up: the database.

- `supabase/migrations/20261223000001_rebate_revenue.sql`
  - `serviceminder_rebate_line_reads` (server only): the rule, line by line. A change order's lines
    are read with the proposals it is read with: its family (`family`: what a proposal hangs on,
    followed up through change orders and bundles) and everything in scope on a job it is listed on
    (`serviceminder_job_tree`), so a job's two proposals read each other's work and rebates.
  - `serviceminder_job_revenue` (owner and office): one row a job, beside `serviceminder_job_summary`
    and under its rules: `sold_total` (read from the summary itself), `program_rebates`, `sales_tax`,
    `revenue`. What the program pays is added up for everything counted on a job and never goes
    below zero for the jobs read together (a job alone, or the jobs tied by a proposal that hangs on
    one and is counted on the other). The Jobs list and the job page read the same row, so they
    agree to the cent. It is a
    view of its own, not new columns on the summary: Postgres lets no older migration take a column
    back off a view, so adding columns there would stop the earlier proposals migration from running
    again (the release rehearsal and the tests run it again), and nothing production has is altered.
  - `serviceminder_rebate_lines` (owner and office): the lines for the job page's tags.
  - `serviceminder_rebate_parts` (owner and office): the owner's list.
  - `app_settings` key `rebate_revenue`: `{"payer": "Energize Delaware", "parts": {"<part name in
    small letters>": "program" | "own"}}`. The owner writes it and the office reads it. A crew does
    not read it, and neither does an estimator: the policy `app_settings_rebate_revenue_read`
    (restrictive, this row only) keeps it to the owner and the office, while an estimator reads every
    other setting as before.
- `lib/proposals/rebates.ts`: what the screens work out from those numbers (when a total is known,
  the summary's rows, the Costs card's revenue) and the owner's form.
- Tests: `tests/sql/9k_rebate_revenue.test.sql` (the rule, the sums and who reads and writes what),
  `lib/proposals/rebates.test.ts`, `app/jobs/[id]/SoldCard.test.tsx`, `app/jobs/[id]/CostsCard.test.tsx`,
  `app/jobs/page.test.tsx`, `app/admin/rebates/RebateLinesCard.test.tsx`, and the "rebate revenue"
  step of `tests/e2e/run.mjs`.

Release order: apply the migration before the app code goes live. The migration only adds (a setting
row, one policy on that row, two functions, five views), so the code on main runs the same with it
applied. The new code reads the new views. Should the code go live first, nothing breaks: Jobs keeps
each ServiceMinder price and counts what the customers pay, the job's page keeps its proposals and
says the revenue could not be read, the Costs card shows "Not read", and the customer's printed
proposal (`/jobs/[id]/proposal`) prints as before, since it never asks for the revenue.

Speed: `serviceminder_job_revenue` reads every counted line and every live job's proposals to answer
for one job, since a change order's rebate may be counted on another job and its lines are read with
everything counted on its job. Measured on a scratch database with 800 jobs, 1,600 proposals and
11,200 lines, with Postgres's settings at their defaults: one job's row took about 0.25 seconds, all
800 rows 0.2 to 0.25 seconds, and one job's tagged lines about 0.15 seconds. The job page and Jobs
pay that; the printed proposal does not. It has not been measured on the production database. If it
is slow there, the first thing to try is Postgres's `jit` setting off for the API's database role (an
earlier shape of this view spent most of its time compiling its query plan); the next is to keep the
per-proposal amounts in a table of their own, filled when proposals are saved.
