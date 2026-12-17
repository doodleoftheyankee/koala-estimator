# The customer's proposal and the printed ServiceMinder proposal

December 2026. The owner asked for the estimate the customer sees to be more upscale, with the
Koala Insulation logo and the koala. Both pages below follow the design he approved (the same one
the crew's field tech sheet follows), and draw the same house with the koala on the roof
(`components/house/`).

## The customer's quote page (`/q/<token>`)

What the customer opens from the link in their email or text, on a phone or a computer.

- **The band.** The franchise's logo on its white plate (the logo frozen into the quote when it
  has one, else the Koala Insulation logo, `public/brand/koala-logo.png`), the company, its phone
  and licence and a Call button; then "Your home comfort proposal", who it is for and where, when
  it was issued, how long the price holds, and the estimator.
- **The house.** A numbered marker on each spot of the chosen option's work (the attic, the air
  sealing, the rim joists, the crawl space, the walls, the garage, ...), read from each line's area
  and words as Koala's pricing writes them (`lib/quotes/workLines.ts`, the rules of
  `lib/jobs/workSpots.ts`), with its legend. A line's area says where it is: a line whose area and
  words name no spot on the drawing (a commercial area, a shop office, a warehouse mezzanine) keeps
  its number and has no marker, in every option (its material never puts it on one: a commercial
  area's blown fiberglass is not the attic's); travel and setup, a minimum job charge or a price
  change has no number. On a computer the options sit beside the house.
- **The options.** Each option as a card: its name, what it includes, its price; the recommended
  one marked. Choosing another moves the markers, the legend and the list with it.
- **The numbers** in the legend and down the list are Koala lime with a dark number
  (`--brand-lime`), as the approved design draws them: the brand's green, not the hi-vis action
  colour, which stays the sign button's alone. The markers on the house keep the band's colours.
- **What we'll do in your home.** The chosen option's lines, numbered like the markers, in the
  quote's own words and amounts, and the option's total (its price). "Each number matches a spot on
  the drawing" only when every numbered line has its marker; when one has none, "Each number on the
  drawing matches a line below". Pointing at a line with a marker, or reaching it with Tab, lights
  its marker on the drawing (in the band's colours turned over: the page's one hi-vis element stays
  the sign button).
- **Financing.** Only when the quote carries financing: "or about $X/mo¹ for N months" and its
  financing sentence as footnote ¹, word for word as the page always said them, on every screen. When the owner has set a **Wisetack link** (Business profile,
  "Financing"), an open quote also shows "Check your rate with Wisetack", which opens that link in
  a new tab. It is read live from the settings (it is a link, not part of the quote) and adds no
  rate, term or figure; with no link set, there is no button and nothing else changes. Only an
  https:// address on a public host name is accepted (never an IP address in any spelling, a
  local-only name such as `printer.local`, or a user name and password in it); anything else is
  refused with a plain sentence and not saved, and a saved one that is not is never shown.
- **Notes, warranty and terms, the PDF, who to ask, and the signing form** (name, the quote's own
  consent sentence, signature, Sign and accept), as before.
- **Closed quotes** (signed, a newer version, declined, expired) and a link that matches no quote
  or does not load say what they always said, under the same band; the thank-you shows the house.
- **On the band:** the keyboard's focus ring takes the band's light colour (`--focus-on-band`), and
  the band prints as on screen even with the browser's "background graphics" off (`band-bg`,
  `band-zone`; the lime badges `print-exact`). A long unbroken word (an area name, an option's
  bullet such as a long link or product code, the name typed on the thank-you, the estimator's email
  under "Your estimator", on a line of its own) wraps on a 390 px phone, open or closed.

A quote is a snapshot (hard rule 1): the page only changes how a sent quote looks, never what it
says. Every word, date, figure and the consent sentence are the quote's own, a quote sent before
the accuracy round still prints cents where it did, and the PDF (the signed record) is unchanged.
Tests: `app/q/[token]/page.test.tsx` (a document sent before and after the accuracy round, with
and without financing, with and without the Wisetack link, every closed state),
`lib/quotes/quote-page.test.ts`, `lib/quotes/workLines.test.ts`, `lib/quotes/wisetack.test.ts`.

## The printed ServiceMinder proposal (`/jobs/<id>/proposal`)

Most sales are proposals written and accepted in ServiceMinder. To hand or send the customer a
branded copy, the office opens a job and, on its "Sold in ServiceMinder" card, taps **Print
proposal**, then **Print or save as PDF**.

