# Quote check

`/admin/quote-check`, for the owner alone. It puts every quote that comes in from ServiceMinder next to
what the same work costs the business today, and says how much is left. It is an honest check: a quote
that leaves enough is said to be OK. Nothing here changes a price in ServiceMinder or in Koala, and
Koala never writes to ServiceMinder.

## The rule

- **You receive**: what the customer pays before sales tax, plus the rebates the program pays. The
  program's part comes from the one SQL rule in [rebate-revenue.md](rebate-revenue.md)
  (`serviceminder_rebate_line_reads`), with the owner's choices on Rebate programs.
- **Job cost**: materials, crew hours, driving, truck and disposal. Nothing else.
- **Left**: what you receive less the job cost, in dollars and as a percent of what you receive.

| Result | When |
|---|---|
| Below job cost | Nothing is left |
| Low | Something is left, but less than the owner's share |
| OK | The owner's share or more is left |
| Can't tell yet | Koala could not read or price all the work; the reason is shown |

Overhead is not included, so what is left still has to pay for rent, office, insurance and
advertising. The page says so by the totals. "More needed" is what the Low and Below job cost quotes
are short of the owner's share.

## Its own numbers

One row in `quote_check_settings`, apart from Pricing. Changing them changes this page only.

| Number | Starts at | Why it is here |
|---|---|---|
| Crew cost an hour | $30 | For each person, for work and for driving |
| Share left after job costs | 40 percent | Under it a quote is Low |
| Drive to a job, one way | 20 minutes | ServiceMinder does not say how far a job is |
| Rim joist height | 1 ft | Quotes give a rim joist's length only |

Materials, hours, waste, setup, truck and disposal are read live from Pricing. The figures use today's
costs, not those of the quote's date. Numbers nobody has confirmed yet are listed by the totals.

## Reading a line (`lib/quoteCheck/read.ts`)

Koala never guesses. A line is read when its words (its description, else its notes) hold exactly one
size with its unit: "1320SqFt total", "140LNFT", "70 LnFt". With no size in the words, a quantity of
50 or more is the size in square feet. The page shows the words each number was read from.

- **R-value added**: from "adding ... R-30". "To achieve up to R-49" is boilerplate and is not read as
  the R-value added. A batt's R-value and a foam's inches come from the part's name.
- **Linear feet of foam** is a rim joist, at the height above, and the line says so.
- **Not read**: two sizes, a range, "20x30", dense pack, "multiple attic spaces", walls for blown-in,
  no size, no depth, or words and part that do not match.
- **Air sealing** has no size of its own: it uses the one attic size on the same quote.

## Pricing the work (`lib/quoteCheck/cost.ts`)

Each line goes through the pricing engine itself (`priceEstimate`) with overhead, margins and the
minimum job price at zero and the crew at this page's cost an hour. Setup is counted once per product
on a job, and the drive and the truck once per job (`jobTravel`, the engine's own).
`check.test.ts` holds the check to the engine: the same work in both costs the same.

Koala does not use high pressure foam. Every closed cell line is priced at the closed cell cost in
Pricing; a quote whose words say high pressure foam carries a note.

**Extras** Koala has no cost for (Sales lines that add money, hatch covers, can light covers, baffles,
foam board) are left out of both sides, their price and their cost, and the page says so with the
dollars.

## What counts once

- An accepted change order is taken with its quote. An open one is listed, not counted.
- Two bundled proposals that are both accepted are one quote.
- Two quotes for the same customer, the same address and the same kind of work in the period count
  once: the sold one, else the newest. The others stay on the list, marked, and the totals say how
  many are not counted.

## What the owner can change

A size read wrongly, or not read (0 means no work on the line), a note, and **Leave out** with a
reason. They are kept in `quote_check_lines` and `quote_check_quotes`, marked as the owner's and
audited. A size is tied to the line's words: when ServiceMinder changes the line, Koala reads it again
and says that the typed size is not used.

## Who reads it

The owner only: the page, its saves, the download, the function `quote_check_read` and the three
tables (row security). Nothing worked out is stored, so a new quote is checked as soon as an update
from ServiceMinder brings it.

Koala does not know who wrote a quote. ServiceMinder's answer carries user numbers, but nothing says
that one of them is the quote's author, so the page says the quotes are the whole business's.

## Where it is

- `lib/quoteCheck/`, `app/admin/quote-check/`,
  `supabase/migrations/20261225000001_quote_check.sql`.
- Tests: `lib/quoteCheck/*.test.ts`, `app/admin/quote-check/*.test.ts(x)`,
  `tests/sql/9m_quote_check.test.sql`, and the "quote check" step in `tests/e2e/run.mjs`.
