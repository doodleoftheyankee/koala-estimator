# Quote check

`/admin/quote-check`, for the owner alone. It puts every quote that comes in from ServiceMinder next to
what the same work costs the business today, and says how much is left. It is an honest check: a quote
that leaves enough is said to be OK. Nothing here changes a price in ServiceMinder or in Koala, and
Koala never writes to ServiceMinder.

## The rule

- **You receive**: what the customer pays before sales tax, plus the rebates the program pays. The
  program's part comes from the one SQL rule in [rebate-revenue.md](rebate-revenue.md)
  (`serviceminder_rebate_line_reads`), with the owner's choices on Rebate programs. While that rule
  waits for the lines of another quote, the program's part is not known and Koala can't tell yet.
- **For the work checked**: what you receive, less the price of the extras Koala has no cost for. The
  same as what you receive when there are none. Shown apart, with the dollars of extras left out. A discount
  on the whole job is shared between the work and the extras by their prices, and the line says how.
- **Job cost**: materials, crew hours, driving, truck and disposal. Nothing else.
- **Left**: the part for the work checked less the job cost, in dollars and as a percent of that part.

| Result | When |
|---|---|
| Below job cost | Nothing is left |
| Low | Something is left, but less than the owner's share (the percent shown never rounds up to that share) |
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
costs, not those of the quote's date. Numbers nobody has confirmed yet are listed by the totals, each
until it is changed from its starting value (saving one of them does not confirm the others).

What every job is taken to be, because a quote does not say it, is always listed too, on the page, on
paper and under the rows of the download: the crew's cost an hour, the drive, how many people drive (the usual crew's size), the time Pricing adds to a drive, the rim joist height, and
that **every job is moderately hard to reach** (the engine's usual access, 15 percent more crew time
than an easy job at the starting numbers).

## Reading a line (`lib/quoteCheck/read.ts`)

Koala never guesses. A line is read when its words (its description, else its notes) hold exactly one
size with its unit: "1320SqFt total", "140LNFT", "70 LnFt". Any other number that Koala cannot explain
("382 and 1042SQFT") stops the line. With no size in the words, a quantity of 50 or more is the size in
square feet, unless the words say it counts something else (CFM, bags, hours, pieces, pounds, linear,
board or cubic feet). The page shows
the words each number was read from.

- **R-value added**: from "adding ... R-30", with only words such as "on average" or "blown-in
  insulation" between the two. "To existing R-19" is what is there now and "to R-49" is where it ends:
  neither is what is added. Nor is "R-49 total R-value", "R-49 including existing", "R-49 in total", "R-49 to
  code", "R-49 (existing R-19)", "R-49 (R-19 existing)", "R-49 (6 inches existing)" or "R-49 (attic has R-19)". The same goes for
  inches. A batt's R-value and a foam's inches come from
  the part's name, unless the words give another one: then the line is not read. "10 inches (R-30)" and
  "R-30 (10 inches)" are both R-30 added. Inches and an R-value on one line are held against each other at Pricing's R per inch: when they are
  not the same depth (15 percent apart for foam, 35 percent for blown-in, which settles), the line is not read.
- **Linear feet of foam** is a rim joist, at the height above, when the words name one, a sill or joist
  ends, or name no place at all; the line says so. With a height written, or anything else named (walls,
  windows, headers, top plates), it is not read.
