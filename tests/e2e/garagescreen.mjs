// End-to-end steps for the garage screen (docs/garage-screen.md): the owner's page and the TV itself.
// Called at the end of tests/e2e/run.mjs (scripts/e2e.sh), and runnable on its own against the same
// stack (node tests/e2e/garagescreen.mjs). It seeds its own people, crews and booked installs (made-up
// names and streets), so it does not depend on the steps before it; it counts on other jobs being there too.
// Screenshots go to GARAGE_SHOTS (else the run's own folder).
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sign } from './jwt.mjs';

const OWNER = { id: '11111111-1111-4111-8111-111111111111', email: 'owner@koala.test' };
const EST = { id: '22222222-2222-4222-8222-222222222222', email: 'est@koala.test' };
const OFFICE = { id: '55555555-5555-4555-8555-5555555555a1', email: 'office.gs@koala.test', name: 'Greta Officeperson', role: 'office' };
const CREWA = { id: '55555555-5555-4555-8555-5555555555a2', email: 'crewa.gs@koala.test', name: 'Gus Crewmember', role: 'crew' };
const CREWB = { id: '55555555-5555-4555-8555-5555555555a3', email: 'crewb.gs@koala.test', name: 'Gil Othermember', role: 'crew' };
const PEOPLE = [OFFICE, CREWA, CREWB];
const CREW_A = 'c8000000-0000-4000-8000-0000000000a1';
const CREW_B = 'c8000000-0000-4000-8000-0000000000b1';
// Every customer is "Garfirst <last name>": that first name, the phone and the codes must never show.
const NAMES = { alder: 'Alderson', birch: 'Birchall', cedar: 'Cedarholm', dog: 'Dogwoody', elm: 'Elmhurst', fir: 'Firbank', gorse: 'Gorseley' };
const OURS = Object.values(NAMES);

function sessionCookie(user) {
  const access = sign({ sub: user.id, role: 'authenticated', email: user.email, aud: 'authenticated' });
  const session = { access_token: access, refresh_token: 'r', token_type: 'bearer', expires_in: 2592000, expires_at: Math.floor(Date.now() / 1000) + 2592000, user: { id: user.id, email: user.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } };
  return { name: 'sb-localhost-auth-token', value: 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url'), domain: 'localhost', path: '/', httpOnly: false, sameSite: 'Lax' };
}
const nyDay = (at, plus = 0) => {
  const d = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(at)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + plus);
  return d.toISOString().slice(0, 10);
};
const longDay = (ymd) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(`${ymd}T12:00:00Z`));
const TV = { viewport: { width: 1920, height: 1080 } };

/** Long arrival windows, 9-letter names, "Started ..." and a full load list: nothing is cut or printed over. */
export async function longWindows(pg, real, answer, refresh, check, shot) {
  const WINDOWS = ['8:30–10:30 AM', '10:30 AM–12:30 PM', '11 AM–1 PM', '8–10 AM', '10:30 AM'];
  const NOTES = ['Started 12:40 PM', 'Started Wed, Dec 30', 'Started 8:10 AM'];
  const made = (n, over) => Array.from({ length: n }, (_, i) => ({ key: `made-${i}`, status: 'in_progress', crew: 'Crew A', title: ['Whitfield', 'Marchetti'][i % 2], place: '12 Example Road, Testville', time: WINDOWS[i % WINDOWS.length], day: null, work: 'Fiberglass, Home Air Sealing', note: NOTES[i % 3], ...over }));
  const load = (n, signedOnly) => ({ lines: Array.from({ length: n }, (_, i) => ({ name: `Material ${i + 1}`, qty: '63 bags' })), signedOnly });
  for (const [today, tomorrow, loads] of [[1, 5, null], [2, 9, load(1, false)], [3, 4, load(4, true)], [4, 6, load(5, true)], [6, 5, load(7, true)], [12, 2, null], [0, 3, null], [0, 6, null]]) {
    const next = { day: real.day, label: 'Tomorrow', tomorrow: true, cards: made(tomorrow, { status: 'scheduled', note: null }) };
    await answer({ ...real, cards: made(today), done: 0, next, load: loads });
    await refresh(pg);
    await pg.waitForFunction((n) => document.querySelectorAll('[data-testid=garage-card]').length === n, today === 0 ? Math.min(6, tomorrow) : Math.min(6, today));
    const wrong = await pg.evaluate(() => {
      const box = (x) => x.getBoundingClientRect();
      const out = [];
      for (const x of document.querySelectorAll('[data-testid=garage-name], [data-testid=garage-time], [data-testid=garage-note], [data-testid=garage-status], [data-testid=garage-next-time], [data-testid=garage-next-name]')) {
        if (x.scrollWidth > x.clientWidth + 1) out.push(`cut: ${x.textContent}`);
        const holder = box(x.closest('article, section'));
        if (box(x).bottom > holder.bottom || box(x).right > holder.right) out.push(`outside: ${x.textContent}`);
      }
      for (const card of document.querySelectorAll('article')) {
        const parts = [...card.lastElementChild.children].map(box);
        parts.forEach((r, i) => i && r.top < parts[i - 1].bottom - 1 && out.push(`on top of each other: ${card.textContent}`));
        if (parts.at(-1).bottom > box(card).bottom) out.push(`too high: ${card.textContent}`);
        for (const x of card.querySelectorAll('p')) if (x.scrollHeight > x.clientHeight * 1.15) out.push(`squeezed: ${x.textContent}`);
      }
      for (const li of document.querySelectorAll('[data-testid=garage-next] li, [data-testid=garage-load] li, [data-testid=garage-load] p')) if (box(li).bottom > box(li.closest('section')).bottom) out.push(`below the edge: ${li.textContent}`);
      return out;
    });
    const what = `${today} jobs today, ${tomorrow} tomorrow, ${loads?.lines.length ?? 0} lines to load`;
    if (shot) await pg.screenshot({ path: `${shot}${today}-${tomorrow}-${pg.viewportSize().width}.png` });
    check(wrong.length === 0, `${what}, long windows at ${pg.viewportSize().width}: ${wrong.join(' ; ') || 'nothing cut'}`);
  }
}