- The cover: the logo, "Your home comfort proposal", the customer and the house as ServiceMinder's
  proposal names them, its number and the day it was accepted, and the house drawing with a
  numbered marker on each spot of the work.
- Each proposal sold on the job, in the order the card lists them: every line at its price (a
  rebate as minus), how much where the line says it, a change order's lines, the tax and the
  total. Each row is headed by what it is, as the crew's field tech sheet heads it
  (`lib/jobs/lineTitles.ts`): a line under "Sales" by its spot's name when that says the work
  ("Baffles") or its words ("Bonus Rebate (Valid Until 12/31)"), two lines of one part by their
  places ("Rim joists", "Crawl space"), each with "On the ticket as <part>" under it, as the
  approved design shows it. Only the heading changes: the words, prices and order are the card's. What a change order took off is what the crew's field tech sheet reads (the crew's scope
  view, `crew_serviceminder_scope_view`, read by the page as the owner or the office), never a
  rule of the print's own: the line of work it took off whole is crossed out at its price, with no
  number and no marker, and the take-off prints at its amount; a credit, a rebate or a wordless
  "Sales" line at a line's exact amount is money and takes nothing off, and when two lines fit a
  take-off alike neither is crossed out (`tests/sql/9j_serviceminder_proposal_print_kinds.test.sql`).
  If that reading fails, the page prints nothing and says it could not load. Then the sold price
  all told when more than one proposal counts, or when one prints and the sold price is not known
  (another install's proposal is still being read: "Total for this job: Not known"), and the
  franchise's contact details from the business settings.
- The numbers are the sold card's, row for row (`lib/proposals/print.ts`, tested against the card
  in `lib/proposals/print.test.tsx`): "Not known" where the card has no total.
- A proposal whose lines are not read prints none of them: when ServiceMinder changes a proposal
  (accepts it, changes its status, tax or service) and the same update does not read its lines
  again (its details over the update's budget, refused, or waiting a day after a refusal), Koala
  keeps the lines it read before but they are not read (and its total is not known). They may not
  be its lines any more, so none of them prints, numbered, on the drawing or in the legend: the
  paper says "The lines of this proposal are not in Koala yet." and its total "Not known", and the
  screen names the proposal, says why its lines are not here (as the sold card says it), and that
  the paper is not ready to hand to the customer until they are read.
- Never on the paper: a line ServiceMinder marks internal (where a franchise may write its crew's
  labor or pay), nor, as on the crew's card, a total that counts one with an amount ("Not shown":
  the customer's own ServiceMinder copy shows it); an option the customer did not choose; a
  proposal listed on the job but not sold on it (counted on another job, not accepted yet, no
  longer in ServiceMinder); Koala's own costs or margins. The screen says above the sheet what is
  left off and why, as the sold card says it: a proposal ServiceMinder refused to send, one being
  read, or one waiting for automatic updates to run; and when which proposal an install was booked
  from is being read, or could not be read, that the paper may be missing a proposal. It says "the
  paper says so" only where the paper does. A job with no proposal sold on it says so and links
  back; every link there is a full 48 px tap target.
- On paper: US Letter, half-inch margins, colours as on screen, no menu or buttons, no line,
  total, drawing or legend chip split across two pages, and a proposal's heading never cut nor left
  at the foot of a page without its first line. The band with the house is a cover page of
  its own, never more than one page: whatever else it holds (a legend of several rows, a name or an
  address on two lines, the franchise's details under its logo), the drawing gives up height,
  keeping its proportions, never under 2 inches, and the work starts on page 2. Whether the band is
  a cover is worked out from this band's own words and legend at the paper's width
  (`app/jobs/[id]/proposal/cover.ts`: each letter at its width in the page's fonts, lines broken
  where the browser breaks them, never less than Chromium lays them out and never a row more), so a
  legend that fits beside a 2-inch drawing always gets its cover. With no line on a spot of the
  house (a cathedral ceiling, a mobile home's belly, a basement ceiling, Sales lines whose words name
  no place) the band is only a heading and the work follows it on the same page. With a legend too
  long for one page beside a 2-inch drawing, the band is a heading too: the drawing full size on
  page 1, and the legend starts page 2 whole (row by row only if it is longer than a page), never a
  row or a chip of it left under the drawing; the work follows it. On screen, a long unbroken word
  (an address, an email in the contact line) wraps inside the sheet on a 390 px phone.
- Who: the owner and the office (the job page's roles). A crew member gets the usual "not your
  page" screen; signed out, the sign-in page.
