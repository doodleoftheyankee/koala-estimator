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
send one proposal's lines), the amounts say "known so far" and the revenue says "Not known yet":
Koala never shows a revenue number built on a total it does not fully know.

A quote signed in Koala is not changed by any of this: its signed price is its revenue, as before
(Koala's own quotes carry no rebate lines paid to the business). A job that has both a quote signed
in Koala and a ServiceMinder proposal keeps the signed price as its revenue on Jobs and on the Costs
card; its "Sold in ServiceMinder" card still marks the rebate lines but shows no revenue of its own.

## Which lines are rebates the program pays

The rule, until the owner says otherwise:

- A line that takes money off whose **part name contains "rebate"** (in any letter case), and whose
  part is not "Sales", is paid by the program: "Air Seal Rebate", "R-30 Rebate".
- **Every other line that takes money off is the business's own discount**: a line under "Sales" (a
  bonus, a coupon), a discount, a "20% Reduction".

On a change order:

- A line under a **part of work** is never a rebate, whatever the owner chose for that part. A part
  of work is one the original proposal prices as work (a line that adds money). So work taken off
  ("Home Air Sealing" at -1,850.00) and a price cut written under the work's own part ("Home Air
  Sealing" at -370.00, "20% Reduction") change what the customer pays and nothing else.
- A line that **adds money back under a rebate part** (a rebate reversed, "Air Seal Rebate" at
  +900.00) takes that much off what the program pays.
- What the program pays for a job is never below zero.

An option the customer did not choose counts nothing, as in the total. A line ServiceMinder marks
internal counts as it does in the total.

## Where the owner changes it

**Admin > Rebate programs**, the card **Rebate lines from ServiceMinder**. It lists each rebate or
discount part Koala has seen on a ServiceMinder line that takes money off, with how many proposals it
is on. The lines under the part named "Sales" are one row: "Sales lines (your own discounts)". Each
row has one choice:

- **The program pays us this**: the line is added to the job's revenue.
- **Our own discount**: it is not.

The rule's answer is chosen until the owner saves another; a saved choice is marked "Your choice".
The same card has a short field for **who pays you the rebates** (it starts as "Energize Delaware"):
that name shows beside the amounts everywhere.

Only the owner can save. The office reads the card. A choice takes effect at once on Jobs and on each
job's page, for past and future jobs alike.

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
  from Energize Delaware".

## What does not change

- **Papers a customer sees**: the quote page, the quote PDF and the printed ServiceMinder proposal
  show the customer's own prices and total, exactly as before.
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
    small letters>": "program" | "own"}}`. The owner writes it, the office reads it, a crew does not.
- `lib/proposals/rebates.ts`: what the screens work out from those numbers (when a total is known,
  the summary's rows, the Costs card's revenue) and the owner's form.
- Tests: `tests/sql/9k_rebate_revenue.test.sql` (the rule, the sums and who reads and writes what),
  `lib/proposals/rebates.test.ts`, `app/jobs/[id]/SoldCard.test.tsx`, `app/jobs/[id]/CostsCard.test.tsx`,
  `app/jobs/page.test.tsx`, `app/admin/rebates/RebateLinesCard.test.tsx`, and the "rebate revenue"
  step of `tests/e2e/run.mjs`.

Release order: apply the migration before the app code goes live. The migration only adds (a setting
row, two functions, five views), so the code on main runs the same with it applied. The new code
reads the new views; without them the Jobs list shows no ServiceMinder prices and the job page says
the proposals could not be loaded.
