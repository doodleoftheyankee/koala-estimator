# The customer's proposal and the printed ServiceMinder proposal

December 2026. The owner asked for the estimate the customer sees to be more upscale, with the
Koala Insulation logo and the koala. Both pages below follow the design he approved (the same one
the crew's field tech sheet follows), and draw the same house with the koala on the roof
(`components/house/`).

## The customer's quote page (`/q/<token>`)

What the customer opens from the link in their email or text, on a phone or a computer.

- **The band.** The franchise's logo on its white plate (the logo frozen into the quote when it
  has one, else the Koala Insulation logo, `public/brand/koala-logo.png`), the company, its phone
  and licence and a Call button; then "Your home energy proposal", who it is for and where, when
  it was issued, how long the price holds, and the estimator.
- **The house.** A numbered marker on each spot of the chosen option's work (the attic, the air
  sealing, the rim joists, the crawl space, the walls, the garage, ...), read from each line's area
  and words as Koala's pricing writes them (`lib/quotes/workLines.ts`, the rules of
  `lib/jobs/workSpots.ts`), with its legend. A line whose words name no spot on the drawing keeps
  its number and has no marker; travel and setup, a minimum job charge or a price change has no
  number. On a computer the options sit beside the house.
- **The options.** Each option as a card: its name, what it includes, its price; the recommended
  one marked. Choosing another moves the markers, the legend and the list with it.
- **What we'll do in your home.** The chosen option's lines, numbered like the markers, in the
  quote's own words and amounts, and the option's total (its price).
- **Financing.** Only when the quote carries financing: its monthly figure, its term and its
  financing sentence, word for word. When the owner has set a **Wisetack link** (Business profile,
  "Financing"), an open quote also shows "Check your rate with Wisetack", which opens that link in
  a new tab. It is read live from the settings (it is a link, not part of the quote) and adds no
  rate, term or figure; with no link set, there is no button and nothing else changes. Only an
  https:// address is accepted; anything else is refused with a plain sentence and not saved.
- **Notes, warranty and terms, the PDF, who to ask, and the signing form** (name, the quote's own
  consent sentence, signature, Sign and accept), as before.
- **Closed quotes** (signed, a newer version, declined, expired) and a link that matches no quote
  or does not load say what they always said, under the same band; the thank-you shows the house.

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

- The cover: the logo, "Your home energy proposal", the customer and the house as ServiceMinder's
  proposal names them, its number and the day it was accepted, and the house drawing with a
  numbered marker on each spot of the work.
- Each proposal sold on the job, in the order the card lists them: every line at its price (a
  rebate as minus), how much where the line says it, a change order's lines (what one took off
  whole is crossed out at its price, with no number, and the take-off prints at its amount), the
  tax and the total; then the sold price all told when more than one proposal counts; and the
  franchise's contact details from the business settings.
- The numbers are the sold card's, row for row (`lib/proposals/print.ts`, tested against the card
  in `lib/proposals/print.test.tsx`): "Not known" where the card has no total.
- Never on the paper: a line ServiceMinder marks internal (where a franchise may write its crew's
  labor or pay), nor, as on the crew's card, a total that counts one with an amount ("Not shown":
  the customer's own ServiceMinder copy shows it); an option the customer did not choose; a
  proposal listed on the job but not sold on it (counted on another job, not accepted yet, no
  longer in ServiceMinder); Koala's own costs or margins. The screen says above the sheet what is
  left off and why. A job with no proposal sold on it says so and links back.
- On paper: US Letter, half-inch margins, the band as a cover page, colours as on screen, no menu
  or buttons, and no line or total split across two pages.
- Who: the owner and the office (the job page's roles). A crew member gets the usual "not your
  page" screen; signed out, the sign-in page.
