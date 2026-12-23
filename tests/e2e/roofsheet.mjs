// End-to-end steps for the Crew app button for every role and the Roof card on the field tech sheet.
// Called at the end of tests/e2e/run.mjs (scripts/e2e.sh), and runnable on its own against the same
// stack (node tests/e2e/roofsheet.mjs). It seeds its own people and jobs (made-up names and streets),
// so it does not depend on the steps before it. The satellite lookups go to the Roof Takeoff stand-in
// (tests/e2e/mock-supabase.mjs), which counts every lookup it is paid for.
// Screenshots go to ROOFSHEET_SHOTS (else the run's own folder).
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sign } from './jwt.mjs';

const OWNER = { id: '11111111-1111-4111-8111-111111111111', email: 'owner@koala.test' };
const EST = { id: '22222222-2222-4222-8222-222222222222', email: 'est@koala.test' };
const CREW = { id: '33333333-3333-4333-8333-333333333333', email: 'crew@koala.test' };
// People this step adds: an office person, a crew member on no crew, and a member of another crew.
const OFFICE = { id: '44444444-4444-4444-8444-4444444444a1', email: 'office.rs@koala.test', name: 'Otis Officeman', role: 'office' };
const LONER = { id: '44444444-4444-4444-8444-4444444444a2', email: 'nocrew.rs@koala.test', name: 'Nora Nocrew', role: 'crew' };
const CREWB = { id: '44444444-4444-4444-8444-4444444444a3', email: 'crewb.rs@koala.test', name: 'Bea Othercrew', role: 'crew' };

