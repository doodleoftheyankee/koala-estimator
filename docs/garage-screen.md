# Garage screen

Today's jobs on a TV in the garage, all day, with a ticker along the bottom. Nobody signs in on the TV: it
opens a private link that the owner makes.

## Put it on the TV

What you need: a TV, and something with a current Chrome-type browser plugged into it. A Fire TV Stick (its
Silk browser), a Google TV stick with a Chromium browser, or a small PC with Chrome or Edge. The browser
built into a TV is often too old; if so, the screen says so. Try your own stick before you mount the TV.

1. In Koala, open **Garage screen** (in the side menu; on a phone, under More) and tap **Make the link**.
2. Tap **Copy the link** and send it to the TV. The link is long, so do not type it with the remote: use the
   stick's phone app (Fire TV or Google TV), which has a keyboard you can paste into.
3. Open the link in the TV's browser and make it full screen. On a PC, press F11.
4. Make it the browser's home page or a bookmark, so it is one click after a power cut.
5. In the settings of the TV and of the stick, set sleep and the screen saver to **Never**. Koala asks the
   browser to keep the screen on, but the TV has the last word.

That is all. It keeps itself up to date.

## What it shows

- Each of today's jobs: the crew, the time or arrival window, the customer's last name, the street and town,
  the kind of work, and Scheduled, In progress or Done. With more than six jobs the cards take turns.
- Tomorrow's jobs (or the next day that has any), and what to load today. Only jobs from a signed Koala
  quote have a list of materials; without any, the week's count is there instead.
- Along the bottom: jobs just started or finished, each job's status, tomorrow's first start, this week's
  installs, and your messages.

It never shows prices, phone numbers, emails, notes, gate or alarm codes, or first names. A last name Koala
cannot tell from a first name is left out too, and so is a street with a code or a phone number typed in it,
or any number Koala cannot place. Of a street field only the street, the flat and a town with its state show:
"ask for Pat" or "key on porch" typed after them does not. A ZIP typed without its state is left off. A
company, a family trust or an office tag ("Test Homes LLC", "Pat Lee NEW") is no last name either, and a title
with one word ("Pastor Pat") gives none. "Pat Church" shows Church, because Pat is an ordinary first name;
"Grace Church" may be a church, so it shows no name. Without a last name the street is the card's title. One thing Koala cannot see: in ServiceMinder, a name typed last name first
needs its comma ("Lee, Pat"). Without it, "Lee Pat" reads like a first and a last name, and "Pat" shows.
An arrival window shows only when it reads as a time ("8-10 AM", "Morning"); anything else typed there does
not, and the job's start time shows instead.

Anyone with the link can see it, from anywhere. **Show customer last names** and **Show street addresses**
on the Garage screen page take those off the TV.

## Messages

The owner and the office can add up to 10 messages of up to 90 characters, for example "Safety meeting
Friday 7 AM", with a last day to show if you like. Visitors may read them: messages with a price, a phone
number, an email or a way to get in are refused: a door, gate, alarm, garage, safe or shed code, a wifi password,
or where the key is. Ordinary numbers are fine: 12:30 PM, 9-11, 24/7, 12/24/2026, truck 205, 1,000 doors, 1412
Main St. If a plain message is refused, say what its number is, or leave the number out. Koala reads words, not
meaning, so a code written in an unusual way can get through: never type one here.

A saved message marked **Not showing on the TV** reads like one of those, and the TV leaves it out. Remove it
and add it again in other words.

## Good to know

- The TV asks for news about once a minute, and every 5 minutes from 8 PM to 5 AM. A change made in
  ServiceMinder shows once Koala's normal update has brought it in; the screen never starts an update.
- The kind of work can lag up to 15 minutes behind a change order. Days and statuses do not.
- **"Last updated 2:15 PM"** under the clock means the TV has not reached Koala since then. The jobs on it
  are from that time. It catches up by itself.
- A job a crew starts before its day, or that is moved later after the start, is on today's screen too.
- A job a crew started and nobody completed stays on the screen, marked with the day it started, as it
  stays under In progress in the crew app. Complete it there.
- **Turn off the screen**: the TV says "This screen is off" within a minute (5 at night). Turned on again,
  the same link works, and the TV comes back within 5 minutes.
- **Lost the link?** Koala does not keep it. Make a new one; the old one stops at once.
- After a power cut with no internet the browser shows its own error page. Open the screen again once the
  internet is back.

## For developers

- Made for Chromium 111 and later (what Next.js 16 supports; also Safari 16.4 and Firefox 111). Tested with
  Playwright's Chromium at 1366x768, 1920x1080 and 3840x2160, not on a real TV or stick. The picture is drawn
  in units of the screen (`--u` in `components/garage/garage.module.css`), so every size is the same picture.
- `app/garage/[token]` is the page and `GET /api/public/garage/<token>` its answer. Only the token's sha256 is
  kept (`lib/quotes/token.ts`). Unknown, replaced, turned off and malformed all get the same 404; a database
  that does not answer gets 503, and the TV keeps its picture.
- `garage_screen_read` (`20261226000001_garage_screen.sql`, last replaced in `20261227000001_garage_screen_privacy.sql`) is the one read. It takes the crew app's own views
  as the owner sees them, returns only the listed columns, and cleans every text. `lib/garage/wire.ts` refuses
  an answer with any other key. `lib/garage/board.ts` makes the words, with the crew app's day rules
  (`lib/jobs/loadList.ts`, `dates.ts`).
- What may show is one list, `lib/garage/corpus.json`: ordinary texts that show whole, and private ones that do
  not. The unit tests hold `lib/garage/messages.ts` to it and the SQL test holds the database. To change a rule,
  add its examples there first. The message patterns are the same, word for word, in `messages.ts` and in
  `garage_clean_text`; `screen.test.ts` compares them.
- The ticker is `lib/garage/ticker.ts` (order and places) and `components/garage/Ticker.tsx` (Web Animations).
- When it asks, says it is behind and reloads: `lib/garage/refresh.ts`. It reloads for a new version by
  Vercel's deployment or commit id, and every night about 3:30 AM.
- Tests: `lib/garage/*.test.ts`, `app/garage/garage.test.tsx`, `app/admin/garage-screen/actions.test.ts`,
  `tests/sql/9n_garage_screen.test.sql`, `tests/e2e/garagescreen.mjs` (runs alone against a kept stack).
- Release: `docs/release/garage-screen/`.
