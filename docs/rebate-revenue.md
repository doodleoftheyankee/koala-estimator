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
  so this is 0.00 and the line is hidden.
- **Job revenue** = customer pays + the program pays - sales tax.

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

On a change order:

- A line under a **part of work** is never a rebate, whatever the owner chose for that part. A part
  of work is one whose lines on the original proposal add up to money added: "Fiberglass" at
  3,000.00 is work, and still is with a -200.00 promotion written under it. So work taken off ("Home
  Air Sealing" at -1,850.00) and a price cut written under the work's own part ("Home Air Sealing"
  at -370.00, "20% Reduction") change what the customer pays and nothing else. A rebate part is not
  a part of work even when the original also has a line adding some of the rebate back under it.
- A line that **adds money back under a rebate part** (a rebate reversed, "Air Seal Rebate" at
  +900.00) takes that much off what the program pays.

On any other proposal, a line that adds money back under a rebate part does the same when that part
takes money off on the whole there: "R-30 Rebate" at -1,100.00 with "R-30 Rebate" at +100.00 is
1,000.00 from the program. A part that only adds money is nothing, whatever its name (a "Rebate
Paperwork Fee" at +50.00 is a fee).

What the program pays is **never below zero for a proposal and its change orders together**: a
change order that takes back a rebate the proposal never gave takes nothing back.

**A change order counted on another job.** Nearly always a change order is counted on the same job
as the proposal it changes. When ServiceMinder books an install of its own from the change order, on
an earlier day, the sold price counts it on that other job. Its rebate taken back then comes off on
that job too, where its take-off is: that job shows "Rebate taken back: Energize Delaware pays
less" with an amount below zero (never more than the other job's rebate), and the two jobs together
give what the same proposals give on one job. Example: the sample on one job (4,510.00 from the
customer, 2,800.00 from the program) and its change order on another (-950.00 from the customer,
-900.00 from the program) come to 3,560.00 + 1,900.00 = 5,460.00.

An option the customer did not choose counts nothing, as in the total. A line ServiceMinder marks
internal counts as it does in the total.

## Where the owner changes it

**Admin > Rebate programs**, the card **Rebate lines from ServiceMinder**. It lists each rebate or
discount part Koala has seen on a ServiceMinder line that takes money off, with how many proposals it
is on. The lines under the part named "Sales" are one row: "Sales lines (your own discounts)" (once
the owner says the program pays them, the row reads "Sales lines" and says that every Sales bonus and
coupon is then counted as a rebate). Each row has one choice:

- **The program pays us this**: the line is added to the job's revenue.
- **Our own discount**: it is not.

The rule's answer is chosen until the owner saves another. A choice that differs from the rule is
marked "Your choice" for the owner and "The owner's choice" for the office; a choice that is the same
as the rule carries no mark.
The same card has a short field for **who pays you the rebates** (it starts as "Energize Delaware"):
that name shows beside the amounts everywhere. It is plain text of 60 characters at most, with at
least one letter or number; the signs < and > and characters that do not show are refused.

Only the owner can save. The office reads the card. A choice takes effect at once on Jobs and on each
job's page, for past and future jobs alike. A choice is saved only for a part on the card (or one
saved before): nothing else posted to the form is kept. If the saved name cannot be read when the
page loads, the card says so and offers nothing to save, so a stand-in name never replaces the
owner's.

## Where it shows (owner and office only)

- **A job's page, "Sold in ServiceMinder"**: every line and the customer's total stay as they are.
  Each rebate line the program pays carries a quiet tag, "Energize Delaware pays us"; a change
  order's line that takes a rebate back says "Rebate taken back: Energize Delaware pays us less".
  Under the sold price, a small summary: Customer pays / Energize Delaware pays / Job revenue. The
  summary is hidden when the program pays nothing (revenue is the customer's total).
- **A job's page, Costs**: Revenue and Gross margin use the job's revenue, with "Includes $2,800 that
  Energize Delaware pays." under them.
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
- **A rebate written under a part of work.** The rule reads the part's name, not the line's words. A
  change order's line under "Home Air Sealing" that says "Utility rebate, paid by the program" is
  read as the business's own price cut. Write rebates under a rebate part in ServiceMinder.
- **A part whose name says "rebate" but is the business's own.** A part named "Loyalty Rebate" starts
  as paid by the program. The owner sets it to "Our own discount" on the card.
- **A program rebate under "Sales".** Every line under "Sales" that takes money off is one row on the
  card. Setting it to "The program pays us this" would count every Sales bonus and coupon too.

## For developers

One place reads which lines are rebates the program pays, and adds them up: the database.

- `supabase/migrations/20261223000001_rebate_revenue.sql`
  - `serviceminder_rebate_line_reads` (server only): the rule, line by line.
  - `serviceminder_job_revenue` (owner and office): one row a job, beside `serviceminder_job_summary`
    and under its rules: `sold_total` (read from the summary itself), `program_rebates`, `sales_tax`,
    `revenue`. The Jobs list and the job page read the same row, so they agree to the cent. It is a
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
for one job, since a change order's rebate may be counted on another job. Measured on a scratch
database with 600 jobs, 720 proposals and about 8,400 lines: one job's row took 0.7 to 0.9 seconds
with Postgres's `jit` setting on (its default), and about 0.1 seconds with it off. Nearly all of the
difference is Postgres compiling the large query plan, not reading rows. The job page and Jobs pay
that; the printed proposal does not. It has not been measured on the production database. If it is
slow there, the first thing to try is `jit` off for the API's database role; the next is to keep the
per-proposal amounts in a table of their own, filled when proposals are saved.