/** Three or four jobs with an ordinary long address and two products: all of it shows, whatever the time looks like. */
export async function wholeWords(pg, real, answer, refresh, check, shot) {
  const WORDS = ['1907 Old Brickmore Pike, North Sampleton', 'Attic + Crawlspace: Cellulose, Air sealing'];
  for (const n of [3, 4]) {
    const times = ['8:30 AM', '10:30 AM–12:30 PM', null, '9:00 AM'];
    const cards = Array.from({ length: n }, (_, i) => ({ key: `long-${i}`, status: ['in_progress', 'scheduled', 'done'][i % 3], crew: 'Crew A', title: 'Whitfield', place: WORDS[0], time: times[i], day: null, work: WORDS[1], note: null }));
    await answer({ ...real, cards, done: 1 });
    await refresh(pg);
    await pg.waitForFunction((k) => document.querySelectorAll('[data-testid=garage-card]').length === k && document.body.innerText.includes('North Sampleton'), n);
    const wrong = await pg.evaluate(() =>
      [...document.querySelectorAll('article')].flatMap((card) => {
        const [head, place, work, foot] = [...card.lastElementChild.children];
        const box = (x) => x.getBoundingClientRect();
        return [
          ...[place, work].filter((x) => x.scrollWidth > x.clientWidth + 1 || x.scrollHeight > x.clientHeight * 1.1).map((x) => `cut: ${x.textContent}`),
          ...([head, place, work, foot].some((x, i, all) => i && box(x).top < box(all[i - 1]).bottom - 1) || box(foot).bottom > box(card).bottom ? ['on top of each other'] : []),
        ];
      }),
    );
    if (shot) await pg.screenshot({ path: `${shot}${n}-${pg.viewportSize().width}.png` });
    check(wrong.length === 0, `${n} jobs with long addresses and work at ${pg.viewportSize().width}: ${wrong.join(' ; ') || 'all of it shows'}`);
  }
}

/** A street that leads the card (last names off, or none known) shows whole, on the cards of any number of jobs and in the next day's panel. */
export async function streetTitles(pg, real, answer, refresh, check, shot) {
  const STREETS = ['1907 Old Brickmore Pike', '14 Kirkwood Highway', '77 West Fourth Street', '2290 Wellington Heights Blvd', '1204 Elm Rd Unit B-302', '620 Kestrel Way'];
  for (const [today, tomorrow] of [[1, 2], [2, 3], [3, 4], [4, 5], [5, 5], [6, 5], [12, 5], [0, 3], [0, 6]]) {
    const card = (day) => (_, i) => ({ key: `${day}-${i}`, status: ['scheduled', 'in_progress', 'done'][(day ? 0 : i) % 3], crew: 'Crew A', title: STREETS[i % STREETS.length], place: 'North Sampleton', time: ['8:30 AM', '10:30 AM–12:30 PM', null][i % 3], day: i === 1 ? 'Day 2 of 3' : null, work: 'Attic + Crawlspace: Cellulose, Air sealing', note: null });
    const cards = Array.from({ length: today }, card(0));
    await answer({ ...real, cards, done: 0, next: { ...real.next, cards: Array.from({ length: tomorrow }, card(1)) }, load: null });
    await refresh(pg);
    await pg.waitForFunction((k) => document.querySelectorAll('[data-testid=garage-card]').length === k && document.body.innerText.includes('North Sampleton'), Math.min(6, today || tomorrow));
    const wrong = await pg.evaluate(() => {
      const box = (x) => x.getBoundingClientRect();
      const names = [...document.querySelectorAll('[data-testid=garage-name], [data-testid=garage-next-name]')];
      return [
        ...names.filter((x) => x.scrollWidth > x.clientWidth + 1 || x.scrollHeight > x.clientHeight * 1.3).map((x) => `cut: ${x.textContent} ${x.scrollWidth}/${x.clientWidth} ${x.scrollHeight}/${x.clientHeight}`),
        ...[...document.querySelectorAll('article')].filter((c) => [...c.lastElementChild.children].some((x, i, all) => i && box(x).top < box(all[i - 1]).bottom - 1) || box(c.lastElementChild.lastElementChild).bottom > box(c).bottom || [...c.querySelectorAll('p')].some((x) => x.clientHeight < 1.1 * parseFloat(getComputedStyle(x).fontSize) && !x.closest('[data-testid=garage-status]'))).map((c) => `no room: ${c.textContent}`),
        ...[...document.querySelectorAll('[data-testid=garage-next] li')].filter((li) => box(li.lastElementChild ?? li).bottom > box(li).bottom + 1 || box(li.lastElementChild ?? li).top < box(li).top - 1 || box(li).bottom > box(li.closest('section')).bottom).map((li) => `past its row: ${li.textContent}`),
      ];
    });
    if (shot) await pg.screenshot({ path: `${shot}${today}-${tomorrow}-${pg.viewportSize().width}.png` });
    check(wrong.length === 0, `${today} jobs today, ${tomorrow} next, streets as titles at ${pg.viewportSize().width}: ${wrong.join(' ; ') || 'every street shows whole'}`);
  }
}

