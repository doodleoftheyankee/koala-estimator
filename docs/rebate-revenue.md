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
| **Energize Delaware pays** (2,800.00 + 700.00) | **3,500.00** |
| **Job revenue** | **8,010.00** |

The program pays the 700.00 "Bonus Rebate" too (the owner's answer, 2026-12-23), though ServiceMinder
writes it under "Sales". A coupon under "Sales" is the business's own discount: nobody pays it back, so
it is not revenue.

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

One more case has a known customer's total and no known revenue. A change order booked on a job of its
own can take back a rebate given on the proposal it changes, which is counted on another job. While
Koala does not have that proposal's lines (ServiceMinder refused them, they are not read yet, or Koala
never read the proposal), it cannot tell how much is taken back. The change order's job then shows what
its customer pays, says which proposal it waits for, and gives its revenue as "Not known yet"; Jobs
marks the row "Revenue not known yet" and counts only what the customer pays. A change order with no
line that could take a rebate back is not affected.

A quote signed in Koala is not changed by any of this: its signed price is its revenue, as before
(Koala's own quotes carry no rebate lines paid to the business). A job that has both a quote signed
in Koala and a ServiceMinder proposal keeps the signed price as its revenue on Jobs and on the Costs
card; its "Sold in ServiceMinder" card still marks the rebate lines, shows no revenue of its own, and
says so in one sentence: "This job's revenue is the price signed in Koala, so the rebates marked
'Energize Delaware pays us' below are not added to it."

## Which lines are rebates the program pays

The rule, until the owner says otherwise:

- A line that takes money off whose **part name contains "rebate"** (in any letter case) is paid by
  the program: "Air Seal Rebate", "R-30 Rebate".
- A line that takes money off under the part named **"Sales" whose words say "rebate"** is paid by
  the program too: "Bonus Rebate", "25% Bonus Rebate", "Bonus Rebate (Valid until 12/31)". These are
  the **bonus rebates**.
- **Every other line that takes money off is the business's own discount**: any other line under
  "Sales" (a coupon, a price cut, a "Holiday bonus" that does not say "rebate"), a discount, a "20%
  Reduction".
- One exception to the first two: a part whose **name says it is a fee** (the word "fee" or "fees", as
  in "Rebate Paperwork Fee"), or a Sales line whose words do ("Rebate paperwork fee"), is a charge of
  the business's, not a rebate, though it says "rebate". A line that takes money off for it is a fee
  waived: the business's own.

On a change order, each line is read with the other proposals counted with it: the proposal it
changes, the proposals bundled with that one, their other change orders, and the job's other
proposal when the office added one ("Also accepted"). Another change order the customer never accepted
(still open, or declined) is in no sold price, so an accepted one is not read with it.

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
  - Under a part with "rebate" in its name that the program pays (by the rule, or because the owner
    said so): when the part holds money alone there, or when a rebate was given among those
    proposals under any part the program pays and none of them (one that is no change order) prices
    this part as work. "Air Seal Rebate" at +900.00, where the proposal has "Air Seal Rebate" at
    -900.00, takes 900.00 off what the program pays. So does a line under a part of its own,
    "Rebate Reversal" at +900.00, and a line under another rebate's part, "Attic Rebate" at
    +1,100.00 where the proposal gave "R-30 Rebate" at -1,100.00. With no rebate given among those
    proposals there is nothing to take back, and the line is a charge. A part the proposal itself
    prices as a charge ("Rebate Processing" at +75.00 on the proposal) is a charge on the change
    order too.
  - A "Rebate Paperwork Fee" at +50.00 that a change order adds is a fee, because its name says so:
    it changes what the customer pays and nothing else, and so does a later change order's line
    that takes the fee off again.
  - Each part with "rebate" in its name that a change order adds money under this way is a row on
    the owner's card, where the owner says which it is: "This takes a rebate back" or "This is a
    fee we charge".
  - Under a part the owner set to "The program pays us this" that has no "rebate" in its name: when
    the part holds money alone there (a "Program Incentive" at +200.00, where the proposal or an
    earlier change order gave "Program Incentive" at -500.00, takes 200.00 back); or, for a part of
    work with a utility rebate written under it (say "Home Air Sealing"), only when the line fits a
    line that takes money off under that part on one of those proposals that is no change order
    (the same amount, or the same words). Any other line that adds money is **work added**: a
    change order that adds "Home Air Sealing" at +1,850.00 adds work, and a "Home Air Sealing" line
    at -370.00 written beside it is a rebate the program pays.
- A **bonus rebate under "Sales"** says what it is in its own words:
  - One that takes money off counts whatever Sales work the proposal has, with one exception: Sales
    work whose own words mention the rebate ("Baffles required by rebate 20 EA" at +200.00), priced on
    one of those proposals that is no change order. A line that takes that work off is no rebate and
    counts nothing. Koala knows it by the work's exact words; or, when the line does not say "bonus",
    by the same words with another size or a word of removal ("Remove baffles required by rebate 10
    EA" at -100.00), or by exactly the work's amount (-200.00). A line that says "bonus" is a bonus
    rebate even at the same amount ("bonus room" is read as a room). Such work another change order
    added is told the same way.
  - A Sales line that **adds money and says "rebate"** (and is no fee) is work or a rebate taken back:
    - It is **work** when it has the words of such work ("Baffles required by rebate 20 EA" at +200.00,
      where the proposal or another change order has "Baffles required by rebate"), or when nothing in
      it says a rebate is taken back.
    - It is a **rebate taken back**, when a rebate was given among those proposals, if its words say so
      ("Bonus Rebate" at +700.00, "Air seal rebate reduced" at +300.00, "Reversal of the attic rebate",
      or a line that names a rebate and nothing else, "Utility rebate"), if it is exactly the amount of
      a rebate given there, or if it has the words that name one.
  - A Sales line that adds money and does not say "rebate" takes the bonus back when it is exactly the
    amount of a bonus rebate there and says "bonus" ("Bonus taken back"; "Bonus room floor" is work) or
    nothing at all.
- The **other lines under "Sales"**, where work (the baffles at 60.00) and money (a coupon at -200.00)
  are written side by side, are read with what is under Sales on those proposals:
  - A Sales line that takes money off is **never a rebate when there is Sales work it can be taking
    off** (a Sales line that adds money there), whatever the owner chose for these lines: "Sales" at
    -60.00, the baffles taken off. With no Sales work there, it follows the owner's choice for
    the other Sales lines.
  - A Sales line that adds money is a **rebate taken back** only when the owner said the program
    pays these lines and it fits one that takes money off there: the same amount, or the same words
    ("Neighbor coupon" at +200.00). Any other is Sales work added, and counts nothing.

On any other proposal, a line that adds money back under a rebate part does the same when that part
takes money off on the whole there: "R-30 Rebate" at -1,100.00 with "R-30 Rebate" at +100.00 is
1,000.00 from the program. Under "Sales", only a line that says "rebate" and has the amount or the
words of a bonus rebate on that proposal does; any other is Sales work, whatever its words. A part that
only adds money is nothing, whatever its name (a "Rebate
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
customer, 3,500.00 from the program) and its change order on another (-950.00 from the customer,
-900.00 from the program) come to 3,560.00 + 2,600.00 = 6,160.00.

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
which". The lines under the part named "Sales" are two rows, each switched on its own:

- **Sales lines that say "rebate"**: the bonus rebates. It starts as "The program pays us this".
- **Other Sales lines (your own discounts)**: a coupon, a price cut, a rebate fee waived ("Sales lines
  (your own discounts)" while Koala has seen no bonus rebate). It starts as "Our own discount". Once
  the owner says the program pays them, the row reads "Other Sales lines", says that every coupon and
  price cut under Sales is then counted as a rebate, and that on a change order one of them is counted
  only when the proposal has no Sales work it could be taking off.

Each row has one choice:

- **The program pays us this**: the line is added to the job's revenue.
- **Our own discount**: it is not.

The card also lists each part with "rebate" in its name that no line takes money off under, but a
change order adds money under: "Rebate Reversal, Adds money on 2 change orders". Such a line is
either a rebate taken back under a part of its own or a fee the business charges, and only the owner
can tell which. The row's choice reads:

- **This takes a rebate back**: the line comes off what the program pays for the job (when the job
  has a rebate to take back).
- **This is a fee we charge**: the line changes what the customer pays and nothing else.

It starts as "This takes a rebate back", or as "This is a fee we charge" when the part's name says
it is a fee. When the card holds rows of both kinds, it says which is which: a row that says "Takes
money off" and a row that says "Adds money". The answer is kept for the part, like every row's:
should a line later take money off under it, the row then reads "Takes money off", with "The
program pays us this" chosen where the owner had said it takes a rebate back and "Our own discount"
where the owner had said it is a fee.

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
job's page, for past and future jobs alike, finished and verified ones too; the card says so, and so
does the answer to Save. A choice is saved only for a part on the card (or one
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
  summary is hidden when the program pays nothing and the price carries no sales tax (revenue is then
  the customer's total).
- **A job's page, Costs**: Revenue and Gross margin use the job's revenue, with "Includes $3,500 that
  Energize Delaware pays." under them. The revenue shows its cents when it has any ("$6,809.75"), so
  it is the "Job revenue" of the Sold card and the Jobs figures to the cent, and the card's total
  cost plus its margin add up to it. Where the price carries sales tax, the card also says how
  much it leaves out ("Sales tax of $24.50 in the customer's price is left out: tax is not
  revenue."), so the customer's total, plus what the program pays, less the tax, is the revenue it
  shows.
- **Jobs**: the row keeps the customer's price, with "+ $3,500 Energize Delaware" beside it. The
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
- **A program rebate under "Sales" that does not say "rebate".** "Winter bonus" at -700.00 is one of
  the other Sales lines. Setting that row to "The program pays us this" would count every coupon and
  price cut under Sales too. Write "rebate" in the line's words and it counts.
- **Sales lines are told apart by the word "rebate", not by what they mean.** "Coupon in place of
  the rebate" at -100.00 counts as a bonus rebate. And on a change order, Sales work whose words
  mention a rebate is read as a rebate taken back when it is exactly the amount of a rebate given there
  and no other proposal there has that work ("Bath fan vent, needed for the rebate" at +200.00, where
  the job has a rebate of 200.00). Leave the word out of a line that is work: the card says so too.
- **A rebate taken back in words that do not say so.** "Customer went with a smaller rebate plan" at
  +300.00, where no rebate of 300.00 was given, reads as work added. Say "rebate taken back", or use a
  part with "rebate" in its name.
- **Work that mentions the rebate, taken off in other words and at another amount.** Such a Sales line
  on a change order still counts as a rebate the program pays: "Fan not wanted, rebate allows it" at
  -100.00, where the proposal has "Bath fan vent, needed for the rebate" at +140.00. So does Sales work
  that never mentioned the rebate, when the line taking it off does. Take work off in the words it was
  sold in, or leave the word "rebate" out. The other way round, a rebate that does not say "bonus" and
  is exactly the amount of Sales work that mentions the rebate is read as that work taken off.
- **A bonus rebate taken back in other words.** A change order's Sales line that says neither "rebate"
  nor "bonus" ("Promotion ended" at +700.00), or that says only "bonus" at another amount than the
  bonus rebate, is read as Sales work added.
- **With the other Sales lines set to the program, a change order's are read by what they fit, not by
  their words.** A second coupon written on a change order is not counted when the proposal has Sales
  work (it could be that work taken off), and a coupon taken back only in part, in other words and at
  another amount than the coupon itself, is not read as taken back.
- **A charge with "rebate" in its name that does not say "fee".** A change order's line that adds
  money under a part with "rebate" in its name starts as a rebate taken back whenever the job has a
  rebate to take back (it is not matched to one line: what the program pays is added up for
  everything counted on the job). So a charge written under "Rebate Processing" on a change order
  takes that much off what the program pays, until the owner sets that part to "This is a fee we
  charge" on the card. Only the word "fee" (or "fees") in the name makes a part start as a fee.
- **A rebate taken back under a part with no "rebate" in its name.** A change order's line that adds
  money under "Program Adjustment" is work or a charge added. The rule reads the part's name, and
  such a part is not on the card. Take a rebate back under a part with "rebate" in its name.
- **Change orders written out of order.** When a part is on change orders only, the one with the
  lowest ServiceMinder number says what the part is: money alone (it takes money off) or work (it
  adds money). A rebate first written as a line that adds money, and only later given, is read as
  work.

## For developers

One place reads which lines are rebates the program pays, and adds them up: the database.

- `supabase/migrations/20261223000001_rebate_revenue.sql`. The four reads are database functions,
  not views (see "Speed" below for why):
  - `serviceminder_rebate_line_reads(proposals)` (server only): the rule, line by line, for the
    proposals asked for (null: every proposal). A change order's lines are read with the proposals
    it is read with: its family (what a proposal hangs on, followed up through change orders and
    bundles) and everything in scope on a job it is listed on (`serviceminder_job_tree`), so a job's
    two proposals read each other's work and rebates. Any other proposal's lines read by themselves.
  - `serviceminder_rebate_line_key(part, words)`: what the owner's choice for a line is kept by. It is
    the part's name in small letters; under "Sales" it is `sales: rebate` for a line that says "rebate"
    and is no fee, and `sales` for any other. The one place those words are read.
  - `serviceminder_take_off_words(words)`: a line's words without sizes, words of removal and joining
    words, to match a change order's Sales line to the work it takes off.
  - `serviceminder_says_rebate_back(words)`: whether a Sales line's words say a rebate is taken back.
  - `serviceminder_job_revenue(jobs)` (owner and office): one row for each job asked for, beside
    `serviceminder_job_summary` and under its rules: `sold_total` (read from the summary itself),
    `program_rebates`, `sales_tax`, `revenue`, and `waits_for`: the proposal whose lines Koala does not
    have while the program's amount and the revenue depend on it (both are then null). What the
    program pays is added up for everything counted on a job and never goes below zero for the jobs
    read together (a job alone, or the jobs tied by a proposal that hangs on one and is counted on the
    other). The Jobs list and the job
    page call the same function, so they agree to the cent. It stands beside the summary rather
    than adding columns to it: Postgres lets no older migration take a column back off a view, so
    adding columns there would stop the earlier proposals migration from running again (the release
    rehearsal and the tests run it again), and nothing production has is altered.
  - `serviceminder_rebate_lines(proposals)` (owner and office): the lines for the job page's tags.
  - `serviceminder_rebate_parts()` (owner and office): the owner's list, with `adds_only` for a part
    listed because a change order adds money under it.
  - The three the app calls run as their owner and say themselves who reads: the owner and the
    office get rows, anyone else signed in gets none, the public cannot call them. All four are
    marked `stable` (they can write nothing).
  - `app_settings` key `rebate_revenue`: `{"payer": "Energize Delaware", "parts": {"<part name in
    small letters>": "program" | "own"}}` (`sales: rebate` and `sales` for the two kinds of Sales line). The owner writes it and the office reads it. A crew does
    not read it, and neither does an estimator: the policy `app_settings_rebate_revenue_read`
    (restrictive, this row only) keeps it to the owner and the office, while an estimator reads every
    other setting as before.
- `lib/proposals/rebates.ts`: what the screens work out from those numbers (when a total is known,
  the summary's rows, the Costs card's revenue) and the owner's form.
- Tests: `tests/sql/9k_rebate_revenue.test.sql` (the rule, the sums and who reads and writes what),
  `tests/sql/9m_rebate_revenue_change_orders.test.sql` (change orders: Sales work that mentions the
  rebate, one that waits for another proposal, one never accepted),
  `tests/sql/9l_rebate_revenue_speed.test.sql` (every read under 2 seconds with 5,000 proposals),
  `lib/proposals/rebates.test.ts`, `lib/proposals/data.test.ts`, `app/jobs/[id]/SoldCard.test.tsx`, `app/jobs/[id]/CostsCard.test.tsx`,
  `app/jobs/page.test.tsx`, `app/admin/rebates/RebateLinesCard.test.tsx`, and the "rebate revenue"
  step of `tests/e2e/run.mjs`.

The steps on production, the checks and how to undo it:
[docs/release/rebate-revenue/release-notes.txt](release/rebate-revenue/release-notes.txt).

Release order: apply the migration before the app code goes live. The migration only adds (a setting
row, one policy on that row, nine functions), so the code on main runs the same with it applied. The
new code calls the new functions. Should the code go live first, nothing breaks: Jobs keeps
each ServiceMinder price and counts what the customers pay, the job's page keeps its proposals and
says the revenue could not be read, the Costs card shows "Not read", and the customer's printed
proposal (`/jobs/[id]/proposal`) prints as before, since it never asks for the revenue.

## Speed

The reads are functions for two reasons, both found by timing them with a few thousand proposals in
the database (the fourth review).

- **Each reads only what it is asked about.** A job's revenue reads the proposals counted on that
  job and on the jobs read together with it, and the proposals their change orders are read with.
  The lines of every other proposal Koala holds (every open, declined and old one ServiceMinder
  lists) are never touched. The first shape, views, read every line Koala held to answer for one
  job.
- **Each carries `jit = off`.** Postgres compiles the plan of a query before running it ("jit")
  once its cost estimate passes a threshold. For these queries that compile took 13 to 17 seconds,
  where the query itself runs in well under one; the threshold was crossed between 3,000 and 4,000
  proposals. That is past the 8 seconds the API allows a signed-in user, so Jobs lost its rebate
  amounts, the job page said the revenue could not be read, and the owner's list did not load. A
  view cannot carry a setting; a function can, so the setting travels with the migration and does
  not depend on how the production database is configured.

Measured on a scratch database with 300 jobs (half with a change order), as the owner, with
Postgres's settings at their defaults (jit on): the views with 4,150 proposals and 48,300 lines, the
functions with 5,150 proposals and 60,300 lines.

| Read | Views (before) | Functions (now) |
|---|---|---|
| Jobs: the revenue of 200 jobs | 16 s | 0.13 s |
| A job's page: its revenue | 17 s | 0.08 s |
| A job's page: its rebate lines | 8 s | 0.03 s |
| Admin > Rebate programs: the owner's list | 8 s | 0.3 to 0.5 s |

The owner's list is the one read that still looks at every proposal (it lists every part ever
seen); it grows with the number of proposals, about 0.1 second for each 1,000 on that machine.
`tests/sql/9l_rebate_revenue_speed.test.sql` builds that database and fails if any of the four takes
2 seconds. It then adds 2,000 more change orders with lines under "Sales" and times the owner's list
again, held to the same 2: about 1 second there, and 1.5 seconds with 4,500 such change
orders. The full `npm run test:db` matters here: with the other tests' jobs in the database Postgres
guesses the size of the lists differently, which is where a slow plan shows.

It has not been measured on the production database (nothing here reads production). After the
migration is applied there, and before the app code goes live, time one call of each as the owner:
`select count(*) from serviceminder_job_revenue((select array_agg(job_id) from serviceminder_job_summary));`
and `select count(*) from serviceminder_rebate_parts();`. Each should answer in about a second or
less. If the owner's list ever grows slow, the next step is to keep each part's count in a table of
its own, filled when proposals are saved.