- **Not read**: two sizes (in the words or the notes), a range, "20x30", "on each side", "x 2", "600SQFT attic (x2)", "qty 2", "600SQFT attics", "two 600
  SQFT attics", "2 @ 600SQFT", an R-value put in "twice", a size that is left out or done by someone else
  ("does not include the 300SQFT floored area", "stays as is", "by others"), the size of the house, "half
  of the attic", dense pack (in the words or the part's name), "multiple attic spaces", a second place
  joined on ("900SQFT and the garage", "900SQFT attic and 20x20 garage", "attic and" anything that is not a
  thing or a task that goes with the work, "kneewalls and rafters", "Attic A ... Attic B"), done the same ("same on other
  side", "ditto rear") or named in a sentence of its own ("attic 1200SQFT. Garage: R-30", or beside an attic "Insulate walls", "Batts on slopes", "Rim joist included") unless the size is
  said to be the total (a "repeat for the garage" or a place with its own R-value after that total still stops the line), only some of the size ("partial", "spot removal", "as needed"), walls for blown-in, no size, no depth, or words that name another product than the part.
- **Two kinds of work on one line** ("Remove existing insulation and adding R-49", "Air seal and adding R-30"):
  Koala prices the part's own work only, so another line on the quote, in the same place, must hold the other
  one. If none does, Koala can't tell. That holds for foam named on a blown-in or batts line too, which any foam
  line on the quote answers, also when it is only called foam ("foam rim joist"). Old insulation comes out also
  when it is cleaned, cleared or hauled out or replaced ("clear attic of old insulation"), and when it is named after
  something else ("remove flooring and old insulation"). What the customer or others do is no work of ours, but only
  that part of the sentence: "customer to empty the attic before we remove old insulation" is our removal. The owner's size settles it, and the missing cost is then said at the top of the
  quote, beside its money, on the list, on paper, in the download, and counted by the totals.
- **A part named after a rebate program or a promotion** that names real work and adds money is work,
  unless the database reads the line as a rebate.
- **Air sealing** has no size of its own: it uses the one attic size on the same quote, less what a
  change order took off that attic. Two lines of the same kind are not one clear size, even when their sizes
  are equal. One flat line takes the attic: a second one asks the owner, and so does one that also names a
  basement, a crawl space or a rim joist. Blown-in insulation is the attic's; batts and removal count only when
  their words name the attic.

## Pricing the work (`lib/quoteCheck/cost.ts`)

Each line goes through the pricing engine itself (`priceEstimate`) with overhead, margins and the
minimum job price at zero and the crew at this page's cost an hour. Setup is counted once per product
on a job, and the drive and the truck once per job (`jobTravel`, the engine's own).
`check.test.ts` holds the check to the engine: the same work in both costs the same.

Koala does not use high pressure foam. Every closed cell line is priced at the closed cell cost in
Pricing; a quote whose words say high pressure foam carries a note.

**Extras** Koala has no cost for (Sales lines that add money, hatch covers, can light covers, baffles,
foam board) are left out of both sides, their price and their cost, and the page says so with the
dollars. Money taken off an extra is left out with it. Under "Sales", money off is the extra's when it
names the extra (two of its own words, or all it has; words any line may have, such as "attic" or
"customer", do not count) or a change order takes it off without calling it a discount. Else, when it names
a kind of work or a place, it is off that work; when it names neither, it is off the whole job and shared by price.

When every line of work is $0 and an extra carries money, that money may be the price of the work, so Koala
can't tell.

## What counts once

- An accepted change order is taken with its quote. An open one is listed, not counted. It takes a line
  off when the part and the whole amount match, or part of a line when it says that a smaller size came
  off ("take off 110SQFT", "credit for 300SQFT"). A size that may be what is left ("now 900SQFT total"),
  the line's own size at a smaller amount, and a discount of the whole amount are asked about: the owner
  says what came off. The work may be under another name ("Fiberglass" for "Blown-In Insulation -
  Fiberglass") or under "Sales" when the words take work off: Koala matches the kind of work, the place and
  the amount, and asks when nothing fits. Under "Sales" a size or an R-value is about work, also with no
  material named, unless it is a discount at the quote's own figures. A credit that gives another R-value or
  other inches is asked about, and so are words that make the job smaller with no figure ("reduction in square
  footage", "attic came out smaller", "half the attic"), that the size was wrong or measured again ("attic is 900"), that a part was
  skipped or done already, that less insulation or a lower R-value went in, or that credit one part of the house ("credit for the
  porch"), also beside a credit or a lower price. Under "Sales" a change order with no extra on the quote is only money when its words
  name a price or a gesture ("goodwill", "special"). Words that take named work off count also when they mention the rebate. The database reads such a line as the business's own money ("own");
  the amount is counted the same either way.
- A line of the quote itself does the same: it takes another line off when it gives back that line's whole
  price and its words say the work goes. Whole price and no such words, or words that take off part of the work
  or make the job smaller, are asked about. Any other money off is money.
- A change order's line that **adds** money beside work of the same kind and place counts as added work only
  when its words say so ("additional attic", "300SQFT more"). "Now 1500SQFT total", "upgrade to R-49", the
  same size again or nothing said may be the new whole in place of the first line, so the owner says which:
  the size it adds, or 0 on the line it replaces.
- Two bundled proposals that are both accepted are one quote, also when each names the other (the lowest
  number is the quote's). A note or a "Leave out" the owner put on
  the second one before that is shown on the joined quote, and the totals say so until the owner saves
  the joined quote's own note or "Leave out".
- Two quotes for the same customer, the same address and the same kind of work in the period count
  once: the sold one, else the newest. The others stay on the list, marked, and the totals say how
  many are not counted. A replaced quote's own page says so too.

A reason Koala can't tell is said the same on the list, on paper, in the download and at the top of the
quote. What to type is said only on the line that has the form.

## What the owner can change

A size read wrongly, or not read (0 means no work on the line; on a line that takes work off, that only the
price changed), a note, and **Leave out** with a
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

The steps on production, the checks and how to undo it:
[docs/release/quote-check/release-notes.txt](release/quote-check/release-notes.txt).