export async function garageScreenSteps({ browser, BASE, SHOTS, check, step }) {
  const DB = process.env.E2E_DB_URL;
  const STORE = process.env.E2E_STORAGE;
  const MOCK = `http://localhost:${process.env.MOCK_PORT ?? 54321}`;
  const shots = (process.env.GARAGE_SHOTS ?? SHOTS).replace(/\/?$/, '/');
  mkdirSync(shots, { recursive: true });
  const helpers = new URL('../sql/proposal_links_helpers.psql', import.meta.url).pathname;
  // New York's day is the bookings' day, whatever the database server's own time zone.
  const sql = (text) => {
    const file = join(STORE, 'garagescreen.sql');
    writeFileSync(file, text);
    return execSync(`psql "${DB}" -tA -q -v ON_ERROR_STOP=1 -f ${file}`, { env: { ...process.env, PGTZ: 'America/New_York' } }).toString().trim();
  };
  const asUpdate = `
    select set_config('px.source', 'serviceminder.garage', false), set_config('px.office', '${OFFICE.id}', false), set_config('px.crewa', '${CREWA.id}', false),
           set_config('px.crewb', '${CREWB.id}', false), set_config('px.crew_a_id', '${CREW_A}', false), set_config('px.crew_b_id', '${CREW_B}', false);
    \\ir ${helpers}
  `;
  const errors = [];
  const watch = (pg, who, allow = /$^/) => {
    // A turned-off link's page is a 404 by design.
    pg.on('console', (m) => m.type() === 'error' && !allow.test(m.text()) && errors.push(`${who}: ${m.text()} (${m.location().url})`));
    pg.on('pageerror', (e) => errors.push(`${who} PAGEERROR ${e.message}`));
  };
  const open = async (user, opts = { viewport: { width: 1280, height: 900 } }) => {
    const c = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'], ...opts });
    if (user) await c.addCookies([sessionCookie(user)]);
    const pg = await c.newPage();
    watch(pg, user?.email ?? 'TV', user ? undefined : /status of (404|503)|ERR_INTERNET_DISCONNECTED|ERR_FAILED/);
    return { c, pg };
  };
  /** The page asks for a new board, as it does once a minute. */
  const refresh = async (pg) => {
    const answered = pg.waitForResponse((r) => r.url().includes('/api/public/garage/'));
    await pg.evaluate(() => window.dispatchEvent(new Event('online')));
    await answered;
    await pg.waitForTimeout(200);
  };

  step('garage screen: made-up people, two crews and booked installs (two crews on one house, several days, moved, cancelled)');
  writeFileSync(join(STORE, 'extra-users.json'), JSON.stringify(PEOPLE));
  if (sql(`select count(*) from profiles where id = '${OFFICE.id}'`) === '0') {
    sql(`
      insert into auth.users (id, email) values ${PEOPLE.map((u) => `('${u.id}', '${u.email}')`).join(', ')};
      insert into profiles (id, role, full_name, email) values ${PEOPLE.map((u) => `('${u.id}', '${u.role}', '${u.name}', '${u.email}')`).join(', ')};
      insert into crews (id, name, size, blended_hourly_cost) values ('${CREW_A}', 'Crew Garage A', 2, 35), ('${CREW_B}', 'Crew Garage B', 2, 35);
      insert into crew_members (crew_id, profile_id, is_lead) values ('${CREW_A}', '${CREWA.id}', true), ('${CREW_B}', '${CREWB.id}', true);
      insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
      ${asUpdate}
      select pg_temp.book('GA1', 'GAR-1', 0, '1 Garagetest Lane'), pg_temp.book('GA2', 'GAR-2', 0, '2 Garagetest Lane'), pg_temp.book('GA2B', 'GAR-2', 0, '2 Garagetest Lane', 'B'),
             pg_temp.book('GA3', 'GAR-3', -1, '3 Garagetest Lane', 'B', 'Residential Retrofit', 4320), pg_temp.book('GA4', 'GAR-4', 1, '4 Garagetest Lane'),
             pg_temp.book('GA5', 'GAR-5', 1, '5 Garagetest Lane', '-'), pg_temp.book('GA6', 'GAR-6', 0, '6 Garagetest Lane', 'B'), pg_temp.book('GA7', 'GAR-7', 0, '7 Garagetest Lane');
      update px_file set r = r || jsonb_build_object(
        'customer_name', 'Garfirst ' || (array['${OURS.join("','")}'])[substr(ext, 3, 1)::int],
        'notes', 'Gate code 4471, call 555-010-0042, they owe $312.50', 'flash_message', 'Alarm 9134', 'email', 'garfirst@example.com', 'service', 'Garservice for Garfirst');
      select pg_temp.sync() is not null;
      select pg_temp.book('GA6', 'GAR-6', 7, '6 Garagetest Lane', 'B'), pg_temp.cancel('GA7');
      update px_file set r = r || jsonb_build_object('customer_name', 'Garfirst ${NAMES.fir}') where ext = 'GA6';
      select pg_temp.sync() is not null;
    `);
  }
  const jobOf = (ext) => sql(`select b.job_id from job_bookings b join appointments a on a.id = b.appointment_id where a.source = 'serviceminder.garage' and a.external_id = '${ext}'`);
  check(/^[0-9a-f-]{36}$/.test(jobOf('GA1')), 'the booked installs are jobs');

  // ---------------------------------------------------------------------------------------------
  step('garage screen: the owner finds it in the menu, makes the link, copies it; after a reload the link is not shown again');
  const owner = await open(OWNER);
  const opg = owner.pg;
  await opg.goto(BASE + '/estimates');
  await opg.locator('[data-shell-sidebar]').getByRole('link', { name: 'Garage screen' }).click();
  await opg.getByRole('heading', { name: 'Garage screen', level: 1 }).waitFor();
  check((await opg.getByText('It never shows prices or phone numbers.').count()) === 1, 'the page says what the screen is, and what it never shows');
  await opg.screenshot({ path: shots + 'owner-1-before-the-link.png', fullPage: true });
  await opg.getByRole('button', { name: 'Make the link' }).click();
  const link = (await opg.getByTestId('garage-link').innerText()).trim();
  check(new RegExp(`^${BASE}/garage/[A-Za-z0-9_-]{43}$`).test(link), 'a long private link');
  await opg.getByRole('button', { name: 'Copy the link' }).click();
  await opg.getByText('Link copied.').waitFor();
  check((await opg.evaluate(() => navigator.clipboard.readText())) === link, 'Copy copies it');
  await opg.screenshot({ path: shots + 'owner-2-the-link.png', fullPage: true });
  await opg.reload();
  await opg.getByText('For safety Koala does not keep the link.').waitFor();
  const token = link.split('/').at(-1);
  check(!(await opg.content()).includes(token), 'after a reload the page does not have the link any more');
  check(sql(`select count(*) from garage_screen where garage_screen::text like '%${token}%'`) === '0' && sql(`select count(*) from audit_log l where l::text like '%${token}%'`) === '0', 'nor does the database');
  const api = `${BASE}/api/public/garage/${token}`;
  const board = async () => (await (await fetch(api)).json()).board;

  // ---------------------------------------------------------------------------------------------
  step('garage screen: a TV with no sign-in opens it: the same jobs as the crews\' phones, and nothing private');
  const asked = async () => (await (await fetch(`${MOCK}/serviceminder/__e2e/serviceminder`)).json()).calls.length;
  const askedBefore = await asked();
  const tv = await open(null, TV);
  const page = tv.pg;
  await page.clock.install();
  await page.goto(link);
  await page.getByTestId('garage-screen').waitFor();
  check((await tv.c.cookies()).length === 0, 'no cookie is set on the TV');
  const phoneNames = async (user) => {
    const { c, pg } = await open(user, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await pg.goto(BASE + '/crew');
    await pg.getByRole('button', { name: /Garfirst/ }).first().waitFor({ timeout: 20000 });
    const cards = (await pg.getByRole('button', { name: /Garfirst/ }).allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
    await c.close();
    // On site today: a card that says Today, or the three-day job, on its second day.
    return cards.filter((t) => /Today/.test(t) || (/Yesterday/.test(t) && /3 days/.test(t))).map((t) => OURS.find((n) => t.includes(n)));
  };
  const phones = [...new Set([...(await phoneNames(CREWA)), ...(await phoneNames(CREWB))])].sort();
  let b = await board();
  const ours = (cards) => cards.filter((c) => OURS.includes(c.title));
  check(phones.join() === [NAMES.alder, NAMES.birch, NAMES.cedar].join(), `the crews' phones have today: ${phones.join(', ')}`);
  check(ours(b.cards).map((c) => c.title).sort().join() === phones.join(), 'the screen has the same jobs: not the moved one, not the cancelled one');
  const byName = (n) => b.cards.find((c) => c.title === n);
  check(byName(NAMES.birch).crew === 'Crew Garage A + Crew Garage B' && byName(NAMES.cedar).day === 'Day 2 of 3', 'two crews on one house are one card; a longer job says which day it is');
  check(b.next.tomorrow && [NAMES.dog, NAMES.elm, NAMES.cedar].every((n) => b.next.cards.some((c) => c.title === n)), 'tomorrow has tomorrow\'s jobs, and the third day of the longer one');
  const secrets = /312\.50|Garfirst|555-010|gate code|alarm|example\.com|Garservice/i;
  // (The page's own code is full of dollar signs; what it draws and what it is sent have none.)
  for (const [what, text] of [['answer', await (await fetch(api)).text()], ['page', await (await fetch(link)).text()], ['screen', await page.locator('main').innerText()]]) check(!secrets.test(text) && (what === 'page' || !text.includes('$')), `no price, phone, email, first name, note or code in the ${what}`);
  const res = await fetch(link);
  check(res.headers.get('cache-control') === 'private, no-store' && /noindex/.test(res.headers.get('x-robots-tag')) && res.headers.get('referrer-policy') === 'no-referrer', 'not kept by shared caches, not indexed, no referrer');
  check((await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)) === 0, 'nothing is kept on the TV');

  step('garage screen: it asks again by itself after a minute; a crew starts and completes a job and the screen and ticker say so');
  // As the crew's phone does it (Start job, Complete job): the database's own function, signed in as the crew.
  const crewDoes = (status) =>
    sql(`begin; select set_config('request.jwt.claim.sub', '${CREWA.id}', true); set local role authenticated; select crew_set_job_status('${jobOf('GA1')}', '${status}') is not null; commit;`);
  crewDoes('in_progress');
  const minute = page.waitForResponse((r) => r.url() === api);
  await page.clock.fastForward(66_000);
  await minute;
  b = await board();
  check(byName(NAMES.alder).status === 'in_progress' && /^Started /.test(byName(NAMES.alder).note), 'In progress, with the time it started');
  const cardOf = (n) => page.getByTestId('garage-card').filter({ hasText: n });
  await cardOf(NAMES.alder).filter({ hasText: 'In progress' }).waitFor();
  check(true, 'the TV says In progress a minute later, with nobody touching it');
  await page.reload();
  await page.getByTestId('garage-line').getByText(`Crew Garage A started ${NAMES.alder}`).waitFor({ timeout: 15000 });
  check(true, 'and the ticker says who started it');
  crewDoes('completed');
  b = await board();
  check(byName(NAMES.alder).status === 'done' && b.ticker.some((t) => t.text.startsWith(`Crew Garage A finished ${NAMES.alder} at `)), 'then Done, and "finished ... at" for the ticker');
  await refresh(page);
  check((await page.getByTestId('garage-score').innerText()).replace(/\s+/g, ' ') === `${b.done} of ${b.cards.length} done`, `the count at the top: ${b.done} of ${b.cards.length} done`);

  // ---------------------------------------------------------------------------------------------
  step('garage screen: the office changes the messages and nothing else; an estimator and a crew have no such page');
  {
    const office = await open(OFFICE, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await office.pg.goto(BASE + '/admin/garage-screen');
    await office.pg.getByRole('heading', { name: 'Messages' }).waitFor();
    check((await office.pg.getByRole('button', { name: /link|Turn off|Turn on/ }).count()) === 0 && (await office.pg.getByRole('switch').count()) === 0, 'the office sees no link and no switches');
    const box = office.pg.getByLabel('New message');
    await box.fill('Bonus of $50 for the first crew back');
    await office.pg.getByRole('button', { name: 'Add the message' }).click();
    await office.pg.getByRole('alert').or(office.pg.locator('form')).getByText('please leave out prices, phone numbers, emails and door codes.').first().waitFor();
    check(sql(`select count(*) from garage_messages`) === '0', 'a message with a price is refused, in plain words');
    await box.fill('Safety meeting Friday 7 AM');
    await office.pg.getByRole('button', { name: 'Add the message' }).click();
    await office.pg.getByTestId('garage-messages').getByText('Safety meeting Friday 7 AM').waitFor();
    check((await box.inputValue()) === '', 'the message is on the list and the box is empty again');
    check(await office.pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing runs off the side at 390 px');
    await office.pg.screenshot({ path: shots + 'office-messages-phone.png', fullPage: true });
    await office.c.close();
    b = await board();
    check(b.ticker.some((t) => t.text === 'Safety meeting Friday 7 AM'), 'the ticker has it');
    for (const user of [EST, CREWA]) {
      const o = await open(user);
      await o.pg.goto(BASE + '/admin/garage-screen');
      check(new URL(o.pg.url()).pathname !== '/admin/garage-screen' && (await o.pg.getByText('New message').count()) === 0, `${user.email} is sent away from the page`);
      await o.c.close();
    }
  }

  step('garage screen: last names and streets switched off are gone from the page and the answer');
  {
    await opg.reload();
    const names = opg.getByRole('switch', { name: /last names/ });
    const streets = opg.getByRole('switch', { name: /street addresses/ });
    await names.click();
    await opg.locator('[role=switch][aria-checked=false]').first().waitFor();
    await streets.click();
    await opg.waitForFunction(() => document.querySelectorAll('[role=switch][aria-checked=false]').length === 2);
    const text = await (await fetch(api)).text();
    check(!OURS.some((n) => text.includes(n)) && !/Garagetest Lane/.test(text), 'the server does not send them at all');
    await refresh(page);
    const seen = await page.locator('main').innerText();
    check(!OURS.some((n) => seen.includes(n)) && !/Garagetest Lane/.test(seen) && /Testville/.test(seen), 'and the TV, ticker too, shows the town only');
    await page.screenshot({ path: shots + 'tv-names-and-streets-off.png' });
    await names.click();
    await opg.waitForFunction(() => document.querySelectorAll('[role=switch][aria-checked=false]').length === 1);
    await streets.click();
    await opg.waitForFunction(() => document.querySelectorAll('[role=switch][aria-checked=false]').length === 0);
    await refresh(page);
  }

  // ---------------------------------------------------------------------------------------------
  step('garage screen: the internet drops: the picture stays with "Last updated", and it recovers by itself');
  {
    const before = await page.getByTestId('garage-card').count();
    check((await page.getByTestId('garage-stale').count()) === 0, 'no note while it is up to date');
    await tv.c.setOffline(true);
    for (let i = 0; i < 3; i++) {
      await page.clock.fastForward(130_000);
      await page.waitForTimeout(300);
    }
    const note = await page.getByTestId('garage-stale').innerText();
    check(/^Last updated \d{1,2}:\d\d [AP]M$/.test(note) && (await page.getByTestId('garage-card').count()) === before, `the jobs stay, with "${note}"`);
    await page.screenshot({ path: shots + 'tv-offline-note.png' });
    await tv.c.setOffline(false);
    await page.getByTestId('garage-stale').waitFor({ state: 'detached', timeout: 15000 });
    check(true, 'back online the note goes, with nobody touching the TV');
    await page.route(api, (r) => r.fulfill({ status: 503, json: { state: 'down' } }));
    await refresh(page);
    check((await page.getByTestId('garage-card').count()) === before, 'Koala not answering is not "off": the jobs stay');
    await page.unroute(api);
  }

  step('garage screen: a new version of the app: one reload, and only one');
  {
    let loads = 0;
    page.on('load', () => (loads += 1));
    const real = await board();
    await page.route(api, (r) => r.fulfill({ json: { state: 'on', board: { ...real, build: 'a-newer-version' } } }));
    const loaded = page.waitForEvent('load', { timeout: 20000 });
    await refresh(page).catch(() => {}); // the reload may cut it short
    await page.clock.fastForward(13_000).catch(() => {}); // with pages of cards, at the next page change
    await loaded;
    await page.getByTestId('garage-screen').waitFor();
    for (let i = 0; i < 4; i++) {
      await page.clock.fastForward(240_000);
      await page.waitForTimeout(400);
    }
    check(loads === 1, `it reloaded ${loads} time`);
    await page.unroute(api);
    await refresh(page);
  }

  step('garage screen: midnight in New York: with no internet yesterday\'s jobs are not called today\'s; then tomorrow becomes today');
  {
    const real = await board();
    const today = real.day;
    const tomorrow = nyDay(new Date(real.now), 1);
    await page.route(api, (r) => r.abort());
    // By the server's clock, as the page itself goes (the test has moved the browser's own ahead).
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(real.now)).map((x) => [x.type, x.value]));
    const left = 86_400_000 - ((Number(p.hour) * 60 + Number(p.minute)) * 60 + Number(p.second)) * 1000;
    await page.clock.fastForward(left + 90_000);
    await page.getByRole('heading', { level: 1, name: `${longDay(today).split(',')[0]}’s jobs` }).waitFor({ timeout: 10000 });
    check((await page.locator('header').first().innerText()).includes(longDay(tomorrow)), 'the date is the new day; the old jobs keep their own day\'s name');
    await page.unroute(api);
    const next = { ...real, now: new Date(Date.parse(real.now) + left + 95_000).toISOString(), day: tomorrow, cards: real.next.cards, done: 0, next: null };
    await page.route(api, (r) => r.fulfill({ json: { state: 'on', board: next } }));
    await refresh(page);
    await page.getByRole('heading', { level: 1, name: 'Today’s jobs' }).waitFor();
    await cardOf(NAMES.dog).or(page.getByTestId('garage-pages')).first().waitFor();
    check(true, 'and with the internet back, tomorrow\'s jobs are today\'s');
    await page.unroute(api);
  }

  // ---------------------------------------------------------------------------------------------
  step('garage screen: 0, 1 and 12 jobs on three sizes of TV: the whole picture fits, nothing scrolls, no time or status is cut');
  {
    const real = await board();
    const pool = [...real.cards, ...real.next.cards];
    const many = Array.from({ length: 12 }, (_, i) => ({ ...pool[i % pool.length], key: `made-${i}`, time: i % 3 ? '11:30 AM–1 PM' : '8:30 AM', status: ['in_progress', 'scheduled', 'done'][Math.floor(i / 4)] }));
    for (const [width, height] of [[1366, 768], [1920, 1080], [3840, 2160]]) {
      const c = await browser.newContext({ viewport: { width, height } });
      const pg = await c.newPage();
      watch(pg, `TV ${width}`);
      let cards = [];
      await pg.route(api, (r) => r.fulfill({ json: { state: 'on', board: { ...real, cards, done: cards.filter((x) => x.status === 'done').length } } }));
      await pg.goto(link);
      await pg.getByTestId('garage-screen').waitFor();
      for (const n of [0, 1, 12]) {
        cards = many.slice(0, n);
        await refresh(pg);
        await pg.waitForFunction((k) => document.querySelectorAll('[data-testid=garage-nothing]').length === (k === 0 ? 1 : 0) && document.querySelectorAll('[data-testid=garage-pages]').length === (k > 6 ? 1 : 0), n);
        const fit = await pg.evaluate(() => {
          const el = document.documentElement;
          const cut = [...document.querySelectorAll('[data-testid=garage-time], [data-testid=garage-status], [data-testid=garage-clock], [data-testid=garage-score]')].filter((x) => {
            const r = x.getBoundingClientRect();
            const card = x.closest('article')?.getBoundingClientRect() ?? { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
            return x.scrollWidth > x.clientWidth + 1 || r.left < card.left || r.right > card.right || r.top < card.top || r.bottom > card.bottom;
          });
          return { w: el.scrollWidth, h: el.scrollHeight, bodyH: document.body.scrollHeight, iw: innerWidth, ih: innerHeight, cut: cut.map((x) => x.textContent) };
        });
        check(fit.w === fit.iw && fit.h === fit.ih && fit.bodyH <= fit.ih && fit.cut.length === 0, `${n} jobs at ${width}x${height}: ${fit.w}x${fit.h}, cut: ${fit.cut.join(', ') || 'nothing'}`);
        await pg.screenshot({ path: `${shots}tv-${n}-jobs-${width}.png` });
      }
      await longWindows(pg, real, (b) => pg.route(api, (r) => r.fulfill({ json: { state: 'on', board: b } })), refresh, check, `${shots}tv-windows-`);
      await wholeWords(pg, real, (b) => pg.route(api, (r) => r.fulfill({ json: { state: 'on', board: b } })), refresh, check, `${shots}tv-words-`);
      await streetTitles(pg, real, (b) => pg.route(api, (r) => r.fulfill({ json: { state: 'on', board: b } })), refresh, check, `${shots}tv-streets-`);
      await pg.unroute(api);
      await pg.route(api, (r) => r.fulfill({ json: { state: 'on', board: { ...real, cards } } }));
      await refresh(pg);
      if (width === 1366) {
        const first = await pg.getByTestId('garage-pages').innerText();
        await pg.waitForFunction((t) => document.querySelector('[data-testid=garage-pages]').innerText !== t, first, { timeout: 15000 });
        check(true, 'twelve jobs take turns, six at a time');
      }
      await c.close();
    }
  }

  step('garage screen: a minute of the ticker with a refresh in the middle: it only ever moves left, with no overlap, no gap and few items');
  {
    const { c, pg } = await open(null, TV);
    await pg.goto(link);
    await pg.getByTestId('garage-line').locator('> div').first().waitFor({ timeout: 15000 });
    const seen = await pg.evaluate(
      () =>
        new Promise((done) => {
          const line = document.querySelector('[data-testid=garage-line]');
          const last = new WeakMap();
          const out = { samples: 0, most: 0, back: 0, overlap: 0, gap: 0, speeds: [] };
          const t0 = performance.now();
          let asked = false;
          const look = () => {
            const at = performance.now();
            const items = [...line.children].map((el) => ({ el, r: el.getBoundingClientRect() })).sort((a, b) => a.r.left - b.r.left);
            out.samples += 1;
            out.most = Math.max(out.most, items.length);
            items.forEach(({ el, r }, i) => {
              const was = last.get(el);
              if (was) {
                if (r.left > was.x + 0.5) out.back += 1;
                if (at - was.at > 50) out.speeds.push(((was.x - r.left) / (at - was.at)) * 1000);
              }
              last.set(el, { x: r.left, at });
              if (i && r.left < items[i - 1].r.right - 1) out.overlap += 1;
              if (i && r.left > items[i - 1].r.right + 2) out.gap += 1;
            });
            // Once the first item has crossed, the line is full to its right edge.
            if (at - t0 > 20_000 && (items.at(-1)?.r.right ?? 0) < line.getBoundingClientRect().right) out.gap += 1;
            if (!asked && at - t0 > 30_000) {
              asked = true;
              window.dispatchEvent(new Event('online'));
            }
            if (at - t0 < 60_000) setTimeout(look, 100);
            else done(out);
          };
          look();
        }),
    );
    seen.speeds.sort((x, y) => x - y);
    const middle = seen.speeds[Math.floor(seen.speeds.length / 2)];
    check(seen.samples > 200 && seen.back === 0 && seen.overlap === 0 && seen.gap === 0, `${seen.samples} looks: moved back ${seen.back}, overlaps ${seen.overlap}, gaps ${seen.gap}`);
    check(seen.most <= 12, `never more than ${seen.most} items on the line`);
    check(Math.abs(middle - 120) < 8, `a steady ${Math.round(middle)} pixels a second`);
    await c.close();
    const calm = await browser.newContext({ ...TV, reducedMotion: 'reduce' });
    const cpg = await calm.newPage();
    await cpg.goto(link);
    const item = cpg.getByTestId('garage-line').locator('> div');
    await item.first().waitFor();
    const text = await item.innerText();
    await cpg.waitForFunction((t) => document.querySelector('[data-testid=garage-line]').innerText !== t, text, { timeout: 12000 });
    check((await item.count()) === 1, 'a TV set to less motion shows one item at a time');
    await calm.close();
  }

  // ---------------------------------------------------------------------------------------------
  step('garage screen: turned off, on again, and a new link that stops the old one');
  {
    const off = 'This screen is off.';
    await opg.reload();
    await opg.getByRole('button', { name: 'Turn off the screen' }).click();
    await opg.getByRole('button', { name: 'Turn on the screen' }).waitFor();
    await refresh(page);
    await page.getByText(off).waitFor();
    const says = (await page.locator('main').innerText()).replace(/\s+/g, ' ').trim();
    check(says === `${off} Ask the owner for the new link.`, `the TV says "${says}" and nothing about jobs`);
    await page.screenshot({ path: shots + 'tv-off.png' });
    const visit = await open(null, TV);
    for (const [which, url] of [['turned-off', link], ['wrong', `${BASE}/garage/${'x'.repeat(43)}`], ['malformed', `${BASE}/garage/abc`]]) {
      const r = await visit.pg.goto(url);
      await visit.pg.getByText(off).waitFor();
      check(r.status() === 404 && (await visit.pg.locator('main').innerText()).replace(/\s+/g, ' ').trim() === says, `a ${which} link gives that same page`);
    }
    await visit.c.close();
    await opg.getByRole('button', { name: 'Turn on the screen' }).click();
    await opg.getByRole('button', { name: 'Turn off the screen' }).waitFor();
    await page.clock.fastForward(301_000);
    await page.getByTestId('garage-card').first().waitFor({ timeout: 15000 });
    check(true, 'turned on again, the TV comes back by itself, on the same link');
    await opg.getByRole('button', { name: 'Make a new link' }).click();
    await opg.getByText('The old link stops at once').waitFor();
    check((await fetch(api)).status === 200, 'nothing changes before the owner says yes');
    await opg.getByRole('button', { name: 'Yes, make a new link' }).click();
    const second = (await opg.getByTestId('garage-link').innerText()).trim();
    check(second !== link && (await fetch(api)).status === 404 && (await fetch(second)).status === 200, 'the new link works and the old one stopped');
    await opg.screenshot({ path: shots + 'owner-3-new-link.png', fullPage: true });
  }

  check((await asked()) === askedBefore, 'ServiceMinder was not asked for anything while the screen ran');
  await tv.c.close();
  await owner.c.close();
  check(errors.length === 0, `no console errors on these screens: ${errors.join(' ; ') || 'none'}`);
}

// Run on its own against a running stack (scripts/e2e.sh's, with E2E_KEEP=1, or a copy of it).
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const pw = createRequire(import.meta.url)('playwright');
  const BASE = process.env.APP_URL ?? 'http://localhost:3000';
  const SHOTS = (process.env.E2E_SHOTS ?? new URL('./shots', import.meta.url).pathname).replace(/\/?$/, '/');
  const browser = await pw.chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const check = (ok, what) => {
    if (!ok) throw new Error('E2E check failed: ' + what);
    console.log('  ok:', what);
  };
  try {
    await garageScreenSteps({ browser, BASE, SHOTS, check, step: (s) => console.log('•', s) });
  } finally {
    await browser.close();
  }
}