function sessionCookie(user) {
  const access = sign({ sub: user.id, role: 'authenticated', email: user.email, aud: 'authenticated' });
  const session = { access_token: access, refresh_token: 'r', token_type: 'bearer', expires_in: 2592000, expires_at: Math.floor(Date.now() / 1000) + 2592000, user: { id: user.id, email: user.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } };
  return { name: 'sb-localhost-auth-token', value: 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url'), domain: 'localhost', path: '/', httpOnly: false, sameSite: 'Lax' };
}

// The jobs: n, the customer's last name, the street, the ZIP, the crew (A: the e2e crew; B: another), the status.
const JOBS = [
  [1, 'Saved', '12 Elkton Rd', '19711', 'A', 'scheduled'],
  [2, 'Auto', '22 Auto Roof Ct', '19711', 'A', 'scheduled'],
  [3, 'Nowhere', '23 Nowhere Roof Ct', '19711', 'A', 'scheduled'],
  [4, 'Noaddress', '24 Half Address Ct', '', 'A', 'scheduled'],
  [5, 'Finished', '25 Finished Roof Ct', '19711', 'A', 'completed'],
  [6, 'Othercrew', '26 Other Roof Ct', '19711', 'B', 'scheduled'],
  [7, 'Twice', '27 Twice Roof Ct', '19711', 'A', 'scheduled'],
  [8, 'Later', '28 Later Roof Ct', '19711', 'A', 'scheduled'],
];
const addressOf = (n) => `${JOBS[n - 1][2]}, Newark, DE ${JOBS[n - 1][3]}`;

export async function roofSheetSteps({ browser, BASE, SHOTS, check, step }) {
  const DB = process.env.E2E_DB_URL;
  const STORE = process.env.E2E_STORAGE;
  const shots = (process.env.ROOFSHEET_SHOTS ?? SHOTS).replace(/\/?$/, '/');
  mkdirSync(shots, { recursive: true });
  const sql = (text) => {
    const file = join(STORE, 'roofsheet.sql');
    writeFileSync(file, text);
    return execSync(`psql "${DB}" -tA -q -v ON_ERROR_STOP=1 -f ${file}`).toString().trim();
  };
  /** Every lookup the Roof Takeoff stand-in was paid for. */
  const paid = (re = /./) => (existsSync(join(STORE, 'roof-calls.log')) ? readFileSync(join(STORE, 'roof-calls.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []).filter((c) => re.test(c.address ?? ''));
  const errors = [];
  let offline = false;
  let signedOut = false;
  const watch = (pg, who) => {
    // A 503 is only ever the one a step below answers on purpose.
    pg.on('console', (m) => m.type() === 'error' && !/status of 503/.test(m.text()) && !(signedOut && /status of 401/.test(m.text())) && !(offline && /ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(m.text())) && errors.push(`${who}: ${m.text()} (${m.location().url})`));
    pg.on('pageerror', (e) => errors.push(`${who} PAGEERROR ${e.message}`));
  };
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  const open = async (user, opts = phone, who = user.email) => {
    const c = await browser.newContext(opts);
    await c.addCookies([sessionCookie(user)]);
    const pg = await c.newPage();
    watch(pg, who);
    return { c, pg };
  };
  /** A picture of the whole card: on a tall screen, so the bars at the bottom do not cover it. */
  const cardShot = async (pg, card, name) => {
    const size = pg.viewportSize();
    await pg.setViewportSize({ width: size.width, height: 3000 });
    await card.screenshot({ path: shots + name });
    await pg.setViewportSize(size);
  };

  step('roof sheet: made-up people and jobs for the crew app (two crews, a finished job, a job with half an address)');
  writeFileSync(join(STORE, 'extra-users.json'), JSON.stringify([OFFICE, LONER, CREWB]));
  if (sql(`select count(*) from profiles where id = '${OFFICE.id}'`) === '0') {
    sql(`
      insert into auth.users (id, email) values ${[OFFICE, LONER, CREWB].map((u) => `('${u.id}', '${u.email}')`).join(', ')};
      insert into profiles (id, role, full_name, email) values ${[OFFICE, LONER, CREWB].map((u) => `('${u.id}', '${u.role}', '${u.name}', '${u.email}')`).join(', ')};
      insert into crews (id, name, size, blended_hourly_cost) values ('c7000000-0000-4000-8000-0000000000b1', 'Crew RS-B', 2, 35);
      insert into crew_members (crew_id, profile_id, is_lead) values ('c7000000-0000-4000-8000-0000000000b1', '${CREWB.id}', true);
      create temp table rs_jobs (n int, last text, street text, zip text, crew text, status text);
      insert into rs_jobs values ${JOBS.map(([n, last, street, zip, crew, status]) => `(${n}, '${last}', '${street}', '${zip}', '${crew}', '${status}')`).join(', ')};
      insert into customers (id, first_name, last_name) select ('c7100000-0000-4000-8000-00000000000' || n)::uuid, 'Rooftest', last from rs_jobs;
      insert into properties (id, customer_id, street, city, state, zip)
        select ('c7200000-0000-4000-8000-00000000000' || n)::uuid, ('c7100000-0000-4000-8000-00000000000' || n)::uuid, street, 'Newark', 'DE', zip from rs_jobs;
      insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash, client_doc)
        select ('e7000000-0000-4000-8000-00000000000' || n)::uuid, ('c7100000-0000-4000-8000-00000000000' || n)::uuid, ('c7200000-0000-4000-8000-00000000000' || n)::uuid,
               '${EST.id}', 'sent', (select id from coefficient_sets where status = 'active'), '{}', 'rs-e2e-' || n, '{}' from rs_jobs;
      insert into estimate_areas (id, estimate_id, name, job_type, sqft, access_level, sort_order)
        select ('a7000000-0000-4000-8000-00000000000' || n)::uuid, ('e7000000-0000-4000-8000-00000000000' || n)::uuid, 'Attic', 'attic', 1000, 'easy', 1 from rs_jobs;
      insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_by)
        select ('f7000000-0000-4000-8000-00000000000' || n)::uuid, ('e7000000-0000-4000-8000-00000000000' || n)::uuid, 1, 'sent', 'x/rs.pdf', 'rs-e2e-sha-' || n,
               jsonb_build_object('options', '[]'::jsonb, 'input', jsonb_build_object('areas', jsonb_build_array(jsonb_build_object(
                 'id', 'a7000000-0000-4000-8000-00000000000' || n, 'name', 'Attic', 'jobType', 'attic', 'sqft', 1000, 'accessLevel', 'easy')))),
               'rs-e2e-token-' || n, now() + interval '10 days', '${EST.id}' from rs_jobs;
      update quotes set status = 'signed', signed_tier = 'better', signed_price = 4200, signed_at = now() where id::text like 'f7000000-0000-4000-8000-00000000000_';
      -- Where installs are scheduled in ServiceMinder (the steps before turned that on), signing makes no
      -- job: these jobs are made here, as signing makes them otherwise.
      insert into jobs (quote_id, estimate_id, status, revenue)
        select q.id, q.estimate_id, 'scheduled', q.signed_price from quotes q
         where q.id::text like 'f7000000-0000-4000-8000-00000000000_' and not exists (select 1 from jobs j where j.quote_id = q.id);
      update jobs j set crew_id = case when r.crew = 'A' then (select id from crews where name = 'Crew A') else 'c7000000-0000-4000-8000-0000000000b1'::uuid end,
                        scheduled_start = (now() at time zone 'America/New_York')::date
        from rs_jobs r where j.quote_id = ('f7000000-0000-4000-8000-00000000000' || r.n)::uuid;
      update jobs j set status = 'completed', started_at = now() - interval '5 hours', completed_at = now() - interval '1 hour'
        from rs_jobs r where j.quote_id = ('f7000000-0000-4000-8000-00000000000' || r.n)::uuid and r.status = 'completed';
    `);
  }
  const job = Object.fromEntries(
    sql(`select right(quote_id::text, 1) || ' ' || id from jobs where quote_id::text like 'f7000000-0000-4000-8000-00000000000_'`).split('\n').map((l) => l.split(' ')),
  );
  check(Object.keys(job).length === JOBS.length, `the ${JOBS.length} jobs are there`);

  // ---------------------------------------------------------------------------------------------
  // First, so that every later open of that job's sheet finds this lookup, on any stack.
  step('roof sheet: the estimator looks a house up with the Roof lookup tool (the saved lookup one job will show)');
  const est = await open(EST, phone, 'estimator');
  const before = paid().length;
  {
    const r = await est.c.request.post(BASE + '/api/roof', { data: { address: addressOf(1) } });
    check(r.ok(), `the estimator's lookup of ${addressOf(1)} answers ${r.status()}`);
  }
  // The newest finished lookup of the house: looked up by its address, or matched to it by Google.
  const savedLookup = sql(`select id from roof_lookups where status = 'done' and (address_key = '12 elkton rd newark de 19711' or matched_key = '12 elkton rd newark de 19711') order by created_at desc limit 1`);
  check(/^[0-9a-f-]{36}$/.test(savedLookup), 'a finished lookup of that house is saved');
  const paidBeforeSheets = paid().length;
  check(paidBeforeSheets - before <= 1, 'at most one paid lookup for it');

  step('crew app button: the owner has "Crew app" beside Jobs in the side menu, and it opens the crew app');
  {
    const { c, pg } = await open(OWNER, { viewport: { width: 1280, height: 860 } }, 'owner desktop');
    await pg.goto(BASE + '/jobs');
    const side = pg.locator('[data-shell-sidebar]');
    await side.getByRole('link', { name: 'Crew app' }).waitFor();
    const names = (await side.getByRole('link').allInnerTexts()).map((t) => t.trim());
    check(names.indexOf('Crew app') === names.indexOf('Jobs') + 1, `Crew app sits right after Jobs in the side menu: ${names.join(' | ')}`);
    await pg.screenshot({ path: shots + '01-side-menu-owner-desktop.png' });
    await side.getByRole('link', { name: 'Crew app' }).click();
    await pg.getByRole('heading', { name: 'Crew app', level: 1 }).waitFor();
    check(new URL(pg.url()).pathname === '/crew' && (await pg.getByTestId('look-only').count()) === 0, 'it opens /crew, headed "Crew app", with nothing said about looking only');
    await pg.getByRole('button', { name: /Rooftest Othercrew/ }).first().waitFor({ timeout: 20000 });
    check((await pg.getByRole('button', { name: /Rooftest Saved/ }).count()) >= 1, "the owner sees every crew's jobs there, as before");
    await pg.getByRole('button', { name: /Rooftest Saved/ }).first().click();
    await pg.getByRole('button', { name: 'Start job' }).waitFor({ timeout: 15000 });
    check(true, 'and can still start a job from it, as before');
    await c.close();
  }

  step('crew app button: on a phone it is under More for the owner and the office, with one plain line; no tab is pushed out');
  for (const [user, who] of [[OWNER, 'owner'], [OFFICE, 'office']]) {
    const { c, pg } = await open(user, phone, `${who} phone`);
    await pg.goto(BASE + '/jobs');
    const bar = pg.locator('[data-shell-tabbar]');
    await bar.getByRole('button', { name: 'More' }).waitFor();
    const tabs = (await bar.locator('a, button').allInnerTexts()).map((t) => t.trim());
    check(tabs.join('|') === 'Estimates|Jobs|Schedule|More', `${who}: the four tabs are as they were: ${tabs.join('|')}`);
    await bar.getByRole('button', { name: 'More' }).click();
    const link = pg.getByRole('link', { name: /Crew app/ }).last();
    await link.waitFor();
    check((await link.innerText()).includes('Every crew’s jobs and tech sheets, as the crew sees them'), `${who}: "Crew app" under More says what it is`);
    if (who === 'owner') await pg.waitForTimeout(600); // the sheet has slid in
    if (who === 'owner') await pg.screenshot({ path: shots + '02-more-sheet-phone-390.png' });
    await link.click();
    await pg.getByRole('heading', { name: 'Crew app', level: 1 }).waitFor();
    check(new URL(pg.url()).pathname === '/crew', `${who}: it opens the crew app`);
    await c.close();
  }

  // ---------------------------------------------------------------------------------------------
  step('crew app button: an estimator opens it from More and looks only: every crew, no Start, no Complete, no actuals, no ticks; the server refuses them too');
  {
    const { pg, c } = est;
    await pg.goto(BASE + '/field');
    await pg.getByRole('heading', { name: 'Estimates' }).waitFor();
    await pg.locator('[data-shell-tabbar]').getByRole('button', { name: 'More' }).click();
    const link = pg.getByRole('link', { name: /Crew app/ }).last();
    check((await link.innerText()).includes('Look only.'), 'the estimator\'s "Crew app" under More says it is to look only');
    await link.click();
    await pg.getByRole('heading', { name: 'Crew app', level: 1 }).waitFor();
    check((await pg.getByTestId('look-only').innerText()) === 'You are looking at the crew app. Only the crew and the office start jobs and enter actuals.', 'the list says they are looking only');
    await pg.getByRole('button', { name: /Rooftest Othercrew/ }).first().waitFor({ timeout: 20000 });
    check((await pg.getByRole('button', { name: /Rooftest Saved/ }).count()) >= 1 && (await pg.getByRole('button', { name: /Rooftest Othercrew/ }).count()) >= 1, "an estimator sees every crew's jobs, as the office does");
    check((await pg.getByTestId('load-list').innerText()).includes('Ladders') && (await pg.getByRole('checkbox').count()) === 0, 'and reads the Load list, with no box to tick');
    await pg.getByRole('button', { name: /Rooftest Saved/ }).first().click();
    const roof = pg.getByTestId('sheet-roof');
    await roof.locator('[data-testid=roof-figures]').waitFor({ timeout: 30000 });
    await pg.getByTestId('work-order').waitFor();
    check((await pg.getByRole('button', { name: /^(Start|Start job|Complete|Complete job|Undo start)$/ }).count()) === 0, 'no Start, Complete or Undo start on the job');
    check((await pg.getByRole('checkbox').count()) === 0 && (await pg.getByTestId('load-truck').innerText()).includes('Ladders'), 'no box to tick, on the work order or the truck, which still says what to bring');
    check((await pg.getByTestId('look-only').count()) === 1, 'the job says they are looking only');
    check((await pg.locator('input:enabled, textarea:enabled').count()) === 0, 'nothing can be typed in the actuals');
    check((await pg.getByTestId('no-actuals').innerText()) === 'No actuals entered yet.' && (await pg.getByText('Only the crew and the office enter actuals.', { exact: true }).count()) === 1 && (await pg.getByText('Needed to complete the job').count()) === 0, 'with none entered they say so, with no empty form and nothing asked for');
    check((await pg.getByRole('link', { name: /Blower door/ }).count()) === 0, 'no blower door reading to save to the job');
    check((await roof.getByRole('link', { name: 'Open in Roof lookup' }).count()) === 1, 'the Roof card has "Open in Roof lookup" for an estimator');
    check(!/cost|margin|crew pay/i.test(await pg.locator('[data-testid=tech-sheet]').innerText()), 'and nothing about costs, margins or pay');
    await pg.screenshot({ path: shots + '09-estimator-read-only-crew-app.png', fullPage: true });
    const start = await c.request.post(`${BASE}/api/crew/jobs/${job[1]}/status`, { data: { status: 'in_progress' } });
    const actuals = await c.request.post(`${BASE}/api/crew/actuals`, { data: { mutationId: 'd7000000-0000-4000-8000-000000000001', jobId: job[1], rows: [] } });
    check(start.status() === 403 && actuals.status() === 403, `the server refuses an estimator's Start (${start.status()}) and actuals (${actuals.status()})`);
    check(sql(`select status from jobs where id = '${job[1]}'`) === 'scheduled', 'the job is as it was');
    const roofGet = await c.request.get(`${BASE}/api/crew/jobs/${job[6]}/roof`);
    check(roofGet.status() === 200, "an estimator reads the roof of any crew's job");
  }

  // ---------------------------------------------------------------------------------------------
  step('roof sheet: the crew opens a job whose house was looked up: the Roof card shows the saved lookup, and nothing is paid');
  const crew = await open(CREW, phone, 'crew');
  const cpg = crew.pg;
  await cpg.goto(BASE + '/crew');
  await cpg.getByRole('heading', { name: 'Jobs', level: 1 }).waitFor();
  await cpg.waitForFunction(() => navigator.serviceWorker?.controller || navigator.serviceWorker?.ready, null, { timeout: 15000 });
  await cpg.getByRole('button', { name: /Rooftest Saved/ }).first().waitFor({ timeout: 20000 });
  check((await cpg.getByRole('button', { name: /Rooftest Othercrew/ }).count()) === 0, "the crew still sees its own crew's jobs only");
  const openJob = async (n) => {
    await cpg.goto(`${BASE}/crew?j=${job[n]}`);
    await cpg.getByTestId('sheet-roof').waitFor({ timeout: 20000 });
    return cpg.getByTestId('sheet-roof');
  };
  {
    const roof = await openJob(1);
    await roof.locator('[data-testid=roof-figures]').waitFor({ timeout: 30000 });
    const text = (await roof.innerText()).replace(/\s+/g, ' ');
    check(text.includes('These are satellite estimates. Check sizes on site.'), 'the card says these are satellite estimates');
    check(/Attic floor 1,450 sq ft/.test(text) && /Roof surface [\d,]+ sq ft/.test(text) && /Pitch 6\/12/.test(text) && /Roof faces 5/.test(text), `the figures a crew uses: ${text.slice(0, 220)}`);
    check(text.includes('Google matched this address: 12 Elkton Rd, Newark, DE 19711, USA') && text.includes('Photo from Jun 2023.'), "the address Google matched and the photo's month");
    check(/Confidence: Check/i.test(text) && text.includes('Sizes may be about 10% off either way.'), "the lookup's own confidence, in its words");
    check(text.includes('Not checked on site: confirm this is the right house.'), 'and that nobody checked the house yet');
    check(!/\$|price|cost/i.test(text), 'no price in it');
    check((await roof.getByRole('link').count()) === 0, 'a crew gets no link to the Roof lookup tool');
    const pic = await roof.getByTestId('roof-picture').evaluate((img) => ({ w: img.naturalWidth, chars: img.src.length, jpeg: img.src.startsWith('data:image/jpeg;base64,') }));
    check(pic.jpeg && pic.w >= 360 && pic.chars <= 150000, `the small picture of the house with the outline, kept within the bound (${pic.w} px, ${Math.round(pic.chars / 1024)} KB of text)`);
    const order = await cpg.evaluate(() => ['sheet-job', 'sheet-roof', 'load-truck'].map((id) => document.querySelector(`[data-testid=${id}]`).getBoundingClientRect().top));
    check(order[0] < order[1] && order[1] < order[2], 'it sits under the Job card, above the truck');
    check((await cpg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)) === true, 'nothing runs off the side at 390 px');
    check(paid().length === paidBeforeSheets, 'opening it paid for nothing: the saved lookup of the same house is shown');
    check(sql(`select source || ' ' || lookup_id from job_roof_lookups where job_id = '${job[1]}'`) === `same_house ${savedLookup}`, 'the server saved which lookup the job shows');
    await roof.scrollIntoViewIfNeeded();
    await cardShot(cpg, roof, '03-roof-card-390-light.png');
    await cpg.emulateMedia({ colorScheme: 'dark' });
    await cardShot(cpg, roof, '04-roof-card-390-dark.png');
    await cpg.emulateMedia({ colorScheme: 'light' });
    const direct = await crew.c.request.get(`${BASE}/api/roof?id=${savedLookup}`);
    check(direct.status() === 403, `a crew cannot open the lookup with the tool's own API (${direct.status()})`);
  }
  {
    const wide = await open(CREW, { viewport: { width: 1280, height: 900 } }, 'crew desktop');
    await wide.pg.goto(`${BASE}/crew?j=${job[1]}`);
    await wide.pg.getByTestId('sheet-roof').locator('[data-testid=roof-figures]').waitFor({ timeout: 30000 });
    await wide.pg.getByTestId('roof-picture').waitFor();
    await wide.pg.screenshot({ path: shots + '05-tech-sheet-roof-card-desktop.png', fullPage: true });
    await wide.c.close();
  }

  step('roof sheet: a job with no lookup yet is looked up once, by itself, at the job\'s own address; every phone then shows the same one');
  {
    const was = paid().length;
    const wasHere = paid(/22 Auto Roof Ct/).length;
    let release;
    const gate = new Promise((r) => (release = r));
    await cpg.route('**/api/crew/jobs/*/roof', async (route) => {
      if (route.request().method() === 'POST') await gate;
      await route.continue();
    });
    const roof = await openJob(2);
    await cpg.locator('[data-testid=sheet-roof][data-roof-state=looking]').waitFor({ timeout: 15000 });
    check((await roof.getByRole('status').innerText()).includes('Looking up the roof from the satellite photo. This can take a minute.'), 'while it runs the card says it is looking the roof up');
    await roof.scrollIntoViewIfNeeded();
    await cardShot(cpg, roof, '06-roof-card-looking-up.png');
    release();
    await cpg.locator('[data-testid=sheet-roof][data-roof-state=done]').waitFor({ timeout: 40000 });
    await cpg.unroute('**/api/crew/jobs/*/roof');
    const calls = paid(/22 Auto Roof Ct/);
    check(paid().length === was + 1 && calls.length === wasHere + 1 && calls.at(-1).address === addressOf(2), `one paid lookup, of the job's own address: ${JSON.stringify(calls.at(-1))}`);
    check(/Attic floor 1,450 sq ft/.test((await roof.innerText()).replace(/\s+/g, ' ')), 'then the card shows the roof');
    check(sql(`select state || ' ' || source || ' ' || (auto_at is not null) from job_roof_lookups where job_id = '${job[2]}'`) === 'done automatic true', 'the server saved it as the job\'s automatic lookup');
    check(sql(`select created_by from roof_lookups where id = (select lookup_id from job_roof_lookups where job_id = '${job[2]}')`) === CREW.id, 'logged under the person who opened the sheet (it counts toward their hourly limit)');
    // Another phone (the owner's), and the same phone again: the same saved lookup, nothing paid.
    const o = await open(OWNER, phone, 'owner phone');
    await o.pg.goto(`${BASE}/crew?j=${job[2]}`);
    await o.pg.locator('[data-testid=sheet-roof][data-roof-state=done]').waitFor({ timeout: 40000 });
    await openJob(2);
    await cpg.locator('[data-testid=sheet-roof][data-roof-state=done]').waitFor({ timeout: 20000 });
    check(paid().length === was + 1, 'every phone shows the same saved lookup: nothing more is paid');
    await o.c.close();
  }

  step('roof sheet: two phones opening a sheet at the same moment: one paid lookup');
  {
    const was = paid().length;
    const [a, b] = await Promise.all([
      crew.c.request.post(`${BASE}/api/crew/jobs/${job[7]}/roof`, { data: {} }),
      est.c.request.post(`${BASE}/api/crew/jobs/${job[7]}/roof`, { data: {} }),
    ]);
    const states = [(await a.json()).state, (await b.json()).state].sort();
    check(a.status() === 200 && b.status() === 200 && paid().length === was + 1, `both answered, one lookup was paid for (${states.join(', ')})`);
    check(states.includes('done') && ['done', 'looking'].includes(states.find((s) => s !== 'done') ?? 'done'), 'one got the roof; the other was told it is being looked up, or got the same roof');
    const again = await (await est.c.request.post(`${BASE}/api/crew/jobs/${job[7]}/roof`, { data: { retry: true } })).json();
    check(again.state === 'done' && paid().length === was + 1, 'asking again, even with Try again, pays nothing more');
    check(sql(`select count(*) from roof_lookups where address_key = '27 twice roof ct newark de 19711'`) === '1', 'and nothing is counted against the phone that waited');
  }

  step('roof sheet: Google cannot find the house: the card says why, remembers it, and Try again works twice a day');
  {
    const was = paid(/Nowhere/).length;
    const roof = await openJob(3);
    await cpg.locator('[data-testid=sheet-roof][data-roof-state=failed]').waitFor({ timeout: 30000 });
    check((await roof.innerText()).includes('Google could not find this house from the address. Ask the office to check the address.'), 'the card says in plain words that Google could not find the house');
    check((await roof.getByRole('button', { name: 'Try again' }).count()) === 1, 'with a Try again button');
    await roof.scrollIntoViewIfNeeded();
    await cardShot(cpg, roof, '07-roof-card-could-not-find-house.png');
    check(paid(/Nowhere/).length === was + 1, 'one paid try');
    await openJob(3);
    await cpg.locator('[data-testid=sheet-roof][data-roof-state=failed]').waitFor({ timeout: 20000 });
    await cpg.waitForTimeout(1500);
    check(paid(/Nowhere/).length === was + 1, 'opening the sheet again pays nothing: the failure is remembered');
    await cpg.getByTestId('sheet-roof').getByRole('button', { name: 'Try again' }).click();
    for (let i = 0; i < 40 && paid(/Nowhere/).length < was + 2; i++) await cpg.waitForTimeout(250);
    await cpg.locator('[data-testid=sheet-roof][data-roof-state=failed]').getByRole('button', { name: 'Try again' }).waitFor({ timeout: 20000 });
    await cpg.getByTestId('sheet-roof').getByRole('button', { name: 'Try again' }).click();
    await cpg.getByTestId('sheet-roof').getByText('You can try again tomorrow.').waitFor({ timeout: 30000 });
    check(paid(/Nowhere/).length === was + 3 && (await cpg.getByTestId('sheet-roof').getByRole('button', { name: 'Try again' }).count()) === 0, 'Try again twice, then no more today: three paid tries in all');
    const more = await (await crew.c.request.post(`${BASE}/api/crew/jobs/${job[3]}/roof`, { data: { retry: true } })).json();
    check(more.state === 'failed' && more.failure.canRetry === false && paid(/Nowhere/).length === was + 3, 'the server refuses a third Try again, whoever asks');
  }

  step('roof sheet: no full address, a finished job, another crew\'s job, a free-form lookup: nothing is looked up');
  {
    const was = paid().length;
    let roof = await openJob(4);
    await cpg.locator('[data-testid=sheet-roof][data-roof-state=no_address]').waitFor({ timeout: 20000 });
    check((await roof.innerText()).includes('The address is missing, so the roof cannot be looked up.'), 'a job with half an address: the card says the address is missing');
    roof = await openJob(5);
    await roof.getByText('No roof lookup was saved for this job.').waitFor({ timeout: 20000 });
    check(true, 'a finished job with no saved lookup says so in a plain line');
    const other = await crew.c.request.post(`${BASE}/api/crew/jobs/${job[6]}/roof`, { data: {} });
    const otherGet = await crew.c.request.get(`${BASE}/api/crew/jobs/${job[6]}/roof`);
    check(other.status() === 404 && otherGet.status() === 404, `a crew cannot read or look up the roof of another crew's job (${other.status()}, ${otherGet.status()})`);
    const typed = await crew.c.request.post(`${BASE}/api/crew/jobs/${job[8]}/roof`, { data: { address: '1 Free Lookup Way, Newark, DE 19711' } });
    const free = await crew.c.request.post(`${BASE}/api/roof`, { data: { address: '1 Free Lookup Way, Newark, DE 19711' } });
    check(typed.status() === 400 && free.status() === 403, `a crew cannot name an address to look up (${typed.status()}), nor use the tool's own lookup (${free.status()})`);
    check(paid().length === was, 'none of this paid for a lookup');
    check(sql(`select count(*) from job_roof_lookups where job_id in ('${job[4]}', '${job[5]}', '${job[6]}', '${job[8]}')`) === '0', 'and nothing was claimed for those jobs');
  }

  step('roof sheet: with no signal the card still shows the roof from the phone\'s copy; a job never opened says it will be looked up with signal');
  {
    await cpg.goto(BASE + '/crew');
    await cpg.getByRole('heading', { name: 'Jobs', level: 1 }).waitFor();
    await cpg.waitForTimeout(1500);
    const was = paid().length;
    const wasLater = paid(/28 Later Roof Ct/).length;
    offline = true;
    await crew.c.setOffline(true);
    let roof = await openJob(1);
    await roof.locator('[data-testid=roof-figures]').waitFor({ timeout: 20000 });
    const pic = await roof.getByTestId('roof-picture').evaluate((img) => img.complete && img.naturalWidth > 0);
    check(pic && /Attic floor 1,450 sq ft/.test((await roof.innerText()).replace(/\s+/g, ' ')), 'no signal: the figures and the picture come from the phone');
    roof = await openJob(3);
    await cpg.locator('[data-testid=sheet-roof][data-roof-state=failed]').waitFor({ timeout: 20000 });
    check((await roof.innerText()).includes('Google could not find this house from the address.') && (await roof.getByRole('button').count()) === 0, 'a remembered failure says why, with no button to tap without signal');
    roof = await openJob(8);
    await roof.getByText('No roof on this phone yet. It is looked up the next time this job is opened with signal.').waitFor({ timeout: 20000 });
    check(paid().length === was, 'nothing is asked of anyone with no signal');
    await crew.c.setOffline(false);
    await cpg.evaluate(() => window.dispatchEvent(new Event('online')));
    await cpg.locator('[data-testid=sheet-roof][data-roof-state=done]').waitFor({ timeout: 60000 });
    offline = false;
    check(paid(/28 Later Roof Ct/).length === wasLater + 1, 'back with signal, the job is looked up, once');
  }

  step('roof sheet: the owner opens the lookup in the Roof lookup tool from the card, with no new lookup');
  {
    const { c, pg } = await open(OWNER, phone, 'owner tool');
    const was = paid().length;
    await pg.goto(`${BASE}/crew?j=${job[1]}`);
    const link = pg.getByTestId('sheet-roof').getByRole('link', { name: 'Open in Roof lookup' });
    await link.waitFor({ timeout: 40000 });
    // The newest finished lookup of the house (the stand-in answers every address with the same made-up house).
    const shown = sql(`select lookup_id from job_roof_lookups where job_id = '${job[1]}'`);
    check((await link.getAttribute('href')).startsWith(`/field/roof?lookup=${shown}`), 'the link names the lookup the job shows');
    await link.click();
    await pg.locator('[data-dock]').waitFor({ timeout: 30000 });
    check(new URL(pg.url()).pathname === '/field/roof' && (await pg.getByTestId('roof-address').innerText()) === addressOf(1), "the Roof lookup tool opens on that lookup, for the job's own address");
    check(paid().length === was, 'without a new lookup');
    // Looked up again there: the job's card follows the newer lookup.
    const again = await c.request.post(BASE + '/api/roof', { data: { address: '12 Elkton Rd, Newark, DE 19711, USA', fresh: true } });
    const newer = (await again.json()).lookupId;
    const now = await (await crew.c.request.post(`${BASE}/api/crew/jobs/${job[1]}/roof`, { data: {} })).json();
    check(again.ok() && newer !== shown && now.card?.lookupId === newer, "looked up again with the tool, the job's card follows the newer lookup");
    // Google matched another house than the job's (22 Auto Roof Ct): the tool says so, and New lookup looks the job's own address up.
    await pg.goto(`${BASE}/crew?j=${job[2]}`);
    const wrong = pg.getByTestId('sheet-roof').getByRole('link', { name: 'Open in Roof lookup' });
    await wrong.waitFor({ timeout: 40000 });
    const wrongId = sql(`select lookup_id from job_roof_lookups where job_id = '${job[2]}'`);
    await wrong.click();
    await pg.locator('[data-dock]').waitFor({ timeout: 30000 });
    check((await pg.getByTestId('roof-address').innerText()) === addressOf(2) && (await pg.getByText('Google found 12 Elkton Rd, not 22 Auto Roof Ct.').count()) >= 1, "opened for the job's own address, the tool warns that Google found another house");
    const paidHere = paid(/22 Auto Roof Ct/).length;
    await pg.getByRole('button', { name: 'More actions' }).click();
    await pg.getByRole('menuitem', { name: 'New lookup' }).click();
    for (let i = 0; i < 80 && sql(`select count(*) from roof_lookups where status = 'done' and address_key = '22 auto roof ct newark de 19711'`) < '2'; i++) await pg.waitForTimeout(250);
    check(paid(/22 Auto Roof Ct/).length === paidHere + 1, "New lookup looks the job's own address up, not the one Google found");
    const followed = await (await crew.c.request.post(`${BASE}/api/crew/jobs/${job[2]}/roof`, { data: {} })).json();
    check(followed.card?.lookupId && followed.card.lookupId !== wrongId, "and the job's card follows it");
    await c.close();
  }

  step('roof sheet: the job\'s address is corrected: the old house\'s roof goes, from the phone too, and the new address is looked up once');
  {
    const at = (street) => sql(`update properties set street = '${street}' where id = 'c7200000-0000-4000-8000-000000000008'`);
    const was = paid().length;
    const old = await (await crew.c.request.get(`${BASE}/api/crew/jobs/${job[8]}/roof`)).json();
    check(old.state === 'done', 'the job shows the roof of its first address');
    at('38 Corrected Roof Ct');
    const read = await (await crew.c.request.get(`${BASE}/api/crew/jobs/${job[8]}/roof?have=${encodeURIComponent(old.stamp)}`)).json();
    check(read.state === 'failed' && read.failure.code === 'address_changed' && read.failure.canRetry && !read.card, `reading it again no longer gives the old house (${JSON.stringify(read)})`);
    let roof = await openJob(8);
    await roof.getByText('The address of this job changed after its roof was looked up.').waitFor({ timeout: 30000 });
    check(paid().length === was, 'its one automatic lookup is used, so nothing is paid by opening it');
    await cardShot(cpg, roof, '08-roof-card-address-changed.png');
    await roof.getByRole('button', { name: 'Try again' }).click();
    await cpg.locator('[data-testid=sheet-roof][data-roof-state=done]').waitFor({ timeout: 40000 });
    check(paid().length === was + 1 && paid(/38 Corrected Roof Ct/).length >= 1, 'Try again looks the corrected address up, once');
    // The same house, its street written another way: still the same lookup.
    at('38 Corrected Roof Court');
    const same = await (await crew.c.request.post(`${BASE}/api/crew/jobs/${job[8]}/roof`, { data: {} })).json();
    check(same.state === 'done' && paid().length === was + 1, 'the same address written another way keeps its lookup');
    // A free link (never an automatic lookup) dropped for a corrected address: the one automatic lookup runs.
    check(sql(`select auto_at is null from job_roof_lookups where job_id = '${job[1]}'`) === 't', "job 1 still has its automatic lookup (it showed the estimator's)");
    sql(`update properties set street = '39 Corrected Roof Ct' where id = 'c7200000-0000-4000-8000-000000000001'`);
    const two = await Promise.all([crew.c, est.c].map((c) => c.request.post(`${BASE}/api/crew/jobs/${job[1]}/roof`, { data: {} }).then((r) => r.json())));
    check(two.some((r) => r.state === 'done') && paid(/39 Corrected Roof Ct/).length === 1, `one automatic lookup of the corrected address, with two phones asking at once (${two.map((r) => r.state).join(', ')})`);
  }

  step('roof sheet: two jobs at one house, one with a ZIP+4, opened together: one paid lookup');
  {
    sql(`update properties set street = '40 Zip Roof Ct', zip = case when id::text like '%4' then '19711-1234' else '19711' end where id in ('c7200000-0000-4000-8000-000000000004', 'c7200000-0000-4000-8000-000000000006')`);
    const o = await open(OWNER, phone, 'owner zip');
    const states = await Promise.all([4, 6].map((n) => o.c.request.post(`${BASE}/api/crew/jobs/${job[n]}/roof`, { data: {} }).then((r) => r.json())));
    check(paid(/40 Zip Roof Ct/).length === 1, `one paid lookup (${states.map((r) => r.state).join(', ')})`);
    const after = await Promise.all([4, 6].map((n) => o.c.request.post(`${BASE}/api/crew/jobs/${job[n]}/roof`, { data: {} }).then((r) => r.json())));
    check(after.every((r) => r.state === 'done') && paid(/40 Zip Roof Ct/).length === 1, 'then both show it');
    // The sheet when the server does not answer, and the tool's link when it does not: each says so.
    await o.pg.route('**/api/crew/jobs/*/roof*', (r) => r.fulfill({ status: 503, json: { error: 'down' } }));
    await o.pg.goto(`${BASE}/crew?j=${job[7]}`);
    await o.pg.getByTestId('sheet-roof').getByText('The roof could not be loaded. Open this job again to try once more.').waitFor({ timeout: 30000 });
    await o.pg.route('**/api/roof?id=*', (r) => r.fulfill({ status: 503, json: { error: 'The server is busy. Try again.', code: 'failed' } }));
    await o.pg.goto(`${BASE}/field/roof?lookup=${savedLookup}&address=12+Elkton+Rd`);
    check((await o.pg.getByTestId('roof-link-note').innerText({ timeout: 30000 })) === 'The server is busy. Try again.', "a link that does not open says the server's reason, not that someone else made it");
    await o.c.close();
  }

  step('roof sheet: Apt B never shows the roof looked up and checked for Apt A of the same building');
  {
    sql(`update properties set street = '12 Elkton Rd Apt B' where id = 'c7200000-0000-4000-8000-000000000007'`);
    const ask = async () => (await crew.c.request.post(`${BASE}/api/crew/jobs/${job[7]}/roof`, { data: { retry: true } })).json();
    const own = await ask();
    // The building is already looked up without a unit: used, not paid for again, but never as this unit's checked house.
    check(own.state === 'done' && paid(/Apt B/).length === 0, `Apt B shows the building's own lookup, not paid for again (${own.state})`);
    check(own.card.house.checked === false && /right unit/.test(JSON.stringify(own.card)), 'not as checked: the card asks to check the unit on site');
    const a = await (await est.c.request.post(`${BASE}/api/roof`, { data: { address: '12 Elkton Rd Apt A, Newark, DE 19711', fresh: true } })).json();
    sql(`update roof_lookups set confirmed_at = now(), confirmed_by = '${EST.id}' where id = '${a.lookupId}'`);
    const after = await ask();
    check(after.card?.lookupId === own.card.lookupId && after.card.house.checked === false, "Apt A looked up and checked later: Apt B's card keeps its own roof, not checked");
  }

  step('roof sheet: what the card and the list say when the phone cannot know, or an ask got no answer');
  {
    // A Try again that never got through.
    sql(`update job_roof_lookups set retries = 0 where job_id = '${job[3]}'`);
    let roof = await openJob(3);
    const again = roof.getByRole('button', { name: 'Try again' });
    await again.waitFor({ timeout: 30000 });
    await cpg.waitForTimeout(1500);
    await cpg.route('**/api/crew/jobs/*/roof*', (r) => r.fulfill({ status: 503, json: { error: 'down' } }));
    await again.click();
    await roof.getByText('That try did not go through. Try again in a moment.').waitFor({ timeout: 20000 });
    check((await again.count()) === 1, 'a Try again with no answer says so, and can be tapped again');
    await cardShot(cpg, roof, '10-roof-card-try-did-not-go-through.png');
    await cpg.unroute('**/api/crew/jobs/*/roof*');
    // Tapped while the sheet's own opening check is still out (weak signal): looking at once, then sent.
    const sent = [];
    let answer;
    const held = new Promise((r) => (answer = r));
    await cpg.route('**/api/crew/jobs/*/roof*', async (r) => {
      if (r.request().method() !== 'POST') return r.continue();
      sent.push(r.request().postDataJSON());
      if (sent.length === 1) await held;
      return r.continue();
    });
    const paidBefore = paid(/Nowhere/).length;
    roof = await openJob(3);
    await again.click({ timeout: 20000 });
    await cpg.locator('[data-testid=sheet-roof][data-roof-state=looking]').waitFor({ timeout: 5000 });
    answer();
    for (let i = 0; i < 80 && paid(/Nowhere/).length === paidBefore; i++) await cpg.waitForTimeout(250);
    await cpg.locator('[data-testid=sheet-roof][data-roof-state=failed]').waitFor({ timeout: 20000 });
    check(sent.length === 2 && !sent[0].retry && sent[1].retry === true && paid(/Nowhere/).length === paidBefore + 1, `Try again tapped during the opening check is not lost: one more try (${JSON.stringify(sent)})`);
    await cpg.unroute('**/api/crew/jobs/*/roof*');
    // An estimator with no signal, on the list and on a finished job whose roof the phone never kept.
    const e = await open(EST, phone, 'estimator offline');
    await e.pg.goto(BASE + '/crew');
    await e.pg.getByRole('button', { name: /Rooftest Saved/ }).first().waitFor({ timeout: 20000 });
    await e.pg.waitForFunction(() => navigator.serviceWorker?.controller || navigator.serviceWorker?.ready, null, { timeout: 15000 });
    await e.pg.waitForTimeout(1500);
    offline = true;
    await e.c.setOffline(true);
    await e.pg.getByText('Showing the jobs saved on this phone.').waitFor({ timeout: 20000 });
    check((await e.pg.getByText('Saving on this phone.').count()) === 0, 'an estimator with no signal is shown the saved jobs, and nothing is said to be saving');
    await e.pg.screenshot({ path: shots + '11-estimator-no-signal.png' });
    await e.pg.getByRole('button', { name: /Rooftest Finished/ }).first().click();
    roof = e.pg.getByTestId('sheet-roof');
    await roof.getByText('No roof on this phone. If one was saved for this job, it shows the next time you open it with signal.').waitFor({ timeout: 20000 });
    check(true, 'a finished job with nothing kept, opened with no signal, does not say none was saved');
    offline = false;
    await e.c.setOffline(false);
    // The estimator's session runs out: nothing about actuals they never enter.
    signedOut = true;
    await e.pg.route('**/api/crew/jobs', (r) => r.fulfill({ status: 401, json: { error: 'Signed out' } }));
    await e.pg.goto(BASE + '/crew');
    await e.pg.getByText('Your session expired. These are the jobs saved on this phone.').waitFor({ timeout: 20000 });
    const alert = (await e.pg.getByRole('link', { name: 'Sign in again' }).locator('..').innerText()).replace(/\s+/g, ' ').trim();
    check(alert === 'Your session expired. These are the jobs saved on this phone. Sign in again to see the latest.', `an estimator signed out: ${alert}`);
    await e.pg.screenshot({ path: shots + '12-estimator-session-expired.png' });
    await e.c.close();
    signedOut = false;
  }

  step('crew app: a crew member on no crew is told so');
  {
    const { c, pg } = await open(LONER, phone, 'crew on no crew');
    await pg.goto(BASE + '/crew');
    await pg.getByText('You are not on a crew yet').waitFor({ timeout: 20000 });
    check((await pg.getByText('Ask the office to add you to a crew. Your crew’s jobs then show here.').count()) === 1, 'with what to do about it');
    await c.close();
  }

  await est.c.close();
  await crew.c.close();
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
    await roofSheetSteps({ browser, BASE, SHOTS, check, step: (s) => console.log('•', s) });
  } finally {
    await browser.close();
  }
}
