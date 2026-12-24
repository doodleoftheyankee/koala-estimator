// End-to-end (local only): estimator builds an estimate on a phone (measured with Measure, the roof
// pitch read from a gable photo, a line changed from the model and the deviation explained), sends
// it, customer signs; then the offline flow; owner and
// estimator access; then Phase 2: the office schedules the job, the crew starts it, enters actuals
// and completes it on a phone, the office verifies, the nightly learning run, the learning dashboard.
// Run via scripts/e2e.sh. Needs the `playwright` package resolvable (NODE_PATH or local install).
import { createRequire } from 'node:module';
const pw = createRequire(import.meta.url)('playwright');
import { sign } from './jwt.mjs';
import { drawGable, turn } from './gable.mjs';
import { roofSheetSteps } from './roofsheet.mjs';
import { garageScreenSteps } from './garagescreen.mjs';
import { execSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.env.APP_URL ?? 'http://localhost:3000';
const SHOTS = (process.env.E2E_SHOTS ?? new URL('./shots', import.meta.url).pathname).replace(/\/?$/, '/');
execSync(`mkdir -p ${SHOTS}`);
const psql = (sql) => execSync(`psql "${process.env.E2E_DB_URL}" -tA -c "${sql.replace(/"/g, '\\"')}"`).toString().trim();

function sessionCookie(user) {
  const access = sign({ sub: user.id, role: 'authenticated', email: user.email, aud: 'authenticated' });
  const session = { access_token: access, refresh_token: 'r', token_type: 'bearer', expires_in: 2592000, expires_at: Math.floor(Date.now() / 1000) + 2592000, user: { id: user.id, email: user.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } };
  return { name: 'sb-localhost-auth-token', value: 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url'), domain: 'localhost', path: '/', httpOnly: false, sameSite: 'Lax' };
}
const EST = { id: '22222222-2222-4222-8222-222222222222', email: 'est@koala.test' };
const CREW = { id: '33333333-3333-4333-8333-333333333333', email: 'crew@koala.test' };
const check = (ok, what) => {
  if (!ok) throw new Error('E2E check failed: ' + what);
  console.log('  ok:', what);
};
const waitForDb = async (sql, want, what, ms = 30000) => {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = psql(sql);
    if (got === want) return check(true, what);
    await new Promise((r) => setTimeout(r, 500));
  }
  check(false, `${what} (wanted ${want}, got ${got})`);
};

const browser = await pw.chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const ctx = await browser.newContext(phone);
await ctx.addCookies([sessionCookie(EST)]);
// Copy summary is read back from the clipboard.
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
const page = await ctx.newPage();
const logs = [];
let roofNotFoundStep = false; // the lookup of an unknown address answers 404 on purpose
let offlineStep = false; // with no signal, the app's requests fail on purpose (caught)
let signedPushStep = false; // the phone pushes a change to a quote the customer signed: 409 locked, on purpose (L35)
let unreachableStep = false; // the database is down on purpose: Koala answers 503 (L36)
const expected = (m) =>
  (roofNotFoundStep && m.location().url.endsWith('/api/roof')) ||
  (offlineStep && m.text().includes('ERR_INTERNET_DISCONNECTED')) ||
  (signedPushStep && m.location().url.endsWith('/api/sync') && m.text().includes('409')) ||
  (unreachableStep && m.text().includes('status of 503'));
page.on('console', (m) => m.type() === 'error' && !expected(m) && logs.push(`${m.text()} (${m.location().url})`));
page.on('pageerror', (e) => logs.push('PAGEERROR ' + e.message));
const step = (s) => console.log('•', s);

step('open /field');
await page.goto(BASE + '/field');
await page.getByRole('heading', { name: 'Estimates' }).waitFor();
await page.waitForFunction(() => navigator.serviceWorker?.controller || navigator.serviceWorker?.ready, null, { timeout: 15000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: SHOTS + '01-list.png' });

step('create estimate');
await page.getByRole('button', { name: 'New estimate', exact: true }).click();
// A new estimate starts in the town and state of the shop address in the settings (L32, OD14).
check((await page.getByLabel('City').inputValue()) === 'Newark' && (await page.getByLabel('State').inputValue()) === 'DE', 'a new estimate starts in the town of the shop address in the settings');
await page.getByLabel('First name').fill('Pat');
await page.getByLabel('Last name').fill('Lee');
await page.getByLabel('Email').fill('pat@example.com');
await page.getByLabel('Mobile phone').fill('302-555-0100');
await page.getByLabel('Street address').fill('12 Elkton Rd');
await page.getByLabel('ZIP').fill('19711');
await page.screenshot({ path: SHOTS + '02-customer.png' });
await page.getByRole('button', { name: 'Next' }).click();

step('add attic area, measured with the Measure tool, with a photo');
await page.getByRole('button', { name: '+ Attic' }).click();
await page.getByRole('button', { name: /Measure this area/ }).click();
const sheet = page.getByRole('dialog', { name: /Measure/ });
// P1-E: a new measurement opens with no warnings (they come once a box is left, or on Done).
await sheet.getByLabel('A · Width').waitFor();
check((await sheet.getByTestId('measure-errors').count()) === 0 && (await sheet.getByText(/^Enter [AB] \(/).count()) === 0, 'Measure opens on a new measurement with no warning before any input');
// P1-E: "Rectangle" fits its chip (it ran past its edge at 15 px).
const rectFits = () =>
  sheet.locator('[data-shape-label]').evaluateAll((els) => els.filter((e) => e.textContent === 'Rectangle').map((e) => e.scrollWidth <= e.closest('button').clientWidth && e.closest('button').scrollWidth <= e.closest('button').clientWidth));
check((await rectFits()).every(Boolean), 'the Rectangle chip fits its word');
// P1-E: the custom grid. The first tap no longer moves the grid down (the line above it changed height);
// dragging a corner moves it (with a magnifier) and keeps the corners; nothing selects text.
{
  await sheet.getByRole('radiogroup', { name: 'Shape' }).getByRole('radio', { name: 'Custom' }).click();
  const grid = sheet.getByTestId('shape-grid');
  await grid.scrollIntoViewIfNeeded();
  /** A grid point (squares from the top left) on the screen. */
  const gridAt = async (gx, gy) => {
    const b = await grid.boundingBox();
    const k = b.width / 312;
    return [b.x + (6 + gx * 12.5) * k, b.y + (6 + gy * 12.5) * k];
  };
  const before = await grid.boundingBox();
  await page.touchscreen.tap(...(await gridAt(4, 4)));
  const after = await grid.boundingBox();
  check((await grid.getAttribute('data-corners')) === '1' && JSON.stringify(before) === JSON.stringify(after), `the grid stays put on the first tap (${JSON.stringify(before)} → ${JSON.stringify(after)})`);
  await page.touchscreen.tap(...(await gridAt(16, 4)));
  await page.touchscreen.tap(...(await gridAt(16, 14)));
  check((await grid.getAttribute('data-corners')) === '3' && (await sheet.getByTestId('measure-errors').count()) === 0, 'three corners tapped, and no warning while drawing');
  const corner = () => grid.locator('circle[data-corner="2"]').evaluate((c) => `${c.getAttribute('cx')},${c.getAttribute('cy')}`);
  const was = await corner();
  const from = await gridAt(16, 14);
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(from[0] + 26, from[1] + 26, { steps: 6 });
  check((await sheet.getByTestId('grid-loupe').count()) === 1, 'a magnifier shows while a corner is dragged');
  await page.screenshot({ path: SHOTS + '03a0-grid-drag.png' });
  await page.mouse.up();
  check((await grid.getAttribute('data-corners')) === '3' && (await corner()) !== was, `dragging a corner moves it (${was} → ${await corner()}) and keeps 3 corners`);
  check((await grid.evaluate((el) => getComputedStyle(el).userSelect)) === 'none', 'the grid never selects text');
  await sheet.getByRole('button', { name: 'Clear', exact: true }).click();
  await sheet.getByRole('button', { name: 'Tap to clear' }).click();
  await sheet.getByRole('radiogroup', { name: 'Shape' }).getByRole('radio', { name: 'Rectangle' }).click();
}
await sheet.getByLabel('A · Width').fill('42');
await sheet.getByLabel('B · Depth').fill(`30'`);
await sheet.getByRole('button', { name: '+ Add cutout' }).click();
await sheet.getByRole('button', { name: 'Chimney', exact: true }).click();
await sheet.getByLabel('A · Width').nth(1).fill('6');
await sheet.getByLabel('B · Depth').nth(1).fill('10');
check((await sheet.getByText('1,200', { exact: true }).count()) > 0, 'measure sheet: 42 × 30 minus a 6 × 10 chimney → 1,200 net');
await page.screenshot({ path: SHOTS + '03a-measure.png' });
// P1-E: at 375 x 667 the sheet fits without scrolling sideways, and both Rectangle chips (the cutout's too) fit.
await page.setViewportSize({ width: 375, height: 667 });
check(
  (await rectFits()).length === 2 && (await rectFits()).every(Boolean) && (await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth)),
  'at 375 x 667: no sideways scroll, and the Rectangle chips fit (the cutout\'s too)',
);
await page.screenshot({ path: SHOTS + '03a-measure-375.png' });
await page.setViewportSize(phone.viewport);
await sheet.getByRole('button', { name: 'Use 1,200 sq ft' }).click();
check((await page.getByLabel('Square feet').inputValue()) === '1200', 'measured net fills the area square feet');
check((await page.getByText(/Floor: rectangle, 1 cutout · 1,200 sq ft net/).count()) === 1, 'area card shows what was measured');
await page.locator('input[type=file][multiple]').first().setInputFiles(new URL('../../public/icons/icon-512.png', import.meta.url).pathname);
await page.getByText('On phone').first().waitFor();
check(true, 'photo saved on the phone, waiting to upload');

step('pitch from a photo of the gable, in Measure');
{
  // Nothing from this tool may leave the phone: no request carries a PNG (the test photos are PNGs;
  // area photos are sent as JPEGs).
  const pngSent = [];
  const watchPng = (req) => req.postDataBuffer()?.includes(Buffer.from([0x89, 0x50, 0x4e, 0x47])) && pngSent.push(req.url());
  page.on('request', watchPng);
  await page.getByRole('button', { name: /Edit measurement/ }).click();
  const measure = page.getByRole('dialog', { name: /^Measure/ });
  await measure.getByRole('radio', { name: 'Roofline' }).click();
  const openFor = async (field) => {
    await measure.getByRole('button', { name: `Pitch from a photo, for the ${field}` }).click();
    const sheet = page.getByRole('dialog', { name: `Pitch from a photo for the ${field}` });
    await sheet.waitFor();
    return sheet;
  };
  let sheet = await openFor('roof pitch');
  check((await sheet.getByRole('button', { name: 'How to shoot the gable' }).getAttribute('aria-expanded')) === 'true', 'the photo sheet opens with how to shoot the gable');
  check((await sheet.getByText(/Shooting from off to the side makes the pitch read steep/).count()) === 1, 'the tips say to shoot from straight in front');
  check(
    (await sheet.getByText(/^Hold the phone upright, not tipped back\. Tipping it up to fit the roof in makes the pitch read low/).count()) === 1 && (await sheet.getByText(/Tilting the phone is fine/).count()) === 0,
    'and to hold the phone upright, not tipped back',
  );
  await page.screenshot({ path: SHOTS + '03a1-pitch-start.png' });
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  check(await measure.isVisible(), 'Escape closes the photo sheet and leaves Measure open');

  sheet = await openFor('roof pitch');
  await sheet.locator('input[type=file]:not([capture])').setInputFiles({ name: 'IMG_0001.HEIC', mimeType: 'image/heic', buffer: Buffer.from('not a photo this browser can open') });
  await sheet.getByText(/^This browser can't open HEIC photos\. Take a new photo with the camera instead, or pick a JPG\./).waitFor();
  check(true, "a HEIC photo the browser can't open gets a plain message");

  // A big photo of a 6.3/12 gable, taken with the phone tilted 4°.
  const gable = { W: 3200, H: 2400, L: [600, 1640], P: [1600, 1115], R: [2600, 1640], tilt: -4 };
  const png = Buffer.from(await page.evaluate(drawGable, gable), 'base64');
  await sheet.locator('input[type=file][capture]').setInputFiles({ name: 'gable.png', mimeType: 'image/png', buffer: png });
  const board = sheet.getByTestId('pitch-photo');
  await board.waitFor();
  check((await sheet.getByText(/HEIC/).count()) === 0, 'opening a photo clears the message');
  check((await board.getAttribute('data-photo-size')) === '2400x1800', 'a 3200 × 2400 photo is shrunk to 2400 px on its long side');
  /** Where a point of the drawing is on the screen. */
  const onScreen = async (pt) => {
    const box = await board.boundingBox();
    const [x, y] = turn(gable, pt);
    return [box.x + (x * box.width) / gable.W, box.y + (y * box.height) / gable.H];
  };
  const hint = async () => (await sheet.locator('p[aria-live]').innerText()).trim();
  check((await hint()) === 'Tap 1 of 3: the left eave corner, on the top edge of the rake trim.', 'the hint asks for the left eave corner first, on the edge to tap');
  await page.touchscreen.tap(...(await onScreen(gable.L)));
  check((await hint()) === 'Tap 2 of 3: the peak, on that same edge.', 'then the peak');
  await page.touchscreen.tap(...(await onScreen(gable.P)));
  check((await hint()) === 'Tap 3 of 3: the right eave corner, on the same edge.', 'then the right eave corner');
  await page.touchscreen.tap(...(await onScreen(gable.R)));
  check((await hint()) === 'Drag any point to fine-tune it. A magnifier shows while you drag.', 'then how to fine-tune');
  const reading = sheet.getByRole('region', { name: 'Pitch reading' });
  const readingText = async () => (await reading.innerText()).replace(/\s+/g, ' ');
  const read = await readingText();
  check((await sheet.getByTestId('pitch-value').innerText()).replace(/\s+/g, '') === '6.3/12', 'three taps on a tilted photo read 6.3/12');
  check(read.includes('Angle 27.7°') && read.includes('Pitch factor ×1.129'), 'with its angle and pitch factor: ' + read);
  check(read.includes('Left side 6.3/12') && read.includes('Right side 6.3/12') && read.includes('Both sides agree.'), 'both sides read 6.3/12 and agree');
  await page.screenshot({ path: SHOTS + '03a2-pitch-read.png' });

  // Dragging the peak sideways: a magnifier while dragging, and the sides stop agreeing.
  const peak = await onScreen(gable.P);
  await page.mouse.move(...peak);
  await page.mouse.down();
  await page.mouse.move(peak[0] + 30, peak[1], { steps: 5 });
  await page.screenshot({ path: SHOTS + '03a3-pitch-drag.png' });
  await page.mouse.up();
  check(/Sides read \d+\.\d\/12 and \d+\.\d\/12\. Retake from straight in front, unless this gable really has unequal sides\./.test(await readingText()), 'a peak off the middle asks for a retake');
  check((await sheet.getByText("The sides don't agree. Retake from straight in front?").count()) === 1, 'and says so next to the Use buttons');
  // Onto the eave line: not a roof triangle, nothing to use.
  const [l, r] = [await onScreen(gable.L), await onScreen(gable.R)];
  await page.mouse.move(peak[0] + 30, peak[1]);
  await page.mouse.down();
  await page.mouse.move((l[0] + r[0]) / 2, (l[1] + r[1]) / 2, { steps: 3 });
  await page.mouse.up();
  check((await readingText()).includes("Those points don't make a roof triangle. The peak has to sit above and between the two corners."), 'a peak on the eave line is not a roof triangle');
  check(await sheet.getByRole('button', { name: 'Use', exact: true }).isDisabled(), 'and there is nothing to use');
  await page.mouse.move((l[0] + r[0]) / 2, (l[1] + r[1]) / 2);
  await page.mouse.down();
  await page.mouse.move(...peak, { steps: 3 });
  await page.mouse.up();
  check((await sheet.getByTestId('pitch-value').innerText()).replace(/\s+/g, '') === '6.3/12', 'back on the peak it reads 6.3/12 again');
  check((await sheet.getByRole('button', { name: 'Use 6/12' }).count()) === 1, 'Use offers the whole pitch, 6/12');
  await sheet.getByRole('button', { name: 'Use 6.3/12 (as measured)' }).click();
  await sheet.waitFor({ state: 'detached' });
  check((await measure.getByLabel('Roof pitch (rise / 12 or degrees)').inputValue()) === '6.3/12', '"Use 6.3/12 (as measured)" fills the roof pitch');
  check((await measure.getByText('×1.129', { exact: true }).count()) === 1, 'and its pitch factor');
  check((await measure.getByRole('button', { name: 'Use 1,363 sq ft' }).count()) === 1, '1,260 sq ft footprint × 1.129 − 60 sq ft chimney → 1,363 sq ft of roof deck');

  // The second pitch, from a level photo of a 12/12 gable: a whole pitch has one Use button.
  await measure.getByRole('switch', { name: 'Two different slopes' }).click();
  sheet = await openFor('second pitch');
  const steep = { W: 1600, H: 1200, L: [400, 900], P: [800, 500], R: [1200, 900], tilt: 0 };
  await sheet.locator('input[type=file][capture]').setInputFiles({ name: 'steep.png', mimeType: 'image/png', buffer: Buffer.from(await page.evaluate(drawGable, steep), 'base64') });
  await sheet.getByTestId('pitch-photo').waitFor();
  check((await sheet.getByTestId('pitch-photo').getAttribute('data-photo-size')) === '1600x1200', 'a photo under 2400 px keeps its size');
  for (const pt of [steep.L, steep.P, steep.R]) {
    const box = await sheet.getByTestId('pitch-photo').boundingBox();
    await page.touchscreen.tap(box.x + (pt[0] * box.width) / steep.W, box.y + (pt[1] * box.height) / steep.H);
  }
  check((await sheet.getByTestId('pitch-value').innerText()).replace(/\s+/g, '') === '12.0/12', 'a level photo of a 12/12 gable reads 12.0/12');
  check((await sheet.getByRole('button', { name: /as measured/ }).count()) === 0, 'a whole pitch has no "as measured" button');
  await page.screenshot({ path: SHOTS + '03a4-pitch-second.png' });
  await sheet.getByRole('button', { name: 'Use 12/12' }).click();
  await sheet.waitFor({ state: 'detached' });
  check((await measure.getByLabel('Second pitch (rise / 12 or degrees)').inputValue()) === '12/12', '"Use 12/12" fills the second pitch, not the first');
  check((await measure.getByLabel('Roof pitch (rise / 12 or degrees)').inputValue()) === '6.3/12', 'the first pitch is unchanged');
  await measure.getByRole('heading', { name: 'Pitch' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: SHOTS + '03a5-pitch-used.png' });

  // Back to the attic floor this estimate is priced on.
  await measure.getByRole('switch', { name: 'Two different slopes' }).click();
  // A pitch typed in degrees is understood; nothing is steeper than 24/12 (L25, RF-06).
  const pitchBox = measure.getByLabel('Roof pitch (rise / 12 or degrees)');
  await pitchBox.fill('30 deg');
  check((await measure.getByText('1,260 sq ft footprint × pitch (30° = 6.93/12 → ×1.155)').count()) === 1, 'a pitch typed as "30 deg" is 6.93/12 (×1.155)');
  check((await measure.getByRole('button', { name: 'Use 1,395 sq ft' }).count()) === 1, '1,260 sq ft × 1.155 − 60 sq ft chimney → 1,395 sq ft');
  // P1-E: a pitch out of range says so under the box.
  await pitchBox.fill('99');
  check((await measure.getByText('Pitch must be 0-24/12 or 0-63°', { exact: true }).count()) === 1 && (await pitchBox.getAttribute('aria-invalid')) === 'true', "pitch '99' shows the inline error 'Pitch must be 0-24/12 or 0-63°'");
  await pitchBox.fill('100');
  check(
    (await measure.getByText('Pitch "100" would be 100/12, steeper than 24/12. Type the rise per 12, e.g. 6/12, or degrees, e.g. 30°.').count()) === 1,
    'a bare 100 is refused with a hint (it was read as 100/12)',
  );
  check((await measure.getByRole('button', { name: 'Done', exact: true }).count()) === 1 && (await measure.getByRole('button', { name: /^Use [\d,]+ sq ft$/ }).count()) === 0, 'and nothing is measured');
  await pitchBox.fill('30');
  check((await measure.getByText('Pitch "30" would be 30/12, steeper than 24/12. For degrees, type 30°.').count()) === 1, 'a bare 30 (30/12) is refused, and offers 30°');
  await measure.getByRole('heading', { name: 'Pitch' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: SHOTS + '03a6-pitch-30-refused.png' });
  await measure.getByRole('button', { name: 'Use 30° (6.93/12)' }).click();
  check((await pitchBox.inputValue()) === '30°' && (await measure.getByRole('button', { name: 'Use 1,395 sq ft' }).count()) === 1, '"Use 30°" puts the degrees in the pitch: 1,395 sq ft');
  await measure.getByRole('radio', { name: 'Floor' }).click();
  await measure.getByRole('button', { name: 'Use 1,200 sq ft' }).click();
  check((await page.getByLabel('Square feet').inputValue()) === '1200', 'back on the floor: 1,200 sq ft');
  check((await page.getByText(/Floor: rectangle, 1 cutout · 1,200 sq ft net/).count()) === 1, 'the area card shows the floor measurement again');
  check((await page.getByText('1/6', { exact: true }).count()) === 1, 'the gable photos were not added to the area photos');
  page.off('request', watchPng);
  check(pngSent.length === 0, 'the gable photos were never sent anywhere: ' + pngSent.join(', '));
}

step('AI photo read');
await page.getByRole('button', { name: /Read this photo/ }).click();
await page.getByRole('heading', { name: 'Photo read', exact: true }).waitFor({ timeout: 60000 });
check((await page.getByText(/Recessed lights that may not be IC-rated/).count()) > 0, 'photo read flags the recessed lights as a hazard');
check((await page.getByText('Suggested changes').count()) === 1, 'photo read suggests changes to the area');
await page.screenshot({ path: SHOTS + '03b-photo-read.png', fullPage: true });
await page.getByRole('button', { name: /Apply all/ }).click();
check((await page.getByLabel('Existing insulation').inputValue()) === 'Blown fiberglass', 'applying sets the existing insulation');
check((await page.getByLabel('Existing depth (in)').inputValue()) === '3', 'applying sets the existing depth');
check((await page.getByRole('textbox', { name: 'Current R-value' }).inputValue()) === '8', 'applying sets current R from depth (3" × 2.5)');
check((await page.getByText('Suggested changes').count()) === 0, 'applied suggestions are cleared');
check((await page.getByLabel('Prep notes / obstructions').inputValue()).startsWith('From photo read:'), 'hazards and notes go into the prep notes');
const aiReq = JSON.parse(execSync(`cat ${process.env.E2E_STORAGE}/anthropic-last.json`).toString());
const imgs = aiReq.body.messages[0].content.filter((c) => c.type === 'image');
check(aiReq.body.model === 'claude-opus-5-5' && imgs.length === 1 && imgs[0].source.media_type === 'image/jpeg', 'the AI request carries the photo as a JPEG to claude-opus-5-5');
check(aiReq.body.stream === true && aiReq.body.fallbacks === 'default' && aiReq.body.output_config.effort === 'high' && aiReq.body.output_config.format?.type === 'json_schema', 'streamed, structured output, high effort, server-side fallback');
check(String(aiReq.headers.beta).includes('server-side-fallback-2026-07-01') && aiReq.headers.key, 'fallback beta header and API key sent');
await waitForDb(`select count(*) from photo_analyses where created_by = '${EST.id}' and cost_usd > 0`, '1', 'the read is logged with its cost');
await waitForDb(`select count(*) > 0 from photo_corrections where corrected_by = '${EST.id}' and accepted`, 't', 'applied suggestions are recorded for calibration');
const checkNoKey = await fetch(BASE + '/api/photos/read/check?key=wrong');
check(checkNoKey.status === 401, 'AI self-check refuses without the cron secret');
const selfCheck = await (await fetch(BASE + '/api/photos/read/check?key=e2e-cron-secret')).json();
check(selfCheck.ok === true && selfCheck.backend === 'anthropic' && selfCheck.model === 'claude-opus-5-5' && selfCheck.costUsd > 0, 'AI self-check runs a real read: ' + JSON.stringify({ ok: selfCheck.ok, backend: selfCheck.backend, model: selfCheck.model }));
await page.getByRole('radio', { name: 'R-11' }).click();
await page.getByRole('radio', { name: 'Difficult' }).click();
await page.screenshot({ path: SHOTS + '03-area.png', fullPage: true });
await page.getByRole('button', { name: 'Next' }).click();

step('options');
await page.getByText('Better', { exact: true }).first().waitFor();
{
  // Better is the default recommendation until the estimator picks one; the card and the dock agree.
  const better = page.getByRole('group', { name: 'Better option' });
  check((await better.getByRole('button', { name: 'Recommended (default)' }).count()) === 1, 'Better shows as the default recommendation before one is picked');
  check((await page.getByRole('button', { name: 'Make recommended' }).count()) === 2, 'the other two options offer Make recommended');
  await better.getByRole('button', { name: 'Recommended (default)' }).click();
  await better.getByRole('button', { name: 'Recommended', exact: true }).waitFor();
  check((await page.getByRole('button', { name: 'Recommended', exact: true }).count()) === 1, 'picking Better makes it the one recommended option');
}
await page.waitForTimeout(800);
await page.screenshot({ path: SHOTS + '04-options.png', fullPage: true });
const prices = await page.locator('p.text-2xl').allTextContents();
console.log('  prices', prices);
const num = (t) => Number(t.replace(/[^0-9.]/g, ''));

step('a price change that hides an option can be taken back (OD6, review A F1)');
{
  // Good priced above Better is not shown to the customer; its card stays, collapsed, with the reason.
  const good = page.getByRole('group', { name: 'Good option' });
  await good.getByRole('button', { name: 'Change price' }).click();
  await good.getByLabel('Customer price').fill(String(num(prices[1]) + 100));
  await good.getByLabel('Reason (required)').fill('Checking an option the customer does not see');
  await good.getByRole('button', { name: 'Apply', exact: true }).click();
  await good.getByText('Not shown to the customer', { exact: true }).waitFor();
  check((await good.getByText(/^Good is not shown to the customer: it costs .*Change its price to show it\.$/).count()) === 1, 'the hidden Good card says why, and how to show it');
  check((await page.locator('p.text-2xl').count()) === 2, 'the customer is shown Better and Best only');
  await page.screenshot({ path: SHOTS + '04a-option-not-shown.png', fullPage: true });
  await good.getByRole('button', { name: 'Remove price change' }).click();
  await good.getByRole('button', { name: 'Make recommended' }).waitFor();
  const back = await page.locator('p.text-2xl').allTextContents();
  check(JSON.stringify(back) === JSON.stringify(prices), 'Remove price change brings Good back at its model price: ' + back.join(' / '));
}

step('change a line from the model and explain it');
await page.getByRole('button', { name: 'Details', exact: true }).first().click();
await page.getByRole('button', { name: /^Change Install / }).first().click();
const hoursInput = page.getByLabel('Person-hours');
const modelHours = Number(await hoursInput.inputValue());
// +20%: beyond the 15% deviation threshold, within the estimator's 10% price limit.
await hoursInput.fill(String(Math.round(modelHours * 1.2 * 10) / 10));
await page.getByLabel('Reason (required)').fill('Low clearance, long hose run');
await page.getByRole('button', { name: 'Apply', exact: true }).click();
const notes = page.getByLabel('Explain this change (needed to send)');
await notes.first().waitFor();
check((await notes.count()) === 1, 'a 20% labor change raises one deviation flag (not one per option)');
while ((await notes.count()) > 0) await notes.first().fill('Knee walls and 2 ft clearance over the garage');
await page.screenshot({ path: SHOTS + '04b-line-override.png', fullPage: true });
const after = await page.locator('p.text-2xl').allTextContents();
console.log('  prices after the change', after);
check(after.every((p, i) => num(p) > num(prices[i])), 'more labor raises every option that has the line');

step('send: nothing about a business profile holds it back (OD12; review B flow-B1, review A DOC-3)');
await page.getByRole('button', { name: 'Next' }).click();
await page.waitForTimeout(3500); // let auto-sync run
await page.screenshot({ path: SHOTS + '05a-send-step.png', fullPage: true });
console.log('  send checklist:', (await page.locator('body').innerText()).split('\n').filter((l) => l.trim()).slice(0, 40).join(' | '));
// The seeded settings have no license, phone or state (and production's still hold the PLACEHOLDER
// warranty seed): no checklist item, sentence or link asks anyone to finish a business profile.
check((await page.locator('li[data-check="profile"]').count()) === 0, 'the Send checklist has no business-profile item');
check(!/business profile/i.test(await page.locator('main').innerText()), 'and nothing on the Send step mentions a business profile');
// Readiness walk W6: a blank drive time holds Send back, with a Fix to the drive field; 0 is an answer.
{
  const drive = page.locator('li[data-check="drive"][data-ok="no"]');
  check((await drive.innerText()).includes('Enter the drive time, one way in minutes, so travel is in the price.'), 'a blank drive time is named on the checklist (readiness walk W6)');
  check(await page.getByRole('button', { name: /Send quote to customer/ }).isDisabled(), 'and Send waits for it');
  await drive.getByRole('button', { name: 'Add drive time' }).click();
  await page.locator('#drive-minutes').waitFor();
  await page.locator('#drive-minutes').fill('0');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.waitForTimeout(3500); // let auto-sync run
  check((await page.locator('li[data-check="drive"]').innerText()).includes('Drive time: 0 min each way'), 'Add drive time opened the drive field; 0 (a job close by) is an answer');
}
check(await page.getByRole('button', { name: /Send quote to customer/ }).isEnabled(), 'Send is ready with the seeded settings, nothing filled in');
const gateEst = psql("select id from estimates order by created_at desc limit 1");
{
  // The server goes straight past the settings to the price check (no 409 setup_incomplete).
  const res = await ctx.request.post(BASE + '/api/quotes', { data: { estimateId: gateEst, expectedPrices: {} } });
  const body = await res.json();
  check(res.status() === 409 && body.error === 'pricing_changed', `the server does not refuse it for the settings (wrong expected prices on purpose): ${res.status()} ${body.error}`);
  check(psql(`select count(*) from quotes where estimate_id = '${gateEst}'`) === '0', 'and no quote was made by that check');
}

step('the Business profile page is optional (OD12)');
const OWNER = { id: '11111111-1111-4111-8111-111111111111', email: 'owner@koala.test' };
{
  const bctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await bctx.addCookies([sessionCookie(OWNER)]);
  const bp = await bctx.newPage();
  bp.on('pageerror', (e) => logs.push('OWNER PAGEERROR ' + e.message));
  bp.on('console', (m) => m.type() === 'error' && logs.push(`${m.text()} (${m.location().url})`));
  await bp.goto(BASE + '/admin/business');
  const main = await bp.locator('main').innerText();
  check(main.includes('Optional. Quotes go out without it') && !/not finished|no quote can be sent/i.test(main), 'the page says it is optional, and names no gap');
  // By name: the license field's hint mentions "the company name", so a label match finds two.
  check((await bp.locator('input[name="branding.company"]').inputValue()) === 'Koala Insulation', 'the company quotes print is Koala Insulation');
  check((await bp.locator('textarea[name="warranty_text"]').inputValue()) === 'Limited lifetime warranty', 'the warranty quotes print is "Limited lifetime warranty"');
  check((await bp.locator('[name="default_state"], [name="default_city"]').count()) === 0, 'no town or state to fill in (OD14)');
  check(/KN-\d{4}-0001-v1/.test(main) && main.includes('New estimates start in: Newark, DE'), 'it shows how quote numbers read and where new estimates start (the shop address)');
  // Release review C FLOW-9: the number is a format example, never "the next quote" (always 0001).
  check(!main.includes('The next quote this year reads like') && /Quote numbers read like KN-\d{4}-0001-v1: the number counts up with each quote/.test(main), 'quote numbering is shown as a format, not as "the next quote this year"');
  await bp.screenshot({ path: SHOTS + '05b-business-profile-optional.png', fullPage: true });
  await bp.goto(BASE + '/admin/pricing');
  check(!/Business profile:/.test(await bp.locator('main').innerText()), 'the Pricing page lists nothing about the business profile to fill in');
  await bctx.close();
}

step('Send checklist: plain words, and a Fix button that goes to the item (L34)');
{
  // An area with no size is named, not "Too small: expected number to be >0", and Add size opens it.
  await page.getByRole('button', { name: /^2 Areas/ }).click();
  await page.getByRole('button', { name: '+ Crawlspace' }).click();
  await page.getByRole('button', { name: /^4 Send/ }).click();
  const item = page.locator('li[data-check^="area:"][data-ok="no"]');
  await item.waitFor();
  check((await item.innerText()).includes('Crawlspace has no size yet. It is not in the price.'), 'the checklist names the crawlspace with no size, in plain words');
  check(!(await page.locator('main').innerText()).includes('Too small'), 'and never says "Too small: expected number to be >0"');
  check(await page.getByRole('button', { name: /Send quote to customer/ }).isDisabled(), 'Send waits for it');
  await item.scrollIntoViewIfNeeded();
  await page.screenshot({ path: SHOTS + '05d-send-checklist-fix.png' });
  await item.getByRole('button', { name: 'Add size' }).click();
  await page.waitForFunction(() => /^area-.+-sqft$/.test(document.activeElement?.id ?? ''), null, { timeout: 5000 });
  const crawl = page.locator('section[id^="area-"]', { hasText: 'Crawlspace' });
  check((await crawl.count()) === 1 && (await page.evaluate(() => document.activeElement?.id)) === `${await crawl.getAttribute('id')}-sqft`, "Add size opens the Areas step at the crawlspace's square feet");
  await crawl.getByRole('button', { name: 'Delete area' }).click();
  await page.getByRole('button', { name: /^4 Send/ }).click();
  await page.locator('li[data-check="price"][data-ok="yes"]').waitFor();
  check((await page.locator('li[data-check^="area:"][data-ok="no"]').count()) === 0, 'with the crawlspace gone, every area is ready again');
}

step('a price beyond what the estimator may quote alone: Request approval (L34)');
let asked;
{
  await page.getByRole('button', { name: /^3 Options/ }).click();
  const good = page.getByRole('group', { name: 'Good option' });
  await good.getByRole('button', { name: 'Change price' }).click();
  const hint = await good.getByText(/^Estimators can move the price up to 10% from \$/).innerText();
  const modelGood = Number(hint.match(/from \$([\d,]+)/)[1].replace(/,/g, ''));
  asked = Math.round(modelGood * 1.3);
  await good.getByLabel('Customer price').fill(String(asked));
  await good.getByLabel('Reason (required)').fill('Extra baffles and a second hatch on Good');
  await good.getByRole('button', { name: 'Apply', exact: true }).click();
  const explain = page.getByLabel('Explain this change (needed to send)');
  await explain.first().waitFor();
  while ((await explain.count()) > 0) await explain.first().fill('Customer wants the extra baffles in Good');
  await page.getByRole('button', { name: /^4 Send/ }).click();
  const item = page.locator('li[data-check="price:good"]');
  await item.waitFor();
  const dollars = (n) => '$' + n.toLocaleString('en-US');
  // The range is 10% either way of the model price, and never under the floor margin (Good's changed
  // line raised its cost, so the floor can be above 90% of the model price).
  const max = Math.floor(modelGood * 1.1 + 1e-6);
  const text = await item.innerText();
  const said = text.match(/Good: .*Request approval to send \$[\d,]+\./)?.[0] ?? text;
  const range = said.match(/You can quote \$([\d,]+) to \$([\d,]+) on your own \(estimators may change it up to 10%\)\./);
  const lo = range ? Number(range[1].replace(/,/g, '')) : NaN;
  check(
    said.startsWith(`Good: ${dollars(asked)} is 30% above the model price of ${dollars(modelGood)}. You can quote `) &&
      said.endsWith(`Request approval to send ${dollars(asked)}.`) &&
      range && Number(range[2].replace(/,/g, '')) === max && lo >= Math.ceil(modelGood * 0.9 - 1e-6) && lo <= max,
    `the checklist names the price, the model price and the range: "${said}"`,
  );
  check((await item.getByRole('button', { name: 'Change the price' }).count()) === 1, 'with a Fix that goes back to the price');
  // Review B flow-B12: the Fix opens Good's price editor with the cursor in Customer price.
  await item.getByRole('button', { name: 'Change the price' }).click();
  await page.locator('#option-good-price').waitFor({ timeout: 5000 });
  await page.waitForFunction(() => document.activeElement?.id === 'option-good-price', null, { timeout: 5000 }).catch(() => undefined);
  const focused = await page.evaluate(() => ({ id: document.activeElement?.id ?? '', tag: document.activeElement?.tagName ?? '', value: document.activeElement instanceof HTMLInputElement ? document.activeElement.value : '' }));
  check(focused.id === 'option-good-price' && focused.value === String(asked), `"Change the price" opens Good's price editor with the cursor in Customer price (${focused.tag}#${focused.id} = ${focused.value}; was BODY)`);
  await page.screenshot({ path: SHOTS + '05e0-change-the-price-focused.png' });
  await page.getByRole('button', { name: /^4 Send/ }).click();
  await item.waitFor();
  check(await page.getByRole('button', { name: /Send quote to customer/ }).isDisabled(), 'and Send waits');
  await item.getByLabel(/Why this price\?/).fill('Two hatches and baffles the model does not count');
  await item.getByRole('button', { name: 'Request approval' }).click();
  await item.getByText(`Waiting for the owner or the office to approve ${dollars(asked)}.`).waitFor({ timeout: 15000 });
  check(
    psql(`select status || ':' || price::int || ':' || model_price::int || ':' || below_floor || ':' || (requested_by = '${EST.id}') from price_approvals`) === `pending:${asked}:${modelGood}:false:true`,
    'the request is stored for this option, its exact price and the model price, as the estimator\'s',
  );
  await item.scrollIntoViewIfNeeded();
  await page.screenshot({ path: SHOTS + '05e-request-approval.png' });
  const id = psql('select id from price_approvals');
  const self = await ctx.request.patch(BASE + `/api/approvals/${id}`, { data: { decision: 'approved' } });
  check(self.status() === 403, `an estimator cannot approve it: ${self.status()}`);
  const again = await ctx.request.post(BASE + '/api/approvals', { data: { estimateId: psql('select estimate_id from price_approvals'), tier: 'good', price: asked } });
  check(again.ok() && (await again.json()).already === true && psql('select count(*) from price_approvals') === '1', 'asking twice keeps one request');
  // Review B database-B2: the request keeps the loaded cost it was asked at (the server's pricing).
  check(
    psql("select a.loaded_cost is not null and a.loaded_cost = o.loaded_cost from price_approvals a join estimate_options o on o.estimate_id = a.estimate_id and o.tier = a.tier") === 't',
    'the request keeps the loaded cost the option had when it was asked',
  );
  // Review B database-B4: the estimator's own token cannot write a request straight to the database.
  {
    const res = await ctx.request.post(`http://localhost:${process.env.MOCK_PORT}/rest/v1/price_approvals`, {
      headers: { apikey: 'anon', Authorization: `Bearer ${sign({ sub: EST.id, role: 'authenticated', aud: 'authenticated' })}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      data: { estimate_id: psql('select estimate_id from price_approvals'), tier: 'best', price: 1000, model_price: 9000, below_floor: false, requested_by: EST.id },
    });
    check(res.status() === 401 || res.status() === 403, `a request written straight to the database with the estimator's token is refused: ${res.status()}`);
    check(psql('select count(*) from price_approvals') === '1', 'and nothing was written');
  }
}

step('the owner approves it from the Estimates page (L34)');
{
  const actx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  await actx.addCookies([sessionCookie(OWNER)]);
  const ap = await actx.newPage();
  ap.on('pageerror', (e) => logs.push('OWNER PAGEERROR ' + e.message));
  ap.on('console', (m) => m.type() === 'error' && logs.push(`${m.text()} (${m.location().url})`));
  await ap.goto(BASE + '/estimates');
  const queue = ap.getByRole('list', { name: 'Prices waiting for approval' });
  await queue.waitFor();
  const row = await queue.innerText();
  check(/1 price waiting for approval/.test(await ap.locator('main').innerText()), 'the owner sees one price waiting for approval');
  check(row.includes('Pat Lee') && row.includes(`Good: $${asked.toLocaleString('en-US')}, 30% above the model price of`) && row.includes('Asked by Eddie Estimator') && row.includes('Two hatches and baffles'), 'with the customer, the option, the price against the model price, who asked and why');
  await ap.screenshot({ path: SHOTS + '05f-approval-queue.png', fullPage: true });
  // Review B flow-B11: the customer link in the queue is a 48 px target.
  const qb = await queue.getByRole('link', { name: 'Pat Lee' }).boundingBox();
  check(qb && qb.height >= 48, `the queue's customer link is ${Math.round(qb?.width ?? 0)}x${Math.round(qb?.height ?? 0)} px (was 107x24)`);
  await queue.getByRole('button', { name: `Approve Good at $${asked.toLocaleString('en-US')} for Pat Lee` }).click();
  await queue.waitFor({ state: 'detached', timeout: 15000 });
  check(psql("select status || ':' || decided_role || ':' || (decided_by = '11111111-1111-4111-8111-111111111111') from price_approvals") === 'approved:owner:true', 'the approval is recorded with who decided and in which role');
  await actx.close();
}
{
  const item = page.locator('li[data-check^="price"]').first();
  await item.getByRole('button', { name: 'Check again' }).click();
  await page.locator('li[data-check="price"][data-ok="yes"]').getByText('Prices within your limits or approved').waitFor({ timeout: 15000 });
  check(await page.getByRole('button', { name: /Send quote to customer/ }).isEnabled(), 'once approved, the quote can be sent at that price');
}

step('send');
await page.getByRole('button', { name: /Send quote to customer/ }).click();
await page.getByText(/Quote v1 sent/).waitFor({ timeout: 30000 });
const link = await page.locator('a[href*="/q/"]').first().getAttribute('href');
const estId = psql("select id from estimates order by created_at desc limit 1");
check(
  psql(`select (snapshot->'approvals'->0->>'price')::int || ':' || (snapshot->'options' @> '[{"tier": "good", "price": ${asked}}]') from quotes where estimate_id = '${estId}'`) === `${asked}:true`,
  'the quote went out at the approved Good price, and keeps the approval it used',
);
await waitForDb(`select count(*) from photos where estimate_id = '${estId}' and uploaded_at is not null and area_id is not null`, '1', 'area photo uploaded after the estimate synced, linked to its area');
check(psql(`select client_doc->'measurements' ? (select id::text from estimate_areas where estimate_id = '${estId}' limit 1) from estimates where id = '${estId}'`) === 't', 'measurement saved with the estimate on the server');
const photoList = await page.evaluate((id) => fetch('/api/photos?estimateId=' + id).then((r) => r.json()), estId);
check(photoList.photos?.length === 1 && photoList.photos[0].url.includes('/object/sign/photos/'), 'photo list returns a signed link');
await page.screenshot({ path: SHOTS + '05-sent.png', fullPage: true });
console.log('  link', link);

step('back on the list, the sent quote stays Sent, and the waiting total is the sum of its rows');
await page.getByRole('button', { name: 'Back to estimates' }).click();
const sentRow = page.locator('button[data-status=sent]', { hasText: 'Pat Lee' });
await sentRow.getByText('Sent', { exact: true }).waitFor();
check((await sentRow.count()) === 1, 'the list shows the quote it just sent as Sent');
await page.getByRole('button', { name: 'Sync now' }).click();
await page.waitForTimeout(4000); // a full sync: push, then pull
check(psql(`select status from estimates where id = '${estId}'`) === 'sent', 'opening and leaving a sent quote without changes keeps it Sent on the server');
{
  const money = (t) => Number(t.replace(/[^0-9.]/g, ''));
  const waitingPrices = await page.locator('button[data-status=sent], button[data-status=viewed]').locator('[data-testid=row-price]').allInnerTexts();
  const total = await page.getByTestId('waiting-total').innerText();
  check(waitingPrices.length > 0 && money(total) === waitingPrices.reduce((s, p) => s + money(p), 0), `"Waiting to sign" ${total} is the sum of the sent rows' prices (${waitingPrices.join(' + ')})`);
}
await page.screenshot({ path: SHOTS + '05b-list-sent.png' });

step('a change on the phone while the customer signs, and another estimate made offline (L35)');
await ctx.setOffline(true);
offlineStep = true;
await page.locator('button[data-status=sent]', { hasText: 'Pat Lee' }).click();
await page.getByLabel('Notes for the quote').fill('Customer asked about the garage too');
await page.waitForTimeout(800); // saved on the phone
await page.getByRole('button', { name: 'Back to estimates' }).click();
await page.getByRole('button', { name: 'New estimate', exact: true }).click();
await page.getByLabel('First name').fill('Kim');
await page.getByLabel('Last name').fill('Pending');
await page.getByLabel('Street address').fill('5 Queue St');
await page.getByLabel('ZIP').fill('19711');
await page.getByRole('button', { name: 'Next' }).click();
await page.getByRole('button', { name: '+ Attic' }).click();
await page.getByLabel('Square feet').fill('500');
await page.waitForTimeout(800);
await page.getByRole('button', { name: 'Back to estimates' }).click();
check(psql("select count(*) from customers where last_name = 'Pending'") === '0', 'nothing reaches the office while the phone is offline');

step('customer signs');
const cust = await browser.newContext(phone);
const cp = await cust.newPage();
cp.on('pageerror', (e) => logs.push('CUSTOMER PAGEERROR ' + e.message));
await cp.goto(link);
await cp.screenshot({ path: SHOTS + '06-customer-quote.png', fullPage: true });
{
  // The number comes from the counter (L12), "Valid until" is the business-zone day the link stops (L13),
  // and the signing sentence names the profile's state (L31).
  const year = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).slice(0, 4);
  const number = psql(`select snapshot->'document'->>'quoteNumber' from quotes where estimate_id = '${estId}'`);
  check(number === `KN-${year}-0001-v1`, `the first quote of the year is number 0001: ${number}`);
  check((await cp.getByText(number, { exact: true }).count()) > 0, 'the customer sees that number');
  check(
    psql(`select (snapshot->'document'->>'validUntil') = to_char(expires_at at time zone 'America/New_York', 'YYYY-MM-DD') from quotes where estimate_id = '${estId}'`) === 't',
    '"Valid until" is the business-zone date the link stops working',
  );
  check((await cp.getByText(/\(ESIGN Act and Delaware UETA\)/).count()) === 1, "the signing sentence names the property's state (OD14)");
  // Built from the seeded settings (OD12, OD13): the brand, the warranty, nothing left blank.
  const quoteText = await cp.locator('body').innerText();
  check(quoteText.includes('Koala Insulation') && !/Koala Insulation of/.test(quoteText), 'the quote names Koala Insulation');
  check(quoteText.includes('Limited lifetime warranty'), 'its warranty reads "Limited lifetime warranty"');
  check(!/placeholder/i.test(quoteText) && !/\bLicen[sc]e\b/.test(quoteText) && !/\bCall\b/.test(quoteText), 'no PLACEHOLDER, no empty License line, no "Call" without a number');
  const accept = (await cp.getByText(/^You are accepting/).innerText()).trim();
  check(/ for \$[\d,]+\.$/.test(accept), `the accept sentence reads the price in whole dollars: "${accept}"`);
}
const signBar = cp.getByRole('complementary', { name: 'Your choice' });
check(/better/i.test(await signBar.innerText()) && (await cp.getByRole('radio', { checked: true }).innerText()).includes((await signBar.innerText()).match(/\$[\d,]+/)?.[0] ?? '?'), 'the sign bar shows the recommended option and its price');

step('customer proposal: the house numbers the chosen option\'s work, and follows the option chosen');
/** The customer page's house and list: each marker (number:spot), each line (number, spot), and the option they are for. */
const houseOf = async (p) => ({
  tier: await p.getByTestId('work-list').getAttribute('data-tier'),
  markers: await p.locator('[data-testid=proposal-house] [data-marker]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-marker')}:${e.getAttribute('data-spot')}`)),
  lines: await p.locator('[data-testid=work-list] li[data-line]').evaluateAll((els) => els.map((e) => ({ n: e.getAttribute('data-n'), spot: e.getAttribute('data-spot'), text: e.innerText }))),
});
/** The page fits a 390 px phone: no sideways scroll (the layout viewport stays 390 wide). */
const fits390 = (pg) => pg.evaluate(() => window.innerWidth === 390 && document.documentElement.scrollWidth <= 390);
/** The markers the numbered lines on a spot should have, in order. */
const markersOfLines = (h) => h.lines.filter((l) => l.n && l.spot).map((l) => `${l.n}:${l.spot}`);
{
  const first = await houseOf(cp);
  check(first.tier === 'better' && first.markers.length > 0 && first.markers.join(' ') === markersOfLines(first).join(' '), `the house has a marker on each spot of the recommended option's numbered lines: ${first.markers.join(' ')}`);
  const numbers = first.lines.filter((l) => l.n).map((l) => Number(l.n));
  check(numbers.length > 0 && numbers.every((n, i) => n === i + 1) && first.lines.filter((l) => !l.n).every((l) => !l.spot), `the lines of work are numbered 1 to ${numbers.length} down the list; a job line (travel) has no number and no marker`);
  const legend = await cp.locator('[data-testid=proposal-house] [aria-label="Where the work is"] li').evaluateAll((els) => els.flatMap((e) => e.getAttribute('data-legend').split(',')));
  check(legend.sort().join(',') === numbers.map(String).sort().join(','), `the legend names every numbered line: ${legend.join(',')}`);
  // Another option: the markers, the legend and the list follow it.
  await cp.waitForLoadState('networkidle');
  const other = cp.locator('[role=radio][aria-checked=false]').first();
  const otherTier = await other.getAttribute('data-tier');
  await other.click();
  await cp.locator(`[data-testid=work-list][data-tier=${otherTier}]`).waitFor();
  const moved = await houseOf(cp);
  check(moved.markers.join(' ') === markersOfLines(moved).join(' ') && JSON.stringify(moved.lines) !== JSON.stringify(first.lines), `choosing ${otherTier} moves the markers and the list with it: ${moved.markers.join(' ')}`);
  check((await signBar.innerText()).toLowerCase().includes(otherTier), 'and the sign bar shows it');
  // Back to Better with the arrow keys, as the radio group always allowed.
  await cp.locator('[role=radio][aria-checked=true]').focus();
  for (let i = 0; i < 3 && (await cp.getByTestId('work-list').getAttribute('data-tier')) !== 'better'; i++) await cp.keyboard.press(otherTier === 'good' ? 'ArrowRight' : 'ArrowLeft');
  const back = await houseOf(cp);
  check(back.tier === 'better' && JSON.stringify(back) === JSON.stringify(first), 'the arrow keys choose Better again, and its markers and lines come back');
  check(await fits390(cp), 'the quote page fits a 390 px phone');
}

step('customer proposal: the heading and the tab agree; "each number matches a spot" only when it does; a line pointed at lights its marker; a focus ring that shows on the band; the band prints as on screen');
{
  const dctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const dp = await dctx.newPage();
  dp.on('pageerror', (e) => logs.push('CUSTOMER DESKTOP PAGEERROR ' + e.message));
  await dp.goto(link);
  await dp.getByTestId('work-list').waitFor();
  await dp.waitForLoadState('networkidle');
  const h1 = (await dp.locator('h1').innerText()).trim();
  check(h1 === 'Your home comfort proposal' && (await dp.title()) === h1, `the page is "Your home comfort proposal", in its heading and its tab ("${h1}" / "${await dp.title()}")`);
  // The sentence above the list holds: every numbered line has its marker, or it says only what is true.
  const h = await houseOf(dp);
  const allDrawn = h.lines.filter((l) => l.n).every((l) => h.markers.includes(`${l.n}:${l.spot}`));
  const said = await dp.getByTestId('work-list').locator('p').first().innerText();
  check(
    allDrawn ? said.includes('Each number matches a spot on the drawing.') : !said.includes('Each number matches a spot') && said.includes('Each number on the drawing matches a line below.'),
    `the list says what holds of the drawing (${allDrawn ? 'every' : 'not every'} number on it): "${said}"`,
  );
  // Pointing at a line lights its marker in the band's colours turned over (never hi-vis); leaving it, none.
  const first = dp.locator('[data-testid=work-list] li[data-n][tabindex="0"]').first();
  const n = await first.getAttribute('data-n');
  await first.hover();
  const lit = () => dp.locator('[data-testid=proposal-house] [data-marker][data-hot=true]').evaluateAll((els) => els.map((e) => ({ n: e.getAttribute('data-marker'), fill: getComputedStyle(e.querySelector('circle')).fill })));
  await dp.waitForFunction((x) => document.querySelector(`[data-testid=proposal-house] [data-marker="${x}"][data-hot=true]`), n, { timeout: 5000 }).catch(() => null);
  const onBand = await dp.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--on-band)';
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  });
  const hot = await lit();
  check(hot.length === 1 && hot[0].n === n && hot[0].fill === onBand, `pointing at line ${n} lights its marker, in the band's light colour (${JSON.stringify(hot)})`);
  await dp.screenshot({ path: SHOTS + 'custsheet-hot-marker-desktop-light.png', fullPage: true });
  await dp.getByRole('heading', { name: 'Accept and sign' }).hover();
  check((await lit()).length === 0, 'leaving the line puts the marker back');
  await first.focus();
  check(JSON.stringify((await lit()).map((x) => x.n)) === JSON.stringify([n]), 'reaching the line with the keyboard lights its marker too');
  await first.blur();
  // The keyboard's focus ring on the band: the options sit on the band on a computer.
  await dp.evaluate(() => window.scrollTo(0, 0));
  await dp.locator('body').click({ position: { x: 5, y: 5 } });
  let onRadio = false;
  for (let i = 0; i < 20 && !onRadio; i++) {
    await dp.keyboard.press('Tab');
    onRadio = await dp.evaluate(() => document.activeElement?.getAttribute('role') === 'radio');
  }
  // The card's colours ease in (transition-colors, outline included): read the ring once it has settled.
  await dp.waitForTimeout(500);
  const ring = onRadio
    ? await dp.evaluate(() => {
        const s = getComputedStyle(document.activeElement);
        return { style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor };
      })
    : null;
  const rgb = (c) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const band = await dp.evaluate(() => { const p = document.createElement('span'); p.style.color = 'var(--band)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; });
  await dp.screenshot({ path: SHOTS + 'custsheet-focus-on-band-desktop-light.png' });
  check(!!ring && ring.style === 'solid' && ring.color === onBand && ratio(ring.color, band) >= 3, `Tab to the chosen option on the band: its focus ring is the band's light colour, ${ring && ratio(ring.color, band).toFixed(1)}:1 on the band (${JSON.stringify(ring)})`);
  const mastheadFocus = await dp.evaluate(() => getComputedStyle(document.querySelector('[data-masthead]')).getPropertyValue('--focus').trim());
  check(mastheadFocus.toLowerCase() === '#eef5ef', `the masthead's focus colour is the band's light one (${mastheadFocus}), for its Call button`);
  // Printed with the browser's "background graphics" off: the band keeps its colours.
  await dp.emulateMedia({ media: 'print' });
  const exact = await dp.evaluate(() =>
    ['[data-masthead]', '[data-testid=proposal-band]', '[data-testid=work-list] li[data-n] > span'].map((sel) => {
      const el = document.querySelector(sel);
      const s = el && getComputedStyle(el);
      return `${sel}:${s ? s.printColorAdjust || s.webkitPrintColorAdjust : 'none'}`;
    }),
  );
  check(exact.every((x) => x.endsWith(':exact')), `in print the band, the masthead and the number badges print as on screen (${exact.join(', ')})`);
  await dp.emulateMedia({ media: 'screen' });
  await dctx.close();
  // A phone: the options sit on the paper, so their ring stays ink.
  const phoneRing = await cp.evaluate(() => getComputedStyle(document.querySelector('[role=radio][aria-checked=true]')).getPropertyValue('--focus').trim());
  check(phoneRing.toLowerCase() === '#0c0e10', `on a phone the options sit on the paper: their focus ring stays ink (${phoneRing})`);
}

step('customer proposal: the franchise\'s Wisetack link, set by the owner, shows "Check your rate with Wisetack" on the open quote');
const WISETACK = 'https://wisetack.example/apply/sample-franchise';
{
  check((await cp.getByTestId('wisetack-link').count()) === 0 && psql("select count(*) from app_settings where key = 'wisetack_link'") === '0', 'with no Wisetack link set, the quote shows no Wisetack button');
  const wctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await wctx.addCookies([sessionCookie(OWNER)]);
  const wp = await wctx.newPage();
  wp.on('pageerror', (e) => logs.push('OWNER PAGEERROR ' + e.message));
  await wp.goto(BASE + '/admin/business');
  const field = wp.locator('input[name="wisetack_link"]');
  await field.fill('http://wisetack.example/apply/sample-franchise');
  await wp.getByRole('button', { name: 'Save the business profile' }).click();
  await wp.getByText('The Wisetack link must be a web address that starts with https://, such as the one Wisetack gave you.').waitFor({ timeout: 15000 });
  check(psql("select count(*) from app_settings where key = 'wisetack_link'") === '0', 'an http:// link is refused in a plain sentence, and nothing is saved');
  await field.fill(WISETACK);
  await wp.getByRole('button', { name: 'Save the business profile' }).click();
  await waitForDb("select value #>> '{}' from app_settings where key = 'wisetack_link'", WISETACK, 'an https:// link is saved as the business setting wisetack_link');
  await wp.screenshot({ path: SHOTS + '06w-business-wisetack.png', fullPage: true });
  await wctx.close();
  await cp.reload();
  const wt = cp.getByTestId('wisetack-link');
  await wt.waitFor({ timeout: 15000 });
  check(
    (await wt.getAttribute('href')) === WISETACK && (await wt.getAttribute('target')) === '_blank' && (await wt.getAttribute('rel')) === 'noopener noreferrer' && (await wt.innerText()).includes('Check your rate with Wisetack'),
    'the open quote now has "Check your rate with Wisetack", opening the link in a new tab (rel noopener noreferrer)',
  );
  const box = await cp.getByTestId('financing').innerText();
  const quoteFinancing = psql(`select count(*) from quotes q, jsonb_array_elements(q.snapshot->'document'->'options') o where q.estimate_id = '${estId}' and o->'financing' is not null and o->>'financing' <> 'null'`) !== '0';
  check(quoteFinancing || !/\$|APR|%/.test(box), `the button adds no figure, rate or term the quote does not carry: "${box.replace(/\s+/g, ' ')}"`);
  await cp.waitForLoadState('networkidle');
}

step('customer proposal: screenshots of the open quote (390 px and desktop, light and dark)');
const CUST = SHOTS + 'custsheet-';
/** Opens a link in a fresh context and saves its top, and (open quotes) the options and the signing area. */
const custShots = async (link, name, { open = true } = {}) => {
  for (const [size, opts] of [['390', phone], ['desktop', { viewport: { width: 1280, height: 900 } }]]) {
    for (const scheme of ['light', 'dark']) {
      const sc = await browser.newContext({ ...opts, colorScheme: scheme });
      const sp = await sc.newPage();
      sp.on('pageerror', (e) => logs.push(`CUSTOMER SHOTS PAGEERROR ${e.message}`));
      await sp.goto(link);
      await sp.waitForTimeout(500);
      if (size === '390') check(await fits390(sp), `${name} ${scheme}: fits a 390 px phone`);
      await sp.screenshot({ path: `${CUST}${name}-${size}-${scheme}-top.png` });
      if (open) {
        // Scrolled to the top of the screen: the heading can already be "in view" under the sticky sign
        // bar, where scrollIntoViewIfNeeded would leave the page where it is.
        for (const [id, shot] of [['options-heading', 'options'], ['sign', 'sign']]) {
          await sp.evaluate((el) => {
            document.getElementById(el)?.scrollIntoView({ block: 'start', behavior: 'instant' });
            window.scrollBy({ top: -16, behavior: 'instant' });
          }, id);
          await sp.waitForTimeout(150);
          await sp.screenshot({ path: `${CUST}${name}-${size}-${scheme}-${shot}.png` });
        }
      }
      await sc.close();
    }
  }
};
await custShots(link, 'open-quote');
await cp.getByRole('button', { name: 'Review and sign' }).click();
check(await cp.waitForFunction(() => document.activeElement?.getAttribute('autocomplete') === 'name', null, { timeout: 5000 }).then(() => true, () => false), 'Review and sign takes the customer to the name field');
await cp.getByLabel(/full name/i).fill('Pat Lee');
const canvas = cp.locator('canvas');
await canvas.scrollIntoViewIfNeeded();
const box = await canvas.boundingBox();
await cp.mouse.move(box.x + 20, box.y + box.height / 2);
await cp.mouse.down();
for (let i = 1; i <= 12; i++) await cp.mouse.move(box.x + 20 + i * 20, box.y + box.height / 2 + (i % 2 ? -15 : 15));
await cp.mouse.up();
await cp.getByRole('checkbox').check();
await cp.getByRole('button', { name: /^Sign and accept/ }).click();
// The thank-you heading (the quote's terms also say "signed", so plain text would match too early).
await cp.getByRole('heading', { name: /thank you/i }).waitFor({ timeout: 30000 });
await cp.screenshot({ path: SHOTS + '07-signed.png', fullPage: true });
await custShots(link, 'signed-thank-you', { open: false });
check((await cp.getByTestId('wisetack-link').count()) === 0, 'the thank-you shows no Wisetack button: the quote is signed');
{
  // Email is not set up in this stack, so nothing says it was emailed (L33); the price is whole dollars (L8).
  const thanks = await cp.locator('main').innerText();
  check(thanks.includes('Download your signed copy below.') && !/emailed/i.test(thanks), 'with email not set up, the thank-you page points to the download, not to an email');
  check(/You accepted .* for \$[\d,]+\. /.test(thanks) && !/\$[\d,]+\.\d\d/.test(thanks), 'and reads the price in whole dollars');
}

step('customer proposal: a long unbroken word wraps on a 390 px phone: an area name over its price, an option\'s bullet, the notes, the estimator\'s email (open and closed), the name typed on the thank-you');
{
  // Two quotes of a made-up customer, copies of the signed quote's document with one long word for every
  // area, every option's bullets (the owner's own words: a long link or product code) and the notes: one
  // open, one signed by a name with a long word. Removed again after, so nothing
  // below counts them.
  const { createHash } = await import('node:crypto');
  const LC = '7d000000-0000-4000-8000-0000000000c1';
  const LE = '7d000000-0000-4000-8000-0000000000e1';
  const tokens = ['L'.repeat(42) + 'o', 'L'.repeat(42) + 's'];
  const hash = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
  const AREA = 'Thermalenvelopeoptimizationworkshop';
  const NAME = 'Kit Samplesamplesamplesamplesampleson-Sample';
  const BULLET = 'energystar.gov/campaign/seal_insulate/superlongunbrokenproductcode';
  // The estimator's email: a long address on its own line, never under the Email button or off the phone.
  const ESTIMATOR_EMAIL = 'bartholomew.estimatorsonfieldington@example.com';
  const doc = `jsonb_set(jsonb_set(regexp_replace(regexp_replace(snapshot::text, '"areaName": "[^"]+"', '"areaName": "${AREA}"', 'g'), '"bullets": \\[[^\\]]*\\]', '"bullets": ["${BULLET}"]', 'g')::jsonb, '{document,notes}', '"Pleasekeepthegaragedoorunlockedforthecrewonthemorningoftheinstall"'), '{document,estimator,email}', '"${ESTIMATOR_EMAIL}"')`;
  const lq = (id, v, token, status, signed) =>
    `insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_at, sent_by, sent_to_email, signed_at, signed_tier, signed_price, signer_name) ` +
    `select '${id}', '${LE}', ${v}, '${status}', '${LE}/v${v}.pdf', pdf_sha256, ${doc}, '${hash(token)}', now() + interval '20 days', now() - interval '1 day', '${OWNER.id}', 'long.sample@example.com', ` +
    (signed ? `now(), signed_tier, signed_price, '${NAME}' ` : 'null, null, null, null ') +
    `from quotes where status = 'signed'; `;
  psql(
    `insert into customers (id, first_name, last_name, email, phone) values ('${LC}', 'Long', 'Sample', 'long.sample@example.com', '(555) 010-0143'); ` +
      `insert into properties (id, customer_id, street, city, zip) values ('7d000000-0000-4000-8000-0000000000d1', '${LC}', '14 Example Rd', 'Newark', '19711'); ` +
      `insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash) ` +
      `select '${LE}', '${LC}', '7d000000-0000-4000-8000-0000000000d1', '${OWNER.id}', 'draft', id, '{}', 'e2e-long-words' from coefficient_sets where status = 'active'; ` +
      lq('7d000000-0000-4000-8000-0000000000a1', 1, tokens[0], 'sent', false) +
      lq('7d000000-0000-4000-8000-0000000000a2', 2, tokens[1], 'signed', true),
  );
  const lctx = await browser.newContext(phone);
  const lp = await lctx.newPage();
  lp.on('pageerror', (e) => logs.push('LONG WORDS PAGEERROR ' + e.message));
  await lp.goto(BASE + '/q/' + tokens[0]);
  await lp.getByTestId('work-list').waitFor();
  check((await lp.getByTestId('work-list').innerText()).toLowerCase().includes(AREA.toLowerCase()), 'the open quote lists the area by its long name');
  const overlap = await lp.evaluate(() => {
    const li = document.querySelector('[data-testid=work-list] li[data-line] .sign-label')?.closest('li');
    if (!li) return 'no line';
    const label = li.querySelector('.sign-label').getBoundingClientRect();
    const priceBox = li.lastElementChild.getBoundingClientRect();
    return label.right <= priceBox.left + 0.5 ? 'clear' : `label ends at ${label.right}, price starts at ${priceBox.left}`;
  });
  check((await fits390(lp)) && overlap === 'clear', `the long area name wraps: the page stays 390 px wide and the name stays clear of its price (${overlap})`);
  const cards = await lp.locator('[role=radio]').evaluateAll((els) => els.map((e) => ({ text: e.innerText, right: e.getBoundingClientRect().right })));
  const wide = await lp.evaluate(() => ({ inner: window.innerWidth, scroll: document.documentElement.scrollWidth }));
  check(
    cards.length > 0 && cards.every((c) => c.text.includes(BULLET) && c.right <= 390) && (await fits390(lp)),
    `a long word in an option's bullet wraps inside its card: every card ends within the 390 px phone and the page stays 390 wide (${JSON.stringify(wide)}, cards end at ${cards.map((c) => Math.round(c.right)).join(', ')})`,
  );
  /** The estimator's email in each contact card shown: its text, and whether it ends left of its Email button and inside its card. */
  const estimatorEmail = () =>
    lp.evaluate(() =>
      [...document.querySelectorAll('section[aria-labelledby^="contact-heading"]')]
        .filter((s) => s.getBoundingClientRect().width > 0)
        .map((s) => {
          const li = s.querySelector('li');
          const link = [...li.querySelectorAll('a[href^="mailto:"]')].find((a) => !a.getAttribute('aria-label'));
          const [l, b, c] = [link, li.querySelector('a[aria-label^="Email"]'), s].map((e) => e.getBoundingClientRect());
          return { text: link.textContent, clear: l.right <= b.left + 0.5 && l.right <= c.right + 0.5, link: [Math.round(l.left), Math.round(l.right), Math.round(l.height)], button: [Math.round(b.left), Math.round(b.right)] };
        }),
    );
  const openEmail = await estimatorEmail();
  check(
    openEmail.length > 0 && openEmail.every((e) => e.text === ESTIMATOR_EMAIL && e.clear && e.link[2] >= 48) && (await fits390(lp)),
    `a long estimator email wraps on its own line: left of the Email button, inside its card, a 48 px target, the page 390 px wide (${JSON.stringify(openEmail)})`,
  );
  await lp.screenshot({ path: SHOTS + 'custsheet-long-words-open-390.png', fullPage: true });
  await lp.goto(BASE + '/q/' + tokens[1]);
  await lp.getByRole('heading', { name: /thank you/i }).waitFor();
  check((await fits390(lp)) && (await lp.locator('h1').innerText()).includes('Samplesamplesamplesamplesampleson'), 'the thank-you title with a long name wraps on the band: the page stays 390 px wide');
  const thanksEmail = await estimatorEmail();
  check(
    thanksEmail.length > 0 && thanksEmail.every((e) => e.text === ESTIMATOR_EMAIL && e.clear) && (await fits390(lp)),
    `and on the thank-you (a closed quote) too (${JSON.stringify(thanksEmail)})`,
  );
  await lp.locator('section[aria-labelledby^="contact-heading"]:visible').first().screenshot({ path: SHOTS + 'custsheet-long-email-thanks-390.png' });
  await lp.screenshot({ path: SHOTS + 'custsheet-long-words-thanks-390.png', fullPage: true });
  await lctx.close();
  psql(`delete from quotes where estimate_id = '${LE}'; delete from estimates where id = '${LE}'; delete from properties where customer_id = '${LC}'; delete from customers where id = '${LC}'`);
  check(psql(`select count(*) from quotes where estimate_id = '${LE}'`) === '0', 'the two long-word quotes are removed again');
}

step('the phone hears of the signature: signed, read-only, the change not applied; the other estimate syncs (L35)');
signedPushStep = true;
await ctx.setOffline(false);
offlineStep = false;
await page.evaluate(() => window.dispatchEvent(new Event('online')));
await waitForDb("select count(*) from estimates e join customers c on c.id = e.customer_id where c.last_name = 'Pending'", '1', 'the estimate made offline still syncs');
await page.locator('button[data-status=signed]', { hasText: 'Pat Lee' }).waitFor({ timeout: 15000 });
await page.locator('button[data-status=signed]', { hasText: 'Pat Lee' }).click();
await page.getByText('The customer signed this quote.').waitFor({ timeout: 15000 });
{
  const main = await page.locator('main').innerText();
  check(main.includes('It is read-only. Your unsent change was not applied.'), 'the phone shows the signed quote, read-only, and says the change was not applied');
  check(!main.includes('changed on another device') && !main.includes('Keep mine'), 'no false "changed on another device"');
  check(
    psql(`select status || ':' || (coalesce(notes, '') || coalesce(client_doc->>'notes', '') not like '%garage too%') from estimates where id = '${estId}'`) === 'signed:true',
    'the office copy stays as signed, without the unsent change',
  );
}
await page.screenshot({ path: SHOTS + '07b-phone-signed-locked.png' });
await page.getByRole('button', { name: 'Back to estimates' }).click();
signedPushStep = false;

step('db checks after signing');
check(psql("select count(*) from estimate_lines where is_overridden and override_reason like 'Low clearance%'") !== '0', 'overridden line synced with its reason');
check(psql("select count(*) from deviation_flags where ack_note like 'Knee walls%'") !== '0', 'deviation flag stored with the explanation');
check(psql("select count(*) from jobs") === '1', 'signing created a job');
console.log('  estimate:', psql("select status, selected_tier from estimates"));
console.log('  quote:', psql("select version, status, signed_tier, signed_price, signer_name, signed_pdf_path is not null from quotes"));
check(psql("select esign_audit->>'consentText' like '%(ESIGN Act and Delaware UETA)%' from quotes where status = 'signed'") === 't', 'the e-sign record keeps the sentence the customer agreed to');
{
  // Review B flow-B3: a request still waiting on an estimate the customer signed is not decided, and
  // the owner's queue does not show it.
  const signedEst = psql("select estimate_id from quotes where status = 'signed' limit 1");
  psql(`insert into price_approvals (estimate_id, tier, price, model_price, below_floor, loaded_cost, requested_by) values ('${signedEst}', 'best', 9999, 9000, false, 1000, '${EST.id}')`);
  const stale = psql(`select id from price_approvals where estimate_id = '${signedEst}' and status = 'pending'`);
  const octx3 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await octx3.addCookies([sessionCookie(OWNER)]);
  const res = await octx3.request.patch(BASE + `/api/approvals/${stale}`, { data: { decision: 'approved' } });
  const body = await res.json();
  check(res.status() === 409 && body.error === 'signed' && body.message === 'The customer already signed this quote.', `deciding a request on a signed estimate: ${res.status()} ${body.error}`);
  const qp = await octx3.newPage();
  await qp.goto(BASE + '/estimates');
  check((await qp.getByRole('list', { name: 'Prices waiting for approval' }).count()) === 0, "the owner's queue leaves it out (no 'Needs you' for a signed quote)");
  check(psql(`select status from price_approvals where id = '${stale}'`) === 'pending', 'and it was not decided');
  await octx3.close();
}
console.log('  events:', psql("select string_agg(event, ',' order by id) from quote_events"));
console.log('  audit:', psql("select string_agg(distinct action, ',') from audit_log where action like '%.%'"));

step('satellite roof lookup from the address');
/** Every lookup the Roof Takeoff stand-in was paid for, oldest first. */
const roofCalls = () => {
  try {
    return execSync(`cat ${process.env.E2E_STORAGE}/roof-calls.log`).toString().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
const roofImageLoaded = () => page.waitForFunction(() => { const i = document.querySelector('[role=dialog] img'); return i && i.complete && i.naturalWidth === 1280; });
// P1-G: the printed report is made only for paper. The browser's own print (beforeprint) puts it on
// the page with the numbers as they are then, and afterprint takes it off again; so every check of
// the paper puts it on first (and again after a change: it is not kept up to date between prints).
const onPaper = () => page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
const offPaper = () => page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
const paperPhoto = () => page.waitForFunction(() => document.querySelector('#roof-report img')?.getAttribute('src')?.startsWith('data:image/jpeg'), null, { timeout: 15000 });
/**
 * window.print as a stand-in: what the print dialog would capture (the page title for the PDF's
 * name, and whether the report was on the page with its photo painted), then afterprint.
 */
const stubPrint = () =>
  page.evaluate(() => {
    window.__printedAs = undefined;
    window.print = () => {
      window.__printedAs = document.title;
      const img = document.querySelector('#roof-report img');
      window.__paperAtPrint = Boolean(img && img.getAttribute('src')?.startsWith('data:image/jpeg') && img.complete && img.naturalWidth === 960);
      window.dispatchEvent(new Event('afterprint'));
    };
  });
const printedAs = async () => {
  await page.waitForFunction(() => window.__printedAs !== undefined, null, { timeout: 15000 });
  return page.evaluate(() => window.__printedAs);
};
await page.goto(BASE + '/field');
await page.getByRole('heading', { name: 'Estimates' }).waitFor();
await page.getByRole('button', { name: 'New estimate', exact: true }).click();
await page.getByLabel('First name').fill('Robin');
await page.getByLabel('Last name').fill('Roof');
await page.getByLabel('Street address').fill('12 Elkton Rd');
await page.getByRole('button', { name: 'Next' }).click();
await page.getByRole('button', { name: '+ Attic' }).click();
const lookupButton = page.getByRole('button', { name: /Look up from the address/ });
check(await lookupButton.isDisabled(), 'the lookup waits for a whole address');
check((await page.getByText(/Fill in the street, city, state and ZIP first/).count()) === 1, 'and says why');
await page.getByRole('button', { name: 'Customer' }).first().click();
await page.getByLabel('ZIP').fill('19711');
await page.getByRole('button', { name: 'Next' }).click();
await lookupButton.waitFor();
await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Look up from the address') && !b.disabled));
await page.screenshot({ path: SHOTS + '03c-roof-button.png', fullPage: true });
await lookupButton.click();
const roof = page.getByRole('dialog', { name: /Roof lookup for / });
const focusIs = (fn) => page.waitForFunction(fn, null, { timeout: 3000 }).then(() => true, () => false);
check(await focusIs(() => document.activeElement?.getAttribute('role') === 'dialog'), 'focus moves into the sheet when it opens');
/** The element at the middle of a locator's box, as a hit test would find it (P0-A: Stop was under the tab bar). */
const hitAtCentre = (loc) =>
  loc.boundingBox().then((b) =>
    page.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        const toast = el?.closest('[role=status]');
        if (toast) return `a toast: ${toast.textContent.trim()}`;
        return el?.closest('button')?.textContent?.trim() ?? `${el?.tagName ?? 'nothing'} ${el?.getAttribute('class') ?? ''}`.trim().slice(0, 80);
      },
      { x: b.x + b.width / 2, y: b.y + b.height / 2 },
    ),
  );
/** Waits for a toast with Undo from an earlier step to go (it stays 8 s, over whatever is above the dock). */
const noToast = () => page.waitForFunction(() => ![...document.querySelectorAll('[role=status]')].some((s) => s.querySelector('button')), null, { timeout: 10000 }).catch(() => undefined);
/** While a lookup runs: no number from an earlier result and no Use or Start to tap (P0-A). */
const nothingStale = async (scope) =>
  !/ATTIC FLOOR/.test(await scope.innerText()) && (await scope.getByRole('button', { name: /^(Use |Start an estimate here)/ }).evaluateAll((els) => els.filter((e) => !e.disabled).length)) === 0;
/**
 * A spot inside face `n` on the photo that a finger can reach (inside its shape, not under a corner
 * chip), nearest its middle, in page pixels (P0-B: a tap on a face counts it or leaves it out).
 */
const faceSpot = (n) =>
  page.evaluate((n) => {
    const poly = document.querySelector(`svg polygon[data-face="${n}"], svg [data-face="${n}"] polygon`);
    if (!poly) return null;
    const box = poly.getBBox();
    const ctm = poly.getScreenCTM();
    const spots = [];
    for (let i = 1; i < 12; i++)
      for (let j = 1; j < 12; j++) {
        const x = box.x + (box.width * i) / 12;
        const y = box.y + (box.height * j) / 12;
        if (!poly.isPointInFill(new DOMPoint(x, y))) continue;
        const p = new DOMPoint(x, y).matrixTransform(ctm);
        spots.push({ x: p.x, y: p.y, d: Math.hypot(i - 6, j - 6) });
      }
    spots.sort((a, b) => a.d - b.d);
    const ok = spots.find((p) => {
      const el = document.elementFromPoint(p.x, p.y);
      return el && el.closest('[data-testid="roof-frame"]') && !el.closest('[data-no-gesture]');
    });
    return ok ? { x: ok.x, y: ok.y } : null;
  }, n);
/**
 * The photo under the roof lines (P2-C): with a contract 1.3 answer, Google's own photo (the one the
 * roof was measured on), inline with the lookup and placed by its outer edges, the outline on it;
 * else the map photo alone. `scope` is the sheet or the page.
 */
const basePhoto = async (scope, within = '[role=dialog]') => {
  // Google's photo loads from the lookup itself, then the lines go on.
  await page
    .waitForFunction((w) => {
      const frame = document.querySelector(`${w} [data-testid="roof-frame"]`);
      const own = frame?.querySelector('img[data-testid="roof-orthophoto"]');
      return frame && frame.querySelector('svg [data-outline] polygon') && (!own || (own.complete && own.naturalWidth > 0));
    }, within, { timeout: 10000 })
    .catch(() => undefined);
  return scope.locator('[data-testid="roof-frame"]').first().evaluate((frame) => {
    const own = frame.querySelector('img[data-testid="roof-orthophoto"]');
    const ring = frame.querySelector('svg [data-outline] polygon');
    const a = own?.getBoundingClientRect();
    const b = ring?.getBoundingClientRect();
    return {
      base: frame.getAttribute('data-base'),
      own: own ? { loaded: own.complete && own.naturalWidth > 0, inline: /^data:image\/(jpeg|png);base64,/.test(own.getAttribute('src') ?? '') } : null,
      // The outline lies on Google's photo (its bounds hold the roof).
      under: Boolean(a && b && b.left >= a.left - 1 && b.right <= a.right + 1 && b.top >= a.top - 1 && b.bottom <= a.bottom + 1),
      mapPhoto: frame.querySelector('img[alt^="Aerial photo"]')?.naturalWidth ?? 0,
    };
  });
};
/** Opens a part of the roof in the list under Adjust, so its face switches show (P0-C). */
const openPart = async (scope, name) => {
  const b = scope.getByRole('button', { name: `${name}: each face` });
  if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click();
};
check((await hitAtCentre(roof.getByRole('button', { name: 'Stop' }))) === 'Stop', 'Stop is in the dock: a tap on its middle reaches it');
check(await nothingStale(roof), 'while the lookup runs there are no numbers and no Use');
await roof.getByRole('button', { name: 'Stop' }).click();
await roof.getByRole('button', { name: 'Look up', exact: true }).waitFor();
check(true, 'Stop ends a lookup that is running');
check((await roof.locator('[role=status]').innerText()) === '', 'the status line is empty once stopped');
check((await roof.getByText('Lookup stopped.', { exact: true }).count()) === 1 && (await roof.locator('[role=status]', { hasText: 'Lookup stopped.' }).count()) === 0, 'and "Lookup stopped." shows, outside the status line');
await roof.getByRole('button', { name: 'Look up', exact: true }).click();
await roof.getByRole('button', { name: 'Stop' }).waitFor();
check((await roof.locator('[role=status]').innerText()) === 'Looking up 12 Elkton Rd, Newark, DE 19711.', 'screen readers hear what is being looked up');
check((await roof.locator('[role=status]').evaluate((el) => getComputedStyle(el).display)) !== 'contents', 'the live region is a real box');
check(await roof.getByText(/^\d+s$/).evaluate((el) => el.closest('[aria-hidden=true]') !== null), 'the seconds counter is hidden from screen readers');
await page.screenshot({ path: SHOTS + '03d-roof-running.png' });
await roof.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 30000 });
await roofImageLoaded();
check((await roof.locator('[role=status]').innerText()) === 'Found the roof.', 'and then that the roof was found (not every number)');
check(await focusIs(() => document.activeElement?.id === 'roof-result-head'), 'after the lookup, focus is on the result heading (P0-A)');
const roofLast = JSON.parse(execSync(`cat ${process.env.E2E_STORAGE}/roof-last.json`).toString());
check(roofLast.address === '12 Elkton Rd, Newark, DE 19711' && roofLast.key, 'Roof Takeoff is asked for the whole address with the partner key: ' + roofLast.address);
check(roofLast.aroundM === '30', `and for Google's files 30 m around the house, to see a detached garage (contract 1.3 aroundM): ${roofLast.aroundM}`);
{
  // P2-C: the stand-in answers 12 Elkton Rd the contract 1.3 way, with Google's own photo of it.
  const b = await basePhoto(roof);
  check(
    b.base === 'solar' && b.own?.loaded && b.own.inline && b.under && b.mapPhoto === 1280,
    `contract 1.3: Google's own photo is the base under the lines, inline with the lookup and placed by its bounds (the outline on it), the map photo behind it (P2-C): ${JSON.stringify(b)}`,
  );
  check((await roof.locator('[data-source-photo="solar"]').innerText()) === 'Aerial photo · Jun 2023', "the source line gives that photo's date");
}
const paidOnce = roofCalls().length;
// The numbers are in the dock now (P0-A): "Which number to use" above Use.
const roofDock = roof.locator('[data-dock]');
const dockText = async () => (await roofDock.innerText()).replace(/\s+/g, ' ');
/**
 * The first result screen (P0-A): the photo, then "Right house" above the dock (a tap on its middle
 * reaches it), and the attic floor and roof deck in the dock (above its Actions region), all inside
 * the viewport.
 */
const firstScreen = async (scope, what, { tappable = true } = {}) => {
  const vh = page.viewportSize().height;
  const photoBox = await scope.locator('img[alt^="Aerial photo"]').first().boundingBox();
  const rightButton = scope.getByRole('button', { name: 'Right house', exact: true });
  const right = await rightButton.boundingBox();
  const dock = await scope.locator('[data-dock]').boundingBox();
  const actions = await scope.getByRole('region', { name: 'Actions' }).boundingBox();
  const gauges = await scope.locator('[data-dock] [data-gauge="floor"], [data-dock] [data-gauge="deck"], [data-dock] [role=radio]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
  const inView = (b) => b.y >= 0 && b.y + b.height <= vh + 0.5;
  check(
    photoBox && right && dock && actions && gauges.length === 2 && photoBox.y < right.y && inView(right) && right.y + right.height <= dock.y && gauges.every((g) => inView(g) && g.y + g.height <= actions.y + 0.5),
    `${what} at ${page.viewportSize().width}x${vh}: the photo, "Right house" above the dock, and the attic floor and roof deck in the dock above its actions, all on the first screen`,
  );
  if (tappable) {
    const hit = await hitAtCentre(rightButton);
    check(hit === 'Right house', `${what} at ${page.viewportSize().width}x${vh}: a tap on the middle of "Right house" reaches it (${hit})`);
  }
};
// The very first result view, with the lower-roof question still open (P0-A), on both phone sizes.
await roof.evaluate((d) => d.scrollTo(0, 0));
await firstScreen(roof, 'the area sheet, first result view');
await page.setViewportSize({ width: 375, height: 667 });
await roof.evaluate((d) => d.scrollTo(0, 0));
await firstScreen(roof, 'the area sheet, first result view');
await page.screenshot({ path: SHOTS + '03d2-roof-first-view-375x667.png' });
await page.setViewportSize(phone.viewport);
await roof.evaluate((d) => d.scrollTo(0, 0));
// P0-C: the garage (faces 3-4, a lower roof) is no longer counted silently. Until the estimator says
// what is under it, it is out of the numbers (attic floor 1,450, roof deck 1,620 at 12"), one card
// asks about it under the house check, and Use waits. (Was: "Lower roof: garage, porch or addition?"
// on three face rows, and 1,970 / 2,170 counting the garage.)
check(
  /ATTIC FLOOR 1,450 SQ FT/.test(await dockText()) && /ROOF DECK 1,620 SQ FT/.test(await dockText()),
  'the first readout leaves the lower roof out until it is answered: attic floor 1,450, roof deck 1,620',
);
// Open issue 3 (wave 2): the lower roof is said by one number, its floor inside the walls (was "about
// 580 sq ft" here and on its pill, "+520 sq ft" in the dock and the Garage area).
const lowerQuestion = roof.getByRole('heading', { name: 'Lower roof · 520 sq ft inside the walls: what is under it?' });
check((await lowerQuestion.count()) === 1 && (await roof.getByText('Lower roof: garage, porch or addition?').count()) === 0, 'one question card for the lower roof, under the house check: "Lower roof · 520 sq ft inside the walls: what is under it?"');
// The dock says one thing at a time, the house first (RoofLookup.tsx: the house, then a lower roof
// nobody has answered): its "+520 sq ft lower roof?" line is checked against the pill once the house
// is checked (the tapped roof below).
check(
  (await roof.locator('svg [data-pill][data-state="ask"]').allTextContents()).join('|') === '520?' &&
    (await roof.locator('[data-dock]').getByRole('button', { name: 'Check the house first: tap Right house.' }).count()) === 1 &&
    (await roof.locator('[data-dock]').getByRole('button', { name: /lower roof\?/ }).count()) === 0 &&
    !/580/.test(await roof.locator('#roof-lower-question').innerText()),
  'the same one number on its pill on the photo ("520?") and in the question, never 580 beside it; the dock asks for the house check first',
);
check(
  (await roof.locator('#roof-lower-question').getByRole('button').allInnerTexts()).map((t) => t.trim()).join(' | ') === 'Garage | Living space | Leave out',
  'with three answers: Garage, Living space, Leave out',
);
check((await roof.locator('svg [data-asking]').count()) === 2 && (await roof.locator('svg [data-edge]').count()) === 0, 'the photo opens on the Insulation view: no roof edges, and the lower roof dashed while it waits for its answer');
check(await roof.getByRole('button', { name: 'Use 1,450 sq ft' }).isDisabled(), 'Use waits for the answer (and the house check)');
await page.screenshot({ path: SHOTS + '03e1-roof-lower-question.png' });
// Review: a tap on the dashed lower roof (to see what it is) asks its question; it no longer answers
// it with one face counted (was: Living space with 1,710, the question gone and Use free).
{
  const spot = await faceSpot(3);
  await page.mouse.click(spot.x, spot.y);
  check(
    (await focusIs(() => document.activeElement?.id === 'roof-lower-question')) &&
      (await lowerQuestion.count()) === 1 &&
      /ATTIC FLOOR 1,450 SQ FT/.test(await dockText()) &&
      (await roof.locator('svg [data-asking]').count()) === 2 &&
      (await roof.getByRole('button', { name: 'Use 1,450 sq ft' }).isDisabled()),
    'a tap on the dashed lower roof brings its question into view: nothing is counted or answered (1,450, Use waits)',
  );
  await roof.evaluate((d) => d.scrollTo(0, 0));
}
// The dock's "why not yet" is a link a gloved finger can hit: 44 px tall.
{
  const link = await roof.locator('[data-dock] [data-blocked-link]').boundingBox();
  check(link && link.height >= 44, `the dock's "why not yet" link is 44 px tall to tap (${link?.height})`);
}
await roof.getByRole('button', { name: 'Living space', exact: true }).click();
// Open issue 2 (wave 2): answered while the house check is open, no toast comes up over it (its Undo
// toast covered "Right house" at 375x667); the dock's number shows the change. The toast with Undo,
// and Tab reaching it in the sheet, are checked below once the house is checked (a face tapped).
await page.waitForTimeout(600);
check(
  (await page.locator('[data-toast-region]', { hasText: /Lower roof|Living space/ }).count()) === 0 && (await page.locator('[data-toast-region] button').count()) === 0 && /ATTIC FLOOR 1,970 SQ FT/.test(await dockText()),
  'answered while the house check is open: no toast over it; the dock goes to 1,970',
);
check(
  /ATTIC FLOOR 1,970 SQ FT Blown-in/.test(await dockText()) && /ROOF DECK 2,170 SQ FT Spray foam/.test(await dockText()),
  'answered Living space: readout tiles in the dock read 1,970 and 2,170 sq ft at a 12" overhang (today\'s numbers), porch left out',
);
check((await lowerQuestion.count()) === 0, 'and the question card goes');
// Review (P0-A): Adjust is one disclosure, closed at first; its closed line says what is set.
const adjustToggle = roof.getByRole('button', { name: /^Adjust/ });
check(
  (await adjustToggle.getAttribute('aria-expanded')) === 'false' &&
    /Eaves 12" · 4 of 5 faces · Footprint 2,340 sq ft · Around the house 184 ft/.test(await adjustToggle.innerText()) &&
    (await roof.getByRole('heading', { name: 'Roof faces' }).count()) === 0 &&
    (await roof.getByText('Aerial photo · Jun 2023').count()) === 1,
  'Adjust starts closed, its line saying what is set (eaves, faces, footprint, the run around the house); the source line stays under it',
);
await adjustToggle.click();
check((await adjustToggle.getAttribute('aria-expanded')) === 'true' && (await roof.getByRole('heading', { name: 'Roof faces' }).count()) === 1, 'opened, it holds the overhang, the faces, what to check on site and Insulation details (and stays open for this visit)');
const roofText = await roof.innerText();
check((await roofDock.getByRole('radiogroup', { name: 'Which number to use' }).count()) === 1 && (await roofDock.locator('[aria-live=polite]').count()) >= 1, 'the dock holds "Which number to use", announced politely when it changes');
check((await roof.getByRole('radio', { name: /Attic floor/ }).getAttribute('aria-checked')) === 'true', 'an attic measured on the floor starts on the attic floor');
check(roofText.includes('Finished attic rooms, cathedral ceilings and knee walls are not in these numbers. Measure them on site.'), 'says the attic numbers leave out finished rooms, cathedral ceilings and knee walls');
// P1-F: an attic's "Check on site" holds the on-site checklist (was the line "Attic access: where it
// is and how big."); a 6/12 roof has no knee-wall prompt, and a roof with no rakes no rake overhang.
check(
  (await roof.locator('[data-checklist]').count()) === 1 &&
    (await roof.getByRole('radiogroup', { name: 'Knee walls' }).count()) === 1 &&
    (await roof.getByRole('radiogroup', { name: 'Finished or cathedral rooms' }).count()) === 1 &&
    (await roof.getByRole('radiogroup', { name: 'Attic access' }).count()) === 1 &&
    !roofText.includes('Attic access: where it is') &&
    !roofText.includes('Steep roof') &&
    (await roof.getByRole('button', { name: /^Rake overhang/ }).count()) === 0,
  "Check on site holds the on-site checklist (knee walls, finished or cathedral rooms, attic access); no knee-wall prompt at 6/12 and no rake overhang on a roof without rakes (P1-F)",
);
// P0-F: roofing squares, bundles, waste, edges and materials left the field screens (they stay on the
// report and in Copy summary). The waste checks that were here (hip 15% to start, cut-up 20%: 29
// squares and 87 bundles, a typed 0%: 24 and 72, a typed 80 kept to 50) are in lib/roof/roofing.test.ts.
check((await roof.getByRole('button', { name: /^More details/ }).count()) === 0 && !/Drip edge|Bundles|Order with/.test(roofText), 'no roofing squares, bundles, drip edge or order on the sheet');
// Open issue 4 (wave 2): the sheet's dock holds its two tiles only at 375 px, so the pitch is under the
// photo, drawn as a reading (sign label and gauge numerals, as in the page's dock), not the end of a line.
check(
  /Footprint 2,340 sq ft · Around the house 184 ft/.test(roofText) &&
    /^PITCH\s*6\/12$/i.test((await roof.locator('#roof-house-check [data-pitch]').innerText()).trim()) &&
    (await roof.locator('#roof-house-check [data-pitch] .gauge-m').count()) === 1,
  'Insulation details: footprint 2,340 sq ft, 184 ft around the house (porch walls left out); main pitch 6/12 under the photo as a reading (the sheet\'s dock holds the two tiles)',
);
check(
  (await roof.locator('#roof-house-check').getByText("Google placed this address roughly, so the white outline may be on a neighbour's house.").count()) === 1,
  'warns when Google placed the address roughly, inside the house check that opens in the row under the photo',
);
check((await roof.getByText('Medium-detail photo: check the pitch on site.').count()) === 1 && (await roof.getByText(/Lower-detail imagery/).count()) === 0, "Roof Takeoff's warnings become the confidence reasons, a medium-detail photo said once (P0-E)");
check((await roof.getByText('Confidence: Check', { exact: true }).count()) === 1, 'one confidence level: Check');
// Answered: the same layout, and nothing over "Right house": a tap on its middle reaches it at both
// sizes (open issue 2: the answer's toast covered it at 375x667, so only the boxes were checked).
await roof.evaluate((d) => d.scrollTo(0, 0));
await firstScreen(roof, 'the area sheet, answered');
await page.setViewportSize({ width: 375, height: 667 });
await roof.evaluate((d) => d.scrollTo(0, 0));
await firstScreen(roof, 'the area sheet, answered');
await page.screenshot({ path: SHOTS + '03e0-roof-result-375x667.png' });
await page.setViewportSize(phone.viewport);
await roof.evaluate((d) => d.scrollTo(0, 0));
const rightHouseBox = await roof.getByRole('button', { name: 'Right house', exact: true }).boundingBox();
const adjustBox = await roof.getByRole('heading', { name: 'Adjust' }).boundingBox();
const facesBox = await roof.getByRole('heading', { name: 'Roof faces' }).boundingBox();
const onSiteBox = await roof.getByRole('heading', { name: 'Check on site' }).boundingBox();
check(adjustBox && facesBox && onSiteBox && rightHouseBox.y < adjustBox.y && adjustBox.y < facesBox.y && facesBox.y < onSiteBox.y, 'then Adjust: the overhang, the faces, what to check on site');
check((await roof.getByText('12 Elkton Rd, Newark, DE 19711, USA').count()) === 1 && (await roof.getByText('Aerial photo · Jun 2023').count()) === 1, "shows the address Google matched, and the photo's month in the source line");
check(
  (await roof.getByText('Good photo', { exact: true }).count()) === 0 && /Photo Jun 2023/.test(await roof.locator('#roof-house-check').innerText()) && (await roof.locator('#roof-house-check [data-pitch]').count()) === 1,
  'no "Good photo" beside "check the pitch": one confidence row (P0-E), the photo and the pitch in it',
);
// P0-C: one row per part of the roof under Adjust, each with one switch; a part's faces show when it is opened.
check(
  (await roof.getByRole('switch', { name: 'Porch or flat roof: over the attic' }).getAttribute('aria-checked')) === 'false' &&
    (await roof.getByRole('switch', { name: 'Lower roof: over the attic' }).getAttribute('aria-checked')) === 'true',
  'the porch starts left out (Roof Takeoff’s choice); the lower roof answered Living space counts',
);
await openPart(roof, 'Porch or flat roof');
check((await roof.getByRole('switch', { name: 'Face 5: over the attic' }).getAttribute('aria-checked')) === 'false', 'opened, the porch shows its face, left out');
check((await roof.getByText('1/12 · flat', { exact: true }).count()) === 1 && (await roof.getByText('Low slope: not for shingles').count()) === 0, 'and the 1/12 porch roof as a plain "1/12 · flat" tag, not a roofing warning');
const useFloor = roof.getByRole('button', { name: 'Use 1,970 sq ft' });
check(await useFloor.isDisabled(), 'Use waits until the estimator checks the house (Google placed it roughly)');
check((await roof.getByRole('button', { name: 'Check the house first: tap Right house.' }).count()) === 1, 'and says so, as a link to the house check');
check((await page.locator(`a[href*="${process.env.MOCK_PORT ?? 54321}"], a[href*="roof-takeoff"]`).count()) === 0 && !/Roof Takeoff site/.test(roofText), 'nothing sends anyone to the Roof Takeoff site any more');
await page.screenshot({ path: SHOTS + '03e-roof-result.png' });
await page.setViewportSize({ width: 390, height: 2600 });
await page.screenshot({ path: SHOTS + '03f-roof-result-full.png' });
await page.emulateMedia({ colorScheme: 'dark' });
await page.screenshot({ path: SHOTS + '03g-roof-result-dark.png' });
await page.emulateMedia({ colorScheme: 'light' });
await page.setViewportSize(phone.viewport);

step('roof takeoff on the area: the Edges view, roofing, materials, print, copy');
/** Scrolls the sheet so `el` sits just under its sticky header (for screenshots). */
const showInSheet = (el) =>
  el.evaluate((node) => {
    const sheet = node.closest('[role=dialog]');
    const header = sheet.querySelector('.sticky');
    sheet.scrollBy(0, node.getBoundingClientRect().top - header.getBoundingClientRect().bottom - 12);
  });
const PDF_PAGES = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
// P0-B: the photo opens on the Insulation view (no edges); the Edges view is one tap in its corner
// ("Faces | Edges", where the "Show roof edges" switch was), with the map key in the photo's frame.
const mapKey = roof.getByRole('list', { name: 'Map key' });
check((await roof.locator('svg [data-edge]').count()) === 0 && (await mapKey.count()) === 0 && (await roof.getByRole('radio', { name: 'Faces' }).getAttribute('aria-checked')) === 'true', 'the photo starts on Faces: no edges and no map key');
await roof.getByRole('radio', { name: 'Edges' }).click();
check(
  (await mapKey.innerText()).replace(/\s+/g, ' ').trim() === 'Roof outline Ridge 50 ft Valley 14 ft Eave 74 ft Pitch break 20 ft Left out',
  "Edges: the map key lists the outline, this roof's edge types with their feet (none it doesn't have), and the shading: " + (await mapKey.innerText()).replace(/\s+/g, ' '),
);
check(
  (await roof.locator('svg [data-edge]').count()) === 4 &&
    (await roof.locator('svg [data-edge="ridge"] polyline').nth(0).getAttribute('stroke')) === '#0C0E10' &&
    (await roof.locator('svg [data-edge="ridge"] polyline').nth(1).getAttribute('stroke')) === '#FF453A' &&
    (await roof.locator('svg [data-edge="eave"] polyline').nth(1).getAttribute('stroke')) === '#6B8CFF',
  'the four edges are drawn on the photo in their colours, each on an ink casing (the eave blue, not the outline\'s white)',
);
check((await roof.locator('svg [data-edge-label]').evaluateAll((els) => els.map((e) => e.getAttribute('data-edge-label')))).includes('50 ft'), 'with their lengths on them (the ridge: 50 ft)');
// The deferred review finding (wave 2): each edge type is also told apart without colour (eave blue and
// rake violet look alike when red-blind): solid, heavier, dashes or dots, the same in the map key.
{
  const lines = await roof.locator('svg [data-edge]').evaluateAll((gs) =>
    gs.map((g) => {
      const line = g.querySelectorAll('polyline')[1];
      return { type: g.getAttribute('data-edge'), dash: line.getAttribute('stroke-dasharray') ?? 'solid', width: line.getAttribute('stroke-width') };
    }),
  );
  const byType = new Map(lines.map((l) => [l.type, `${l.dash}|${l.width}`]));
  const keys = await mapKey.locator('svg[data-edge-key]').evaluateAll((svgs) => svgs.map((v) => `${v.getAttribute('data-edge-key')}=${v.querySelectorAll('line')[1].getAttribute('stroke-dasharray') ?? 'solid'}`));
  check(
    byType.size === 4 && new Set(byType.values()).size === 4 && byType.get('eave') === 'solid|2.5' && /^solid\|3\.75$/.test(byType.get('ridge')) && byType.get('valley') !== 'solid|2.5' && byType.get('break') !== 'solid|2.5',
    `each edge type has its own line, not only its colour (the ridge heavier, the valley dotted, the pitch break dashed): ${[...byType].map(([k, v]) => `${k} ${v}`).join(', ')}`,
  );
  check(
    keys.length === 4 && keys.every((k) => { const [type, dash] = k.split('='); return (byType.get(type) ?? '').startsWith(`${dash}|`); }),
    `and the map key draws each type with the line it has on the photo: ${keys.join(', ')}`,
  );
}
await page.screenshot({ path: SHOTS + '03e3b-roof-edges-view.png' });
await roof.getByRole('radio', { name: 'Faces' }).click();
check((await roof.locator('svg [data-edge]').count()) === 0 && (await mapKey.count()) === 0, 'Faces again: the edges and their key go');
await roof.getByRole('radio', { name: 'Edges' }).click();
await page.setViewportSize({ width: 375, height: 812 });
await showInSheet(roof.locator('img').first());
await page.screenshot({ path: SHOTS + '03e3-roof-edges-375.png' });
await roof.getByRole('radio', { name: 'Faces' }).click();
// P0-F: the Roofing and "Roof edges and materials" sections are gone from the sheet. Their waste
// checks are in lib/roof/roofing.test.ts; the edge feet are in the map key (above) and the
// materials on the printed report (below).
await roof.getByRole('button', { name: 'More actions' }).click();
await page.screenshot({ path: SHOTS + '03e5b-roof-share-375.png' });
check((await roof.getByRole('menuitem').allInnerTexts()).map((t) => t.trim()).join(' | ') === 'Print or save PDF | Copy summary | New lookup', 'the ⋯ menu: Print or save PDF, Copy summary, New lookup');
await page.keyboard.press('Escape');
check((await roof.getByRole('menu').count()) === 0 && (await roof.isVisible()), 'Escape closes the menu, not the sheet');
await page.setViewportSize(phone.viewport);

// Print: the one-page report is the only thing on the page.
const report = page.getByTestId('roof-report');
check(!(await report.isVisible()), 'the report is not on the screen');
check((await report.count()) === 0, 'nor on the page at all until a print: a face toggle never renders it or paints its photo (P1-G)');
await onPaper();
await paperPhoto();
await page.emulateMedia({ media: 'print' });
check((await report.isVisible()) && !(await roof.isVisible()), 'in print, only the report shows');
const reportText = (await report.innerText()).replace(/\s+/g, ' ');
for (const bit of [
  // The brand, every franchise (review B flow-B7, OD12).
  'KOALA INSULATION · ROOF TAKEOFF',
  '12 Elkton Rd, Newark, DE 19711, USA',
  'Medium-detail aerial photo from Jun 2023.',
  'Attic floor 1,970 sq ft',
  'Roof surface 2,560 sq ft',
  'Roof deck over the attic (spray foam) 2,170 sq ft',
  'Footprint (to the drip edge) 2,340 sq ft',
  'Wall run 184 ft',
  'Low slope (under 2/12, not shingles) 160 sq ft',
  'Squares (2/12 and up) 24.0',
  'Order with 15% waste 27⅔ sq · 83 bundles',
  'Main pitch 6/12',
  'Attic floor: Roof outline minus a 12" overhang all the way around, without face 5.',
  '5 1/12 (low slope) faces south 160 No',
  'Ridge 50',
  'Drip edge Eaves + rakes 75',
  // The materials, on paper only now (P0-F).
  'Starter strip Eaves 75',
  'Ridge cap Ridges + hips 50',
  "Not confirmed: Google placed this address roughly, so the outline may be on a neighbour's house.",
  'Estimates from Google aerial imagery. Verify on site.',
]) {
  check(reportText.includes(bit), `the report says "${bit}"`);
}
check(/Looked up [A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M\./.test(reportText), 'and when it was looked up');
check(!/photo below|white outline/.test(reportText), 'in words for paper (no "photo below")');
check((await report.locator('img').evaluate((img) => img.complete && img.naturalWidth === 960)), 'the photo is painted into the report with its outline and edges');
await page.setViewportSize({ width: 816, height: 1056 });
await page.screenshot({ path: SHOTS + '03e6-roof-print-letter.png', fullPage: true });
await page.setViewportSize({ width: 375, height: 812 });
await page.screenshot({ path: SHOTS + '03e7-roof-print-375.png', fullPage: true });
await page.setViewportSize(phone.viewport);
const areaPdf = await page.pdf({ path: SHOTS + 'roof-report-area.pdf', format: 'Letter', printBackground: true });
check(PDF_PAGES(areaPdf) === 1, 'the report prints on one letter page');
await page.emulateMedia({ media: 'screen' });
check(!(await report.isVisible()) && (await roof.isVisible()), 'back on screen, the sheet shows again');
await offPaper();
check((await report.count()) === 0, 'after the print the report leaves the page again (P1-G)');
// Print or save PDF: the page is named after the house while printing (the saved PDF's file name), then back.
await stubPrint();
const titleBefore = await page.title();
await roof.getByRole('button', { name: 'More actions' }).click();
await roof.getByRole('menuitem', { name: 'Print or save PDF' }).click();
check((await printedAs()) === 'Roof takeoff - 12 Elkton Rd, Newark, DE 19711, USA' && (await page.title()) === titleBefore, 'Print names the PDF after the house, then puts the page title back');
check((await page.evaluate(() => window.__paperAtPrint)) === true, 'Print puts the report on the page with its photo painted before the print dialog opens (P1-G)');
// The report leaves on the page's next render after the print (React's update, not at once).
check(await report.waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), 'and takes it off after');

await roof.getByRole('button', { name: 'More actions' }).click();
await roof.getByRole('menuitem', { name: 'Copy summary' }).click();
// A toast confirms it (above the dock, outside the sheet).
await page.getByText('Summary copied. Paste it into a note, text or email.').waitFor();
const copied = await page.evaluate(() => navigator.clipboard.readText());
check(copied.startsWith('Koala Insulation: roof takeoff\n12 Elkton Rd, Newark, DE 19711, USA\n'), 'Copy summary copies the takeoff as text, under the brand (review B flow-B7)');
check(copied.indexOf('Attic floor: 1,970 sq ft') > 0 && copied.indexOf('Attic floor: 1,970 sq ft') < copied.indexOf('Roof surface'), 'the summary leads with the insulation numbers, the roofing lines below them');
check(
  copied.includes('Order with 15% waste: 27⅔ squares (83 bundles)') &&
    copied.includes('Low-slope roof (under 2/12, not shingles): 160 sq ft') &&
    copied.includes('Materials (rounded up; estimates from aerial data, check on site): drip edge 75 ft') &&
    copied.endsWith('Estimates from Google aerial imagery. Verify on site.') &&
    !copied.includes('photo below'),
  'with the order, the low-slope roof, the materials and the footer, in words for paper',
);
await roof.getByRole('button', { name: 'Right house', exact: true }).click();
check(!(await useFloor.isDisabled()), 'Use works once the estimator says it is the house');
check((await roof.getByText(/Google placed this address roughly/).count()) === 0, 'and the rough-placement warning goes');
// P1-A: the check is kept with the lookup, with who made it and when.
check(
  /Right house · Photo Jun 2023/.test(await roof.locator('#roof-house-check').innerText()) &&
    /^Confirmed today \d{1,2}:\d{2} [AP]M by Eddie$/.test((await roof.locator('[data-house-checked]').innerText()).trim()),
  'the house check says who checked it and when: "Confirmed today 7:30 AM by Eddie"',
);
await waitForDb(
  `select count(*) from roof_lookups where created_by = '${EST.id}' and status = 'done' and address_key = '12 elkton rd newark de 19711' and confirmed_by = '${EST.id}' and confirmed_at > now() - interval '10 minutes'`,
  '1',
  'and it is saved with the lookup, as the estimator who checked it',
);
// P0-B: a face tapped on the photo counts it or leaves it out, the dock follows, and a toast offers Undo.
await roof.evaluate((d) => d.scrollTo(0, 0));
{
  const spot = await faceSpot(3);
  await page.mouse.click(spot.x, spot.y);
  await page.getByText('Face 3 left out · attic floor 1,710', { exact: true }).waitFor({ timeout: 3000 });
  await openPart(roof, 'Lower roof');
  check(
    (await roof.getByRole('switch', { name: 'Face 3: over the attic' }).getAttribute('aria-checked')) === 'false' && /ATTIC FLOOR 1,710 SQ FT/.test(await dockText()),
    'tapping face 3 on the photo leaves it out: its switch is off and the dock goes 1,970 to 1,710, with a toast "Face 3 left out · attic floor 1,710"',
  );
  check((await roof.locator('svg [data-highlight="3"]').count()) === 1, 'and face 3 is picked out on the photo');
  await roof.evaluate((d) => d.scrollTo(0, 0));
  await page.screenshot({ path: SHOTS + '03e1b-roof-face-tapped.png' });
  // The toast offers Undo, and Tab reaches it from inside the modal sheet (review: it was outside its
  // focus trap). Moved here from the lower roof's answer, which no longer has a toast while the house
  // check is open (open issue 2).
  {
    // From the dock's Use (the sheet's last control), so the toast is still up when Tab gets there.
    await roof.getByRole('button', { name: /^Use / }).focus();
    let reached = false;
    for (let i = 0; i < 80 && !reached; i++) {
      await page.keyboard.press('Tab');
      reached = await page.evaluate(() => document.activeElement?.textContent === 'Undo' && document.activeElement.closest('[data-toast-region]') !== null);
    }
    const inSheet = await page.evaluate(() => document.activeElement?.closest('[role=dialog]') !== null || document.activeElement?.closest('[data-toast-region]') !== null);
    check(reached && inSheet, "Tab in the sheet reaches the toast's Undo (and stays in the sheet and its toast)");
    await page.keyboard.press('Tab');
    check(await page.evaluate(() => document.activeElement?.closest('[role=dialog]') !== null), 'and goes on into the sheet from there');
  }
  await page.getByRole('button', { name: 'Undo' }).click();
  check(
    (await roof.getByRole('switch', { name: 'Face 3: over the attic' }).getAttribute('aria-checked')) === 'true' && /ATTIC FLOOR 1,970 SQ FT/.test(await dockText()),
    'Undo puts both back: face 3 on, 1,970',
  );
}
await roof.getByRole('radio', { name: /Roof deck/ }).click();
check(!(await roof.getByRole('button', { name: 'Use 2,170 sq ft' }).isDisabled()), 'choosing the roof deck: Use 2,170 sq ft');
await roof.getByRole('radio', { name: '18"' }).click();
// P0-C: the lower roof is the garage. Its answer changes in its row (was: switching faces 3 and 4 off).
await roof.getByRole('radiogroup', { name: 'Lower roof: what is under it?' }).getByRole('radio', { name: 'Garage' }).click();
check(/ATTIC FLOOR 1,370 SQ FT/.test(await dockText()) && /ROOF DECK 1,530 SQ FT/.test(await dockText()), 'an 18" overhang with the lower roof answered Garage: attic floor 1,370, roof deck 1,530, in the dock');
{
  const garageFaces = await roof.locator('svg [data-face][data-state="garage"]').count();
  const porchOut = await roof.locator('svg [data-face="5"][data-state="out"]').count();
  // Its pill is the garage's key: "Garage 490" (what the Garage area gets), or "Garage" where that has no room.
  const pills = (await roof.locator('svg [data-pill][data-state="garage"]').allTextContents()).join('|');
  check(
    garageFaces === 2 && porchOut === 1 && /^(3\+4 · )?Garage( 490)?$/.test(pills),
    `on the photo the garage is its own: washed with a dotted edge and "Garage 490" (what the Garage area gets), not hatched like the porch left out (${garageFaces} faces, porch ${porchOut}, pill "${pills}")`,
  );
}
check(
  (await roof.getByRole('switch', { name: 'Face 3: over the attic' }).getAttribute('aria-checked')) === 'false' && (await roof.getByRole('switch', { name: 'Face 4: over the attic' }).getAttribute('aria-checked')) === 'false',
  'and its faces are off for the attic',
);
await roof.getByRole('heading', { name: 'Roof faces' }).scrollIntoViewIfNeeded();
await page.screenshot({ path: SHOTS + '03e2-roof-choices.png' });
await roof.getByRole('button', { name: 'Use 1,530 sq ft' }).click();
await roof.waitFor({ state: 'detached' });
check((await page.getByLabel('Square feet').inputValue()) === '1530', 'Use puts the roof deck into the area');
check((await page.getByText(/Square feet set to 1,530 \(roof deck\) from the satellite lookup/).count()) === 1, 'and says so');
check(await focusIs(() => document.activeElement?.textContent?.includes('Look up from the address')), 'focus goes back to the button that opened the sheet');
// P0-D: Use goes through lib/roof/apply. The area comes into view with what was set, and a toast offers Undo.
check(
  (await page.getByText('Square feet 1,530 from satellite', { exact: true }).count()) === 1 && (await page.locator('[role=status]', { hasText: 'Square feet 1,530 from satellite' }).getByRole('button', { name: 'Undo' }).count()) === 1,
  'a toast says "Square feet 1,530 from satellite", with Undo',
);
check(
  await page
    .waitForFunction(() => {
      const r = document.querySelector('[id^="area-"][id$="-roof"]')?.getBoundingClientRect();
      return r && r.top >= 0 && r.bottom <= window.innerHeight;
    }, null, { timeout: 3000 })
    .then(() => true, () => false),
  'the area is scrolled to what was set (it was below the fold)',
);
await page.screenshot({ path: SHOTS + '03e4b-roof-used-toast.png' });
// P1-A: the prep notes stay the estimator's own (Use wrote a machine line into them); where the number
// came from is a small tag on the area and one short line: the number, the eaves, what was left out
// and who checked the house.
check((await page.getByLabel('Prep notes / obstructions').inputValue()) === '', 'the prep notes are unchanged after Use (still empty)');
{
  const source = page.locator('[data-roof-source]');
  const said = ((await source.textContent()) ?? '').replace(/\s+/g, ' ');
  check(
    (await source.count()) === 1 &&
      said.includes('Satellite · Check · Jun 2023') &&
      said.includes('Roof deck 1,530 sq ft, 18" eaves off, faces 3, 4 and 5 left out. House checked by Eddie.'),
    `the area says where its number came from: "Satellite · Check · Jun 2023" and what the number is, what was left out and who checked the house (${said})`,
  );
  await source.scrollIntoViewIfNeeded();
  await page.screenshot({ path: SHOTS + '03e4c-roof-source-tag.png' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: SHOTS + '03e4d-roof-source-tag-dark.png' });
  await page.emulateMedia({ colorScheme: 'light' });
}
await lookupButton.click();
check(
  /ATTIC FLOOR 1,370 SQ FT/.test(await dockText()) &&
    (await roof.getByRole('radio', { name: '18"' }).getAttribute('aria-checked')) === 'true' &&
    (await roof.getByRole('radio', { name: /Roof deck/ }).getAttribute('aria-checked')) === 'true',
  'reopening shows the last result, the choices and the number chosen, without another lookup',
);
await roof.getByRole('button', { name: 'Close' }).click();
await waitForDb(`select count(*) from roof_lookups where created_by = '${EST.id}' and status = 'done' and (result->>'footprintM2')::numeric = 217 and address_key = '12 elkton rd newark de 19711'`, '1', 'the lookup is logged with its result and match key');
await waitForDb(
  `select (choices->>'overhangIn') || ' ' || (choices #>> '{roles,f3-4}') from roof_lookups where created_by = '${EST.id}' and status = 'done' and address_key = '12 elkton rd newark de 19711'`,
  '18 garage',
  'and with the choices: the 18" eaves and the lower roof answered Garage (P1-A)',
);

step('satellite: another area of the same house shares the lookup');
await page.getByRole('button', { name: '+ Walls' }).click();
await page.getByRole('button', { name: /Look up from the address/ }).click();
await roof.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 5000 });
check(roofCalls().length === paidOnce, 'no second paid lookup for the same house');
check((await roof.getByRole('radio', { name: '18"' }).getAttribute('aria-checked')) === 'true', 'the overhang chosen on the attic carries over');
await openPart(roof, 'Lower roof');
check((await roof.getByRole('switch', { name: 'Face 3: count its walls' }).getAttribute('aria-checked')) === 'false', 'and so do the faces left out (the garage, by its answer)');
check(/^WALL RUN\s+Porch and garage walls count unless their faces are off\.\s+108\s+FEET$/.test((await roof.locator('[data-readout]').innerText()).trim()), 'walls show the wall run without the garage and porch: 108 ft');
check((await roof.getByText('Porch and garage walls count unless their faces are off.').count()) >= 1, 'and say which walls count');
await roof.getByRole('switch', { name: 'Face 3: count its walls' }).click();
await roof.getByRole('switch', { name: 'Face 4: count its walls' }).click();
await roof.getByRole('button', { name: 'Use 180 ft as the wall run' }).waitFor();
check(!(await roof.getByRole('button', { name: 'Use 180 ft as the wall run' }).isDisabled()), 'the house was already checked on the attic');
await page.screenshot({ path: SHOTS + '03h-roof-walls.png' });
await roof.getByRole('button', { name: 'Use 180 ft as the wall run' }).click();
await roof.waitFor({ state: 'detached' });
check((await page.getByText(/Wall run set to 180 ft. Add the wall height in Measure/).count()) === 1, 'the wall run goes into Measure, waiting for the height');
check((await page.getByText(/Walls: wall run, \? high/).count()) === 1, 'the walls measurement has the wall run');
await page.getByRole('button', { name: /Edit measurement/ }).click();
const wallSheet = page.getByRole('dialog', { name: /Measure/ });
check((await wallSheet.getByLabel('Total wall length (optional)').inputValue()) === '180', 'Measure shows the 180 ft wall run');
await wallSheet.getByLabel('Average wall height').fill('8');
await wallSheet.getByRole('button', { name: 'Use 1,440 sq ft' }).click();
check((await page.getByLabel('Square feet').inputValue()) === '1440', 'with an 8 ft height: 1,440 sq ft of wall');
await page.screenshot({ path: SHOTS + '03i-roof-walls-applied.png', fullPage: true });
// A broken measurement takes its size back (L26, RF-07): Incomplete, not priced, with Finish measuring.
{
  const wallsHeader = page.getByRole('button', { name: /^Exterior walls/ });
  check((await wallsHeader.getByText('Ready', { exact: true }).count()) === 1, 'the walls area is Ready at 1,440 sq ft');
  await page.getByRole('button', { name: /Edit measurement/ }).click();
  await wallSheet.getByLabel('Average wall height').fill('');
  await wallSheet.getByRole('button', { name: 'Done', exact: true }).click();
  await wallSheet.waitFor({ state: 'detached' });
  check((await page.getByLabel('Square feet').inputValue()) === '', 'height cleared: the 1,440 sq ft go back (the box is empty)');
  check((await wallsHeader.getByText('Incomplete', { exact: true }).count()) === 1 && /0 sq ft, measuring not finished/.test(await wallsHeader.innerText()), 'the area says Incomplete: 0 sq ft, measuring not finished');
  const unfinishedText = "Exterior walls: the measurement isn't finished, so this area isn't priced. Enter the average wall height.";
  check((await page.getByText(unfinishedText).count()) === 1, 'and why it is not priced');
  await page.screenshot({ path: SHOTS + '03i2-walls-measuring-not-finished.png', fullPage: true });
  await page.getByRole('button', { name: 'Finish measuring' }).click();
  // Review B flow-B12: the sheet opens with the cursor in the empty wall height.
  await wallSheet.getByLabel('Average wall height').waitFor();
  await page.waitForFunction(() => document.activeElement instanceof HTMLInputElement && document.activeElement.closest('[data-measure-field="wallHeight"]') !== null, null, { timeout: 5000 }).catch(() => undefined);
  check(await page.evaluate(() => document.activeElement instanceof HTMLInputElement && document.activeElement.closest('[data-measure-field="wallHeight"]') !== null), '"Finish measuring" puts the cursor in Average wall height (was the page body)');
  await page.screenshot({ path: SHOTS + '03i3-finish-measuring-focused.png' });
  await wallSheet.getByLabel('Average wall height').fill('8');
  await wallSheet.getByRole('button', { name: 'Use 1,440 sq ft' }).click();
  check((await page.getByLabel('Square feet').inputValue()) === '1440' && (await page.getByText(unfinishedText).count()) === 0, '"Finish measuring" opens Measure; 8 ft again is 1,440 sq ft');
}
// P1-D: the walls sheet has a wall height (8, 9 or 10 ft) and stories: 8 ft gives what typing 8 ft in
// Measure gave, 1,440 sq ft, and goes into Measure the same way (no new lookup).
{
  await page.getByRole('button', { name: /Look up from the address/ }).click();
  await roof.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 5000 });
  check(
    (await roof.getByRole('button', { name: 'Use 180 ft as the wall run' }).count()) === 1 && (await roof.getByRole('radiogroup', { name: 'Wall height' }).getByRole('radio', { checked: true }).count()) === 0,
    'with no wall height picked, the walls sheet still offers the wall run (the path above)',
  );
  await roof.getByRole('radiogroup', { name: 'Wall height' }).getByRole('radio', { name: '8 ft', exact: true }).click();
  check(
    ((await roof.locator('[data-wall-setup]').innerText()).replace(/\s+/g, ' ')).includes('Wall area ≈ 180 ft × 8 ft = 1,440 sq ft') && (await roof.getByRole('button', { name: 'Use 1,440 sq ft' }).isEnabled()),
    'the wall height at 8 ft: "Wall area ≈ 180 ft × 8 ft = 1,440 sq ft" and Use 1,440 sq ft, what typing 8 ft in Measure gave',
  );
  {
    const steppers = await roof.locator('[data-wall-setup] [role=radio]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    check(steppers.length === 6 && steppers.every((h) => h >= 44), `the height and stories steppers are full tap targets (${steppers.map(Math.round).join(', ')} px)`);
  }
  await page.screenshot({ path: SHOTS + '03i4-roof-walls-height.png' });
  await roof.getByRole('button', { name: 'Use 1,440 sq ft' }).click();
  await roof.waitFor({ state: 'detached' });
  check(
    (await page.getByLabel('Square feet').inputValue()) === '1440' && (await page.getByText(/Walls: wall run, 8 high/).count()) === 1 && roofCalls().length === paidOnce,
    'Use puts the run and the 8 ft height into Measure: 1,440 sq ft, with no new lookup',
  );
}

// P1-E: Measure on an estimate with a satellite lookup. The lookup's footprint and main pitch are
// shown, the pitch is one tap, an attic on the roof deck (spray foam) starts on the Roofline, and a
// gable photo that reads more than 1/12 off the satellite's pitch says so.
step('satellite: Measure shows the lookup, and a roof-deck attic starts on the Roofline');
{
  await noToast();
  const atticCard = page.getByRole('button', { name: /^Attic/ });
  if ((await atticCard.getAttribute('aria-expanded')) !== 'true') await atticCard.click();
  await page.getByRole('button', { name: /Measure this area/ }).click();
  const measure = page.getByRole('dialog', { name: /^Measure/ });
  await measure.getByTestId('satellite-hint').waitFor();
  check((await measure.getByTestId('satellite-hint').innerText()).trim() === 'Satellite: footprint 2,340 · pitch 6/12', 'Measure shows "Satellite: footprint 2,340 · pitch 6/12"');
  check((await measure.getByRole('radio', { name: 'Roofline' }).getAttribute('aria-checked')) === 'true', 'the attic uses the roof deck (spray foam), so its new measurement starts on the Roofline');
  check((await measure.getByTestId('measure-errors').count()) === 0, 'and opens with no warning before any input');
  await measure.getByRole('button', { name: 'Use 6/12 from the satellite' }).click();
  const pitchBox = measure.getByLabel('Roof pitch (rise / 12 or degrees)');
  check((await pitchBox.inputValue()) === '6/12' && (await measure.getByText('×1.118', { exact: true }).count()) === 1, 'one tap puts the satellite pitch in: 6/12 (×1.118), nothing retyped');
  await page.screenshot({ path: SHOTS + '03i4-measure-satellite.png' });
  // A photo of a 12/12 gable against the satellite's 6/12.
  await measure.getByRole('button', { name: 'Pitch from a photo, for the roof pitch' }).click();
  const photoSheet = page.getByRole('dialog', { name: 'Pitch from a photo for the roof pitch' });
  await photoSheet.waitFor();
  const steep = { W: 1600, H: 1200, L: [400, 900], P: [800, 500], R: [1200, 900], tilt: 0 };
  await photoSheet.locator('input[type=file][capture]').setInputFiles({ name: 'steep.png', mimeType: 'image/png', buffer: Buffer.from(await page.evaluate(drawGable, steep), 'base64') });
  const board = photoSheet.getByTestId('pitch-photo');
  await board.waitFor();
  for (const pt of [steep.L, steep.P, steep.R]) {
    const box = await board.boundingBox();
    await page.touchscreen.tap(box.x + (pt[0] * box.width) / steep.W, box.y + (pt[1] * box.height) / steep.H);
  }
  check((await photoSheet.getByTestId('pitch-value').innerText()).replace(/\s+/g, '') === '12.0/12', 'the photo reads 12.0/12');
  check(
    (await photoSheet.getByTestId('satellite-pitch-note').innerText()).trim() === 'The satellite lookup reads 6/12 for the main roof. Check this gable is on the main roof and the photo is straight on.',
    "more than 1/12 off the satellite's 6/12: the photo sheet says to check the gable",
  );
  await photoSheet.getByTestId('satellite-pitch-note').scrollIntoViewIfNeeded();
  await page.screenshot({ path: SHOTS + '03i5-pitch-photo-vs-satellite.png' });
  await photoSheet.getByRole('button', { name: 'Cancel' }).click();
  await photoSheet.waitFor({ state: 'detached' });
  check((await pitchBox.inputValue()) === '6/12', 'Cancel keeps the satellite pitch');
  // The footprint isn't drawn yet: the first Done says what is left and keeps Measure open.
  await measure.getByRole('button', { name: 'Done', exact: true }).click();
  check(
    (await measure.isVisible()) && (await measure.getByTestId('measure-errors').getByText('Enter A (width).', { exact: true }).count()) === 1,
    'the first Done on an unfinished measurement shows what is left (the footprint sizes) and keeps Measure open',
  );
  // The attic as it was: no measurement, and its 1,530 sq ft from the satellite.
  await measure.getByRole('button', { name: 'Remove this measurement' }).click();
  await measure.waitFor({ state: 'detached' });
  check((await page.getByLabel('Square feet').inputValue()) === '1530', 'removing the measurement leaves the 1,530 sq ft from the satellite');
}

// P0-C: the garage area starts on the part of the roof answered Garage (was: every face off, then
// "Turn on the garage's roof faces" twice). Its readout and Use need no face switching.
step('satellite: a garage starts on the lower roof answered Garage');
await page.getByRole('button', { name: '+ Garage' }).click();
await page.getByRole('button', { name: /Look up from the address/ }).click();
await roof.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 5000 });
check(roofCalls().length === paidOnce, 'still no second paid lookup');
check(/^GARAGE CEILING\s+From the roof faces turned on below\.\s+490\s+SQUARE FEET$/.test((await roof.locator('[data-readout]').innerText()).trim()), 'the garage opens on the lower roof answered Garage at 18": 490 sq ft');
check(await roof.getByRole('button', { name: 'Use 490 sq ft' }).isEnabled(), 'ready to use, with no face switching');
const garageParts = await roof.getByRole('switch', { name: /: part of the garage$/ }).evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}=${e.getAttribute('aria-checked')}`));
check(
  garageParts.join(', ') === 'Main roof: part of the garage=false, Lower roof: part of the garage=true, Porch or flat roof: part of the garage=false',
  "only the garage's part is on for the garage: " + garageParts.join(', '),
);
await openPart(roof, 'Main roof');
check((await roof.getByRole('switch', { name: 'Face 1: part of the garage' }).getAttribute('aria-checked')) === 'false', "the house's faces stay off for the garage");
await page.screenshot({ path: SHOTS + '03k2-roof-garage.png' });
// Turned off, the garage ceiling waits and says why (never a bare "Use").
await roof.getByRole('switch', { name: 'Lower roof: part of the garage' }).click();
check(/^GARAGE CEILING\s+—$/.test((await roof.locator('[data-readout]').innerText()).trim()) && (await roof.getByText("Turn on the garage's roof faces.").count()) >= 1, "with the garage's roof off, the garage ceiling waits: Turn on the garage's roof faces (said once in the dock, not also in the readout)");
check(await roof.getByRole('button', { name: 'Nothing to use yet', exact: true }).isDisabled() && (await roof.getByRole('button', { name: 'Use', exact: true }).count()) === 0, 'nothing to use yet (never a bare "Use")');
check((await roof.getByRole('button', { name: "Turn on the garage's roof faces." }).count()) === 1, "and why, as a link to the faces");
await page.screenshot({ path: SHOTS + '03k-roof-garage-empty.png' });
await roof.getByRole('switch', { name: 'Lower roof: part of the garage' }).click();
check(/^GARAGE CEILING\s+From the roof faces turned on below\.\s+490\s+SQUARE FEET$/.test((await roof.locator('[data-readout]').innerText()).trim()), 'on again: 490 sq ft');
await roof.getByRole('button', { name: 'Use 490 sq ft' }).click();
await roof.waitFor({ state: 'detached' });
check((await page.getByLabel('Square feet').inputValue()) === '490', 'Use puts the garage ceiling into the garage');
// P1-A: was a line in the prep notes; now the area's source says it (the prep notes are unchanged).
check(
  ((await page.locator('[data-roof-source]').textContent()) ?? '').includes('Garage ceiling 490 sq ft, 18" eaves off, from faces 3 and 4.') && (await page.getByLabel('Prep notes / obstructions').inputValue()) === '',
  "the area's source tag says which faces the garage ceiling came from (the prep notes stay empty)",
);
// P0-D: Undo on the toast puts the area back as it was (no size, no note), then Use again.
await page.locator('[role=status]', { hasText: 'Square feet 490 from satellite' }).getByRole('button', { name: 'Undo' }).click();
await page.waitForFunction(() => !document.body.innerText.includes('Square feet set to 490'), null, { timeout: 3000 }).catch(() => undefined);
check(
  (await page.getByLabel('Square feet').inputValue()) === '' &&
    (await page.getByLabel('Prep notes / obstructions').inputValue()) === '' &&
    (await page.getByText(/Square feet set to 490/).count()) === 0 &&
    (await page.locator('[data-roof-source]').count()) === 0,
  'Undo takes the garage ceiling back out: no size, no note, no source, no "set to" line',
);
await page.getByRole('button', { name: /Look up from the address/ }).click();
await roof.getByRole('button', { name: 'Use 490 sq ft' }).click();
await roof.waitFor({ state: 'detached' });
check((await page.getByLabel('Square feet').inputValue()) === '490' && roofCalls().length === paidOnce, 'and Use puts it back in, with no new lookup');

step('satellite: a saved lookup of the same house after a reload');
await page.reload();
await page.getByRole('navigation', { name: 'Estimate steps' }).getByRole('button', { name: 'Areas' }).click();
const atticHeader = page.getByRole('button', { name: /^Attic/ });
await atticHeader.waitFor();
if ((await atticHeader.getAttribute('aria-expanded')) !== 'true') await atticHeader.click();
await page.getByRole('button', { name: /Look up from the address/ }).click();
await roof.getByText(/Saved lookup from today/).waitFor({ timeout: 15000 });
check(roofCalls().length === paidOnce, 'the server sends back its saved lookup instead of paying Google again');
{
  // Google's photo is kept apart from the saved result (roof_lookups.photo) and comes back with it.
  const b = await basePhoto(roof);
  check(b.base === 'solar' && b.own?.loaded && b.under, `the saved lookup brings Google's own photo back with it: ${JSON.stringify(b)}`);
  await waitForDb(`select count(*) from roof_lookups where created_by = '${EST.id}' and status = 'done' and address_key = '12 elkton rd newark de 19711' and photo is not null and not (result ? 'photo')`, '1', 'the photo is kept in its own column, not in the result');
}
await waitForDb(`select count(*) from roof_lookups where created_by = '${EST.id}' and status = 'done' and address_key = '12 elkton rd newark de 19711'`, '1', 'and logs no second lookup');
check((await roof.locator('[role=status]').innerText()) === 'Found the roof: a saved lookup.', 'screen readers hear it is a saved lookup');
// P1-A: the house check and the choices come back with the saved lookup (it asked again before).
{
  const houseRow = (await roof.locator('#roof-house-check').innerText()).replace(/\s+/g, ' ');
  check(
    /Right house · Photo Jun 2023/.test(houseRow) && /Confirmed today \d{1,2}:\d{2} [AP]M by Eddie/.test(houseRow) && (await roof.getByRole('button', { name: 'Right house', exact: true }).count()) === 0,
    'after a reload the house tag still reads Right house, with who checked it and when, and the house is not asked again',
  );
  check(
    /ATTIC FLOOR 1,370 SQ FT/.test(await dockText()) && (await roof.locator('#roof-lower-question').count()) === 0 && (await roof.getByRole('button', { name: 'Use 1,370 sq ft' }).isEnabled()),
    'the choices come back too (18" eaves, the lower roof answered Garage): attic floor 1,370, and Use is ready with no extra tap',
  );
}
await page.screenshot({ path: SHOTS + '03l-roof-saved.png' });
// "Look up again" is now New lookup, in the source line (and the ⋯ menu).
await roof.getByRole('button', { name: 'New lookup' }).click();
await roof.getByRole('button', { name: 'Stop' }).waitFor();
check(await nothingStale(roof), 'the saved result is put away while the new lookup runs');
await roof.getByRole('button', { name: 'More actions' }).click();
check(
  (await roof.getByRole('menuitem', { name: 'Print or save PDF' }).isDisabled()) && (await roof.getByRole('menuitem', { name: 'Copy summary' }).isDisabled()) && (await roof.getByRole('menuitem', { name: 'New lookup' }).isDisabled()),
  'while it runs, Print and Copy wait too (the earlier result and its report are put away)',
);
await page.keyboard.press('Escape');
await roof.getByRole('button', { name: 'Stop' }).waitFor({ state: 'detached', timeout: 30000 });
check(roofCalls().length === paidOnce + 1 && (await roof.getByText(/Saved lookup from/).count()) === 0, 'Look up again pays for a fresh lookup');
await waitForDb(`select count(*) from roof_lookups where created_by = '${EST.id}' and status = 'done' and address_key = '12 elkton rd newark de 19711'`, '2', 'which is logged');

// P1-A: New lookup told the server which lookup it replaces; the same outline keeps the house check
// (it was asked again before). Its lower roof is asked again (its faces may be numbered differently).
check(
  /Confirmed today \d{1,2}:\d{2} [AP]M by Eddie/.test(await roof.locator('#roof-house-check').innerText()) && (await roof.getByRole('button', { name: 'Right house', exact: true }).count()) === 0,
  'a New lookup of the same house keeps the house check: nothing to tap again',
);
await waitForDb(
  `select count(*) from roof_lookups where created_by = '${EST.id}' and status = 'done' and address_key = '12 elkton rd newark de 19711' and confirmed_by = '${EST.id}'`,
  '2',
  'and the new lookup is saved as checked, by who checked the first one',
);

step('satellite: wrong house, tap the right roof');
await roofImageLoaded();
// The house is checked, so the way to the right roof is "Wrong house? Tap the right roof".
await roof.getByRole('button', { name: 'Wrong house? Tap the right roof' }).click();
const photo = roof.getByRole('button', { name: 'Tap the right roof on the photo' });
const photoBox = await photo.boundingBox();
await photo.click({ position: { x: photoBox.width * 0.72, y: photoBox.height * 0.3 } });
await roof.getByText('Look up this roof instead?').waitFor();
const pickButtons = await roof.getByRole('button', { name: 'Look up', exact: true }).boundingBox();
check(pickButtons && pickButtons.y + pickButtons.height <= 844 && (await roof.getByRole('button', { name: /^Use / }).count()) === 0, 'the tapped spot is marked and Cancel / Look up are in view (the Use bar steps aside)');
check((await roof.getByRole('region', { name: 'Actions' }).count()) === 0, 'picking the right roof: the dock with Use gives way to its own bar');
await page.screenshot({ path: SHOTS + '03m-roof-wrong-house-tap.png' });
await roof.getByRole('button', { name: 'Look up', exact: true }).click();
await roof.getByText('Looking up the roof you tapped', { exact: true }).waitFor();
await roof.getByText('The roof you tapped on the photo').waitFor({ timeout: 30000 });
const pinLast = JSON.parse(execSync(`cat ${process.env.E2E_STORAGE}/roof-last.json`).toString());
check(pinLast.pin && !pinLast.address && Math.abs(pinLast.pin.lat - 39.68347) < 0.0003 && Math.abs(pinLast.pin.lng + 75.75039) < 0.0003, `Roof Takeoff is asked for the tapped spot by lat and lng: ${JSON.stringify(pinLast.pin)}`);
check(roofCalls().length === paidOnce + 2, 'one paid lookup for the tapped roof');
const usePin = roof.getByRole('button', { name: /^Use / });
check(await usePin.isDisabled(), 'Use waits for the estimator to check the tapped roof too');
check((await roof.getByText('Is the white outline on the roof you tapped?').count()) === 1, 'and asks about the tapped roof');
await page.screenshot({ path: SHOTS + '03n-roof-wrong-house-result.png' });
check((await roof.getByText('You tapped here', { exact: false }).count()) === 1, 'the tapped spot stays marked on the new result while the house check is open');
await roof.getByRole('button', { name: 'Right house', exact: true }).click();
check(await usePin.isDisabled() && (await roof.locator('[data-dock]').getByRole('button', { name: /^\+\d[\d,]* sq ft lower roof\? Say what is under it\.$/ }).count()) === 1, 'a new result asks about its lower roof again: Use waits, and the dock says why ("+520 sq ft lower roof?"), as a link');
{
  // Open issue 3 (wave 2): the dock's line and the pill on the photo say the lower roof by the same one number.
  const pill = (await roof.locator('svg [data-pill][data-state="ask"]').allTextContents()).join('|');
  const line = await roof.locator('[data-dock] [data-blocked-link]').innerText();
  check(/^[\d,]+\?$/.test(pill) && line.trim() === `+${pill.slice(0, -1)} sq ft lower roof? Say what is under it.`, `the same one number on its pill on the photo (${pill}) and in the dock's line (${line.trim()})`);
}
await roof.getByRole('button', { name: 'Living space', exact: true }).click();
check(!(await usePin.isDisabled()), 'then Use works');
// The house checked and nothing else open, the answer is said in a toast with Undo, by the lower
// roof's one number (open issue 3): "Lower roof (520 sq ft): Living space · attic floor 1,970".
check(
  await page
    .locator('[data-toast-region]', { hasText: /^Lower roof \([\d,]+ sq ft\): Living space · attic floor [\d,]+/ })
    .getByRole('button', { name: 'Undo' })
    .waitFor({ timeout: 3000 })
    .then(() => true, () => false),
  'with the house checked, the answer is said in a toast with Undo, by the lower roof\'s number',
);
await waitForDb(`select count(*) from roof_lookups where created_by = '${EST.id}' and status = 'done' and address is null and pin_lat is not null and abs(pin_lat - ${pinLast.pin.lat}) < 1e-9`, '1', 'the tapped lookup is logged with its pin');
// P1-A: the roof tapped instead says the lookup it replaced was not the house: it no longer comes back
// checked (the first lookup keeps its own check).
await waitForDb(
  `select count(*) from roof_lookups where created_by = '${EST.id}' and status = 'done' and address_key = '12 elkton rd newark de 19711' and confirmed_at is not null`,
  '1',
  'the tapped roof takes the check off the lookup it replaced',
);
await roof.getByRole('button', { name: 'Close' }).click();
// Open issue 2 (wave 2): the toast goes with its sheet; it no longer carries over into the next
// lookup (it covered the next house's "Right house"; that failed run4). It goes as the sheet's
// effects are cleaned up, a moment after the tap (wave 2 run: counted in the same tick, it was
// sometimes still there), so this waits 1.5 s for it, well inside a toast's 8 s.
check(
  await page.waitForFunction(() => !document.querySelector('[data-toast-region] button'), null, { timeout: 1500 }).then(() => true, () => false),
  "closing the sheet takes its toast with it: nothing carries over into the next lookup",
);

step('satellite: what an unknown address, a house with no roof data, an older Roof Takeoff and a carport look like');
const lookUpAddress = async (street) => {
  await page.getByRole('button', { name: 'Customer' }).first().click();
  await page.getByLabel('Street address').fill(street);
  await page.getByRole('button', { name: 'Next' }).click();
  await atticHeader.waitFor();
  if ((await atticHeader.getAttribute('aria-expanded')) !== 'true') await atticHeader.click();
  await page.getByRole('button', { name: /Look up from the address/ }).click();
};
roofNotFoundStep = true;
await lookUpAddress('1 Nowhere Ln');
await roof.getByRole('alert').waitFor({ timeout: 30000 });
check((await roof.getByRole('alert').innerText()).includes("Google couldn't find that address. Check the spelling, or add the town and state."), "Google's not-found message reaches the estimator");
// P1-C: not found is not fixed by asking again (was: Measure by hand and Try again).
check(
  (await roof.getByRole('button', { name: 'Try again' }).count()) === 0 &&
    (await roof.getByRole('button', { name: 'Measure by hand' }).count()) === 1 &&
    (await roof.getByRole('button', { name: 'Use my location' }).count()) === 1,
  'with its next steps: Use my location and Measure by hand, and no Try again (asking again finds nothing)',
);
check((await roof.locator('[role=status] [role=alert], [role=alert] [role=status]').count()) === 0, 'the alert is not inside the status line');
await page.screenshot({ path: SHOTS + '03j-roof-not-found.png' });
await roof.getByRole('button', { name: 'Close' }).click();
await waitForDb(`select count(*) from roof_lookups where created_by = '${EST.id}' and status = 'failed' and error like 'not_found:%'`, '1', 'the failed lookup is logged with its reason');
const noRoofAnswer = page.waitForResponse((r) => r.url().endsWith('/api/roof') && r.request().method() === 'POST', { timeout: 30000 });
await lookUpAddress('5 No Roof Ln');
await roof.getByRole('alert').waitFor({ timeout: 30000 });
check((await roof.getByRole('alert').innerText()).trim() === 'Google has no roof data for this house. Measure it by hand.', "no roof data, in this app's words (no image to tap, no photo steps)");
check(
  (await roof.locator('[data-lookup-error]').getByRole('button').allInnerTexts()).map((t) => t.trim()).join(' | ') === 'Measure by hand | Trace it on the photo',
  'and its next steps are Measure by hand, then Trace it on the photo where Google found the house (P2-B); no Try again',
);
{
  // Contract 1.3: Roof Takeoff says where Google put the house; the app keeps that point (for the photo and tracing).
  const body = await (await noRoofAnswer).json();
  check(
    body.code === 'no_roof_data' && body.place?.address === '5 No Roof Ln, Newark, DE 19711, USA' && body.place.point?.lat === 39.6841 && body.place.point?.lng === -75.7512 && body.place.precision === 'GEOMETRIC_CENTER',
    `no roof data: the point Google found comes back with the message: ${JSON.stringify(body.place)}`,
  );
}
step('no roof data: trace a rectangle on the photo, Use, and Square feet is filled (P2-B)');
{
  const paidBeforeTrace = roofCalls().length;
  await roof.getByRole('button', { name: 'Trace it on the photo' }).click();
  const editor = roof.locator('[data-testid="outline-editor"]');
  await editor.waitFor({ timeout: 10000 });
  check(
    (await editor.getAttribute('data-corners')) === '4' && ((await editor.locator('image').first().getAttribute('href')) ?? '').includes('/api/roof/satellite?lat=39.6841&lng=-75.7512') && roofCalls().length === paidBeforeTrace,
    'the photo where Google found the house, with a rectangle to start from (4 corners), and no new lookup',
  );
  const sizeText = async () => (await editor.locator('[data-trace-size]').innerText()).trim();
  const before = await sizeText();
  check(/^[\d,]+ sq ft · [\d,]+ ft around$/.test(before) && (await roof.locator('[data-trace-bar]').innerText()).replace(/\s+/g, ' ').includes(before), `its size on the photo and in the dock: ${before}`);
  // Drag the two right-hand corners out the same way: still a rectangle, bigger.
  const handle = async (i) => {
    const b = await editor.locator(`[data-trace-corner="${i}"] circle`).last().boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const target = await editor.locator('[data-trace-corner="1"] circle').first().boundingBox();
  check(target && target.height >= 44 && target.width >= 44, `each corner has a full 44 px target (${Math.round(target?.height ?? 0)} px)`);
  const right = [await handle(1), await handle(2)];
  let loupeSeen = false;
  for (const c of right) {
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x + 18, c.y, { steps: 4 });
    await page.mouse.move(c.x + 36, c.y, { steps: 4 });
    loupeSeen ||= (await roof.locator('[data-testid="trace-loupe"]').count()) === 1;
    await page.mouse.up();
  }
  const after = await sizeText();
  const sqftOf = (t) => Number(t.split(' sq ft')[0].replace(/,/g, ''));
  check(loupeSeen && sqftOf(after) > sqftOf(before) && (await editor.getAttribute('data-corners')) === '4', `dragging a corner moves it (a magnifier shows the photo under it), live: ${before} → ${after}`);
  // Review (wave 2): the size label over the photo steps aside while a corner is dragged (the
  // magnifier can sit in that corner), and at rest no corner is under it.
  {
    const c = await handle(2);
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x + 6, c.y + 6, { steps: 3 });
    await page.mouse.move(c.x + 10, c.y + 10, { steps: 3 });
    const labelVisible = await editor.locator('[data-trace-size]').isVisible();
    const loupeOn = (await roof.locator('[data-testid="trace-loupe"]').count()) === 1;
    await page.mouse.up();
    const label = await editor.locator('[data-trace-size]').boundingBox();
    const corners = await Promise.all([0, 1, 2, 3].map(async (i) => editor.locator(`[data-trace-corner="${i}"] circle`).last().boundingBox()));
    const under = corners.filter((b) => b && label && b.x < label.x + label.width && b.x + b.width > label.x && b.y < label.y + label.height && b.y + b.height > label.y).length;
    check(loupeOn && !labelVisible && (await editor.locator('[data-trace-size]').isVisible()) && under === 0, `while a corner is dragged the size label steps aside for the magnifier, and back at rest no corner is under it (${under})`);
  }
  // While tracing, the house check waits (tracing is the check): Done is the only main action, and
  // Adjust says the outline being traced (not "Footprint 0 sq ft").
  {
    const right = await roof.getByRole('button', { name: 'Right house', exact: true }).count();
    const tapRoof = await roof.getByRole('button', { name: /Tap the right roof/ }).count();
    // Adjust's closed line, or (open) its Insulation details line.
    const adjustOpen = (await roof.getByRole('button', { name: /^Adjust/ }).getAttribute('aria-expanded')) === 'true';
    const line = adjustOpen ? await roof.getByRole('button', { name: /^Insulation details/ }).innerText() : await roof.getByRole('button', { name: /^Adjust/ }).innerText();
    const zero = /Footprint 0 sq ft/.test(await roof.innerText());
    check(
      right === 0 && tapRoof === 0 && /Outline [\d,]+ sq ft · [\d,]+ ft around/.test(line) && !zero,
      `while tracing: no Right house or Tap the right roof beside Done (${right}, ${tapRoof}), and Adjust says the outline being traced ("${line.replace(/\s+/g, ' ')}"${zero ? ', "Footprint 0 sq ft" still shown' : ''})`,
    );
  }
  check(await page.evaluate(() => document.querySelector('[role=dialog]').scrollWidth <= window.innerWidth), 'nothing runs off the side while tracing');
  await page.screenshot({ path: SHOTS + '03t1-trace-no-roof-data.png' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: SHOTS + '03t1-trace-no-roof-data-dark.png' });
  await page.emulateMedia({ colorScheme: 'light' });
  await roof.locator('[data-trace-bar]').getByRole('button', { name: 'Done', exact: true }).click();
  await editor.waitFor({ state: 'detached', timeout: 5000 });
  const useTraced = roof.getByRole('button', { name: /^Use [\d,]+ sq ft$/ });
  await useTraced.waitFor({ timeout: 5000 });
  const tracedSqft = /^Use ([\d,]+) sq ft$/.exec((await useTraced.innerText()).replace(/\s+/g, ' ').trim())?.[1]?.replace(/,/g, '');
  check(Boolean(tracedSqft) && (await useTraced.isEnabled()) && roofCalls().length === paidBeforeTrace, `Done: the traced outline gives the attic floor and Use is ready (${tracedSqft} sq ft), with no lookup`);
  await page.screenshot({ path: SHOTS + '03t2-trace-use.png' });
  await useTraced.click();
  // This Attic already has the 1,530 sq ft used above, so Use asks before it replaces them (P1-D).
  {
    const ask = `Attic has 1,530 sq ft. Replace it with ${Number(tracedSqft).toLocaleString('en-US')}?`;
    await roof.getByRole('button', { name: 'Replace', exact: true }).waitFor({ timeout: 5000 });
    check(((await roofDock.innerText()).replace(/\s+/g, ' ')).includes(ask), `the Attic has a size already, so Use asks first: "${ask}"`);
    await roof.getByRole('button', { name: 'Replace', exact: true }).click();
  }
  await roof.waitFor({ state: 'detached' });
  check((await page.getByLabel('Square feet').inputValue()) === tracedSqft, `Use fills Square feet from the traced outline (${tracedSqft})`);
  {
    const said = ((await page.locator('[data-roof-source]').textContent()) ?? '').replace(/\s+/g, ' ');
    check(said.includes('Outline traced on the photo by Eddie.'), `and the area keeps that the outline was traced, by whom: ${said}`);
  }
  // Review (wave 2): Measure on a new area starts on the traced outline, but nothing is the area's
  // until Use: looked at and closed, the area is as it was; Use puts the outline's size in.
  await noToast();
  await page.getByRole('button', { name: '+ Crawlspace' }).click();
  const crawl = page.locator('[id^="area-"]:not([id$="-roof"]):not([id$="-sqft"])').last();
  await crawl.getByRole('button', { name: /Measure this area/ }).click();
  const measure = page.getByRole('dialog', { name: /^Measure/ });
  const useIt = measure.getByRole('button', { name: /^Use [\d,]+ sq ft$/ });
  await useIt.waitFor({ timeout: 10000 });
  const net = /^Use ([\d,]+) sq ft$/.exec((await useIt.innerText()).trim())?.[1]?.replace(/,/g, '');
  check(
    (await measure.getByRole('radiogroup', { name: 'Shape' }).getByRole('radio', { name: 'Custom' }).getAttribute('aria-checked')) === 'true' && (await measure.locator('[data-measure-seed]').count()) === 1,
    `Measure starts on the traced outline (a custom outline, ${net} sq ft), and says nothing is put in until Use`,
  );
  await page.keyboard.press('Escape');
  await measure.waitFor({ state: 'detached' });
  check(
    (await crawl.getByLabel('Square feet').inputValue()) !== net && !/, measured/.test(await crawl.locator('button[aria-expanded]').first().innerText()),
    'closed without Use: the crawlspace has no size and no measurement from it',
  );
  await crawl.getByRole('button', { name: /Measure this area/ }).click();
  await useIt.click();
  await measure.waitFor({ state: 'detached' });
  check((await crawl.getByLabel('Square feet').inputValue()) === net, `Use puts the outline's size in (${net} sq ft)`);
  await crawl.getByRole('button', { name: 'Delete area' }).click();
}
// P1-G: Roof Takeoff ran out of its own time (its function stops at 60 s and the platform answers a
// bare 504). This app waits longer than that (75 s), so it hears it, and says so as a timeout.
await lookUpAddress('1 Slow Ln');
await roof.getByRole('alert').waitFor({ timeout: 30000 });
check((await roof.getByRole('alert').innerText()).includes('The lookup took too long. Try again, or measure by hand.'), "Roof Takeoff running out of its own time is said as a timeout, not as a fault of the service");
await roof.getByRole('button', { name: 'Close' }).click();
await waitForDb(`select count(*) from roof_lookups where created_by = '${EST.id}' and status = 'failed' and error like 'timeout:%'`, '1', 'and logged as a timeout');
// Out of this hour's count, so the rest of the run stays under the hourly cap.
psql(`update roof_lookups set created_at = now() - interval '2 hours' where created_by = '${EST.id}' and status = 'failed' and error like 'timeout:%'`);
roofNotFoundStep = false;
await lookUpAddress('7 Old Rd');
await roof.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 30000 });
const v1Text = await roof.innerText();
check(/ATTIC FLOOR 1,970 SQ FT/.test(await dockText()) && /Around the house 220 ft/.test(v1Text), 'an older (v1) Roof Takeoff answer still works: attic floor 1,970, 220 ft around the house');
check((await roof.getByText('Lower roof: garage, porch or addition?').count()) === 0 && (await roof.locator('#roof-lower-question').count()) === 0, 'with no lower-roof question (an older answer has no lower roofs)');
await roof.getByRole('button', { name: 'Close' }).click();
// P0-E: the stand-in answers 12 Elkton Rd for any address, so 878 Elkton Rd is another house. It
// says Google placed it exactly (ROOFTOP), so only the mismatch asks for the house check.
await lookUpAddress('878 Elkton Rd');
await roof.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 30000 });
check(
  (await roof.locator('#roof-house-check').getByText('Google found 12 Elkton Rd, not 878.', { exact: true }).count()) === 1,
  'a typed 878 Elkton Rd that Google matched to 12 Elkton Rd says so, as a hazard in the house check under the photo',
);
await roofImageLoaded();
await roof.evaluate((d) => d.scrollTo(0, 0));
// The photo makes room for the hazard, so "Right house" is still on the first screen, with no toast
// from an earlier lookup over it (the wait that was here for the tapped roof's toast to go is gone).
check((await page.locator('[data-toast-region] button').count()) === 0, 'no toast from an earlier lookup over this one');
await firstScreen(roof, 'another house (the hazard open)');
await page.screenshot({ path: SHOTS + '03o0-roof-another-house.png' });
// The lower roof answered first, so the house is all Use waits for.
await roof.getByRole('button', { name: 'Living space', exact: true }).click();
check(
  (await roof.getByRole('button', { name: /^Use / }).isDisabled()) &&
    (await roof.getByRole('button', { name: 'Check the house first: tap Right house.' }).count()) === 1 &&
    (await roof.getByText(/Google placed this address roughly/).count()) === 0,
  'an exact (ROOFTOP) match of another house still needs Right house: Use waits, and says so',
);
await roof.getByRole('button', { name: 'Right house', exact: true }).click();
check(!(await roof.getByRole('button', { name: /^Use / }).isDisabled()) && (await roof.getByText('Google found 12 Elkton Rd, not 878.').count()) === 0, 'Right house: the hazard goes and Use works');
await roof.getByRole('button', { name: 'Close' }).click();
await lookUpAddress('9 Carport Ct');
await roof.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 30000 });
await roof.getByRole('button', { name: 'Living space', exact: true }).click();
check((await roof.getByRole('switch', { name: 'Parts with no roof data: over the attic' }).getAttribute('aria-checked')) === 'false', 'parts with no roof data are offered, and start off (L28, RF-15)');
check((await roof.getByText('Parts with no roof data (270 sq ft)').count()) === 1, 'with their size');
const withoutCarport = await roof.getByRole('radio', { name: /Attic floor/ }).innerText();
check(/\b1,990\b/.test(withoutCarport), 'the attic floor starts without the carport: 1,990 sq ft');
check((await roof.getByText('270 sq ft of the outline has no roof data (a carport or flat part?). It is left out. Turn it on below if it is over the attic.').count()) === 1, 'and the check says it is left out');
await roof.getByRole('switch', { name: 'Parts with no roof data: over the attic' }).click();
check(/\b2,230\b/.test(await roof.getByRole('radio', { name: /Attic floor/ }).innerText()), 'turning them on counts the carport: 2,230 sq ft');
await roof.getByRole('switch', { name: 'Parts with no roof data: over the attic' }).scrollIntoViewIfNeeded();
await page.screenshot({ path: SHOTS + '03o-roof-carport.png' });
await roof.getByRole('button', { name: 'Close' }).click();
// Contract 1.3: Roof Takeoff's own answer for its mock house with a detached garage, with Google's
// JPEG photo of the lot (the garage and a shed on it too).
await lookUpAddress('9 Garage Ct');
await roof.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 30000 });
await roofImageLoaded();
{
  const b = await basePhoto(roof);
  check(b.base === 'solar' && b.own?.loaded && b.own.inline && b.under, `the house with a detached garage: Google's own photo is the base, the outline on it (P2-C): ${JSON.stringify(b)}`);
  check(/^data:image\/jpeg;base64,/.test(await roof.locator('img[data-testid="roof-orthophoto"]').getAttribute('src')), "it is Roof Takeoff's JPEG");
  check((await roof.locator('[data-source-photo="solar"]').innerText()) === 'Aerial photo · May 2024', "the source line gives that photo's date: May 2024");
  check(/ATTIC FLOOR 1,970 SQ FT/.test(await dockText()) && /ROOF DECK 2,200 SQ FT/.test(await dockText()), 'with its numbers, as Roof Takeoff measured them: attic floor 1,970, roof deck 2,200');
  check((await roof.locator('svg [data-veil]').count()) === 1, 'the map photo around Google\'s photo is dimmed');
  await roof.evaluate((d) => d.scrollTo(0, 0));
  await page.screenshot({ path: SHOTS + '03o2-roof-own-photo-garage.png' });
}
step('a detached garage: add a building Google found, say what it is, tap another; correct the outline on the photo (P2-B)');
{
  const paidBeforeBuildings = roofCalls().length;
  const adjust = roof.getByRole('button', { name: /^Adjust/ });
  if ((await adjust.getAttribute('aria-expanded')) !== 'true') await adjust.click();
  const plate = roof.locator('[data-outline-plate]');
  await plate.scrollIntoViewIfNeeded();
  const atticFloor = async () => Number(/ATTIC FLOOR ([\d,]+) SQ FT/.exec(await dockText())?.[1]?.replace(/,/g, '') ?? NaN);
  const houseFloor = await atticFloor();
  check(
    (await plate.locator('[data-outline-source]').innerText()) === "Google's outline." &&
      /^Google also found a building 6 ft away \(floor about 440 sq ft\)\. Add \| Google also found a building 12 ft away \(floor about [\d,]+ sq ft\)\. Add$/.test(
        (await plate.locator('[data-building-candidate]').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).join(' | '),
      ),
    "under Adjust, Outline and buildings: Google's outline, and the two buildings Google found on the lot (the garage and a shed) to add, each with how far and the floor it adds (440, as its row says once added)",
  );
  await plate.getByRole('button', { name: 'Add the building 6 ft away' }).click();
  const garageRow = plate.locator('[data-building="Building 2"]');
  await garageRow.waitFor({ timeout: 5000 });
  const role = (name) => plate.getByRole('radiogroup', { name: 'What is Building 2?' }).getByRole('radio', { name, exact: true });
  check(
    /^Building 2 · 440 sq ft/.test((await garageRow.innerText()).replace(/\s+/g, ' ').trim()) &&
      (await role('Garage').getAttribute('aria-checked')) === 'true' &&
      (await plate.locator('[data-building-candidate]').count()) === 1 &&
      (await roof.locator('svg [data-other-building]').count()) === 1 &&
      (await atticFloor()) === houseFloor,
    `added: "Building 2 · 440 sq ft", a Garage to start (so the attic floor stays ${houseFloor}), drawn dashed on the photo, and no longer offered`,
  );
  await role('Living space').click();
  {
    const total = (await plate.locator('[data-building-total]').innerText()).replace(/\s+/g, ' ').trim();
    const sum = Number(/= ([\d,]+) sq ft$/.exec(total)?.[1]?.replace(/,/g, '') ?? NaN);
    check(
      total.startsWith(`This area: house ${houseFloor.toLocaleString('en-US')} sq ft + Building 2 440 sq ft = `) && sum >= houseFloor + 430 && sum <= houseFloor + 450 && (await atticFloor()) === sum,
      `answered Living space, it counts with the attic: "${total}", and the dock says the same (${await atticFloor()})`,
    );
  }
  await page.screenshot({ path: SHOTS + '03o3-roof-building-added.png' });
  // Copy summary says what the dock does: the building counted in the attic floor, and named.
  {
    await roof.getByRole('button', { name: 'More actions' }).click();
    await roof.getByRole('menuitem', { name: 'Copy summary' }).click();
    await page.getByText('Summary copied. Paste it into a note, text or email.').waitFor();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    await page.getByText('Summary copied. Paste it into a note, text or email.').waitFor({ state: 'detached', timeout: 15000 }).catch(() => undefined);
    const dock = await atticFloor();
    check(
      copied.includes(`Attic floor: ${dock.toLocaleString('en-US')} sq ft`) && copied.includes(`Other buildings: house ${houseFloor.toLocaleString('en-US')} sq ft + Building 2 (living space) 440 sq ft = ${dock.toLocaleString('en-US')} sq ft`),
      `Copy summary says the dock's attic floor (${dock}) with Building 2 in it, and names it (review wave 2)`,
    );
  }
  // A roof tapped on the photo is looked up and kept with the house (the stand-in answers any spot
  // with its 12 Elkton Rd house); the same building tapped again is not counted twice.
  /** Tap another building, a tap on the photo, Add it; whether the plate then says `said`. */
  const tapBuilding = async (said) => {
    await plate.getByRole('button', { name: 'Tap another building' }).click();
    await roof.getByText('Tap the other building on the photo', { exact: true }).waitFor();
    const photo = roof.getByRole('button', { name: 'Tap the right roof on the photo' });
    const box = await photo.boundingBox();
    await photo.click({ position: { x: box.width * 0.5, y: box.height * 0.12 } });
    await roof.getByText('Add this building?', { exact: true }).waitFor();
    await roof.getByRole('button', { name: 'Add it', exact: true }).click();
    return plate
      .locator('[role=status]', { hasText: said })
      .waitFor({ timeout: 30000 })
      .then(() => true, () => false);
  };
  check((await tapBuilding('Building 3 added.')) && roofCalls().length === paidBeforeBuildings + 1 && (await plate.locator('[data-building="Building 3"]').count()) === 1, 'Tap another building: one lookup of the roof tapped, kept as Building 3 with the house (the house stays)');
  check(
    (await tapBuilding('Building 3 is already counted.')) && roofCalls().length === paidBeforeBuildings + 1 && (await plate.locator('[data-building]').count()) === 2,
    'the same building tapped again: "Building 3 is already counted.", with no new lookup and nothing added',
  );
  await plate.getByRole('button', { name: 'Remove Building 3' }).click();
  check((await plate.locator('[data-building]').count()) === 1, 'Remove takes Building 3 off');
  // Correcting Google's outline on the photo: the traced outline gives the numbers, says who traced
  // it, keeps the level at Check until its size is checked on site, and Google's comes back in one tap.
  const before = await atticFloor();
  // Opened and kept as it was (review wave 2): Done says "Keep Google's outline" and keeps it:
  // nothing is traced, the numbers and the confidence stay as they were.
  {
    // The level pill's own text ("Confidence: High"; the words before the level are for screen readers).
    const levelNow = async () => (await roof.getByText(/^Confidence: (High|Check|Low)$/).first().textContent())?.trim() ?? '';
    const level = await levelNow();
    await plate.getByRole('button', { name: 'Correct the outline on the photo' }).click();
    const bar = roof.locator('[data-trace-bar]');
    await bar.waitFor({ timeout: 10000 });
    const keep = bar.getByRole('button', { name: "Keep Google's outline", exact: true });
    check((await keep.count()) === 1 && (await bar.getByRole('button', { name: 'Done', exact: true }).count()) === 0, "with no corner moved, the dock's Done says what it does: Keep Google's outline");
    await keep.click();
    await roof.locator('[data-testid="outline-editor"]').waitFor({ state: 'detached', timeout: 5000 });
    check(
      (await plate.locator('[data-outline-source]').innerText()) === "Google's outline." &&
        (await atticFloor()) === before &&
        /^Confidence: (High|Check|Low)$/.test(level) &&
        (await levelNow()) === level &&
        (await roof.getByText(/Outline traced on the photo/).count()) === 0,
      `kept as it was: still Google's outline, the attic floor still ${before}, the confidence as it was (${level.replace('Confidence: ', '')}), nothing "traced"`,
    );
  }
  await plate.getByRole('button', { name: 'Correct the outline on the photo' }).click();
  const editor = roof.locator('[data-testid="outline-editor"]');
  await editor.waitFor({ timeout: 10000 });
  const corners = Number(await editor.getAttribute('data-corners'));
  check(corners === 4 && roofCalls().length === paidBeforeBuildings + 1, `the editor starts on Google's outline (${corners} corners), with no lookup`);
  // It scrolls into view (smoothly) from Adjust, where the button is: on the screen and still.
  check(
    await page
      .waitForFunction(
        () => {
          const r = document.querySelector('[data-testid="outline-editor"]')?.getBoundingClientRect();
          const still = r && window.__editorTop === r.top;
          window.__editorTop = r?.top;
          return Boolean(still && r.top >= 0 && r.bottom <= window.innerHeight);
        },
        null,
        { polling: 150, timeout: 5000 },
      )
      .then(() => true, () => false),
    'Correct the outline on the photo brings the photo into view to edit (it was off the screen above Adjust)',
  );
  for (const i of [1, 2]) {
    const b = await editor.locator(`[data-trace-corner="${i}"] circle`).last().boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 24, b.y + b.height / 2, { steps: 6 });
    await page.mouse.up();
  }
  await roof.locator('[data-trace-bar]').getByRole('button', { name: 'Done', exact: true }).click();
  await editor.waitFor({ state: 'detached', timeout: 5000 });
  const traced = await atticFloor();
  check(
    (await plate.locator('[data-outline-source]').innerText()) === 'Outline traced on the photo by Eddie.' &&
      traced > before &&
      (await roof.locator('#roof-house-check').getByText('Outline traced on the photo by Eddie: check its size on site.').count()) === 1 &&
      // At Check for the size to check on site, not Low: the strip added to the outline counts
      // (review wave 2), it is not "no roof data" left out.
      (await roof.getByText(/^Confidence: Check$/).count()) === 1 &&
      (await roof.getByText(/has no roof data/).count()) === 0,
    `Done: the traced outline gives the numbers (attic floor ${before} → ${traced}, the strip added counted), says who traced it, and asks for its size to be checked on site (Check, not Low)`,
  );
  // Review (wave 2): the recent list's row says what the lookup opens on: its summary follows the
  // trace (and the building counted) as they are saved.
  await waitForDb(
    `select round((summary->>'atticFloorSqft')::numeric / 10) * 10 from roof_lookups where status = 'done' and address ilike '9 Garage Ct%' and pin_lat is null order by created_at desc limit 1`,
    String(traced),
    `the recent list's row follows the traced outline as it is saved (attic floor ${traced}, as the dock)`,
  );
  await page.screenshot({ path: SHOTS + '03o4-roof-outline-corrected.png' });
  await plate.getByRole('button', { name: "Use Google's outline" }).click();
  check((await plate.locator('[data-outline-source]').innerText()) === "Google's outline." && (await atticFloor()) === before, `Use Google's outline puts Google's back: ${before}`);
}
await roof.getByRole('button', { name: 'Close' }).click();

step('Roof lookup page: from the estimate list, filled in from a link without a lookup');
await page.goto(BASE + '/field');
await page.getByRole('heading', { name: 'Estimates' }).waitFor();
await page.getByRole('link', { name: /Roof lookup/ }).click();
await page.waitForURL(BASE + '/field/roof');
await page.getByRole('heading', { name: /Roof lookup/ }).waitFor();
const paidBeforePage = roofCalls().length;
await page.goto(BASE + '/field/roof?address=3%20Cross%20Gable%20Ct');
await page.waitForFunction(() => document.querySelector('input[autocomplete="street-address"]')?.value === '3 Cross Gable Ct');
await page.getByRole('heading', { name: 'Recent lookups' }).waitFor();
await page.waitForTimeout(1500);
check(roofCalls().length === paidBeforePage, '?address= fills in the box but never looks it up');
check((await page.getByText(/paid Google request|no new charge/).count()) === 0, 'an estimator is not told about Google costs (that note is for the owner)');
await page.setViewportSize({ width: 375, height: 812 });
await page.screenshot({ path: SHOTS + '03p-roof-page-prefilled-375.png' });

step('Roof lookup page: what to add, said under the box, with no lookup (P1-C)');
const addressBox = page.getByRole('combobox', { name: /^Address/ });
await page.getByRole('button', { name: 'Look up', exact: true }).click();
await page.getByText('Add the town or ZIP.', { exact: true }).waitFor({ timeout: 5000 });
check(
  (await addressBox.getAttribute('aria-invalid')) === 'true' && (await page.getByRole('button', { name: 'Stop' }).count()) === 0 && roofCalls().length === paidBeforePage,
  'a street with no town or ZIP says "Add the town or ZIP." (not the hint in red), and looks nothing up',
);
check((await page.getByText('The street and town, or the whole address with the ZIP.').count()) === 0, 'the message takes the hint\'s place');
// Open issue 6 (wave 2): the box is named "Address" alone (was "Address The street and town, …"); the
// hint, or what to add, describes it.
check(
  (await page.getByRole('combobox', { name: 'Address', exact: true }).count()) === 1 &&
    (await addressBox.evaluate((el) => document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent?.trim())) === 'Add the town or ZIP.',
  'the address box is named "Address", and what to add describes it',
);
await page.screenshot({ path: SHOTS + '03p0-roof-page-add-town-375.png' });

step('Roof lookup page: the box suggests houses this phone knows as the estimator types, with no lookup (P1-C)');
await addressBox.fill('');
await addressBox.pressSequentially('12 E', { delay: 40 });
const suggestionList = page.getByRole('listbox', { name: 'Suggestions' });
const elktonSuggestion = suggestionList.getByRole('option').filter({ hasText: '12 Elkton Rd, Newark, DE 19711' });
await elktonSuggestion.first().waitFor({ timeout: 10000 });
check(
  (await elktonSuggestion.count()) === 1 && (await elktonSuggestion.innerText()).includes('Estimate · Pat Lee') && (await addressBox.getAttribute('aria-expanded')) === 'true',
  "typing '12 E' lists 12 Elkton Rd, Newark, DE 19711 from the estimate on this phone (once, though it was looked up too)",
);
check(roofCalls().length === paidBeforePage, 'with no roof lookup while typing');
check(
  await suggestionList.getByRole('option').evaluateAll((els) => els.every((el) => el.getBoundingClientRect().height >= 44)) && (await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)),
  'each suggestion is at least 44 px tall, and the page fits 375 px',
);
await page.screenshot({ path: SHOTS + '03p1-roof-page-suggestions-375.png' });
await addressBox.press('ArrowDown');
{
  const first = suggestionList.getByRole('option').first();
  check(
    (await addressBox.getAttribute('aria-activedescendant')) === (await first.getAttribute('id')) && (await first.getAttribute('aria-selected')) === 'true' && (await page.evaluate(() => document.activeElement?.getAttribute('role'))) === 'combobox',
    'ArrowDown points at the first suggestion (aria-activedescendant); the cursor stays in the box',
  );
}
await addressBox.press('Escape');
check((await addressBox.getAttribute('aria-expanded')) === 'false' && !(await suggestionList.isVisible()), 'Escape closes the list');
await addressBox.press('ArrowDown');
check((await addressBox.getAttribute('aria-expanded')) === 'true', 'ArrowDown opens it again');
await addressBox.press('Enter');
check(
  (await addressBox.inputValue()) === '12 Elkton Rd, Newark, DE 19711' && (await addressBox.getAttribute('aria-expanded')) === 'false' && roofCalls().length === paidBeforePage,
  'Enter fills the box with the house and closes the list: still no lookup',
);
await addressBox.fill('');
await addressBox.pressSequentially('12 E', { delay: 40 });
await elktonSuggestion.click();
check((await addressBox.inputValue()) === '12 Elkton Rd, Newark, DE 19711' && roofCalls().length === paidBeforePage, 'a tap on a suggestion fills the box too, with no lookup');
// The street from the link, now with its town: the business profile's state is added (Newark, DE in the settings).
await addressBox.fill('3 Cross Gable Ct, Newark');

step('Roof lookup page: Look up');
await page.getByRole('button', { name: 'Look up', exact: true }).click();
// P0-A: the address box folds into a bar; the dock holds only Stop, above the tab bar.
await page.getByRole('button', { name: 'Stop' }).waitFor();
check((await hitAtCentre(page.getByRole('button', { name: 'Stop' }))) === 'Stop', 'the page: a tap on the middle of Stop reaches Stop (not the tab bar under it)');
check(await nothingStale(page.locator('body')), 'the page: while the lookup runs there are no numbers and no enabled Start');
check((await page.getByTestId('roof-address').innerText()) === '3 Cross Gable Ct, Newark, DE' && (await page.getByLabel('Address', { exact: true }).count()) === 0, 'the address box folds into a bar with the address (the state added)');
await page.screenshot({ path: SHOTS + '03p2-roof-page-running-375.png' });
await page.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 30000 });
await page.waitForFunction(() => { const i = document.querySelector('main img'); return i && i.complete && i.naturalWidth === 1280; });
check(
  roofCalls().length === paidBeforePage + 1 && JSON.parse(execSync(`cat ${process.env.E2E_STORAGE}/roof-last.json`).toString()).address === '3 Cross Gable Ct, Newark, DE',
  "Look up pays for one lookup of what was typed, with the business profile's state added (no state or ZIP was typed)",
);
{
  // The stand-in answers the cross gable as a v1.2 server: no photo of Google's own, so the map photo is the base, undated.
  const b = await basePhoto(page.locator('main'), 'main');
  check(b.base === 'map' && b.own === null && b.mapPhoto === 1280, `a v1.2 answer still works: the map photo is the base, as before (P2-C): ${JSON.stringify(b)}`);
  check(
    (await page.locator('[data-source-photo="map"]').innerText()) === 'Aerial photo · date unknown · measured on May 2024 imagery',
    'and the source line no longer gives the map photo a date it does not have',
  );
}
await waitForDb(`select count(*) from roof_lookups where created_by = '${EST.id}' and status = 'done' and estimate_id is null and area_id is null and address = '3 Cross Gable Ct, Newark, DE' and matched_key = '3 cross gable ct newark de 19711'`, '1', 'logged with no estimate, and with the key of the address Google matched');
check(await page.evaluate(() => document.activeElement?.id === 'roof-result-head'), 'after the lookup, focus is on the result heading');
check((await page.getByRole('button', { name: /^More details/ }).count()) === 0, 'no More details on the page either (P0-F)');
const pageText = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
const pageDockText = (await page.locator('[data-dock]').innerText()).replace(/\s+/g, ' ');
await onPaper();
const pageDeck = /Roof deck over the attic \(spray foam\)\s*([\d,]+) sq ft/.exec(await page.getByTestId('roof-report').textContent())?.[1];
check(
  Boolean(pageDeck) && new RegExp(`ATTIC FLOOR 1,610 SQ FT ROOF DECK ${pageDeck} SQ FT PITCH 6/12`).test(pageDockText),
  `the page's dock shows the same two numbers as an attic's sheet, attic floor 1,610 and roof deck ${pageDeck} (as the report says), and the pitch: ${pageDockText.slice(0, 120)}`,
);
check((await page.locator('[data-dock] [aria-live=polite]').count()) === 3, 'each number in the dock is announced politely when it changes');
check((await page.getByRole('button', { name: /^Use / }).count()) === 0 && (await page.getByRole('radiogroup', { name: 'Which number to use' }).count()) === 0, 'and no Use buttons');
check(!/Bundles|Drip edge|Order with|Roof surface/.test(pageText) && /Footprint 1,930 sq ft/.test(pageText), 'no roofing numbers on the page; the footprint is under Insulation details');
{
  // Review (P0-A): with Adjust closed the result is about a screen and a half (it was 3.9 with
  // Adjust always open): the recent lookups start soon after it.
  const toggle = page.getByRole('button', { name: /^Adjust/ });
  if ((await toggle.getAttribute('aria-expanded')) === 'true') await toggle.click();
  const vh = page.viewportSize().height;
  const screens = (await page.evaluate(() => document.getElementById('recent-head').getBoundingClientRect().top + window.scrollY)) / vh;
  console.log(`  the result with Adjust closed: ${screens.toFixed(2)} screens at ${page.viewportSize().width}x${vh}`);
  check(screens <= 1.6, `with Adjust closed the result takes ${screens.toFixed(2)} screens (the plan: about 1.5)`);
  await page.screenshot({ path: SHOTS + '03q1-roof-page-adjust-closed-375.png', fullPage: true });
  await toggle.click();
}
check((await page.locator('svg [data-edge]').count()) === 0 && (await page.locator('#roof-lower-question').count()) === 0, 'the page opens on the Insulation view too; a simple house has no lower-roof question');
await page.getByRole('radio', { name: 'Edges' }).click();
check((await page.locator('svg [data-edge]').count()) === 18 && (await page.locator('svg [data-edge="headwall"]').count()) === 1, "Edges: all of Roof Takeoff's edges are drawn, headwalls too");
check((await page.getByRole('list', { name: 'Map key' }).innerText()).replace(/\s+/g, ' ').trim() === 'Roof outline Ridge 80 ft Valley 30 ft Eave 136 ft Rake 101 ft Headwall 16 ft Left out', 'with their key');
await page.screenshot({ path: SHOTS + '03q0-roof-page-edges-375.png' });
await page.getByRole('radio', { name: 'Faces' }).click();
await page.screenshot({ path: SHOTS + '03q-roof-page-result-375.png' });
await page.screenshot({ path: SHOTS + '03r-roof-page-full-375.png', fullPage: true });
// P1-F: the insulation numbers the roof edges support, under Insulation details: the outline's eaves
// and rakes, three gable ends (two on the main roof, one on the wing), the rim joist, the baffles and
// the attic vents, "about" where they come from the edge lengths (the math is in
// lib/roof/insulation.test.ts).
await page.getByRole('button', { name: /^Insulation details/ }).click();
const insulationText = async () => (await page.locator('main [data-insulation]').innerText()).replace(/\s+/g, ' ').trim();
{
  const t = await insulationText();
  check(
    /Eaves · rakes of the outline about 126 · 85 ft/.test(t) &&
      /Gable-end walls \(3\) about 210 sq ft/.test(t) &&
      /Rim joist \(band\), 1 floor 171 ft/.test(t) &&
      /Baffles at the eaves, rafters 16" apart about 91/.test(t) &&
      /Attic vents, net free area \(1\/150 of the floor\) 5\.4 sq ft at 1\/300, with balanced high and low vents\. 10\.7 sq ft/.test(t),
    'Insulation details (P1-F): eaves · rakes about 126 · 85 ft, 3 gable ends about 210 sq ft, rim joist 171 ft, about 91 baffles at 16", vents 10.7 sq ft (5.4 at 1/300): ' + t,
  );
}
await page.getByRole('radiogroup', { name: 'Floors with a rim joist' }).getByRole('radio', { name: '2', exact: true }).click();
await page.getByRole('radiogroup', { name: 'Rafter spacing' }).getByRole('radio', { name: '24"' }).click();
{
  const t = await insulationText();
  check(/Rim joist \(band\), 2 floors 341 ft/.test(t) && /Baffles at the eaves, rafters 24" apart about 61/.test(t), 'two floors double the rim joist (341 ft); rafters 24" apart need about 61 baffles');
}
// The on-site checklist under "Check on site": nothing answered to start, one tap per answer.
const pageChecklist = page.locator('main [data-checklist]');
check(
  (await pageChecklist.innerText()).replace(/\s+/g, ' ').trim() === 'Knee walls? Yes No Finished or cathedral rooms? Yes No Attic access Ceiling hatch Pull-down stairs Walk-in door None found' &&
    (await pageChecklist.locator('[aria-checked="true"]').count()) === 0,
  'Check on site asks about knee walls, finished or cathedral rooms and the attic access, nothing answered yet (no knee-wall prompt at 6/12)',
);
await page.getByRole('radiogroup', { name: 'Knee walls' }).getByRole('radio', { name: 'No', exact: true }).click();
await page.getByRole('radiogroup', { name: 'Attic access' }).getByRole('radio', { name: 'Pull-down stairs' }).click();
check(
  (await page.getByRole('radiogroup', { name: 'Knee walls' }).getByRole('radio', { name: 'No', exact: true }).getAttribute('aria-checked')) === 'true' &&
    (await page.getByRole('radiogroup', { name: 'Attic access' }).getByRole('radio', { name: 'Pull-down stairs' }).getAttribute('aria-checked')) === 'true',
  'answered: no knee walls, pull-down stairs',
);
check(
  await page
    .locator('main [data-checklist] [role=radio], main [role=radiogroup][aria-label="Floors with a rim joist"] [role=radio], main [role=radiogroup][aria-label="Rafter spacing"] [role=radio]')
    .evaluateAll((els) => els.length === 13 && els.every((e) => e.getBoundingClientRect().height >= 44)),
  'every answer on the checklist and every floors and rafter-spacing choice is 44 px tall to tap',
);
// The rakes' own overhang, under the eaves overhang (a roof with rakes): Same keeps today's numbers;
// rakes with none add about 70 sq ft of attic floor here, said in the dock, beside the choice and on
// paper, and Same puts 1,610 back.
{
  const rakeToggle = page.getByRole('button', { name: /^Rake overhang: same as the eaves/ });
  check((await rakeToggle.count()) === 1 && (await rakeToggle.getAttribute('aria-expanded')) === 'false', 'under the eaves overhang, "Rake overhang: same as the eaves" waits closed');
  await rakeToggle.click();
  const rakeGroup = page.getByRole('radiogroup', { name: 'Rake overhang' });
  check((await rakeGroup.getByRole('radio', { name: 'Same' }).getAttribute('aria-checked')) === 'true', 'opened, it is on Same');
  await rakeGroup.getByRole('radio', { name: 'None' }).click();
  const dock = (await page.locator('[data-dock]').innerText()).replace(/\s+/g, ' ');
  const main = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
  await onPaper();
  const paperText = ((await page.getByTestId('roof-report').textContent()) ?? '').replace(/\s+/g, ' ');
  check(
    /ATTIC FLOOR 1,680 SQ FT/.test(dock) &&
      main.includes('Attic floor +70 sq ft against the same as the eaves.') &&
      main.includes('They are about 85 ft of the outline.') &&
      (await page.getByRole('radiogroup', { name: 'Eaves overhang' }).getByRole('radio', { name: '12"' }).getAttribute('aria-checked')) === 'true',
    'rakes with no overhang: attic floor 1,680 (+70 against the same as the eaves, the rakes about 85 ft of the outline), the eaves still 12"',
  );
  check(
    paperText.includes('Attic floor: Roof outline minus a 12" overhang at the eaves and none at the rakes (about: from the roof edges), without face 5.') && paperText.includes('Overhang used: 12" (rakes none)'),
    'and the report says how the attic floor was worked out: 12" at the eaves, none at the rakes (about)',
  );
  await rakeGroup.getByRole('radio', { name: 'Same' }).click();
  check(/ATTIC FLOOR 1,610 SQ FT/.test((await page.locator('[data-dock]').innerText()).replace(/\s+/g, ' ')), 'Same puts 1,610 back');
}
await page.locator('main [data-insulation]').evaluate((el) => el.scrollIntoView({ block: 'start' }));
await page.screenshot({ path: SHOTS + '03r1-roof-page-insulation-details-375.png' });
await onPaper();
await paperPhoto();
await page.emulateMedia({ media: 'print' });
const pageReport = page.getByTestId('roof-report');
check((await pageReport.isVisible()) && !(await page.locator('main').isVisible()), 'printing from the page shows only the report');
check((await pageReport.innerText()).includes('Headwall (apron) flashing') && (await pageReport.innerText()).includes('3 Cross Gable Ct, Newark, DE 19711, USA'), 'with this house');
{
  const paper = (await pageReport.innerText()).replace(/\s+/g, ' ');
  check(/Roof surface 2,140 sq ft/.test(paper) && /Order with 15% waste 23⅓ sq · 70 bundles/.test(paper) && /Drip edge Eaves \+ rakes 238/.test(paper), 'the roofing numbers stay on the report: 2,140 sq ft of roof, 70 bundles (not the 1/12 porch), 238 ft of drip edge');
  // P1-F: the insulation numbers beside the photo, the vents and what was checked on site under them.
  check(
    /Gable-end walls 3 · 210 sq ft/.test(paper) &&
      /Rim joist \(2 floors\) 341 ft/.test(paper) &&
      /Baffles \(rafters 24" apart\) 61/.test(paper) &&
      paper.includes('Attic vents (net free area): 10.7 sq ft at 1/150, or 5.4 sq ft at 1/300.') &&
      paper.includes('Gable ends and baffles are about: from the roof edges.') &&
      paper.includes('Checked on site: knee walls, no; attic access, pull-down stairs.') &&
      paper.includes('Overhang used: 12"') &&
      !paper.includes('rakes none'),
    'the report has the gable-end walls (3 · 210 sq ft), rim joist (2 floors, 341 ft), baffles (61 at 24"), the attic vents and what was checked on site; the rakes back to the eaves\' overhang',
  );
}
await page.screenshot({ path: SHOTS + '03s-roof-page-print-375.png', fullPage: true });
const pagePdf = await page.pdf({ path: SHOTS + 'roof-report-page.pdf', format: 'Letter', printBackground: true });
check(PDF_PAGES(pagePdf) === 1, 'on one letter page');
await page.emulateMedia({ media: 'screen' });
await offPaper();
await page.getByRole('button', { name: 'More actions' }).click();
await page.getByRole('menuitem', { name: 'Copy summary' }).click();
await page.getByText('Summary copied. Paste it into a note, text or email.').waitFor();
check((await page.evaluate(() => navigator.clipboard.readText())).includes('Order with 15% waste: 23⅓ squares (70 bundles)'), 'Copy summary works on the page too');
{
  // P1-F: the insulation numbers follow the wall run, before the roofing lines.
  const text = await page.evaluate(() => navigator.clipboard.readText());
  const block =
    'Wall run: 171 ft\nGable-end walls: 3, about 210 sq ft\nRim joist (band): 341 ft (2 floors)\nBaffles: about 61 (rafters 24" apart)\nAttic vents (net free area): 10.7 sq ft at 1/150, or 5.4 sq ft at 1/300\nChecked on site: knee walls, no; attic access, pull-down stairs.\nRoof surface: 2,140 sq ft';
  check(text.includes(block), 'and the summary has the gable-end walls, rim joist, baffles, attic vents and what was checked on site, after the wall run and before the roofing lines');
}
await page.setViewportSize(phone.viewport);

step('Roof lookup page: a recent lookup opens without a new lookup');
// P1-G: each finished lookup keeps the numbers the list shows (its summary), so the list reads those
// and never the stored results; one saved before summaries still shows its numbers, from its result.
await waitForDb(`select count(*) from roof_lookups where status = 'done' and summary is null`, '0', 'every finished lookup keeps the numbers the recent list shows (P1-G)');
check(
  // The page looked it up as typed with the business profile's state added (P1-C): "3 Cross Gable Ct, Newark, DE".
  psql(`select (summary->>'v')::int = 2 and (summary->>'atticFloorSqft')::numeric > 0 from roof_lookups where status = 'done' and address = '3 Cross Gable Ct, Newark, DE' and estimate_id is null order by created_at desc limit 1`) === 't',
  "the page's lookup of 3 Cross Gable Ct among them, with its attic floor",
);
check(
  psql(`with x as (update roof_lookups set summary = null where status = 'done' and address = '3 Cross Gable Ct, Newark, DE' and estimate_id is null returning 1) select count(*) from x`) === '1',
  "its summary taken away here, as a lookup saved before summaries has none",
);
await page.reload();
const recent = page.locator('section', { has: page.getByRole('heading', { name: 'Recent lookups' }) });
await recent.getByRole('button', { name: /^12 Elkton Rd, Newark, DE 19711, USA/ }).waitFor({ timeout: 15000 });
const recentText = (await recent.innerText()).replace(/\s+/g, ' ');
check(/3 Cross Gable Ct, Newark, DE 19711, USA today .* attic floor 1,610 sq ft · roof deck 1,800 sq ft · 6\/12/.test(recentText), 'recent lookups list each house with when and its insulation numbers (attic floor, roof deck, pitch): ' + recentText.slice(0, 220));
{
  // The newest lookup of 12 Elkton Rd (whatever was typed) is its row: its attic floor is its summary's.
  const kept = Number(psql(`select round((summary->>'atticFloorSqft')::numeric / 10) * 10 from roof_lookups where status = 'done' and matched_key = '12 elkton rd newark de 19711' order by created_at desc limit 1`));
  check(
    kept > 0 && new RegExp(`12 Elkton Rd, Newark, DE 19711, USA today [^·]*·? ?attic floor ${kept.toLocaleString('en-US')} sq ft`).test(recentText),
    `12 Elkton Rd's numbers come from the summary kept with its lookup (attic floor ${kept}), 3 Cross Gable Ct's (summary taken away above) from its result (P1-G)`,
  );
}
check(
  (recentText.match(/(?<!near )12 Elkton Rd, Newark, DE 19711, USA/g) ?? []).length === 1 && /Roof tapped near 12 Elkton Rd, Newark, DE 19711, USA today/.test(recentText) && !/Roof tapped at 39\.683/.test(recentText),
  'one row per house, and the roof tapped on the photo titled by the house it is near, not by its coordinates',
);
const paidBeforeRecent = roofCalls().length;
await recent.getByRole('button', { name: /^12 Elkton Rd, Newark, DE 19711, USA/ }).click();
await page.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 15000 });
await page.getByText(/Saved lookup from today/).waitFor();
check(roofCalls().length === paidBeforeRecent && (await page.getByTestId('roof-address').innerText()) === '12 Elkton Rd, Newark, DE 19711, USA', 'opening one shows the saved lookup, with no new lookup');
{
  const b = await basePhoto(page.locator('main'), 'main');
  check(b.base === 'solar' && b.own?.loaded && b.under, `with Google's own photo, read back with the saved lookup: ${JSON.stringify(b)}`);
}
await recent.getByRole('button', { name: /^3 Cross Gable Ct, Newark, DE 19711, USA/ }).click();
// P0-D: the note says what Start makes (was "…with an Attic area that already has these numbers.", which it hadn't).
await page.getByText('A new estimate for 3 Cross Gable Ct with an Attic area of 1,610 sq ft.', { exact: true }).waitFor({ timeout: 15000 });
check(roofCalls().length === paidBeforeRecent, 'nor for the next one');
// Open issue 2 (wave 2): a toast belongs to its lookup. Face 5 (the porch) tapped on this house's photo
// says so with Undo; opening another lookup takes the toast away (it carried over before).
{
  await page.waitForFunction(() => { const i = document.querySelector('main img'); return i && i.complete && i.naturalWidth === 1280; });
  await page.locator('main [data-testid="roof-frame"]').scrollIntoViewIfNeeded();
  const spot = await faceSpot(5);
  if (spot) await page.mouse.click(spot.x, spot.y);
  const counted = page.locator('[data-toast-region]', { hasText: /^Face 5 counted · attic floor [\d,]+/ });
  const shown = await counted
    .getByRole('button', { name: 'Undo' })
    .waitFor({ timeout: 3000 })
    .then(() => true, () => false);
  check(Boolean(spot) && shown, 'a face tapped on a checked house is said in a toast with Undo ("Face 5 counted · attic floor …")');
  const withPorch = shown ? /attic floor ([\d,]+)/.exec(await counted.innerText())?.[1] : null;
  await recent.getByRole('button', { name: /^12 Elkton Rd, Newark, DE 19711, USA/ }).click();
  await page.getByTestId('roof-address').filter({ hasText: '12 Elkton Rd' }).waitFor({ timeout: 15000 });
  check((await page.locator('[data-toast-region] button').count()) === 0, "opening another lookup takes the toast with it (it doesn't carry over)");
  // Back to 3 Cross Gable: it opens on the face just tapped, whether that change's save has landed or
  // is still on its way (review wave 2, fourth round: it opened on the server's older copy, which the
  // change then went over). Face 5 tapped again leaves the porch out, as Start below expects.
  await recent.getByRole('button', { name: /^3 Cross Gable Ct, Newark, DE 19711, USA/ }).click();
  await page.getByText(`A new estimate for 3 Cross Gable Ct with an Attic area of ${withPorch} sq ft.`, { exact: true }).waitFor({ timeout: 15000 });
  check(roofCalls().length === paidBeforeRecent && withPorch !== '1,610', `still no new lookup, and it opens on the face just tapped (attic floor ${withPorch}), not an older copy`);
  await page.waitForFunction(() => { const i = document.querySelector('main img'); return i && i.complete && i.naturalWidth === 1280; });
  await page.locator('main [data-testid="roof-frame"]').scrollIntoViewIfNeeded();
  const back = await faceSpot(5);
  if (back) await page.mouse.click(back.x, back.y);
  await page.getByText('A new estimate for 3 Cross Gable Ct with an Attic area of 1,610 sq ft.', { exact: true }).waitFor({ timeout: 15000 });
  check(Boolean(back), 'face 5 tapped again leaves the porch out: 1,610 sq ft again');
}
{
  // P1-F: an answer on the on-site checklist goes with the lookup to the new estimate (checked below).
  const pageAdjust = page.getByRole('button', { name: /^Adjust/ });
  if ((await pageAdjust.getAttribute('aria-expanded')) !== 'true') await pageAdjust.click();
  await page.getByRole('radiogroup', { name: 'Attic access' }).getByRole('radio', { name: 'Ceiling hatch' }).click();
}

step('Roof lookup page: Start an estimate here');
await page.getByRole('button', { name: 'Start an estimate here' }).click();
// P0-D: the new estimate opens on the Areas step with the Attic open and already filled (was: the
// Customer step, and an Attic with "no size yet", Incomplete). The link carries the step and the
// area; once open, the address is the plain ?e= link again.
await page.waitForURL(/\/field\?e=[0-9a-f-]{36}(&step=areas&area=[0-9a-f-]{36})?$/, { timeout: 30000 });
await page.getByLabel('Square feet').waitFor();
const steps = page.getByRole('navigation', { name: 'Estimate steps' });
const crossAttic = page.getByRole('button', { name: /^Attic/ });
check((await steps.getByRole('button', { name: 'Areas' }).getAttribute('aria-current')) === 'step' && (await crossAttic.getAttribute('aria-expanded')) === 'true', 'it opens on the Areas step with the Attic open');
check(await crossAttic.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; }), "the Attic's header (its size and Ready) is in view as it opens");
check((await page.getByLabel('Square feet').inputValue()) === '1610', 'Square feet is 1,610: the attic floor the page showed');
check((await crossAttic.getByText('Ready', { exact: true }).count()) === 1 && /Attic · 1,610 sq ft/.test(await crossAttic.innerText()), 'the Attic says Ready');
// P1-A: where it came from is the area's source tag and line (was a line in the prep notes).
{
  const said = ((await page.locator('[data-roof-source]').textContent()) ?? '').replace(/\s+/g, ' ');
  check(
    (await page.getByLabel('Prep notes / obstructions').inputValue()) === '' &&
      said.includes('Satellite · High · May 2024') &&
      said.includes('Attic floor 1,610 sq ft, 12" eaves off, face 5 left out.') &&
      !said.includes('House checked by'),
    `with where it came from on the area, and empty prep notes (Google matched the house itself: nobody needed to check it): ${said}`,
  );
}
check(roofCalls().length === paidBeforeRecent, 'with no new lookup');
check(/\/field\?e=[0-9a-f-]{36}$/.test(page.url()), 'and the address is the plain estimate link again: ' + page.url().replace(BASE, ''));
check((await page.getByRole('button', { name: /^Attic/ }).count()) === 1, 'one Attic area (no lower roof was answered Garage, so no Garage)');
await page.screenshot({ path: SHOTS + '03t0-roof-started-estimate-areas.png' });
await steps.getByRole('button', { name: 'Customer' }).click();
await page.getByLabel('Street address').waitFor();
check(
  (await page.getByLabel('Street address').inputValue()) === '3 Cross Gable Ct' &&
    (await page.getByLabel('City').inputValue()) === 'Newark' &&
    (await page.getByLabel('State').inputValue()) === 'DE' &&
    (await page.getByLabel('ZIP').inputValue()) === '19711',
  'the new estimate has the address Google matched: street, city, state and ZIP',
);
await steps.getByRole('button', { name: 'Areas' }).click();
await crossAttic.waitFor();
if ((await crossAttic.getAttribute('aria-expanded')) !== 'true') await crossAttic.click();
await page.getByRole('button', { name: /Look up from the address/ }).click();
await roof.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 5000 });
check(roofCalls().length === paidBeforeRecent && (await roof.getByText(/Saved lookup from today/).count()) === 1, "the attic's lookup opens at once, with no new lookup");
check(/ATTIC FLOOR 1,610 SQ FT/.test(await dockText()) && (await roof.getByRole('button', { name: 'Use 1,610 sq ft' }).isEnabled()), 'with the same numbers, ready to use (Google matched the house itself)');
check((await roof.getByText('Confidence: High', { exact: true }).count()) === 1, 'a house Google matched itself, on a sharp photo: High');
{
  const sheetAdjust = roof.getByRole('button', { name: /^Adjust/ });
  if ((await sheetAdjust.getAttribute('aria-expanded')) !== 'true') await sheetAdjust.click();
  check(
    (await roof.getByRole('radiogroup', { name: 'Attic access' }).getByRole('radio', { name: 'Ceiling hatch' }).getAttribute('aria-checked')) === 'true',
    "the on-site checklist answered on the page (attic access: ceiling hatch) came with the lookup to the estimate's attic (P1-F)",
  );
}
await page.setViewportSize({ width: 375, height: 812 });
await page.screenshot({ path: SHOTS + '03t-roof-sheet-cross-gable-375.png' });
await onPaper();
await page.emulateMedia({ media: 'print' });
check(/Headwall \(apron\) flashing Headwalls 16/.test((await page.getByTestId('roof-report').innerText()).replace(/\s+/g, ' ')), 'and the materials of this roof, on its report (P0-F)');
await page.emulateMedia({ media: 'screen' });
await offPaper();
await page.setViewportSize(phone.viewport);
await roof.getByRole('button', { name: 'Close' }).click();
await page.reload();
await page.getByRole('navigation', { name: 'Estimate steps' }).getByRole('button', { name: 'Areas' }).click();
await crossAttic.waitFor();
if ((await crossAttic.getAttribute('aria-expanded')) !== 'true') await crossAttic.click();
await page.getByRole('button', { name: /Look up from the address/ }).click();
await roof.getByText(/Saved lookup from today/).waitFor({ timeout: 15000 });
check(roofCalls().length === paidBeforeRecent, "after a reload the server finds the page's lookup by the address Google matched: still no new lookup");
await waitForDb(`select count(*) from roof_lookups where address_key = '3 cross gable ct newark de 19711'`, '0', 'and logs none');
await roof.getByRole('button', { name: 'Close' }).click();

step('Roof lookup page: an old map-pin link is looked up at the pin');
const paidBeforePin = roofCalls().length;
await page.goto(BASE + '/field/roof?address=39.6829%2C-75.7509');
await page.waitForFunction(() => document.querySelector('input[autocomplete="street-address"]')?.value === '39.6829,-75.7509');
await page.getByRole('button', { name: 'Look up', exact: true }).click();
await page.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 30000 });
const pinCall = roofCalls().at(-1);
check(roofCalls().length === paidBeforePin + 1 && !pinCall.address && pinCall.pin?.lat === 39.6829 && pinCall.pin?.lng === -75.7509, `Roof Takeoff is asked for that spot, not for "39.6829,-75.7509" as an address: ${JSON.stringify(pinCall)}`);
await waitForDb(`select count(*) from roof_lookups where created_by = '${EST.id}' and status = 'done' and address is null and abs(pin_lat - 39.6829) < 1e-9 and abs(pin_lng + 75.7509) < 1e-9`, '1', 'logged as a pin lookup');
check((await page.getByText('Is the white outline on the roof you tapped?').count()) === 1, 'and the estimator is asked to check the roof');
await onPaper();
check((await page.getByTestId('roof-report').textContent()).includes('Roof tapped at 39.68290, -75.75090'), 'the report names the spot');
await offPaper();

step('Roof lookup page: the right roof tapped, then Start an estimate here');
await page.goto(BASE + '/field/roof');
await page.getByLabel('Address').fill('12 Elkton Rd, Newark, DE 19711');
await page.getByRole('button', { name: 'Look up', exact: true }).click();
await page.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 30000 });
await page.waitForFunction(() => { const i = document.querySelector('main img'); return i && i.complete && i.naturalWidth === 1280; });
await page.evaluate(() => window.scrollTo(0, 0));
await firstScreen(page.locator('body'), 'the page');
await page.screenshot({ path: SHOTS + '03w-roof-page-first-screen-390.png' });
await page.setViewportSize({ width: 375, height: 667 });
await page.evaluate(() => window.scrollTo(0, 0));
await firstScreen(page.locator('body'), 'the page');
await page.screenshot({ path: SHOTS + '03w2-roof-page-first-screen-375x667.png' });
await page.setViewportSize(phone.viewport);
// P1-A: the page opens the house's saved lookup with the choices saved with it: the 18" eaves the
// estimator chose for this house on the estimate. (Its house check came off when the estimator
// tapped another roof there, so it is asked here.)
check(
  /ATTIC FLOOR 1,370 SQ FT/.test((await page.locator('[data-dock]').innerText()).replace(/\s+/g, ' ')),
  'the page opens the house with the 18" eaves chosen for it on the estimate: attic floor 1,370 (its lower roof not answered here)',
);
await page.getByRole('button', { name: 'Tap the right roof', exact: true }).click();
check((await page.getByRole('region', { name: 'Actions' }).count()) === 0 && (await page.getByText('Tap the right roof on the photo', { exact: true }).count()) === 1, 'the page: picking the right roof hides the dock for its own bar');
const pagePhoto = page.getByRole('button', { name: 'Tap the right roof on the photo' });
const pagePhotoBox = await pagePhoto.boundingBox();
// Another spot than the one tapped in the area sheet (more than 2 m from it), so this is a new lookup to check.
await pagePhoto.click({ position: { x: pagePhotoBox.width * 0.6, y: pagePhotoBox.height * 0.36 } });
await page.getByText('Look up this roof instead?').locator('..').getByRole('button', { name: 'Look up', exact: true }).click();
await page.getByText('The roof you tapped on the photo').waitFor({ timeout: 30000 });
await page.evaluate(() => window.scrollTo(0, 0));
await page.getByRole('button', { name: 'Right house', exact: true }).click();
check(await page.getByRole('button', { name: 'Start an estimate here' }).isDisabled(), 'Start waits for the lower roof too');
{
  // Review: once the house is checked, the question Start waits for takes its place under the photo,
  // its answers on the first screen above the dock (was 340 px under it, below the reasons).
  await page.evaluate(() => window.scrollTo(0, 0));
  const answer = await page.locator('#roof-lower-question').getByRole('button', { name: 'Garage' }).boundingBox();
  const dock = await page.locator('[data-dock]').boundingBox();
  const photoBottom = await page.locator('main img[alt^="Aerial photo"]').evaluate((img) => img.closest('[data-testid="roof-frame"]').getBoundingClientRect().bottom);
  const row = await page.locator('#roof-house-check').boundingBox();
  check(answer && dock && answer.y + answer.height <= dock.y && answer.y > photoBottom && row.y > answer.y, `after Right house the lower-roof question is right under the photo, its answers above the dock (${Math.round(answer?.y ?? -1)} + ${Math.round(answer?.height ?? 0)} <= ${Math.round(dock?.y ?? -1)})`);
  await page.screenshot({ path: SHOTS + '03w1-roof-page-question-first.png' });
}
await page.getByRole('button', { name: 'Living space', exact: true }).click();
// 1,870 at the house's 18" eaves (1,970 at 12").
await page.getByText('A new estimate for 12 Elkton Rd with an Attic area of 1,870 sq ft.', { exact: true }).waitFor({ timeout: 15000 });
check(await page.getByRole('button', { name: 'Start an estimate here' }).isEnabled(), "a roof tapped on the photo can start an estimate, with the address the house was looked up by");
await onPaper();
check((await page.getByTestId('roof-report').textContent()).includes('Roof tapped near 12 Elkton Rd, Newark, DE 19711 (39.683'), 'and the report says which house the tapped roof is');
await offPaper();
const paidBeforeTappedStart = roofCalls().length;
// P0-D: Start writes only the phone's copy, so it works with no signal (the lookup is already on screen):
// the field app's cached shell opens the new estimate from the link, its Attic filled.
await ctx.setOffline(true);
offlineStep = true;
await page.getByRole('button', { name: 'Start an estimate here' }).click();
await page.waitForURL(/\/field\?e=[0-9a-f-]{36}(&step=areas&area=[0-9a-f-]{36})?$/, { timeout: 30000 });
await page.getByLabel('Square feet').waitFor();
check(
  (await page.getByLabel('Square feet').inputValue()) === '1870' && roofCalls().length === paidBeforeTappedStart,
  "with no signal too: the Attic opens filled with the tapped roof's attic floor, its lower roof counted (1,870 at the house's 18\" eaves), with no new lookup",
);
check(((await page.locator('[data-roof-source]').textContent()) ?? '').includes('Attic floor 1,870 sq ft, 18" eaves off, face 5 left out. House checked by Eddie.'), 'and the Attic keeps where it came from, with who checked the tapped roof');
await page.screenshot({ path: SHOTS + '03w3-roof-started-offline.png' });
await ctx.setOffline(false);
offlineStep = false;
await page.getByRole('navigation', { name: 'Estimate steps' }).getByRole('button', { name: 'Customer' }).click();
await page.getByLabel('Street address').waitFor();
check(
  (await page.getByLabel('Street address').inputValue()) === '12 Elkton Rd' && (await page.getByLabel('City').inputValue()) === 'Newark' && (await page.getByLabel('ZIP').inputValue()) === '19711',
  'the new estimate has the house address',
);
await page.getByRole('navigation', { name: 'Estimate steps' }).getByRole('button', { name: 'Areas' }).click();
const tappedAttic = page.getByRole('button', { name: /^Attic/ });
await tappedAttic.waitFor();
if ((await tappedAttic.getAttribute('aria-expanded')) !== 'true') await tappedAttic.click();
await page.getByRole('button', { name: /Look up from the address/ }).click();
await roof.getByText('The roof you tapped on the photo').waitFor({ timeout: 5000 });
check(roofCalls().length === paidBeforeTappedStart && (await roof.getByRole('button', { name: /^Use / }).isEnabled()), "the attic opens on the tapped roof, already checked and its lower roof answered, with no new lookup");
await roof.getByRole('button', { name: 'Close' }).click();

step('Roof lookup page: a house checked on an estimate opens checked (P1-A)');
// 878 Elkton Rd was looked up on an estimate's Attic earlier, checked (Right house) and its lower
// roof answered Living space: the page reuses that lookup with its check and answers.
await page.goto(BASE + '/field/roof');
await page.getByLabel('Address').fill('878 Elkton Rd, Newark, DE 19711');
const paidBefore878Page = roofCalls().length;
await page.getByRole('button', { name: 'Look up', exact: true }).click();
await page.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 30000 });
{
  const houseRow = (await page.locator('#roof-house-check').innerText()).replace(/\s+/g, ' ');
  check(
    roofCalls().length === paidBefore878Page && /Right house · Photo Jun 2023/.test(houseRow) && /Confirmed today \d{1,2}:\d{2} [AP]M by Eddie/.test(houseRow) && !/Google found 12 Elkton Rd, not 878/.test(houseRow),
    'the saved lookup opens checked: Right house, who checked it and when, no hazard, and no new lookup',
  );
}
await page.getByText('A new estimate for 878 Elkton Rd with an Attic area of 1,970 sq ft.', { exact: true }).waitFor({ timeout: 15000 });
check(
  (await page.getByRole('button', { name: 'Start an estimate here' }).isEnabled()) && (await page.locator('#roof-lower-question').count()) === 0,
  'Start is ready with no extra tap: the lower roof keeps its answer (Living space)',
);
await page.screenshot({ path: SHOTS + '03x0-roof-page-remembered.png' });

step('Roof lookup page: Google matched another house, then Start an estimate here');
// The stand-in answers 12 Elkton Rd (exactly, ROOFTOP) for 880 Elkton Rd (as for 878, which the
// estimator checked on an estimate earlier). Once the estimator says Right house, the house is the
// one they typed: Start gives the new estimate 880 Elkton Rd, with Google's 12 Elkton Rd one tap
// away (was: always Google's, the house the hazard warned about).
await page.goto(BASE + '/field/roof');
await page.getByLabel('Address').fill('880 Elkton Rd, Newark, DE 19711');
await page.getByRole('button', { name: 'Look up', exact: true }).click();
await page.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 30000 });
{
  const houseRow = (await page.locator('#roof-house-check').innerText()).replace(/\s+/g, ' ');
  check(
    /Google found 12 Elkton Rd, not 880\./.test(houseRow) && /Check the house · Photo Jun 2023/.test(houseRow) && !/House found/.test(houseRow),
    'the page: the hazard for another house, and the house tag says "Check the house", never "House found" under it',
  );
}
await page.getByRole('button', { name: 'Living space', exact: true }).click();
await page.getByRole('button', { name: 'Right house', exact: true }).click();
await page.getByText('A new estimate for 880 Elkton Rd with an Attic area of 1,970 sq ft.', { exact: true }).waitFor({ timeout: 15000 });
check((await page.locator('#roof-house-check').innerText()).includes('Right house · Photo Jun 2023'), 'checked: the tag says Right house');
await page.getByRole('button', { name: 'Use 12 Elkton Rd instead' }).click();
await page.getByText('A new estimate for 12 Elkton Rd with an Attic area of 1,970 sq ft.', { exact: true }).waitFor({ timeout: 5000 });
await page.getByRole('button', { name: 'Use 880 Elkton Rd instead' }).click();
await page.getByText('A new estimate for 880 Elkton Rd with an Attic area of 1,970 sq ft.', { exact: true }).waitFor({ timeout: 5000 });
check(true, "Start would make the typed house's estimate (880 Elkton Rd), with Google's 12 Elkton Rd one tap away and back");
const paidBefore878 = roofCalls().length;
await page.getByRole('button', { name: 'Start an estimate here' }).click();
await page.waitForURL(/\/field\?e=[0-9a-f-]{36}(&step=areas&area=[0-9a-f-]{36})?$/, { timeout: 30000 });
await page.getByLabel('Square feet').waitFor();
check((await page.getByLabel('Square feet').inputValue()) === '1970' && roofCalls().length === paidBefore878, 'the Attic opens filled (1,970), with no new lookup');
await page.getByRole('navigation', { name: 'Estimate steps' }).getByRole('button', { name: 'Customer' }).click();
await page.getByLabel('Street address').waitFor();
check(
  (await page.getByLabel('Street address').inputValue()) === '880 Elkton Rd' && (await page.getByLabel('City').inputValue()) === 'Newark' && (await page.getByLabel('ZIP').inputValue()) === '19711',
  'the new estimate is for 880 Elkton Rd, the house the estimator checked (not Google\'s 12 Elkton Rd)',
);

step('Roof lookup page: a roof with 24 faces still prints on one page');
await page.goto(BASE + '/field/roof');
await page.setViewportSize({ width: 360, height: 780 });
await page.getByLabel('Address').fill('24 Many Faces Ln, Newark, DE 19711');
await page.getByRole('button', { name: 'Look up', exact: true }).click();
await page.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 30000 });
// Open issue 5 (wave 2): while its lower roofs are unanswered, the stand-in's repeated faces leave
// out more than the whole roof. The dock says so instead of a bare 0 (was ATTIC FLOOR 0 / ROOF DECK 0),
// and Start waits.
{
  const before = (await page.locator('[data-dock]').innerText()).replace(/\s+/g, ' ');
  check(
    /ATTIC FLOOR — Check the faces ROOF DECK — Check the faces/i.test(before) && !/\b0 SQ FT/i.test(before) && (await page.getByRole('button', { name: 'Start an estimate here' }).isDisabled()),
    'parts left out adding up to more than the whole roof: a dash and "Check the faces", never a bare 0; Start waits: ' + before.slice(0, 90),
  );
  await page.screenshot({ path: SHOTS + '03u0-roof-page-left-out-too-big-360.png' });
}
// Every lower roof answered Living space (P0-C), so the dock has its numbers, with their change chips.
check(
  await page.locator('#roof-lower-question').evaluate((el) => {
    const c = el.getBoundingClientRect();
    return [...el.querySelectorAll('button')].every((b) => {
      const r = b.getBoundingClientRect();
      return r.left >= c.left && r.right <= c.right;
    });
  }),
  'at 360 px the lower-roof answers stay inside their card (Garage, Living space and Leave out on one row)',
);
for (let i = 0; i < 12 && (await page.locator('#roof-lower-question').count()) > 0; i++) {
  const card = page.locator('#roof-lower-question');
  await card.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await card.getByRole('button', { name: 'Living space', exact: true }).first().click();
}
await page.evaluate(() => window.scrollTo(0, 0));
const manyDock = (await page.locator('[data-dock]').innerText()).replace(/\s+/g, ' ');
check(/ATTIC FLOOR 1,970 SQ FT/.test(manyDock) && /ROOF DECK 2,\d{3} SQ FT/.test(manyDock), 'every lower roof answered: the dock has the numbers: ' + manyDock.slice(0, 70));
await page.getByRole('button', { name: /^Insulation details/ }).click();
await page.screenshot({ path: SHOTS + '03u-roof-page-many-faces-360.png' });
// The dock's cells and the details table stay on a 360 px phone: nothing runs off the side or into
// the next cell, with this house's numbers and with a big building's five-digit ones (was: the
// five-digit roof surface under Roofing, which left the screen in P0-F).
const fitsAt360 = () =>
  page.evaluate(() => {
    const cells = [...document.querySelectorAll('[data-dock] [data-gauge]')];
    // The text itself (a number's flash box reaches 4 px past it on purpose).
    const textRight = (c) => {
      const walk = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let right = -Infinity;
      for (let t = walk.nextNode(); t; t = walk.nextNode()) {
        if (!t.data.trim()) continue;
        range.selectNodeContents(t);
        right = Math.max(right, range.getBoundingClientRect().right);
      }
      return right;
    };
    const intoNext = cells.filter((c) => textRight(c) > c.getBoundingClientRect().right + 0.5).length;
    const offSide = [...document.querySelectorAll('[data-dock] [data-gauge] *, main table *')].filter((el) => el.getBoundingClientRect().right > window.innerWidth + 0.5).length;
    return cells.length === 3 && intoNext === 0 && offSide === 0 && document.documentElement.scrollWidth <= window.innerWidth;
  });
check(await fitsAt360(), "the dock's three cells and the faces table stay inside a 360 px phone");
{
  // Five-digit numbers written into the dock's cells for the measurement only, then put back.
  const put = (texts) =>
    page.evaluate((texts) => {
      const nums = [...document.querySelectorAll('[data-dock] [data-gauge="floor"] .gauge-m, [data-dock] [data-gauge="deck"] .gauge-m')];
      return nums.map((n, i) => {
        const was = n.firstChild.data;
        n.firstChild.data = texts[i];
        return was;
      });
    }, texts);
  const was = await put(['12,340', '13,560']);
  check(await fitsAt360(), "and a big building's five-digit numbers (12,340 and 13,560 sq ft) fit the dock's cells too");
  await put(was);
}
await page.setViewportSize(phone.viewport);
await onPaper();
await paperPhoto();
await page.emulateMedia({ media: 'print' });
const manyReport = page.getByTestId('roof-report');
check((await manyReport.locator('[data-columns]').getAttribute('data-columns')) === '2' && (await manyReport.locator('table').count()) >= 3, 'the 24 faces go in two tables side by side');
await page.setViewportSize({ width: 816, height: 1056 });
await page.screenshot({ path: SHOTS + '03v-roof-print-many-faces-letter.png', fullPage: true });
await page.setViewportSize(phone.viewport);
const manyPdf = await page.pdf({ path: SHOTS + 'roof-report-many-faces.pdf', format: 'Letter', printBackground: true });
check(PDF_PAGES(manyPdf) === 1, 'and the report still prints on one letter page');
await page.emulateMedia({ media: 'screen' });
await offPaper();
await stubPrint();
await page.getByRole('button', { name: 'More actions' }).click();
await page.getByRole('menuitem', { name: 'Print or save PDF' }).click();
check((await printedAs()) === 'Roof takeoff - 24 Many Faces Ln, Newark, DE 19711, USA', 'Print names the PDF after the house on the page too');
// The report leaves on the page's next render after the print (React's update, not at once).
check(
  (await page.evaluate(() => window.__paperAtPrint)) === true &&
    (await page.getByTestId('roof-report').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false)),
  'with the 24-face report and its photo on the page as it prints, gone after (P1-G)',
);

step('Roof lookup page: a Cape (12/12 main roof) asks about knee walls (P1-F)');
// The stand-in answers with Roof Takeoff's own Cape (a 12/12 main roof with a shed dormer, a lower
// garage roof and a porch): a main roof of 10/12 or more puts the knee-wall prompt first on the
// on-site checklist, under Insulation details and on paper, until knee walls are answered.
await page.goto(BASE + '/field/roof');
await page.setViewportSize(phone.viewport);
await page.getByLabel('Address').fill('7 Cape Dormer Way, Newark, DE 19711');
await page.getByRole('button', { name: 'Look up', exact: true }).click();
await page.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 30000 });
{
  const KNEE = 'Steep roof (12/12): look for knee walls and rooms in the attic.';
  const capeAdjust = page.getByRole('button', { name: /^Adjust/ });
  if ((await capeAdjust.getAttribute('aria-expanded')) !== 'true') await capeAdjust.click();
  const capeList = page.locator('main [data-checklist]');
  check(
    (await capeList.innerText()).replace(/\s+/g, ' ').trim().startsWith(`${KNEE} Knee walls? Yes No`),
    "the Cape's main roof is 12/12: Check on site starts with the knee-wall prompt, then asks about knee walls",
  );
  await page.getByRole('button', { name: /^Insulation details/ }).click();
  const capeRows = (await page.locator('main [data-insulation]').innerText()).replace(/\s+/g, ' ');
  check(
    /Gable-end walls \(2\) about 340 sq ft/.test(capeRows) && /Baffles at the eaves, rafters 16" apart about 55/.test(capeRows),
    'Insulation details: the two gable ends of the main roof (about 340 sq ft; the garage waits for its answer) and about 55 baffles: ' + capeRows,
  );
  check((await page.locator('main').getByText(KNEE, { exact: true }).count()) === 2, 'the prompt is under Insulation details too');
  // It fits a phone with everything open, both sizes, light and dark.
  for (const [width, height] of [
    [390, 844],
    [375, 667],
  ]) {
    await page.setViewportSize({ width, height });
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `at ${width}x${height} the checklist and Insulation details fit without scrolling sideways`);
  }
  await capeList.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: SHOTS + '03w-roof-page-cape-checklist-375x667.png' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: SHOTS + '03w1-roof-page-cape-checklist-dark.png' });
  await page.locator('main [data-insulation]').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: SHOTS + '03w2-roof-page-cape-insulation-dark.png' });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize(phone.viewport);
  await onPaper();
  await paperPhoto();
  await page.emulateMedia({ media: 'print' });
  // The paper as it is now: put on again, since it isn't kept up to date between prints (P1-G).
  const capePaper = async () => {
    await onPaper();
    return (await page.getByTestId('roof-report').innerText()).replace(/\s+/g, ' ');
  };
  check(/Check on site: .*Steep roof \(12\/12\): look for knee walls and rooms in the attic\./.test(await capePaper()) && /Gable-end walls 2 · 340 sq ft/.test(await capePaper()), 'on paper the prompt is one of the checks on site, beside the two gable ends');
  await page.emulateMedia({ media: 'screen' });
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Copy summary' }).click();
  await page.getByText('Summary copied. Paste it into a note, text or email.').first().waitFor();
  check((await page.evaluate(() => navigator.clipboard.readText())).includes(`\n  - ${KNEE}`), 'and in the copied summary');
  // Answered: the prompt goes everywhere, and paper says what was checked.
  await page.getByRole('radiogroup', { name: 'Knee walls' }).getByRole('radio', { name: 'Yes', exact: true }).click();
  await page.getByRole('radiogroup', { name: 'Finished or cathedral rooms' }).getByRole('radio', { name: 'Yes', exact: true }).click();
  await page.getByRole('radiogroup', { name: 'Attic access' }).getByRole('radio', { name: 'Walk-in door' }).click();
  check(
    (await page.locator('main').getByText(KNEE, { exact: true }).count()) === 0 &&
      (await page.getByRole('radiogroup', { name: 'Knee walls' }).getByRole('radio', { name: 'Yes', exact: true }).getAttribute('aria-checked')) === 'true',
    'knee walls answered Yes: the prompt goes from the screen, the answer stays on the checklist',
  );
  await page.emulateMedia({ media: 'print' });
  check(
    !(await capePaper()).includes('Steep roof') && (await capePaper()).includes('Checked on site: knee walls, yes; finished or cathedral rooms, yes; attic access, walk-in door.'),
    'on paper: "Checked on site: knee walls, yes; finished or cathedral rooms, yes; attic access, walk-in door." in place of the prompt',
  );
  await page.setViewportSize({ width: 816, height: 1056 });
  await page.screenshot({ path: SHOTS + '03w3-roof-print-cape-letter.png', fullPage: true });
  await page.setViewportSize(phone.viewport);
  const capePdf = await page.pdf({ path: SHOTS + 'roof-report-cape.pdf', format: 'Letter', printBackground: true });
  check(PDF_PAGES(capePdf) === 1, 'and the report prints on one letter page');
  await page.emulateMedia({ media: 'screen' });
  await offPaper();
}

/** The satellite lookups kept on a phone (P1-B: IndexedDB koala-estimator, roofLookups): house key, lookup, whose, and any save still waiting. */
const phoneRoofLookups = (p) =>
  p.evaluate(async () => {
    if (!(await indexedDB.databases()).some((d) => d.name === 'koala-estimator')) return [];
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('koala-estimator');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    try {
      if (!db.objectStoreNames.contains('roofLookups')) return [];
      const rows = await new Promise((res, rej) => {
        const r = db.transaction('roofLookups').objectStore('roofLookups').getAll();
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      return rows.map((r) => ({ key: r.key, lookupId: r.lookupId, ownerId: r.ownerId, unsent: r.unsent ?? null }));
    } finally {
      db.close();
    }
  });
/** Waits (up to `ms`) for the phone's saved lookups to pass `test`; the last read either way. */
const phoneRoofLookupsUntil = async (p, test, ms = 10000) => {
  const until = Date.now() + ms;
  let rows = await phoneRoofLookups(p);
  while (!test(rows) && Date.now() < until) {
    await p.waitForTimeout(200);
    rows = await phoneRoofLookups(p);
  }
  return rows;
};

step('a saved lookup opens with no signal (P1-B)');
{
  // With signal: a new estimate's Attic is looked up once. The house is not checked yet and its
  // lower roof not answered: both are done with no signal below.
  await page.goto(BASE + '/field');
  await page.getByRole('heading', { name: 'Estimates' }).waitFor();
  await page.getByRole('button', { name: 'New estimate', exact: true }).click();
  await page.getByLabel('First name').fill('Dana');
  await page.getByLabel('Last name').fill('Signal');
  await page.getByLabel('Street address').fill('16 Elkton Rd');
  await page.getByLabel('ZIP').fill('19711');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: '+ Attic' }).click();
  const paidBeforeSaved = roofCalls().length;
  await page.getByRole('button', { name: /Look up from the address/ }).click();
  await roof.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 30000 });
  check(roofCalls().length === paidBeforeSaved + 1 && (await roof.getByRole('button', { name: 'Right house', exact: true }).count()) === 1, 'with signal: one paid lookup of 16 Elkton Rd, the house not checked yet');
  await roof.getByRole('button', { name: 'Close' }).click();
  const savedEstimate = new URL(page.url()).searchParams.get('e');
  const savedKey = `${savedEstimate}|16 elkton rd newark de 19711`;
  const kept = await phoneRoofLookupsUntil(page, (rows) => rows.some((r) => r.key === savedKey));
  const savedLookupId = kept.find((r) => r.key === savedKey)?.lookupId;
  check(Boolean(savedLookupId) && kept.find((r) => r.key === savedKey)?.ownerId === EST.id, "the lookup is kept on the phone, for the estimate and its address, as the estimator's own");

  // No signal, and the app opened again (as after a phone restart): the estimate and its lookup come from the phone.
  await ctx.setOffline(true);
  offlineStep = true;
  await page.reload();
  await page.getByRole('navigation', { name: 'Estimate steps' }).getByRole('button', { name: 'Areas' }).click();
  const savedAttic = page.getByRole('button', { name: /^Attic/ });
  await savedAttic.waitFor({ timeout: 15000 });
  if ((await savedAttic.getAttribute('aria-expanded')) !== 'true') await savedAttic.click();
  const openSaved = page.getByRole('button', { name: 'Open saved lookup' });
  await openSaved.waitFor({ timeout: 10000 });
  check(
    (await openSaved.isEnabled()) && (await page.getByText(/^No signal\. Opens the lookup of 16 Elkton Rd saved on this phone \(today \d{1,2}:\d{2} [AP]M\)\.$/).count()) === 1,
    'with no signal, an area whose estimate has a lookup keeps its button: "Open saved lookup", saved on this phone',
  );
  check((await page.getByText('No signal. The satellite lookup needs a connection.').count()) === 0, 'and does not say the lookup needs a connection');
  {
    // The button and its line fit a 375 px phone (no sideways scroll), and the button is a full tap target.
    await page.setViewportSize({ width: 375, height: 667 });
    const box = await openSaved.boundingBox();
    check(box && box.height >= 44 && (await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)), `"Open saved lookup" is at least 44 px tall and the page fits 375 px (${Math.round(box?.height ?? 0)} px)`);
    await page.screenshot({ path: SHOTS + '03y-roof-open-saved-offline-375.png', fullPage: true });
    await page.setViewportSize(phone.viewport);
  }
  await openSaved.click();
  await roof.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 10000 });
  check(
    (await roof.getByText(/Saved lookup from today/).count()) === 1 && (await roof.locator('[role=status]').innerText()) === 'Found the roof: a saved lookup.' && roofCalls().length === paidBeforeSaved + 1,
    'the sheet opens on the saved lookup at once, with no new lookup',
  );
  check((await roof.getByText('New lookup needs a connection').count()) === 1 && (await roof.getByRole('button', { name: 'New lookup' }).count()) === 0, 'only a new lookup needs a connection, and says so');
  // The house check and the lower-roof question work with no signal; then Use.
  check(await roof.getByRole('button', { name: /^Use / }).isDisabled(), 'Use waits for the house check, as with signal');
  await roof.getByRole('button', { name: 'Right house', exact: true }).click();
  await roof.locator('#roof-lower-question').getByRole('button', { name: 'Living space', exact: true }).click();
  const useSaved = roof.getByRole('button', { name: 'Use 1,970 sq ft' });
  await useSaved.waitFor({ timeout: 5000 });
  check(await useSaved.isEnabled(), 'with no signal: Right house, then the lower roof answered Living space, and Use is ready (1,970 sq ft)');
  await page.screenshot({ path: SHOTS + '03y2-roof-saved-sheet-offline.png' });
  await useSaved.click();
  await roof.waitFor({ state: 'detached' });
  check((await page.getByLabel('Square feet').inputValue()) === '1970' && roofCalls().length === paidBeforeSaved + 1, 'Use fills Square feet (1,970) with no signal, and no new lookup');
  check(((await page.locator('[data-roof-source]').textContent()) ?? '').includes('House checked by Eddie.'), 'and the Attic keeps where it came from, with who checked the house');
  {
    const rows = await phoneRoofLookupsUntil(page, (rs) => rs.some((r) => r.key === savedKey && r.unsent?.confirmed === true && r.unsent?.choices?.roles?.['f3-4'] === 'living'));
    check(
      rows.some((r) => r.key === savedKey && r.unsent?.confirmed === true && r.unsent?.choices?.roles?.['f3-4'] === 'living'),
      'the house check and the answer wait on the phone to be saved with the lookup',
    );
  }

  // Another area of the same house: it shares the saved lookup, already checked.
  await page.getByRole('button', { name: '+ Crawlspace' }).click();
  await page.getByRole('button', { name: 'Open saved lookup' }).click();
  await roof.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 10000 });
  const useCrawl = roof.getByRole('button', { name: /^Use [\d,]+ sq ft$/ });
  await useCrawl.waitFor({ timeout: 5000 });
  const crawlSqft = /^Use ([\d,]+) sq ft$/.exec((await useCrawl.innerText()).replace(/\s+/g, ' ').trim())?.[1]?.replace(/,/g, '');
  check(Boolean(crawlSqft) && (await useCrawl.isEnabled()) && (await roof.getByRole('button', { name: 'Right house', exact: true }).count()) === 0, `another area opens the same saved lookup, already checked: Use ${crawlSqft} sq ft`);
  await useCrawl.click();
  await roof.waitFor({ state: 'detached' });
  check((await page.getByLabel('Square feet').inputValue()) === crawlSqft && roofCalls().length === paidBeforeSaved + 1, 'and Use fills the crawlspace too, with no new lookup');

  // Opened again with no signal: still checked and answered (from the phone).
  await page.reload();
  await page.getByRole('navigation', { name: 'Estimate steps' }).getByRole('button', { name: 'Areas' }).click();
  await savedAttic.waitFor({ timeout: 15000 });
  if ((await savedAttic.getAttribute('aria-expanded')) !== 'true') await savedAttic.click();
  await page.getByRole('button', { name: 'Open saved lookup' }).click();
  await roof.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 10000 });
  {
    const houseRow = (await roof.locator('#roof-house-check').innerText()).replace(/\s+/g, ' ');
    check(
      /Confirmed today \d{1,2}:\d{2} [AP]M by Eddie/.test(houseRow) && (await roof.getByRole('button', { name: 'Right house', exact: true }).count()) === 0 && (await roof.locator('#roof-lower-question').count()) === 0,
      'after another restart with no signal the house is still checked and its lower roof answered',
    );
  }
  await roof.getByRole('button', { name: 'Close' }).click();

  // Signal again: the check and the answer made with no signal reach the server.
  await ctx.setOffline(false);
  offlineStep = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await waitForDb(
    `select count(*) from roof_lookups where id = '${savedLookupId}' and confirmed_by = '${EST.id}' and confirmed_at is not null and choices #>> '{roles,f3-4}' = 'living'`,
    '1',
    'once there is signal, the house check and the answer made with no signal are saved with the lookup (after two restarts)',
  );
  {
    const rows = await phoneRoofLookupsUntil(page, (rs) => rs.some((r) => r.key === savedKey && r.unsent === null));
    check(rows.some((r) => r.key === savedKey && r.unsent === null), 'and nothing waits on the phone any more');
  }
}

step('House from above: one lookup fills the attic, garage and rim joist (P1-D)');
{
  await page.goto(BASE + '/field');
  await page.getByRole('heading', { name: 'Estimates' }).waitFor();
  await page.getByRole('button', { name: 'New estimate', exact: true }).click();
  await page.getByLabel('First name').fill('Alex');
  await page.getByLabel('Last name').fill('Onepass');
  await page.getByLabel('Street address').fill('20 Elkton Rd');
  await page.getByLabel('ZIP').fill('19711');
  await page.getByRole('button', { name: 'Next' }).click();
  // The estimate has an Attic and a Rim joist, both with no size yet.
  await page.getByRole('button', { name: '+ Attic' }).click();
  await page.getByRole('button', { name: '+ Rim joist' }).click();
  const houseCard = page.locator('[data-house-card]');
  check(
    (await houseCard.getByRole('heading', { name: 'House from above' }).count()) === 1 &&
      (await houseCard.getByText('One lookup fills the attic, garage, walls and rim joist.').count()) === 1 &&
      (await houseCard.evaluate((el) => { const first = el.parentElement?.querySelector('[id^="area-"], [data-house-card]'); return first === el; })),
    'the Areas step starts with House from above, above the areas: one lookup for every area',
  );
  const paidBeforeHouse = roofCalls().length;
  await houseCard.getByRole('button', { name: 'Look up the house' }).click();
  const houseSheet = page.getByRole('dialog', { name: 'House from above' });
  await houseSheet.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 30000 });
  check(roofCalls().length === paidBeforeHouse + 1, 'opening it looks the house up: one paid lookup');
  check(
    (await houseSheet.getByRole('button', { name: /^Fill \d areas?$/ }).isDisabled()) && (await houseSheet.getByRole('button', { name: 'Check the house first: tap Right house.' }).count()) === 1,
    'Fill waits for the house check, as Use does, and says so as a link',
  );
  await houseSheet.evaluate((d) => d.scrollTo(0, 0));
  await firstScreen(houseSheet, 'House from above');
  await page.screenshot({ path: SHOTS + '03z1-house-from-above-first.png' });
  await houseSheet.getByRole('button', { name: 'Right house', exact: true }).click();
  await houseSheet.locator('#roof-lower-question').getByRole('button', { name: 'Garage', exact: true }).click();
  // The checklist is built from the roof's parts and ticked from the areas the estimate has.
  const ticks = () => houseSheet.locator('[data-add-row] [role=checkbox]').evaluateAll((els) => els.map((e) => `${e.closest('[data-add-row]').getAttribute('data-add-row')}=${e.getAttribute('aria-checked')}`).join(','));
  check((await ticks()) === 'attic=true,garage=false,walls=false,rim_joist=true,crawlspace=false', `ticked from the estimate's areas (Attic, Rim joist); the garage answered Garage is offered: ${await ticks()}`);
  const row = (name) => houseSheet.getByRole('checkbox', { name });
  check(
    /^Attic floor Fills Attic 1,450 sq ft$/i.test((await row(/^Attic floor/).innerText()).replace(/\s+/g, ' ').trim()) &&
      /^Garage ceiling New area: Garage 520 sq ft$/i.test((await row(/^Garage ceiling/).innerText()).replace(/\s+/g, ' ').trim()) &&
      /^Rim joist Fills Basement rim joist 112 sq ft$/i.test((await row(/^Rim joist/).innerText()).replace(/\s+/g, ' ').trim()),
    'each row says what it fills or makes and its number: attic floor 1,450, garage ceiling 520, rim joist 112 sq ft (the band, 112 ft × 1 floor, at 1 ft)',
  );
  check(((await houseSheet.locator('[data-wall-setup]').innerText()).replace(/\s+/g, ' ')).includes('Band length = wall run × floors: 112 ft × 1 = 112 ft'), 'the rim joist says how its band is worked out: wall run × floors');
  await row(/^Garage ceiling/).click();
  const houseDock = houseSheet.locator('[data-dock]');
  check(
    ((await houseDock.innerText()).replace(/\s+/g, ' ')).includes('Fills Attic and Basement rim joist; adds Garage.') && (await houseSheet.getByRole('button', { name: 'Fill 3 areas' }).isEnabled()),
    'the dock says what Fill does: "Fills Attic and Basement rim joist; adds Garage." and Fill 3 areas is ready',
  );
  {
    const boxes = await houseSheet.locator('[data-add-row] [role=checkbox]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    check(boxes.every((h) => h >= 44) && (await page.evaluate(() => document.querySelector('[role=dialog]').scrollWidth <= window.innerWidth)), 'every row is a full tap target and nothing runs off the side at 390 px');
  }
  await houseSheet.locator('[data-add-row="attic"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: SHOTS + '03z2-house-from-above-checklist.png' });
  await page.setViewportSize({ width: 375, height: 667 });
  check(await page.evaluate(() => document.querySelector('[role=dialog]').scrollWidth <= window.innerWidth), 'and at 375 px');
  await page.screenshot({ path: SHOTS + '03z3-house-from-above-checklist-375.png' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: SHOTS + '03z4-house-from-above-checklist-dark.png' });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize(phone.viewport);
  await houseSheet.getByRole('button', { name: 'Fill 3 areas' }).click();
  await houseSheet.waitFor({ state: 'detached' });
  check(roofCalls().length === paidBeforeHouse + 1, 'attic, garage and rim joist filled from one lookup: exactly one paid lookup for the whole pass');
  const filledToast = page.locator('[role=status]', { hasText: 'Attic 1,450, Garage 520 and Basement rim joist 112 sq ft from satellite' });
  check((await filledToast.count()) === 1 && (await filledToast.getByRole('button', { name: 'Undo' }).count()) === 1, 'one toast says what was filled, with Undo');
  const header = (re) => page.getByRole('button', { name: re }).first();
  check(
    /Attic · 1,450 sq ft/.test(await header(/^Attic/).innerText()) &&
      /Garage · 520 sq ft/.test(await header(/^Garage Garage/).innerText()) &&
      /Rim joist · 112 sq ft, measured/.test(await header(/^Basement rim joist/).innerText()),
    'the Attic has 1,450 sq ft, a Garage area 520 sq ft, and the Rim joist 112 sq ft from its measurement',
  );
  check(
    (await header(/^Attic/).getAttribute('aria-expanded')) === 'true' &&
      (await header(/^Attic/).evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; })),
    'the first area filled (the Attic) is open and in view',
  );
  {
    const said = ((await page.locator('[data-roof-source]').textContent()) ?? '').replace(/\s+/g, ' ');
    check(
      /Satellite · \w+ · Jun 2023/.test(said) && said.includes('Attic floor 1,450 sq ft, 12" eaves off, faces 3, 4 and 5 left out. House checked by Eddie.'),
      `the Attic keeps where its number came from: ${said}`,
    );
  }
  await page.screenshot({ path: SHOTS + '03z5-house-from-above-filled.png' });
  await waitForDb(
    "select count(*) from estimates e join customers c on c.id = e.customer_id, jsonb_object_keys(e.client_doc->'roofSources') k where c.last_name = 'Onepass'",
    '3',
    'the three areas sync with where their numbers came from',
  );
  // Undo takes the pass back: the Garage made goes, the Attic and the Rim joist have no size again.
  await filledToast.getByRole('button', { name: 'Undo' }).click();
  await page.waitForFunction(() => ![...document.querySelectorAll('[id^="area-"] button')].some((b) => /^Garage/.test(b.textContent ?? '')), null, { timeout: 3000 }).catch(() => undefined);
  check(
    (await page.getByRole('button', { name: /^Garage Garage/ }).count()) === 0 && /no size yet/.test(await header(/^Attic/).innerText()) && /no size yet|0 sq ft/.test(await header(/^Basement rim joist/).innerText()),
    'Undo takes the whole pass back: no Garage, and the Attic and the Rim joist have no size',
  );
  // A size the estimator put in is replaced only when they say so.
  await page.getByLabel('Square feet').fill('1200');
  await houseCard.getByRole('button', { name: 'Add to estimate' }).click();
  await houseSheet.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 5000 });
  check(roofCalls().length === paidBeforeHouse + 1 && (await houseSheet.getByRole('button', { name: 'Right house', exact: true }).count()) === 0, 'Add to estimate opens the same lookup at once: no new lookup, no second house check');
  check(
    (await row(/^Attic floor/).getAttribute('aria-checked')) === 'false' && /Has 1,200 sq ft now/.test(await row(/^Attic floor/).innerText()),
    'an Attic with a size typed by hand starts unticked and says what it has',
  );
  await row(/^Attic floor/).click();
  await houseSheet.getByRole('button', { name: /^Fill \d areas?$/ }).click();
  check(
    ((await houseDock.innerText()).replace(/\s+/g, ' ')).includes('Attic has 1,200 sq ft. Replace it with 1,450?') && (await houseSheet.getByRole('button', { name: 'Replace', exact: true }).count()) === 1,
    'Fill asks before it replaces it: "Attic has 1,200 sq ft. Replace it with 1,450?"',
  );
  await page.screenshot({ path: SHOTS + '03z6-house-from-above-replace.png' });
  await houseSheet.getByRole('button', { name: 'Replace', exact: true }).click();
  await houseSheet.waitFor({ state: 'detached' });
  check(/Attic · 1,450 sq ft/.test(await header(/^Attic/).innerText()) && roofCalls().length === paidBeforeHouse + 1, 'Replace puts the lookup in: 1,450 sq ft, still one lookup');
  await noToast();

  // A signed estimate: House from above says why, and nothing can be filled.
  await page.goto(BASE + '/field');
  await page.locator('button[data-status=signed]', { hasText: 'Pat Lee' }).click();
  await page.getByText('The customer signed this quote.').waitFor({ timeout: 15000 });
  await page.getByRole('navigation', { name: 'Estimate steps' }).getByRole('button', { name: 'Areas' }).click();
  const signedCard = page.locator('[data-house-card]');
  await signedCard.waitFor();
  check(
    (await signedCard.getByText('This estimate is signed, so it is read-only.', { exact: true }).count()) === 1 && (await signedCard.getByRole('button').isDisabled()),
    'a signed estimate refuses: House from above says it is read-only, and its button is off',
  );
  await page.screenshot({ path: SHOTS + '03z7-house-from-above-signed.png' });
}

step('Roof lookup page: Use my location looks up the roof where the phone is (P1-C)');
// A spot a few hundred metres from the earlier pins, so the server has no saved lookup within 2 m of it.
await ctx.grantPermissions(['clipboard-read', 'clipboard-write', 'geolocation'], { origin: BASE });
await ctx.setGeolocation({ latitude: 39.6855, longitude: -75.748 });
await page.goto(BASE + '/field/roof');
await page.getByRole('heading', { name: 'Recent lookups' }).waitFor();
const paidBeforeHere = roofCalls().length;
await page.getByRole('button', { name: 'Use my location' }).click();
await page.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 30000 });
{
  const hereLast = JSON.parse(execSync(`cat ${process.env.E2E_STORAGE}/roof-last.json`).toString());
  check(
    roofCalls().length === paidBeforeHere + 1 && !hereLast.address && hereLast.pin?.lat === 39.6855 && hereLast.pin?.lng === -75.748,
    `Use my location makes one pin lookup at the phone's spot: ${JSON.stringify(hereLast.pin)}`,
  );
}
check((await page.getByTestId('roof-address').innerText()) === 'your location (39.68550, -75.74800)', 'the bar says it is your location');
check((await page.getByText('Is the white outline on the roof you tapped?').count()) === 1, 'and asks to check the roof, as for any spot');
await waitForDb(`select count(*) from roof_lookups where created_by = '${EST.id}' and status = 'done' and address is null and abs(pin_lat - 39.6855) < 1e-9 and abs(pin_lng + 75.748) < 1e-9`, '1', 'logged as a pin lookup');
{
  // Location turned off for the site: a plain message, and no lookup (the browser's answer stood in for).
  const offPage = await ctx.newPage();
  await offPage.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_ok, err) => err({ code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
  });
  await offPage.goto(BASE + '/field/roof');
  const paidBeforeOff = roofCalls().length;
  await offPage.getByRole('button', { name: 'Use my location' }).click();
  await offPage.getByRole('alert').filter({ hasText: "Location is off for this site. Turn it on in the browser's settings, or type the address." }).waitFor({ timeout: 10000 });
  check(roofCalls().length === paidBeforeOff && (await offPage.getByRole('combobox', { name: /^Address/ }).count()) === 1, 'location turned off: a plain message, the address box still there, and no lookup');
  await offPage.setViewportSize({ width: 375, height: 812 });
  await offPage.screenshot({ path: SHOTS + '03x0-roof-page-location-off-375.png' });
  await offPage.close();
}

step('Roof lookup page: not found offers Edit address, Use my location and Measure by hand, never Try again (P1-C)');
roofNotFoundStep = true;
await page.goto(BASE + '/field/roof');
await page.getByLabel('Address').fill('1 Nowhere Ln, Newark');
await page.getByRole('button', { name: 'Look up', exact: true }).click();
const pageFail = page.locator('[data-lookup-error]');
await pageFail.waitFor({ timeout: 30000 });
check((await pageFail.getByRole('alert').innerText()).includes("Google couldn't find that address."), "Google's not-found message reaches the page");
check(
  (await pageFail.getByRole('button').allInnerTexts()).map((t) => t.trim()).join(' | ') === 'Edit address | Use my location | Measure by hand',
  'with Edit address first, then Use my location and Measure by hand, and no Try again',
);
check(!/paid|no new charge|cost/i.test(await page.locator('main').innerText()), 'an estimator is not told about Google costs here either');
check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the page fits the phone');
await page.screenshot({ path: SHOTS + '03x1-roof-page-not-found.png' });
await pageFail.getByRole('button', { name: 'Edit address' }).click();
await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'combobox');
check((await page.getByRole('combobox', { name: /^Address/ }).inputValue()) === '1 Nowhere Ln, Newark, DE', 'Edit address opens the box on what was looked up (the state added), with the cursor in it');
const paidBeforeByHand = roofCalls().length;
await pageFail.getByRole('button', { name: 'Measure by hand' }).click();
await page.waitForURL(/\/field\?e=[0-9a-f-]{36}(&step=areas&area=[0-9a-f-]{36}&open=measure)?$/, { timeout: 30000 });
const byHandSheet = page.getByRole('dialog', { name: /^Measure/ });
await byHandSheet.waitFor({ timeout: 15000 });
check((await byHandSheet.getAttribute('aria-label')) === 'Measure Attic' && roofCalls().length === paidBeforeByHand, 'Measure by hand starts an estimate and opens Measure on its Attic, with no new lookup');
await page.screenshot({ path: SHOTS + '03x2-roof-page-measure-by-hand.png' });
await byHandSheet.getByRole('button', { name: 'Done', exact: true }).click();
await page.getByRole('navigation', { name: 'Estimate steps' }).getByRole('button', { name: 'Customer' }).click();
await page.getByLabel('Street address').waitFor();
check(
  (await page.getByLabel('Street address').inputValue()) === '1 Nowhere Ln' && (await page.getByLabel('City').inputValue()) === 'Newark' && (await page.getByLabel('State').inputValue()) === 'DE',
  'the new estimate is at the address that was looked up',
);

step('Roof lookup page: no roof data offers Measure by hand on the page too (P1-C)');
await page.goto(BASE + '/field/roof');
await page.getByLabel('Address').fill('5 No Roof Ln, Newark, DE 19711');
await page.getByRole('button', { name: 'Look up', exact: true }).click();
await pageFail.waitFor({ timeout: 30000 });
check((await pageFail.getByRole('alert').innerText()).trim() === 'Google has no roof data for this house. Measure it by hand.', "no roof data, in this app's words");
{
  const buttons = pageFail.getByRole('button');
  check(
    (await buttons.allInnerTexts()).map((t) => t.trim()).join(' | ') === 'Measure by hand | Trace it on the photo | Edit address' && /bg-hivis/.test((await buttons.first().getAttribute('class')) ?? ''),
    'Measure by hand is the main step (Trace it on the photo and Edit address beside it, P2-B), and there is no Try again',
  );
}
await page.screenshot({ path: SHOTS + '03x3-roof-page-no-roof-data.png' });
await pageFail.getByRole('button', { name: 'Measure by hand' }).click();
await byHandSheet.waitFor({ timeout: 30000 });
await byHandSheet.getByRole('button', { name: 'Done', exact: true }).click();
await page.getByRole('navigation', { name: 'Estimate steps' }).getByRole('button', { name: 'Customer' }).click();
check(
  (await page.getByLabel('Street address').inputValue()) === '5 No Roof Ln' && (await page.getByLabel('ZIP').inputValue()) === '19711',
  'and the estimate it starts is at that house, its Attic to measure by hand',
);
roofNotFoundStep = false;

step('offline estimate');
await page.goto(BASE + '/field');
await page.getByRole('heading', { name: 'Estimates' }).waitFor();
await ctx.setOffline(true);
offlineStep = true;
await page.reload();
await page.getByRole('heading', { name: 'Estimates' }).waitFor({ timeout: 15000 });
await page.getByText(/Offline/).first().waitFor();
await page.getByRole('link', { name: /Roof lookup/ }).click();
await page.getByText('The roof lookup needs internet. Your estimates still work offline.').waitFor({ timeout: 15000 });
check(await page.getByRole('button', { name: 'Look up', exact: true }).isDisabled(), 'offline, the Roof lookup page opens and says it needs internet');
await page.setViewportSize({ width: 375, height: 812 });
await page.waitForTimeout(400); // the Look up button fades to grey
await page.screenshot({ path: SHOTS + '08a-roof-page-offline-375.png' });
await page.setViewportSize(phone.viewport);
// P1-B: with no signal the recent lookups are the ones saved on this phone, and each opens as saved.
{
  const onPhone = page.getByTestId('recent-on-phone');
  await onPhone.waitFor({ timeout: 10000 });
  check(
    (await page.getByText(/No signal: these are the lookups saved on this phone\./).count()) === 1 && /3 Cross Gable Ct, Newark, DE 19711, USA/.test(await onPhone.innerText()),
    'offline, the recent lookups list the lookups saved on this phone',
  );
  const paidBeforeOfflineOpen = roofCalls().length;
  await onPhone.getByRole('button', { name: /^3 Cross Gable Ct, Newark, DE 19711, USA/ }).click();
  await page.getByRole('heading', { name: /^Adjust/ }).waitFor({ timeout: 10000 });
  check(
    /ATTIC FLOOR 1,610 SQ FT/.test((await page.locator('[data-dock]').innerText()).replace(/\s+/g, ' ')) && (await page.getByRole('button', { name: 'Start an estimate here' }).isEnabled()) && roofCalls().length === paidBeforeOfflineOpen,
    'a saved lookup opens offline as it was saved (attic floor 1,610), ready for Start an estimate here, with no new lookup',
  );
  await page.getByRole('button', { name: 'More actions' }).click();
  check(await page.getByRole('menuitem', { name: 'New lookup' }).isDisabled(), 'New lookup waits for a connection');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: SHOTS + '08b-roof-page-saved-offline.png' });
}
await page.goto(BASE + '/field');
await page.getByRole('heading', { name: 'Estimates' }).waitFor({ timeout: 15000 });
await page.getByRole('button', { name: 'New estimate', exact: true }).click();
await page.getByLabel('First name').fill('Sam');
await page.getByLabel('Last name').fill('Offline');
await page.getByLabel('Street address').fill('99 Crawl Ln');
await page.getByLabel('ZIP').fill('19702');
await page.getByRole('button', { name: 'Next' }).click();
await page.getByRole('button', { name: '+ Crawlspace' }).click();
await page.getByLabel('Square feet').fill('800');
check(await page.getByRole('button', { name: /Look up from the address/ }).isDisabled(), 'the satellite lookup is off without signal');
check((await page.getByText('No signal. The satellite lookup needs a connection.').count()) === 1, 'and says why');
await page.getByRole('button', { name: 'Next' }).click();
await page.getByText('Good', { exact: true }).first().waitFor();
await page.screenshot({ path: SHOTS + '08-offline-options.png', fullPage: true });
console.log('  offline prices', await page.locator('p.text-2xl').allTextContents());
await page.getByRole('button', { name: 'Back to estimates' }).click();
await page.screenshot({ path: SHOTS + '09-offline-list.png' });
console.log('  db before reconnect:', psql("select count(*) from estimates"));
await ctx.setOffline(false);
offlineStep = false;
await page.evaluate(() => window.dispatchEvent(new Event('online')));
await page.waitForTimeout(6000);
console.log('  db after reconnect:', psql("select count(*) || ' estimates; ' || string_agg(c.last_name || ':' || e.priced_offline, ',') from estimates e join customers c on c.id=e.customer_id"));
await page.screenshot({ path: SHOTS + '10-synced-list.png' });

step("Koala's database unreachable is not a sign-out (L36)");
{
  const rest = (down) => fetch(`http://localhost:${process.env.MOCK_PORT}/__e2e/rest`, { method: 'POST', body: JSON.stringify({ down }) });
  // Review B flow-B10: Pricing is open in the owner's browser when Koala stops answering.
  const pctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await pctx.addCookies([sessionCookie(OWNER)]);
  const pp = await pctx.newPage();
  await pp.goto(BASE + '/admin/pricing');
  await pp.getByRole('button', { name: 'Save', exact: true }).first().waitFor();
  unreachableStep = true;
  await rest(true);
  await page.goto(BASE + '/field');
  await page.getByRole('heading', { name: 'Estimates' }).waitFor({ timeout: 15000 });
  await page.getByText("Can't reach Koala right now.").waitFor({ timeout: 20000 });
  check(new URL(page.url()).pathname === '/field', 'opening /field with the database down opens the field app from the phone, not the sign-in page');
  check((await page.getByText('Pat Lee').count()) > 0 && (await page.getByText('Your work is saved on this phone. It syncs when Koala is back.').count()) === 1, "with the phone's estimates and \"Can't reach Koala right now\"");
  await page.screenshot({ path: SHOTS + '10b-field-unreachable.png' });
  {
    // Review B flow-B2: with signal but no Koala, the Send checklist does not say "Online", and Send waits.
    await page.getByRole('button', { name: /Kim Pending/ }).first().click();
    await page.getByRole('button', { name: /^4 Send/ }).click();
    const item = page.locator('li[data-check="online"]');
    await item.waitFor();
    check(
      (await item.getAttribute('data-ok')) === 'no' && (await item.innerText()).includes("Can't reach Koala right now. Sending needs Koala; your work is saved."),
      `the Send checklist says Koala cannot be reached, not "Online": "${(await item.innerText()).trim()}"`,
    );
    check(await page.getByRole('button', { name: /Send quote to customer/ }).isDisabled(), 'and Send waits while Koala cannot be reached');
    await page.screenshot({ path: SHOTS + '10b2-send-unreachable.png' });
    await page.getByRole('button', { name: 'Back to estimates' }).click();
  }
  const api = await ctx.request.get(BASE + '/api/estimates');
  const body = await api.json();
  check(api.status() === 503 && body.error === 'unreachable' && /Can't reach Koala right now/.test(body.message), `APIs answer 503, not "signed out": ${api.status()} ${body.error}`);
  {
    // Release review C FLOW-3: the server says so at once, not after the database client's retries
    // (1 + 2 + 4 s a read: /field took 14 s, /estimates and /api/bundle 7 s).
    const timed = async (path) => {
      const t0 = Date.now();
      const r = await ctx.request.get(BASE + path, { maxRedirects: 0 });
      return { status: r.status(), location: r.headers()['location'] ?? '', ms: Date.now() - t0 };
    };
    for (const path of ['/field', '/estimates']) {
      const r = await timed(path);
      check(r.status === 307 && r.location.includes('/unreachable') && r.ms < 2000, `${path} with the database down goes to /unreachable within 2 s: ${r.status} in ${r.ms} ms`);
    }
    const b = await timed('/api/bundle');
    check(b.status === 503 && b.ms < 2000, `/api/bundle with the database down answers 503 within 2 s: ${b.status} in ${b.ms} ms`);
  }
  {
    // Release, blower door under the accuracy rules: the tool opens from the phone's copy and says
    // Koala cannot be reached, never that the session expired or the estimate is not theirs.
    const leeId = psql("select e.id from estimates e join customers c on c.id = e.customer_id where c.last_name = 'Lee'");
    const toolPath = `/field/blower-door?estimate=${leeId}`;
    await page.goto(BASE + toolPath);
    await page.getByRole('heading', { name: 'Blower door' }).waitFor({ timeout: 15000 });
    await page.getByText("Can't reach Koala right now.").waitFor({ timeout: 20000 });
    check(
      new URL(page.url()).pathname === '/field/blower-door' && (await page.getByText('Your session expired.').count()) === 0 && (await page.getByText(/is not one you can save readings to/).count()) === 0,
      "the blower door tool, opened while Koala's database is down, opens from the phone and says \"Can't reach Koala right now\", not \"Your session expired\" or \"not one you can save readings to\"",
    );
    const bd = await ctx.request.post(BASE + '/api/blower-door/tests', { data: { mutationId: '0f000000-0000-4000-8000-0000000000e2', test: {} } });
    check(bd.status() === 503 && (await bd.json()).error === 'unreachable', `the blower door API answers 503 unreachable, not "Not signed in": ${bd.status()}`);
    await page.screenshot({ path: SHOTS + '10e-blower-door-unreachable.png' });
    const own = await ctx.newPage();
    await own.goto(BASE + `/unreachable?next=${encodeURIComponent(toolPath)}`);
    const offer = own.getByRole('link', { name: 'Open the blower door tool on this phone' });
    await offer.waitFor({ timeout: 15000 });
    check((await offer.getAttribute('href')) === toolPath && (await own.getByRole('link', { name: 'Open the estimates on this phone' }).count()) === 0, '/unreachable for the blower door tool offers the tool for the same estimate (was the estimates list)');
    await own.close();
    await page.goto(BASE + '/field');
    await page.getByRole('heading', { name: 'Estimates' }).waitFor({ timeout: 15000 });
    await page.getByText("Can't reach Koala right now.").waitFor({ timeout: 20000 });
  }
  {
    // Release review C FLOW-4: "All my estimates" (/estimates) with the database down is no dead end
    // on the phone: /unreachable offers the estimates saved on it (only "Try again" before, which
    // loops while Koala is down, and the home-screen app has no back button).
    await page.goto(BASE + '/estimates');
    await page.waitForURL(/\/unreachable\?next=%2Festimates/);
    const saved = page.getByRole('link', { name: 'Open the estimates on this phone' });
    await saved.waitFor({ timeout: 15000 });
    check((await saved.getAttribute('href')) === '/field', '/unreachable for All my estimates offers the estimates saved on this phone');
    await saved.click();
    await page.getByRole('heading', { name: 'Estimates' }).waitFor({ timeout: 15000 });
    await page.getByText("Can't reach Koala right now.").waitFor({ timeout: 20000 });
    check(new URL(page.url()).pathname === '/field', "and it opens the field app from the phone's copy");
  }
  const uctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await uctx.addCookies([sessionCookie(OWNER)]);
  const up = await uctx.newPage();
  await up.goto(BASE + '/estimates');
  const at = new URL(up.url());
  check(at.pathname === '/unreachable' && at.searchParams.get('next') === '/estimates', `an office page goes to /unreachable, keeping the page: ${at.pathname}${at.search}`);
  check((await up.getByRole('heading', { name: 'Can’t reach Koala right now' }).count()) === 1 && (await up.getByRole('link', { name: 'Try again' }).getAttribute('href')) === '/estimates', 'it says so, with Try again back to the page');
  await up.screenshot({ path: SHOTS + '10c-unreachable-page.png' });
  {
    await pp.getByRole('button', { name: 'Save', exact: true }).first().click();
    await pp.getByText("Can't reach Koala right now. Nothing was saved.").first().waitFor({ timeout: 20000 });
    check((await pp.getByText('Only the owner can change pricing.').count()) === 0, "saving Pricing while Koala is down says \"Can't reach Koala right now. Nothing was saved.\", not \"Only the owner can change pricing.\"");
    await pp.screenshot({ path: SHOTS + '10d-pricing-save-unreachable.png' });
    await pctx.close();
  }
  await up.goto(BASE + '/unreachable?next=//evil.example/x');
  check((await up.getByRole('link', { name: 'Try again' }).getAttribute('href')) === '/', 'next= is only ever a path on this site');
  // Review B database-B1: dot segments that resolve to "//host" do not leave the site either.
  await up.goto(BASE + '/unreachable?next=%2F.%2F%2Fevil.example%2Fx');
  check((await up.getByRole('link', { name: 'Try again' }).getAttribute('href')) === '/', 'next=/.//evil.example/x is not a way off the site (Try again goes to /)');
  {
    const res = await uctx.request.get(BASE + '/login?next=/a&next=/b', { maxRedirects: 0 });
    check(res.status() === 200, `a repeated next= on the sign-in page opens it (was a 500): ${res.status()}`);
  }
  const signedOut = await browser.newContext();
  const sp = await signedOut.newPage();
  await sp.goto(BASE + '/estimates');
  check(new URL(sp.url()).pathname === '/login', 'a request with no session still goes to sign in, never through');
  await signedOut.close();
  await uctx.close();
  await rest(false);
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByText("Can't reach Koala right now.").waitFor({ state: 'detached', timeout: 20000 });
  check(true, 'when the database answers again, the banner goes');
  unreachableStep = false;
}

step('blower door: the tool opens with no signal, converts, shows the tier and copies the summary');
{
  // The field app's sync cached the franchise's rebate programs with the pricing bundle; the
  // service worker kept the tool's page when it installed.
  await ctx.setOffline(true);
  offlineStep = true;
  await page.goto(BASE + '/field/blower-door');
  await page.getByRole('heading', { name: 'Blower door' }).waitFor({ timeout: 15000 });
  await page.getByText('The calculator works with no signal.').waitFor();
  check((await page.getByRole('radio', { name: 'Home Performance' }).getAttribute('aria-checked')) === 'true', 'offline, the tool opens with the first rebate program chosen');
  const flow = page.getByLabel('Fan flow (CFM)');
  const pressure = page.getByLabel('House pressure (Pa)');
  await flow.nth(0).fill('6952');
  check((await page.getByTestId('bd-badge').innerText()).includes('TEST-IN ONLY'), 'with only the test-in it says so');
  // The 20% limit is 5,561.6 CFM50: the largest whole test-out that reaches it is 5,561 (BD-MATH-3).
  check((await page.getByText('The test-out must be at or below 5,561 CFM50 for the 20% tier.').count()) === 1, 'and what the first tier needs');
  await flow.nth(1).fill('3325');
  // Typing the gauge's minus sign first is not an error (BD-R8).
  await pressure.nth(1).fill('-');
  check((await page.getByText('House pressure: type a number.').count()) === 0, 'a lone minus sign, half typed, is not an error');
  await pressure.nth(1).fill('-50.8');
  await page.getByTestId('bd-big').filter({ hasText: '52.7%' }).waitFor();
  // No price typed yet: the most the tier pays, before the 75% cost cap (release review C DOC-4).
  check((await page.getByTestId('bd-badge').innerText()) === '40% TIER — UP TO $1,800 AIR SEAL REBATE', 'the worked example: 52.7% and the 40% tier, up to $1,800 on Home Performance before the cost cap');
  check((await page.getByTestId('bd-test_out-cfm50').innerText()) === '3,291', 'the test-out at 50.8 Pa (typed with the minus sign) is 3,291 CFM50');
  check((await page.getByText('Top tier reached with 880 CFM50 to spare.').count()) === 1, 'the tier table says how far past the top tier');
  await page.getByRole('radio', { name: 'Assisted' }).click();
  check((await page.getByTestId('bd-badge').innerText()) === '40% TIER — UP TO $2,000 AIR SEAL REBATE', 'Assisted pays its own amount');
  await page.getByRole('radio', { name: 'Home Performance' }).click();
  await page.getByLabel('House volume (ft³)').fill('20000');
  await page.getByLabel('Occupants').fill('3');
  await page.getByTestId('bd-ventilation').waitFor();
  check((await page.getByTestId('bd-ventilation').innerText()).startsWith('Ventilation OK: test-out is 1,495 CFM50 above the BAS of 1,796 (estimated).'), 'the ventilation check against the estimated BAS');
  await page.getByLabel('Air sealing price ($)').fill('$2,000');
  check((await page.getByTestId('bd-badge').innerText()) === '40% TIER — $1,500 AIR SEAL REBATE', 'the 75% cost cap below the tier lowers the rebate');
  // Release, OD4: the price is whole dollars, as on the quote; cents are refused, not rounded away.
  await page.getByLabel('Air sealing price ($)').fill('1999.50');
  await page.getByText('Air sealing price: whole dollars, as on the quote (no cents).').waitFor();
  check((await page.getByTestId('bd-badge').innerText()) === '40% TIER — UP TO $1,800 AIR SEAL REBATE', 'a price with cents is refused (whole dollars, as on the quote) and caps nothing');
  await page.getByLabel('Air sealing price ($)').fill('1999');
  check((await page.getByTestId('bd-badge').innerText()) === '40% TIER — $1,499 AIR SEAL REBATE', 'a capped rebate is whole dollars, never more than the program pays: $1,499 (was $1,499.25)');
  await page.getByLabel('Air sealing price ($)').fill('');
  await page.getByRole('button', { name: 'Copy summary' }).click();
  await page.getByRole('button', { name: 'Copied' }).waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  check(
    copied.startsWith('Blower Door Results (Retrotec Model 5000)\nProgram: Energize Delaware Home Performance with ENERGY STAR\nTest-in: 6,952 CFM50 (read 6,952 CFM at 50 Pa)\nTest-out: 3,291 CFM50 (read 3,325 CFM at 50.8 Pa)\nReduction: 52.7% (3,661 CFM50)\nAir sealing tier: 40% improvement — rebate up to $1,800 (before the 75% cost cap)') &&
      copied.includes('ACH50: 20.86 -> 9.87'),
    'Copy summary copies the same plain-text summary',
  );
  await page.screenshot({ path: SHOTS + '10a-blower-door-offline.png', fullPage: true });
  // What was typed is still there on the next visit.
  await page.waitForTimeout(500);
  await page.reload();
  await page.getByTestId('bd-big').filter({ hasText: '52.7%' }).waitFor({ timeout: 15000 });
  check((await page.getByLabel('Fan flow (CFM)').nth(1).inputValue()) === '3325', 'the readings are kept on the phone between visits');
  await page.getByRole('button', { name: 'Clear for new job' }).click();
  check((await page.getByLabel('Fan flow (CFM)').nth(0).inputValue()) === '' && (await page.getByTestId('bd-badge').innerText()) === '—', 'Clear for new job empties the readings');
  await ctx.setOffline(false);
  offlineStep = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
}

step('owner screens');
const octx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await octx.addCookies([sessionCookie(OWNER)]);
const op = await octx.newPage();
op.on('pageerror', (e) => logs.push('OWNER PAGEERROR ' + e.message));
await op.goto(BASE + '/estimates');
await op.screenshot({ path: SHOTS + '11-estimates.png', fullPage: true });
{
  // The office list shows the recommended option's price (OD1, L9): the pick, else Better (Sam
  // Offline has no pick), the same option the phone and the quote recommend. Its figures add up
  // exactly the rows they name.
  const money = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
  const headline = Number(psql("select o.price from estimates e join customers c on c.id = e.customer_id join estimate_options o on o.estimate_id = e.id and o.tier = coalesce(e.selected_tier, 'better') where c.last_name = 'Offline'"));
  const offlineRow = op.getByRole('row', { name: /Sam Offline/ });
  check(psql("select selected_tier is null from estimates e join customers c on c.id = e.customer_id where c.last_name = 'Offline'") === 't', 'Sam Offline has no option picked');
  check((await offlineRow.innerText()).includes(money(headline)) && /better/i.test(await offlineRow.innerText()), `the office list shows Better's price ${money(headline)}, the recommended option`);
  check(
    psql("select e.model_total_price = o.model_price from estimates e join customers c on c.id = e.customer_id join estimate_options o on o.estimate_id = e.id and o.tier = 'better' where c.last_name = 'Offline'") === 't',
    'and the stored model total is the recommended option\'s model price',
  );
  const signedSum = Number(psql("select sum(signed_price) from quotes where status = 'signed'"));
  const figures = await op.getByRole('region', { name: 'Figures for this list' }).innerText();
  check(figures.includes(money(signedSum)) && /1 quote, signed by the customer/.test(figures), `the Signed figure is the signed quotes' total, ${money(signedSum)}`);
}
await op.getByRole('link', { name: 'Roof lookup' }).click();
await op.waitForURL(BASE + '/field/roof');
await op.getByText(/by Eddie Estimator/).first().waitFor({ timeout: 15000 });
check((await op.getByText("Everyone's lookups.", { exact: false }).count()) === 1, "the owner's menu has Roof lookup, with everyone's recent lookups and who looked each up");
check((await op.getByText('Each lookup is a paid Google request. A house looked up in the last day comes back free.').count()) === 1, 'the owner, who pays for lookups, is told what they cost');
await op.screenshot({ path: SHOTS + '11a-owner-roof-page.png', fullPage: true });
console.log('  estimates rows mention Lee/Offline:', (await op.content()).includes('Lee'), (await op.content()).includes('Offline'));
await op.goto(BASE + '/admin/pricing');
await op.screenshot({ path: SHOTS + '12-pricing.png', fullPage: true });
{
  // L10: the margin is labelled net, after overhead, with what it means in gross terms.
  check((await op.getByLabel('Target net margin (after overhead)').count()) === 1, 'Pricing labels the margin "Target net margin (after overhead)"');
  const preview = await op.locator('[data-margin-preview]').innerText();
  check(preview.startsWith('With 63% overhead, a 15% net margin is about a 48% gross margin: prices are 1.92 times the direct job cost.'), `and previews the gross margin: "${preview.split('.')[0]}"`);
  check(psql("select value #>> '{}' from app_settings where key = 'target_margin_pct'") === '0.15', 'the stored value is unchanged');
  // L38: the code banner comes from the data; the crawlspace placeholder is the floor priced.
  const codeText = await op.locator('section', { has: op.locator('#code') }).last().innerText();
  check(codeText.includes('these minimums come from 2018 IECC (local) and company default.') && !/Newark|New Castle|Delaware|climate zone/.test(codeText), 'the code banner names the editions in the data, no town or climate zone');
  const crawlTiers = op.locator('form', { has: op.locator('input[name="job_type"][value="crawlspace"]') });
  check((await crawlTiers.locator('input[placeholder="Code minimum (R-19)"]').count()) === 3, 'the crawlspace Target R placeholder shows the floor priced, R-19 (not the crawl wall R-10)');
}
// L11: a cost far outside the usual range waits for "This cost is right"; the step puts it back.
const cost = op.getByLabel(/cost per unit/i).first();
const costWas = await cost.inputValue();
const ocsfCost = () => psql("select m.cost_per_unit from materials m join products p on p.id = m.product_id where p.code = 'ocsf' and m.is_default");
const ocsfBefore = ocsfCost();
await cost.fill('15.25');
await cost.press('Tab');
const form = cost.locator('xpath=ancestor::form[1]');
await form.getByRole('button', { name: /save/i }).click();
await form.getByText(/Not saved\. \$15\.25 per board ft is 64 times the usual high of \$0\.24\. The usual range is \$0\.06 to \$0\.24 \(Starting range: half to twice/).waitFor({ timeout: 15000 });
check(ocsfCost() === ocsfBefore, `a cost 100 times the usual is refused, with the usual range and where it comes from (still ${ocsfBefore})`);
await form.scrollIntoViewIfNeeded();
await op.screenshot({ path: SHOTS + '12b-pricing-cost-range.png' });
await form.getByRole('switch', { name: /This cost is right/ }).click();
await form.getByRole('button', { name: /save/i }).click();
await form.getByText(/Saved/).first().waitFor({ timeout: 15000 });
check(Number(ocsfCost()) === 15.25, 'with "This cost is right" ticked it is saved');
console.log('  material audit:', psql("select count(*) from audit_log where table_name='materials' and action='UPDATE' and actor_id='11111111-1111-4111-8111-111111111111'"));
// Review B flow-B9: the confirmed cost widens the usual range, so the card saves again unticked.
{
  const ocsfRange = () => psql("select m.typical_min || ' ' || m.typical_max from materials m join products p on p.id = m.product_id where p.code = 'ocsf' and m.is_default").split(' ').map(Number);
  const [lo, hi] = ocsfRange();
  check(lo === 0.06 && hi === 15.25, `a confirmed $15.25 widens the stored usual range to $0.06 to $15.25 (was $0.06 to $0.24): ${lo} to ${hi}`);
  await op.reload();
  const again = op.getByLabel(/cost per unit/i).first().locator('xpath=ancestor::form[1]');
  check((await again.getByRole('switch', { name: /This cost is right/ }).getAttribute('aria-checked')) === 'false', 'after a reload "This cost is right" is not ticked');
  await again.getByRole('button', { name: /save/i }).click();
  await again.getByText(/Saved/).first().waitFor({ timeout: 15000 });
  check((await again.getByText(/Not saved/).count()) === 0 && Number(ocsfCost()) === 15.25, 'saving the card again without ticking is not refused (it was, every time)');
  // Put the usual range back with the cost.
  await again.getByLabel('Usual cost, high').fill('0.24');
}
const cost2 = op.getByLabel(/cost per unit/i).first();
const form2 = cost2.locator('xpath=ancestor::form[1]');
await cost2.fill(costWas);
await form2.getByRole('button', { name: /save/i }).click();
await form2.getByText(/Saved/).first().waitFor({ timeout: 15000 });
await waitForDb("select m.cost_per_unit from materials m join products p on p.id = m.product_id where p.code = 'ocsf' and m.is_default", ocsfBefore, `the step puts the open-cell cost back (${ocsfBefore})`);
await waitForDb("select m.typical_max::float8 from materials m join products p on p.id = m.product_id where p.code = 'ocsf' and m.is_default", '0.24', 'and its usual high back ($0.24)');
// A change that would break pricing must be refused and rolled back.
await op.goto(BASE + '/admin/team');
await op.screenshot({ path: SHOTS + '13-team.png', fullPage: true });
const est = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await est.addCookies([sessionCookie(EST)]);
const ep = await est.newPage();
await ep.goto(BASE + '/admin/pricing');
console.log('  estimator on /admin/pricing ends at:', new URL(ep.url()).pathname);
check((await ep.getByRole('heading', { name: 'This page is for the owner and the office' }).count()) === 1, 'an estimator on Pricing is told whose page it is, not sent home silently');


// ---------------------------------------------------------------- Phase 2
const jobId = psql("select j.id from jobs j join estimates e on e.id = j.estimate_id join customers c on c.id = e.customer_id where c.last_name = 'Lee'");
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

step('office schedules the job and assigns Crew A');
await op.goto(BASE + '/jobs');
await op.screenshot({ path: SHOTS + '14-jobs.png', fullPage: true });
await op.getByRole('link', { name: /Pat Lee/ }).first().click();
await op.waitForURL(/\/jobs\/[0-9a-f-]{36}$/);
await op.locator('select[name="crew_id"]').selectOption({ label: 'Crew A' });
await op.locator('input[name="scheduled_start"]').fill(today);
await op.getByRole('button', { name: 'Save schedule' }).click();
await waitForDb(`select (crew_id is not null)::text || ':' || scheduled_start from jobs where id = '${jobId}'`, `true:${today}`, 'job scheduled for Crew A today');

step('blower door: the estimator saves the test-in on the estimate');
const leeEstimate = psql("select e.id from estimates e join customers c on c.id = e.customer_id where c.last_name = 'Lee'");
{
  await page.goto(BASE + `/field?e=${leeEstimate}`);
  await page.getByRole('navigation', { name: 'Estimate steps' }).getByRole('button', { name: /Areas/ }).click();
  await page.getByRole('link', { name: 'Start the blower door test' }).click();
  await page.waitForURL(/\/field\/blower-door\?estimate=/);
  await page.getByText(/Readings you save go to this estimate: Pat Lee, 12 Elkton Rd/).waitFor({ timeout: 15000 });
  await page.getByLabel('Fan flow (CFM)').nth(0).fill('6952');
  await page.getByLabel('House pressure (Pa)').nth(0).fill('50');
  await page.getByLabel('House volume (ft³)').fill('20000');
  await page.getByLabel('Occupants').fill('3');
  // This customer is on the Assisted program, and the estimator knows the air sealing price.
  await page.getByRole('radio', { name: 'Assisted' }).click();
  await page.getByLabel('Air sealing price ($)').fill('1999');
  // A double tap (gloves, a slow phone): two clicks before the screen updates save one reading (BD-R6).
  await page.getByRole('button', { name: 'Save test-in' }).evaluate((b) => {
    b.click();
    b.click();
  });
  await waitForDb(
    `select count(*) || ':' || min(cfm50) || ':' || min(volume) || ':' || bool_and(job_id is null) from blower_door_tests where estimate_id = '${leeEstimate}' and kind = 'test_in'`,
    '1:6952.00:20000.0:true',
    'the test-in is saved to the estimate, with the house, once after a double tap',
  );
  check(
    psql(`select program_key || ':' || air_sealing_cost || ':' || (program->'tiers'->2->>'rebate') from blower_door_tests where estimate_id = '${leeEstimate}' and kind = 'test_in'`) === 'assisted:1999.00:2000',
    'with the Assisted program (as the franchise has it) and the price',
  );
  await page.waitForTimeout(1500);
  check(psql(`select count(*) from blower_door_tests where estimate_id = '${leeEstimate}'`) === '1', 'and no second reading arrives later');
  await page.getByText('Saved to the estimate', { exact: true }).waitFor({ timeout: 15000 });
  check((await page.getByRole('button', { name: 'Retake test-in' }).count()) === 1, 'a saved reading shows as recorded, with Retake');
}

step('crew starts the job on a phone');
const cctx = await browser.newContext(phone);
await cctx.addCookies([sessionCookie(CREW)]);
const cpg = await cctx.newPage();
// The same rule as the estimator's phone: only the failures a step causes on purpose are expected.
cpg.on('console', (m) => m.type() === 'error' && !expected(m) && logs.push('CREW ' + m.text()));
cpg.on('pageerror', (e) => logs.push('CREW PAGEERROR ' + e.message));
await cpg.goto(BASE + '/crew');
await cpg.getByRole('heading', { name: 'Jobs' }).waitFor();
await cpg.screenshot({ path: SHOTS + '15-crew-jobs.png', fullPage: true });
await cpg.getByRole('button', { name: /Lee/ }).first().click();
/**
 * The job screen's Start or Complete buttons (the card's, and the Back bar's short one while the card's
 * is not fully on screen): where each is, and whether it is fully on screen above the tab bar and
 * tappable there. Waits a moment for the browser to say whether the card's button is on screen.
 */
const mainActionShown = async (pg, name) => {
  await pg.waitForFunction((src) => {
    const re = new RegExp(src);
    if (document.querySelector('[data-testid=quick-action]')) return true;
    const bar = document.querySelector('[data-shell-tabbar]:not([hidden])');
    const floor = bar ? bar.getBoundingClientRect().top : window.innerHeight;
    return [...document.querySelectorAll('button')].some((b) => re.test(b.textContent.trim()) && b.getBoundingClientRect().top >= 0 && b.getBoundingClientRect().bottom <= floor);
  }, name.source, { timeout: 10000 }).catch(() => {});
  return pg.evaluate((src) => {
    const re = new RegExp(src);
    const bar = document.querySelector('[data-shell-tabbar]:not([hidden])');
    const floor = bar ? bar.getBoundingClientRect().top : window.innerHeight;
    return [...document.querySelectorAll('button')]
      .filter((b) => re.test(b.textContent.trim()))
      .map((b) => {
        const r = b.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { name: b.textContent.trim(), top: Math.round(r.top), bottom: Math.round(r.bottom), floor: Math.round(floor), shown: r.width > 0 && r.top >= 0 && r.bottom <= floor + 0.5 && !!hit && b.contains(hit) };
      });
  }, name.source);
};
step("tech sheet: the crew opens today's job: the header, the house with the work order's numbers, the price, the truck, the work order, safety; a tick stays after a reload and with no signal");
{
  // The field tech sheet (the owner's approved design): the job's own copy on the phone, drawn as the crew lead reads it.
  const band = cpg.getByTestId('sheet-band');
  await band.waitFor({ timeout: 15000 });
  check((await band.getByRole('heading', { level: 1 }).innerText()) === 'Install sheet', 'the sheet is headed "Install sheet"');
  // The crew's main action on the first screen: the band fills most of a 390x844 phone, so while the
  // card's Start job is not fully on screen the Back bar carries a short Start, above the tab bar.
  const atOpen = await mainActionShown(cpg, /^(Start|Start job)$/);
  check(atOpen.some((b) => b.shown) && (await cpg.getByRole('button', { name: 'Start job' }).count()) === 1,
    `390x844, the job just opened: a Start button fully on screen above the tab bar, tappable (${atOpen.map((b) => `${b.name} ${b.top}-${b.bottom}, tab bar at ${b.floor}`).join('; ')})`);
  check((await cpg.getByRole('banner').count()) === 1 && (await cpg.getByRole('region', { name: 'Install sheet', exact: true }).count()) === 1,
    `one banner on the job screen (the Back bar); the sheet's band is a section named by its heading (${await cpg.getByRole('banner').count()} banners)`);
  check((await cpg.getByTestId('sheet-when').innerText()).includes('Today'), `with its day: ${await cpg.getByTestId('sheet-when').innerText()}`);
  const logoShown = () => cpg.evaluate(() => {
    const i = document.querySelector('[data-testid=sheet-band] img');
    return !!i && i.complete && i.naturalWidth > 0;
  });
  await cpg.waitForFunction(() => {
    const i = document.querySelector('[data-testid=sheet-band] img');
    return !!i && i.complete && i.naturalWidth > 0;
  }, null, { timeout: 10000 });
  check((await band.getByRole('img', { name: 'Koala Insulation' }).getAttribute('src')) === '/brand/koala-logo.png', 'the Koala Insulation logo, from the one file to replace (public/brand/koala-logo.png)');
  const rowsOf = (p) => p.locator('[data-testid=work-order] li[data-n]').evaluateAll((els) => els.map((e) => ({ n: e.dataset.n, spot: e.dataset.spot, struck: e.dataset.struck === 'true' })));
  const markersOf = (p) => p.locator('[data-testid=house-drawing] [data-marker]').evaluateAll((els) => els.map((e) => e.getAttribute('data-marker')));
  const rows = await rowsOf(cpg);
  const markers = await markersOf(cpg);
  check(
    rows.length > 0 && markers.length > 0 && JSON.stringify(markers) === JSON.stringify(rows.filter((r) => r.spot && !r.struck).map((r) => r.n)),
    `a numbered marker on the house for each line of the work order that says where, the same numbers (markers ${markers.join(', ')}; lines ${rows.map((r) => `${r.n}:${r.spot || '-'}`).join(', ')})`,
  );
  const legend = await cpg.locator('[aria-label="Where the work is"] li').evaluateAll((els) => els.flatMap((e) => e.getAttribute('data-legend').split(',')));
  check(JSON.stringify(legend) === JSON.stringify(rows.filter((r) => !r.struck).map((r) => r.n)), 'and a legend of the numbered lines under it');
  const price = await cpg.locator('section[aria-labelledby="signed-price-title"]').innerText();
  check(/price and rebates/i.test(price) && price.includes('Signed for'), 'Price and rebates: what the customer signed for, item by item');
  const truck = cpg.getByTestId('load-truck');
  check((await truck.getByRole('heading', { name: 'Load the truck' }).count()) === 1 && (await truck.getByRole('checkbox').count()) > 0, "Load the truck: this job's materials, each a box to tick, as on the Load list");
  check((await truck.innerText()).includes('From the estimate. Check amounts on site.'), 'from the estimate');
  const todo = rows.filter((r) => !r.struck).length;
  const wo = cpg.getByTestId('work-order');
  check((await wo.getByTestId('work-progress').innerText()) === `0 of ${todo} done`, `the work order: ${todo} lines, none done yet`);
  check((await wo.getByRole('checkbox').count()) === todo, 'a done box on each line');
  await cpg.getByTestId('safety').getByText('A blower door test is on this job', { exact: false }).waitFor({ timeout: 15000 });
  check(true, "Safety: the blower door test on the job (the estimator's test-in)");
  check(await cpg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the sheet fits a 390 px phone: nothing runs off the side');
  const small = await cpg.getByTestId('tech-sheet').evaluate((el) =>
    [...el.querySelectorAll('[data-testid=work-order] button, [data-testid=load-truck] button, [data-testid=sheet-job] a[href]')]
      .map((b) => ({ b, r: b.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && (r.width < 48 || r.height < 48))
      .map(({ b, r }) => `${b.textContent.trim().slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`),
  );
  check(small.length === 0, `every box and button on the sheet is at least 48 px${small.length ? `: ${small.join(', ')}` : ''}`);
  await cpg.screenshot({ path: SHOTS + '15a-crew-tech-sheet.png', fullPage: true });
  // Tick the first line done: kept on the phone, after a reload and with no signal.
  const first = wo.getByRole('checkbox').first();
  const firstName = await first.getAttribute('aria-label');
  await first.click();
  await cpg.getByTestId('work-progress').filter({ hasText: /^1 of / }).waitFor({ timeout: 5000 });
  check((await first.getAttribute('aria-checked')) === 'true', `ticked "${firstName}"`);
  const stillDone = () => cpg.getByTestId('work-order').getByRole('checkbox', { name: firstName, exact: true, checked: true }).waitFor({ timeout: 10000 }).then(() => true, () => false);
  await cpg.reload();
  check(await stillDone(), 'the tick is still there after a reload');
  await cctx.setOffline(true);
  offlineStep = true;
  await cpg.reload();
  await cpg.getByTestId('tech-sheet').waitFor({ timeout: 20000 });
  check(await stillDone(), 'and with no signal');
  check((await cpg.getByTestId('work-progress').innerText()).startsWith('1 of'), 'one line done');
  check(JSON.stringify(await markersOf(cpg)) === JSON.stringify(markers), 'with no signal the sheet is the same, house and all');
  check(await logoShown(), 'the logo shows with no signal too (the service worker keeps it)');
  await cpg.screenshot({ path: SHOTS + '15b-crew-tech-sheet-offline.png', fullPage: true });
  await cctx.setOffline(false);
  offlineStep = false;
  await cpg.evaluate(() => window.dispatchEvent(new Event('online')));
}
// Start from the Back bar's Start: down the sheet (at the actuals) the card's Start job is off screen, so
// the Back bar carries a short Start; a tap scrolls to the card, which then says Complete job, and with
// the card's button on screen the Back bar shows the status again.
await cpg.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
const quickStart = cpg.locator('[data-testid=quick-action]:not([aria-disabled])');
await quickStart.waitFor({ timeout: 15000 });
check((await quickStart.innerText()) === 'Start' && (await mainActionShown(cpg, /^Start$/)).some((b) => b.shown), 'down the sheet, the Back bar carries Start, on screen');
await quickStart.click();
await cpg.getByRole('button', { name: 'Complete job' }).waitFor({ timeout: 15000 });
await waitForDb(`select status from jobs where id = '${jobId}'`, 'in_progress', 'crew started the job');
await cpg.getByTestId('quick-action').waitFor({ state: 'detached', timeout: 10000 });
check(await cpg.getByRole('button', { name: 'Complete job' }).evaluate((b) => {
  const r = b.getBoundingClientRect();
  const bar = document.querySelector('[data-shell-tabbar]:not([hidden])');
  return r.top >= 0 && r.bottom <= (bar ? bar.getBoundingClientRect().top : window.innerHeight);
}), "the tap brought the card on screen: Complete job is in view, and the Back bar's short button is gone");
// Crews see the customer's prices on their own jobs (the owner's decision, Dec 2026): the Price card
// with what the customer signed for; never Koala's own costs or margin, and no $ anywhere else.
const crewPrice = cpg.locator('section[aria-labelledby="signed-price-title"]');
await crewPrice.waitFor({ timeout: 15000 });
const crewPriceText = await crewPrice.innerText();
const leeSigned = psql(`select to_char(q.signed_price, 'FM999,999') from jobs j join quotes q on q.id = j.quote_id where j.id = '${jobId}'`);
check(crewPriceText.includes('Signed for') && crewPriceText.includes(`$${leeSigned}`) && !/cost|margin|loaded/i.test(crewPriceText),
  `the crew sees the price the customer signed for ($${leeSigned}), item by item, never a cost or margin`);
const crewText = (await cpg.locator('body').innerText()).replace(crewPriceText, '');
check(!/\$\s?\d/.test(crewText) && !/cost|margin/i.test(crewText), 'no other $ amount, cost or margin on the crew screens');
const crewApi = await cpg.evaluate(async () => (await fetch('/api/crew/jobs')).text());
check(!/price|revenue|cost/i.test(crewApi), 'an app from before prices: the crew jobs API returns no prices or costs');
const crewApiPriced = await cpg.evaluate(async () =>
  (await fetch('/api/crew/jobs', { headers: { 'x-koala-crew-app': 'bookings', 'x-koala-crew-scope': 'serviceminder', 'x-koala-crew-prices': 'customer' } })).text());
check(/"signedQuote"/.test(crewApiPriced) && !/cost|margin|revenue|loaded/i.test(crewApiPriced), 'the app that shows prices: the price signed, never a cost, margin or revenue');

step('crew enters actuals and completes the job');
const scope = cpg.locator('fieldset:has(legend:text("Job actuals")) input[placeholder]');
const n = await scope.count();
for (let i = 0; i < n; i++) {
  const ph = Number((await scope.nth(i).getAttribute('placeholder')).replace(/,/g, ''));
  if (Number.isFinite(ph) && ph > 0) await scope.nth(i).fill(String(Math.round(ph * 1.12 * 10) / 10));
}
await cpg.getByLabel('Drive, one way (min)').fill('25');
await cpg.getByLabel('Days on site').fill('1');
await cpg.getByLabel('Crew size').fill('2');
await cpg.getByLabel('Notes for the office (optional)').fill('Two extra bags for the knee walls');
await cpg.screenshot({ path: SHOTS + '16-crew-actuals.png', fullPage: true });
await cpg.getByRole('button', { name: 'Complete job' }).click();
await waitForDb(`select status from jobs where id = '${jobId}'`, 'completed', 'crew completed the job', 45000);
console.log('  actuals:', psql(`select count(*) || ' rows; ' || coalesce(sum(actual_hours), 0) || ' h' from job_actuals where job_id = '${jobId}'`));
check(psql(`select count(*) from job_actuals where job_id = '${jobId}' and area_id is null and actual_days = 1 and actual_crew_size = 2`) === '1', 'whole-job actuals synced');
await cpg.screenshot({ path: SHOTS + '17-crew-done.png', fullPage: true });
step('blower door: the crew lead saves the test-out on the job with no signal');
{
  await cpg.goto(BASE + `/crew?j=${jobId}`);
  await cpg.getByText('6,952 CFM50').waitFor({ timeout: 15000 });
  check(true, "the crew job page loads the estimator's test-in onto the phone before the tool is opened");
  await cpg.getByRole('link', { name: /blower door test/ }).click();
  await cpg.waitForURL(/\/field\/blower-door\?job=/);
  await cpg.getByTestId('bd-test_in-cfm50').filter({ hasText: '6,952' }).waitFor({ timeout: 15000 });
  check((await cpg.getByText(/by Eddie Estimator/).count()) === 1, "the crew sees the estimator's test-in, as recorded");
  check((await cpg.getByLabel('Air sealing price ($)').count()) === 0, 'a crew never types the air sealing price');
  // The program chosen with the test-in carries over to the crew's phone (BD-R2).
  await cpg.getByTestId('bd-program-from').waitFor();
  check(
    (await cpg.getByRole('radio', { name: 'Assisted' }).getAttribute('aria-checked')) === 'true' && (await cpg.getByTestId('bd-program-from').innerText()) === 'Chosen when the test-in was saved.',
    'the crew tool opens on the program the estimator saved with the test-in',
  );
  // The price the estimator saved never reaches the crew's phone (BD-R1).
  const crewContext = await cpg.evaluate(async (j) => (await fetch(`/api/blower-door/tests?job=${j}`)).json(), jobId);
  check(crewContext.tests.length === 1 && crewContext.tests.every((t) => t.air_sealing_cost === null), "the crew's copy of the readings carries no air sealing price");
  await cctx.setOffline(true);
  offlineStep = true;
  await cpg.getByLabel('Fan flow (CFM)').fill('3325');
  await cpg.getByLabel('House pressure (Pa)').fill('50.8');
  // The crew's phone has no price, so the tier amount is the most it pays (release review C DOC-4).
  check((await cpg.getByTestId('bd-badge').innerText()) === '40% TIER — UP TO $2,000 AIR SEAL REBATE', "the crew sees the tier with the saved test-in, under the test-in's program, as up to the tier amount");
  await cpg.getByRole('button', { name: 'Save test-out' }).click();
  await cpg.getByText('On this phone', { exact: true }).waitFor();
  check(psql(`select count(*) from blower_door_tests where job_id = '${jobId}'`) === '0', 'with no signal the test-out waits on the phone');
  await cpg.reload();
  await cpg.getByTestId('bd-test_out-cfm50').filter({ hasText: '3,291' }).waitFor({ timeout: 15000 });
  check((await cpg.getByText('On this phone', { exact: true }).count()) === 1, 'and is still there after a reload with no signal');
  await cpg.screenshot({ path: SHOTS + '17a-blower-door-job.png', fullPage: true });
  await cctx.setOffline(false);
  offlineStep = false;
  await cpg.evaluate(() => window.dispatchEvent(new Event('online')));
  await waitForDb(
    `select count(*) || ':' || min(cfm50) || ':' || min(pa) || ':' || min(estimate_id::text) from blower_door_tests where job_id = '${jobId}' and kind = 'test_out'`,
    `1:3290.87:50.80:${leeEstimate}`,
    'back online, the test-out syncs to the job (and its estimate)',
  );
  check(psql(`select program_key || ':' || (air_sealing_cost is null) from blower_door_tests where job_id = '${jobId}' and kind = 'test_out'`) === 'assisted:true', 'under the Assisted program, with no price from the crew');
  await cpg.locator('#bd-test_out').getByText('Saved to the job', { exact: true }).waitFor({ timeout: 15000 });
  check((await cpg.locator('#bd-test_in').getByText('Saved to the estimate', { exact: true }).count()) === 1, "the estimator's test-in says it is saved to the estimate");
  // Another sync (the crew app's own, and a reload) sends nothing twice.
  await cpg.goto(BASE + `/crew?j=${jobId}`);
  await cpg.getByText('6,952 CFM50').waitFor({ timeout: 15000 });
  await cpg.waitForTimeout(1500);
  check(psql(`select count(*) from blower_door_tests where estimate_id = '${leeEstimate}'`) === '2', 'no duplicate readings after more syncs');
  // The Price card (what the customer signed for) is the only place with a $ amount: never the air
  // sealing price, a cost or a margin.
  const bdPrice = await cpg.locator('section[aria-labelledby="signed-price-title"]').innerText();
  check(!/\$\s?\d/.test((await cpg.locator('body').innerText()).replace(bdPrice, '')) && !/cost|margin|air sealing price/i.test(bdPrice),
    'the crew job page shows no $ amount besides the price the customer signed, and never the air sealing price');
}
await cpg.goto(BASE + '/field');
await cpg.getByRole('heading', { name: 'This page is for the owner, the office and estimators' }).waitFor();
check(new URL(cpg.url()).pathname === '/no-access', 'crew is kept out of the priced field app, and told whose page it is');
check(!/\$\s?\d/.test(await cpg.locator('body').innerText()), 'and sees no prices there');
await cpg.getByRole('link', { name: 'Go to Jobs' }).click();
await cpg.waitForURL(BASE + '/crew');

step('a phone an estimator used, then a crew member: offline, /field opens the crew app, not the priced field app');
{
  // BD-R4: the blower door tool is a shell every role opens; it must not count as "whose phone".
  const sctx = await browser.newContext(phone);
  await sctx.addCookies([sessionCookie(EST)]);
  const sp = await sctx.newPage();
  await sp.goto(BASE + '/field');
  await sp.getByRole('heading', { name: 'Estimates' }).waitFor();
  await sp.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 20000 });
  await sp.waitForTimeout(2000);
  // The estimator's session ends without Sign out; a crew member signs in on the same phone.
  await sctx.clearCookies();
  await sctx.addCookies([sessionCookie(CREW)]);
  await sp.goto(BASE + '/crew');
  await sp.getByRole('heading', { name: 'Jobs' }).waitFor();
  await sp.goto(BASE + `/field/blower-door?job=${jobId}`);
  await sp.getByTestId('bd-test_in-cfm50').waitFor({ timeout: 15000 });
  await sp.waitForTimeout(1000);
  await sctx.setOffline(true);
  await sp.goto(BASE + '/field');
  await sp.getByRole('heading', { name: 'Jobs' }).waitFor({ timeout: 15000 });
  const offlineText = await sp.locator('body').innerText();
  check((await sp.getByRole('button', { name: 'New estimate', exact: true }).count()) === 0 && !/\$\s?\d/.test(offlineText), 'offline, the app opens the crew shell: no estimates, no prices');
  await sctx.close();
}

step('blower door: the office job page shows the readings, the tier and the ventilation check');
{
  await op.goto(BASE + '/jobs/' + jobId);
  await op.getByRole('heading', { name: 'Blower door test' }).waitFor();
  // Assisted's 40% tier is $2,000; the estimator's $1,999 price caps it at 75%, floored to whole
  // dollars (BD-MATH-1; release, OD4): $1,499 (was $1,499.25).
  check((await op.getByTestId('job-bd-badge').innerText()).includes('40% TIER — $1,499 AIR SEAL REBATE'), "the office sees the tier and rebate, capped by the estimator's price, in whole dollars");
  const figures = await op.getByRole('region', { name: 'Blower door figures' }).innerText();
  check(figures.includes('6,952 CFM50') && figures.includes('3,291 CFM50') && figures.includes('52.7%') && /Eddie Estimator/.test(figures) && /Carl Crew/.test(figures), 'both readings with who took them, and the reduction');
  check(figures.includes('(limited by 75% of $1,999)') && /Assisted/.test(figures), 'with the cap note and the program of each reading');
  check((await op.getByText('Energize Delaware Assisted Home Performance, as saved with the readings.').count()) === 1 && (await op.getByTestId('job-bd-mismatch').count()) === 0, 'the result is under the Assisted program both readings name');
  check((await op.getByTestId('job-bd-ventilation').innerText()).startsWith('Ventilation OK'), 'and the ventilation check from the house the estimator gave');
  await op.getByRole('heading', { name: 'Blower door test' }).scrollIntoViewIfNeeded();
  await op.screenshot({ path: SHOTS + '18a-job-blower-door.png', fullPage: true });
  // Release review C SEC-1: a crew member who crafts a test-out with an air sealing price cannot move
  // the cost cap the office sees: the price is not kept.
  const crafted = await cpg.evaluate(async (j) => {
    const res = await fetch('/api/blower-door/tests', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        mutationId: crypto.randomUUID(),
        test: { id: crypto.randomUUID(), jobId: j, estimateId: null, kind: 'test_out', cfm: 3325, pa: 50.8, exponent: 0.65, cfm50: 3290.87, programKey: 'assisted', airSealingCost: 1000000, recordedAt: new Date().toISOString() },
      }),
    });
    return { status: res.status, body: await res.json() };
  }, jobId);
  check(crafted.status === 200 && crafted.body.status === 'applied', "a crew's crafted test-out with a price is saved as a reading");
  check(psql(`select count(*) from blower_door_tests where job_id = '${jobId}' and kind = 'test_out' and air_sealing_cost is not null`) === '0', 'without the price: a crew cannot set the air sealing price');
  await op.reload();
  await op.getByRole('heading', { name: 'Blower door test' }).waitFor();
  check(
    (await op.getByTestId('job-bd-badge').innerText()).includes('40% TIER — $1,499 AIR SEAL REBATE') &&
      (await op.getByRole('region', { name: 'Blower door figures' }).innerText()).includes('(limited by 75% of $1,999)'),
    "the office still sees the rebate capped by the estimator's price",
  );
}

step('Insights before anything is learned: one plain card; a real nightly run and "Run learning now" with an expired quote and no verified job keep it');
{
  // Insights before anything is learned: one plain card, the empty sections folded away under it.
  check(psql('select count(*) from learning_runs') === '0', 'no learning run yet');
  check(psql("select count(*) from jobs where status = 'completed'") === '1' && psql('select count(*) from job_actuals where verified_at is not null') === '0', "the crew's job is completed, its actuals not verified yet");
  await op.goto(BASE + '/admin/learning');
  const nothingYet = op.getByRole('heading', { name: 'Learning starts once real jobs are verified' });
  await nothingYet.waitFor();
  check(true, 'Insights says "Learning starts once real jobs are verified"');
  check(!(await op.getByRole('heading', { name: 'Active coefficients (v1)' }).isVisible()), 'and the sections are folded away under it, not shown empty');
  await op.screenshot({ path: SHOTS + '18c-learning-empty.png', fullPage: true });
  // As on production after the demo was removed: a draft quoted twice whose v1 was superseded and
  // whose v2 expired a month after it was sent. An estimate whose newest quote expired is a lost
  // quote to the win model, so the nightly run's win-model run counts it as used (jobs_used) while
  // it trains nothing. Its quotes are copies of the signed quote's content, inserted as they stand
  // (never updated); invented customer.
  const XC = '7c000000-0000-4000-8000-0000000000c1';
  const XE = '7c000000-0000-4000-8000-0000000000e1';
  const xQuote = (v, status, sentDaysAgo, expiresDaysAgo) =>
    `insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_at, sent_by, sent_to_email) ` +
    `select '7c000000-0000-4000-8000-0000000000a${v}', '${XE}', ${v}, '${status}', '${XE}/v${v}.pdf', pdf_sha256, snapshot, 'e2e-expired-v${v}', ` +
    `now() - interval '${expiresDaysAgo} days', now() - interval '${sentDaysAgo} days', '${OWNER.id}', 'alex.sample@example.com' from quotes where status = 'signed'; `;
  psql(
    `insert into customers (id, first_name, last_name, email, phone) values ('${XC}', 'Alex', 'Sample', 'alex.sample@example.com', '(555) 010-0142'); ` +
      `insert into properties (id, customer_id, street, city, zip) values ('7c000000-0000-4000-8000-0000000000d1', '${XC}', '12 Example Rd', 'Newark', '19711'); ` +
      `insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash) ` +
      `select '${XE}', '${XC}', '7c000000-0000-4000-8000-0000000000d1', '${OWNER.id}', 'draft', id, '{}', 'e2e-expired' from coefficient_sets where status = 'active'; ` +
      xQuote(1, 'superseded', 40, 10) +
      xQuote(2, 'expired', 32, 2),
  );
  const quotesMd5 = "select md5(string_agg(q::text, '' order by q.id)) from quotes q";
  const quotesBefore = psql(quotesMd5);
  // Tonight's run, the real one, on that data.
  const cron0 = await fetch(BASE + '/api/cron/nightly', { method: 'POST', headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } });
  const s0 = await cron0.json();
  console.log('  cron', cron0.status, JSON.stringify({ expiredQuotes: s0.expiredQuotes, calibration: s0.calibration?.jobsUsed, winModel: s0.winModel && { nQuotes: s0.winModel.nQuotes, trained: s0.winModel.trained, reason: s0.winModel.reason } }));
  check(cron0.status === 200 && s0.calibration.status === 'succeeded' && s0.winModel.status === 'succeeded', 'the nightly run succeeded');
  check(s0.calibration.jobsConsidered === 0 && s0.calibration.jobsUsed === 0, 'with no verified job to learn from');
  check(s0.winModel.nQuotes === 2 && s0.winModel.trained === false && /needs at least 40/.test(s0.winModel.reason), 'and 2 decided quotes (the expired one lost, the signed one won), too few to train');
  check(
    psql("select string_agg(kind || ':' || jobs_used, ',' order by kind) from learning_runs") === 'calibration:0,win_model:2',
    'its win-model run records the 2 quotes as used (the run that used to end the empty state)',
  );
  check(psql('select count(*) from win_models') === '0' && psql("select string_agg(source || ':' || status, ',') from coefficient_sets") === 'seed:active', 'nothing was learned: no win model, the seed set only');
  await op.reload();
  await nothingYet.waitFor();
  const card = (await op.locator('main').innerText()).replace(/\s+/g, ' ');
  check(/Last checked .+: no verified jobs to learn from yet\./.test(card), 'after that nightly run, the card stays and says when it last checked');
  check(!(await op.getByRole('heading', { name: 'Active coefficients (v1)' }).isVisible()), 'and the sections stay folded away');
  await op.screenshot({ path: SHOTS + '18d-learning-empty-after-nightly.png', fullPage: true });
  await op.getByText('Show the details: prices, history and the run log').click();
  await op.getByRole('heading', { name: 'Active coefficients (v1)' }).waitFor();
  check((await op.getByText('Price suggestions start after 40 decided quotes (you have 2).').count()) === 1, 'the details open on a tap, and count the 2 decided quotes');
  // "Run learning now" on the card: the same run by hand, the same answer.
  await op.reload();
  await nothingYet.waitFor();
  await op.getByRole('button', { name: 'Run learning now' }).click();
  const ranNow = op.locator('[aria-live="polite"]').filter({ hasText: 'Learning run finished' });
  await ranNow.waitFor({ timeout: 120000 });
  check(!(await ranNow.innerText()).includes('with problems'), `the run by hand finished cleanly: ${(await ranNow.innerText()).trim()}`);
  check(psql("select string_agg(kind || ':' || jobs_used, ',' order by kind, started_at) from learning_runs") === 'calibration:0,calibration:0,win_model:2,win_model:2', '"Run learning now" records the same two runs');
  check((await nothingYet.count()) === 1, 'and the card stays after the run');
  await op.reload();
  await nothingYet.waitFor();
  check((await op.getByText('Learning starts once real jobs are verified').count()) === 1 && !(await op.getByRole('heading', { name: 'Active coefficients (v1)' }).isVisible()), 'and after a reload, still folded away');
  check(psql(quotesMd5) === quotesBefore, 'no quote changed (md5 of every quotes row the same before and after both runs)');
  // Back to before this step: no learning run, and no such draft (the later steps count from there).
  psql(`delete from learning_runs; delete from quotes where estimate_id = '${XE}'; delete from estimates where id = '${XE}'; delete from customers where id = '${XC}'`);
  check(psql('select count(*) from learning_runs') === '0' && psql(`select count(*) from estimates where id = '${XE}'`) === '0', 'the runs and the expired draft are removed again');
}

step('office verifies the actuals');
await op.goto(BASE + '/jobs/' + jobId);
await op.screenshot({ path: SHOTS + '18-job-actuals.png', fullPage: true });
check((await op.getByRole('button', { name: 'Mark in progress' }).count()) === 1, 'a completed job not yet verified can still be moved back');
await op.getByRole('button', { name: 'Verify actuals' }).click();
await waitForDb(`select bool_and(verified_at is not null)::text from job_actuals where job_id = '${jobId}'`, 'true', 'all actuals verified');
// A verified job offers no status changes; the owner can Unverify (L37, RF-16).
await op.goto(BASE + '/jobs/' + jobId);
await op.getByRole('heading', { name: 'Status' }).waitFor();
check((await op.getByRole('button', { name: 'Mark in progress' }).count()) === 0 && (await op.getByRole('button', { name: 'Cancel job' }).count()) === 0, 'a verified job offers no status changes');
check((await op.getByText('Its actuals are verified, so the status stays as it is. To change it, Unverify the actuals below first.').count()) === 1, 'and the Status card says why');
check((await op.getByRole('button', { name: 'Unverify' }).count()) === 1, 'the owner can Unverify');
await op.screenshot({ path: SHOTS + '18b-job-verified.png', fullPage: true });
check(psql(`select count(*) from audit_log where table_name = 'job_actuals'`) !== '0', 'actuals changes are audited');

step('demo off: no demo sign-in or seed route, a demo estimate cannot come back, the estimator filter lists active people only');
{
  // The one-tap demo sign-in and the demo seed route are gone (removed, not merely switched off).
  const login = await (await fetch(BASE + '/login')).text();
  check(!login.includes('/auth/demo') && !/tap to sign in as/i.test(login), 'the sign-in page has no demo accounts');
  for (const [method, url] of [['GET', '/auth/demo?as=owner'], ['POST', '/auth/demo']]) {
    const res = await fetch(BASE + url, { method, redirect: 'manual' });
    check(res.status === 404, `${method} ${url} is gone: ${res.status}`);
  }
  const seedOut = await fetch(BASE + '/api/demo/seed?key=' + process.env.CRON_SECRET, { redirect: 'manual' });
  check(seedOut.status === 401, `/api/demo/seed is no longer public: signed out, ${seedOut.status}`);
  const seedIn = await octx.request.get(BASE + '/api/demo/seed?key=' + process.env.CRON_SECRET, { maxRedirects: 0 });
  check(seedIn.status() === 404, `and signed in as the owner it does not exist: ${seedIn.status()}`);
  // A phone still holding a copy of a deleted demo estimate (id de000000-…) cannot bring it back.
  const demoSync = await ctx.request.post(BASE + '/api/sync', {
    data: { mutationId: crypto.randomUUID(), baseRowVersion: null, draft: { id: 'de000000-0000-4000-8000-0000000000e2' } },
  });
  const demoBody = await demoSync.json();
  check(demoSync.status() === 409 && demoBody.status === 'invalid' && /demo/i.test(demoBody.error), `the sync of a demo estimate is refused with a 409: ${demoSync.status()} ${JSON.stringify(demoBody)}`);
  check(psql("select count(*) from estimates where id::text like 'de000000-%'") === '0', 'and no demo estimate is in the database');
  // A phone that kept copies of demo estimates (opened from /estimates before the cleanup): opening
  // the Field app takes them off, with their photos and saved lookups, and says so once; one the
  // server refuses later goes the same way. Never "Needs fixing" or "Needs a look" for good.
  {
    const dctx = await browser.newContext(phone);
    await dctx.addCookies([sessionCookie(EST)]);
    const dp = await dctx.newPage();
    dp.on('pageerror', (e) => logs.push('DEMO COPY PAGEERROR ' + e.message));
    await dp.goto(BASE + '/field');
    await dp.getByRole('heading', { name: 'Estimates' }).waitFor();
    await dp.locator('main button[data-status]').first().waitFor({ timeout: 20000 }); // the estimator's own, pulled from the server
    /** Copies one of the phone's estimates as a demo estimate's copy (and a photo and a saved lookup of it), straight into IndexedDB. */
    const putDemoCopies = (copies) =>
      dp.evaluate(async (copies) => {
        const idb = await new Promise((res, rej) => {
          const r = indexedDB.open('koala-estimator');
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
        const all = await new Promise((res) => {
          const t = idb.transaction('estimates').objectStore('estimates').getAll();
          t.onsuccess = () => res(t.result);
        });
        const real = all.find((e) => !e.id.startsWith('de000000-'));
        const tx = idb.transaction(['estimates', 'photos', 'roofLookups'], 'readwrite');
        for (const c of copies) {
          const copy = structuredClone(real);
          Object.assign(copy, { id: c.id, syncState: c.state, lastError: c.error ?? null, mutationId: crypto.randomUUID(), updatedAt: '2026-11-02T15:00:00.000Z' });
          copy.draft = { ...copy.draft, id: c.id, customer: { ...copy.draft.customer, firstName: c.first, lastName: 'Demo' }, property: { ...copy.draft.property, street: '9 Sample Ct' } };
          tx.objectStore('estimates').put(copy);
          tx.objectStore('photos').put({ id: crypto.randomUUID(), estimateId: c.id, areaId: copy.draft.areas[0]?.id ?? 'a', ownerId: copy.ownerId, takenAt: copy.updatedAt, blob: new Blob(['x']), thumb: new Blob(['x']), width: 1, height: 1, state: 'pending', lastError: null });
          tx.objectStore('roofLookups').put({ key: `${c.id}|9 sample ct`, ownerId: copy.ownerId, estimateId: c.id, address: '9 Sample Ct', addressKeys: ['9 sample ct'], lookupId: crypto.randomUUID(), unsent: null, savedAt: copy.updatedAt });
        }
        await new Promise((res, rej) => {
          tx.oncomplete = res;
          tx.onerror = () => rej(tx.error);
        });
        idb.close();
      }, copies);
    /** What of the old demo is on the phone: estimates, photos and saved lookups. */
    const demoOnPhone = () =>
      dp.evaluate(async () => {
        const idb = await new Promise((res) => {
          const r = indexedDB.open('koala-estimator');
          r.onsuccess = () => res(r.result);
        });
        const out = {};
        for (const [store, field] of [['estimates', 'id'], ['photos', 'estimateId'], ['roofLookups', 'estimateId']]) {
          const rows = await new Promise((res) => {
            const t = idb.transaction(store).objectStore(store).getAll();
            t.onsuccess = () => res(t.result);
          });
          out[store] = rows.filter((r) => String(r[field]).startsWith('de000000-')).length;
        }
        idb.close();
        return out;
      });
    const DEMO_ERROR = 'This is an estimate from the old demo. The demo was removed, so it can’t be saved.';
    await putDemoCopies([
      { id: 'de000000-0000-4000-8000-0000000000a1', state: 'synced', first: 'Dana' },
      { id: 'de000000-0000-4000-8000-0000000000a2', state: 'invalid', first: 'Dana J', error: DEMO_ERROR },
    ]);
    check(JSON.stringify(await demoOnPhone()) === '{"estimates":2,"photos":2,"roofLookups":2}', 'a phone holding 2 demo copies (one refused before), with a photo and a saved lookup each');
    await dp.reload();
    const removedBanner = dp.getByRole('status').filter({ hasText: 'Removed from this phone' });
    await removedBanner.waitFor();
    const removedText = (await removedBanner.innerText()).replace(/\s+/g, ' ');
    check(removedText.includes('2 estimates from the old demo: Dana Demo and Dana J Demo.'), `opening the Field app takes the demo copies off and says so: "${removedText}"`);
    check(JSON.stringify(await demoOnPhone()) === '{"estimates":0,"photos":0,"roofLookups":0}', 'with their photos and saved lookups');
    const listText = (await dp.locator('main').innerText()).replace(/\s+/g, ' ');
    check(!listText.includes('Needs a look') && !listText.includes('Needs fixing') && !listText.includes('9 Sample Ct'), 'no demo row is left, and nothing says "Needs a look" or "Needs fixing"');
    await dp.screenshot({ path: SHOTS + '18c-field-demo-copies-removed.png' });
    await removedBanner.getByRole('button', { name: 'OK' }).click();
    await removedBanner.waitFor({ state: 'detached' });
    await dp.reload();
    await dp.getByRole('heading', { name: 'Estimates' }).waitFor();
    await dp.locator('main button[data-status]').first().waitFor();
    check((await dp.getByText('Removed from this phone').count()) === 0, 'once read, the notice is not shown again');
    // A copy edited and waiting to be sent while the app was open (it arrived after the app opened):
    // the server refuses it, and it goes the same way.
    const refused = dp.waitForResponse((r) => r.url().endsWith('/api/sync') && r.request().postData()?.includes('de000000-0000-4000-8000-0000000000a3'), {
      timeout: 90000, // a background sync already running sends it on the next one
    });
    await putDemoCopies([{ id: 'de000000-0000-4000-8000-0000000000a3', state: 'pending', first: 'Dana K' }]);
    await dp.getByRole('button', { name: 'Sync now' }).click();
    check((await refused).status() === 409, 'the server refuses the queued demo copy');
    await removedBanner.waitFor();
    const refusedText = (await removedBanner.innerText()).replace(/\s+/g, ' ');
    check(refusedText.includes('Dana K Demo was an estimate from the old demo.'), `and the phone takes it off and says so: "${refusedText}"`);
    check(JSON.stringify(await demoOnPhone()) === '{"estimates":0,"photos":0,"roofLookups":0}', 'with its photo and saved lookup');
    check(psql("select count(*) from estimates where id::text like 'de000000-%'") === '0', 'and still no demo estimate is in the database');
    await dctx.close();
  }
  // A deactivated person (as the old demo logins are) is not offered in the estimator filter.
  const FORMER = '44444444-4444-4444-8444-444444444444';
  psql(`insert into auth.users (id, email) values ('${FORMER}', 'former.estimator@example.com'); insert into profiles (id, role, full_name, email, active) values ('${FORMER}', 'estimator', 'Fran Former', 'former.estimator@example.com', false)`);
  await op.goto(BASE + '/estimates');
  const filter = op.getByRole('group', { name: 'Estimator' });
  await filter.waitFor();
  const offered = await filter.innerText();
  check(offered.includes('Eddie Estimator') && !offered.includes('Fran Former'), `the estimator filter offers active people only: ${offered.replace(/\s+/g, ' ')}`);
  psql(`delete from profiles where id = '${FORMER}'; delete from auth.users where id = '${FORMER}'`);
}

step('nightly learning run (cron)');
const unauth = await fetch(BASE + '/api/cron/nightly', { method: 'POST' });
check(unauth.status === 401, 'cron refuses a request without the secret');
const cron = await fetch(BASE + '/api/cron/nightly', { method: 'POST', headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } });
const summary = await cron.json();
console.log('  cron', cron.status, JSON.stringify(summary).slice(0, 600));
check(cron.status === 200, 'nightly run succeeded');
check(psql('select count(*) from learning_runs') !== '0', 'learning run recorded');

step('owner learning dashboard');
await op.goto(BASE + '/admin/learning');
await op.getByRole('heading', { name: 'Insights' }).waitFor();
check(Number(psql("select coalesce(max(jobs_used), 0) from learning_runs where kind = 'calibration'")) > 0, 'the nightly run learned from the verified job');
check((await op.getByText('Learning starts once real jobs are verified').count()) === 0, 'after the first learning run that used a verified job, the empty state is gone');
check(await op.getByRole('heading', { name: 'Active coefficients (v1)' }).isVisible(), 'and the full page shows');
await op.screenshot({ path: SHOTS + '19-learning.png', fullPage: true });
await op.getByRole('button', { name: 'Run learning now' }).click();
await op.getByRole('button', { name: 'Run learning now' }).waitFor({ timeout: 120000 });
await op.waitForTimeout(500);
await op.screenshot({ path: SHOTS + '20-learning-run.png', fullPage: true });
const runMsg = await op.locator('[aria-live="polite"]').allTextContents();
console.log('  run now:', runMsg.join(' | ').trim() || '(no message)');
await ep.goto(BASE + '/admin/learning');
console.log('  estimator on /admin/learning ends at:', new URL(ep.url()).pathname);
check(new URL(ep.url()).pathname !== '/admin/learning', 'estimators cannot open the learning dashboard');

step('office marks an estimate lost from its row menu');
{
  const lostId = psql("select e.id from estimates e join customers c on c.id = e.customer_id where c.last_name = 'Offline'");
  await op.goto(BASE + '/estimates');
  await op.getByRole('button', { name: 'More for Sam Offline' }).click();
  await op.getByRole('button', { name: 'Mark lost…' }).click();
  const sheet = op.getByRole('dialog', { name: 'Mark this estimate lost?' });
  await sheet.waitFor();
  check(psql(`select status from estimates where id = '${lostId}'`) !== 'lost', 'nothing changes until the confirm step');
  await sheet.getByLabel('Why was it lost?').fill('Went with a competitor');
  await sheet.getByRole('button', { name: 'Mark lost', exact: true }).click();
  await waitForDb(`select status || ':' || lost_reason from estimates where id = '${lostId}'`, 'lost:Went with a competitor', 'office marked the estimate lost from the row menu, with the reason');
  await op.getByRole('row', { name: /Sam Offline/ }).getByText('Lost: Went with a competitor').waitFor({ timeout: 15000 });
  check((await op.getByRole('button', { name: 'More for Sam Offline' }).count()) === 1 && (await op.getByRole('row', { name: /Sam Offline/ }).getByText('Lost', { exact: true }).count()) === 1, 'the row now says Lost');
  await op.screenshot({ path: SHOTS + '21-estimate-lost.png', fullPage: true });
}

step('review B screens: a first-open estimate, Better hidden with no pick, Sun+ placeholders, 48 px targets, /unreachable with no saved copy (flow-B13, B4, B6, B11, B9, B8)');
{
  const FIXB = SHOTS + 'fixb-';
  // Every visible control smaller than 48 x 48 px (the Daymark minimum, components/daymark/Button.tsx).
  const smallTargets = (p) =>
    p.evaluate(() =>
      [...document.querySelectorAll('a[href], button, select, [role=button], [role=switch], [role=radio]')]
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ el, r }) => r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden')
        .filter(({ r }) => r.width < 48 || r.height < 48)
        .map(({ el, r }) => `${(el.textContent || el.getAttribute('aria-label') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40)} ${Math.round(r.width)}x${Math.round(r.height)}`),
    );

  // flow-B13: a phone's first /field?new=1 runs before any bundle is on the phone.
  const fresh = await browser.newContext(phone);
  await fresh.addCookies([sessionCookie(EST)]);
  const fp = await fresh.newPage();
  fp.on('pageerror', (e) => logs.push('FIXB PAGEERROR ' + e.message));
  await fp.goto(BASE + '/field?new=1');
  await fp.getByLabel('City').waitFor({ timeout: 20000 });
  const town = [await fp.getByLabel('City').inputValue(), await fp.getByLabel('State').inputValue()];
  check(town[0] === 'Newark' && town[1] === 'DE', `a phone's first /field?new=1 starts in the shop address's town and state: "${town.join('", "')}" (was "", "")`);
  await fp.getByLabel('First name').fill('Rae');
  await fp.getByLabel('Last name').fill('Firstopen');
  await fp.getByLabel('Street address').fill('8 First Open Ln');
  await fp.getByLabel('ZIP').fill('19711');
  await fp.screenshot({ path: FIXB + 'b13-first-open-town.png' });
  await fp.getByRole('button', { name: 'Next' }).click();

  // flow-B6: in Sun+ an empty field's placeholder is grey and italic, never the black of typed text.
  await fp.getByRole('button', { name: '+ Attic' }).click();
  await fp.evaluate(() => document.documentElement.setAttribute('data-theme', 'sun'));
  const look = await fp.getByLabel('Square feet').evaluate((el) => {
    const ph = getComputedStyle(el, '::placeholder');
    return { text: getComputedStyle(el).color, placeholder: ph.color, italic: ph.fontStyle, shown: el.getAttribute('placeholder') };
  });
  check(look.text !== look.placeholder && look.italic === 'italic', `in Sun+ the empty Square feet's "${look.shown}" is ${look.placeholder} in italics, typed text ${look.text} (both rgb(0, 0, 0) before)`);
  await fp.screenshot({ path: FIXB + 'b6-sun-placeholders.png', fullPage: true });
  await fp.evaluate(() => document.documentElement.removeAttribute('data-theme'));

  // flow-B11: "Use 1,200" under the mismatch sentence is a 48 px button.
  await fp.getByRole('button', { name: /Measure this area/ }).click();
  const msheet = fp.getByRole('dialog', { name: /Measure/ });
  await msheet.getByLabel('A · Width').fill('40');
  await msheet.getByLabel('B · Depth').fill('30');
  await msheet.getByRole('button', { name: 'Use 1,200 sq ft' }).click();
  await fp.getByLabel('Square feet').fill('1000');
  const use = fp.getByRole('button', { name: 'Use 1,200', exact: true });
  await use.waitFor();
  const ub = await use.boundingBox();
  check(ub && ub.width >= 48 && ub.height >= 48, `"Use 1,200" is ${Math.round(ub?.width ?? 0)}x${Math.round(ub?.height ?? 0)} px (was 71x21)`);
  const areaSmall = await smallTargets(fp);
  check(!areaSmall.some((t) => t.startsWith('Use 1,200 ')), 'the small-target scan at 390 px does not list "Use 1,200"');
  console.log('  other small targets on the Areas step:', areaSmall.join(' | ') || 'none');
  await use.scrollIntoViewIfNeeded();
  await fp.screenshot({ path: FIXB + 'b11-use-measured.png' });
  await use.click();
  check((await fp.getByLabel('Square feet').inputValue()) === '1200', '"Use 1,200" puts the measured size back');

  // flow-B4 (OD15): no pick, Better priced above Best so it is not shown: Best is recommended, not Good.
  await fp.getByRole('button', { name: 'Next' }).click();
  const better = fp.getByRole('group', { name: 'Better option' });
  await better.getByRole('button', { name: 'Change price' }).click();
  await better.getByLabel('Customer price').fill('99999');
  await better.getByLabel('Reason (required)').fill('Checking the recommendation when Better is hidden');
  await better.getByRole('button', { name: 'Apply', exact: true }).click();
  await better.getByText('Not shown to the customer', { exact: true }).waitFor();
  const best = fp.getByRole('group', { name: 'Best option' });
  check((await best.getByRole('button', { name: 'Recommended (default)' }).count()) === 1, 'with no pick and Better not shown, Best is the default recommendation (was Good, the cheapest)');
  check((await fp.getByRole('group', { name: 'Good option' }).getByRole('button', { name: 'Make recommended' }).count()) === 1, 'and Good is not');
  const dock = await fp.getByRole('region', { name: 'Estimate actions' }).innerText();
  const bestPrice = (await best.locator('p.text-2xl').first().innerText()).trim();
  check(dock.includes(bestPrice) && /best/i.test(dock), `the dock's headline is Best's ${bestPrice}: "${dock.replace(/\s+/g, ' ').slice(0, 60)}"`);
  await fp.screenshot({ path: FIXB + 'b4-best-recommended.png', fullPage: true });
  await fresh.close();

  // Release review C FLOW-8, FLOW-11, FLOW-12 at 390 px: a five-digit price keeps the option's name
  // whole in the dock, an area's header is a 48 px target, and a package's option cards say which
  // area each line prices, as the customer's quote does.
  {
    const rc = await browser.newContext(phone);
    await rc.addCookies([sessionCookie(EST)]);
    const rp = await rc.newPage();
    rp.on('pageerror', (e) => logs.push('REVIEWC PAGEERROR ' + e.message));
    await rp.goto(BASE + '/field?new=1');
    await rp.getByLabel('City').waitFor({ timeout: 20000 });
    await rp.getByLabel('First name').fill('Dee');
    await rp.getByLabel('Last name').fill('Dockwidth');
    await rp.getByLabel('Street address').fill('5 Wide Price Way');
    await rp.getByLabel('ZIP').fill('19711');
    await rp.getByRole('button', { name: 'Next' }).click();
    await rp.getByRole('button', { name: '+ Attic' }).click();
    await rp.getByLabel('Square feet').fill('6000');
    await rp.getByRole('button', { name: '+ Walls' }).click();
    await rp.getByLabel('Square feet').fill('800');
    const dockTier = async () => {
      const dock = rp.getByRole('region', { name: 'Estimate actions' });
      await dock.getByText(/^\$\d{2},\d{3}$/).first().waitFor({ timeout: 15000 });
      const tier = dock.getByText(/^(Good|Better|Best)$/i).first();
      return { text: (await dock.innerText()).replace(/\s+/g, ' '), fits: await tier.evaluate((el) => el.scrollWidth <= el.clientWidth), size: await tier.evaluate((el) => `${el.scrollWidth}/${el.clientWidth}`) };
    };
    const onAreas = await dockTier();
    check(onAreas.fits && /BETTER/i.test(onAreas.text), `on Areas the dock shows the recommended option's name whole with a five-digit price: "${onAreas.text}" (scroll/client ${onAreas.size}; 59/54 "BETT…" before)`);
    const small = await smallTargets(rp);
    check(!small.some((t) => t.startsWith('Exterior walls')), `the walls area's header is a 48 px target (322x45 before): ${small.filter((t) => t.startsWith('Exterior walls')).join(' | ') || 'not listed'}`);
    await rp.screenshot({ path: SHOTS + 'rc-areas-390.png', fullPage: true });
    await rp.getByRole('button', { name: 'Next' }).click();
    const good = rp.getByRole('group', { name: 'Good option' });
    await good.waitFor({ timeout: 15000 });
    const onOptions = await dockTier();
    check(onOptions.fits && /BETTER/i.test(onOptions.text), `and on Options: "${onOptions.text}" (scroll/client ${onOptions.size})`);
    const lines = await good.getByRole('list', { name: 'What the price is made of' }).getByRole('listitem').allInnerTexts();
    check(
      lines.some((l) => /^attic\b/i.test(l.trim())) && lines.some((l) => /^exterior walls\b/i.test(l.trim())),
      `the Good card names the area of each line, as the quote does: ${lines.map((l) => l.replace(/\s+/g, ' ').trim()).join(' | ')}`,
    );
    await rp.screenshot({ path: SHOTS + 'rc-options-390.png', fullPage: true });
    await rc.close();
  }

  // flow-B11: the estimator's email link on the customer's quote page.
  const cq = await browser.newContext(phone);
  const cqp = await cq.newPage();
  await cqp.goto(link);
  const contact = cqp.getByRole('region', { name: 'Questions about this quote?' }).first();
  await contact.waitFor({ timeout: 15000 });
  const mail = contact.locator('a[href^="mailto:"]').filter({ hasText: '@' }).first();
  if ((await mail.count()) === 1) {
    const mb = await mail.boundingBox();
    check(mb && mb.height >= 48, `the estimator's email link on the quote is ${Math.round(mb?.width ?? 0)}x${Math.round(mb?.height ?? 0)} px (was 100x20)`);
  } else check(false, "the customer's quote shows the estimator's email link");
  const quoteSmall = await smallTargets(cqp);
  console.log('  other small targets on the customer quote:', quoteSmall.join(' | ') || 'none');
  await contact.scrollIntoViewIfNeeded();
  await cqp.screenshot({ path: FIXB + 'b11-quote-contact.png' });
  await cq.close();

  // flow-B9: the refusal says how far the cost is from the nearest edge (office screen, 1280).
  const pc = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  await pc.addCookies([sessionCookie(OWNER)]);
  const pp = await pc.newPage();
  await pp.goto(BASE + '/admin/pricing');
  const pcost = pp.getByLabel(/cost per unit/i).first();
  const pform = pcost.locator('xpath=ancestor::form[1]');
  const ocsfNow = psql("select m.cost_per_unit from materials m join products p on p.id = m.product_id where p.code = 'ocsf' and m.is_default");
  await pcost.fill('0.30');
  await pform.getByRole('button', { name: /save/i }).click();
  await pform.getByText(/Not saved\. \$0\.30 per board ft is 25% above the usual high of \$0\.24\. The usual range is \$0\.06 to \$0\.24/).waitFor({ timeout: 15000 });
  check(psql("select m.cost_per_unit from materials m join products p on p.id = m.product_id where p.code = 'ocsf' and m.is_default") === ocsfNow, '$0.30 is "25% above the usual high of $0.24" (was "2.0 times more than the usual"), and not saved');
  await pform.scrollIntoViewIfNeeded();
  await pp.screenshot({ path: FIXB + 'b9-cost-from-the-edge.png' });
  await pc.close();

  // flow-B8: with Koala unreachable, /unreachable offers the phone's copy only when the phone has one.
  const rest = (down) => fetch(`http://localhost:${process.env.MOCK_PORT}/__e2e/rest`, { method: 'POST', body: JSON.stringify({ down }) });
  unreachableStep = true;
  await rest(true);
  const none = await browser.newContext(phone);
  await none.addCookies([sessionCookie(EST)]);
  const np = await none.newPage();
  await np.goto(BASE + '/unreachable?next=%2Ffield');
  await np.getByText('This phone has no saved copy of the app yet; it needs Koala once.').waitFor({ timeout: 15000 });
  check((await np.getByRole('link', { name: 'Open the estimates on this phone' }).count()) === 0, 'a phone with no saved copy is not offered "Open the estimates on this phone" (it led back to /unreachable: count 1 before)');
  await np.screenshot({ path: FIXB + 'b8-unreachable-no-copy.png' });
  await none.close();
  const own = await ctx.newPage();
  await own.goto(BASE + '/unreachable?next=%2Ffield');
  await own.getByRole('link', { name: 'Open the estimates on this phone' }).waitFor({ timeout: 15000 });
  check((await own.getByText('This phone has no saved copy').count()) === 0, 'the phone that has its copy is offered it');
  await own.screenshot({ path: FIXB + 'b8-unreachable-with-copy.png' });
  await own.close();
  await rest(false);
  unreachableStep = false;
}

step('owner edits the rebate programs');
{
  await op.goto(BASE + '/admin/rebates');
  await op.getByRole('heading', { name: 'Rebate programs' }).waitFor();
  check((await op.getByRole('switch', { name: /Decide on whole-number CFM50/ }).getAttribute('aria-checked')) === 'false', 'the tool decides on the exact CFM50 until the owner says otherwise');
  const hp = op.getByRole('region', { name: 'Program: Home Performance' });
  const rebates = hp.getByLabel('Rebate ($, whole dollars)');
  await rebates.nth(0).fill('900.50');
  await op.getByText("Program 1: a tier's rebate must be whole dollars (no cents).").waitFor();
  await rebates.nth(0).fill('950');
  await hp.getByLabel('Reduction (%)').nth(1).fill('15');
  await op.getByText('Program 1: tiers must go up in reduction, lowest first (20% then 15%).').waitFor();
  await op.getByRole('button', { name: 'Save rebate programs' }).click();
  await op.getByText(/tiers must go up in reduction/).nth(1).waitFor();
  check(psql("select value->'programs'->0->'tiers'->0->>'rebate' from app_settings where key = 'blower_door'") === '900', 'a change that breaks a rule is refused and nothing is saved');
  await hp.getByLabel('Reduction (%)').nth(1).fill('30');
  await op.getByRole('button', { name: 'Save rebate programs' }).click();
  await op.getByText('Saved 2 programs. Phones get them the next time they sync.').waitFor({ timeout: 15000 });
  check(psql("select value->'programs'->0->'tiers'->0->>'rebate' from app_settings where key = 'blower_door'") === '950', 'the owner saves a new tier amount');
  check(psql("select count(*) from audit_log where table_name = 'app_settings' and row_id = 'blower_door' and actor_id = '11111111-1111-4111-8111-111111111111'") !== '0', 'and the change is audited with who made it');
  await op.screenshot({ path: SHOTS + '22-rebate-programs.png', fullPage: true });
  // Back to the seeded amount, for anyone looking at the stack afterwards.
  await rebates.nth(0).fill('900');
  await op.getByRole('button', { name: 'Save rebate programs' }).click();
  await waitForDb("select value->'programs'->0->'tiers'->0->>'rebate' from app_settings where key = 'blower_door'", '900', 'and puts the seeded amount back');
  // Release, review B flow-B10: saving while Koala's database is down says so.
  {
    const rest = (down) => fetch(`http://localhost:${process.env.MOCK_PORT}/__e2e/rest`, { method: 'POST', body: JSON.stringify({ down }) });
    await op.getByText('Saved 2 programs. Phones get them the next time they sync.').waitFor({ timeout: 15000 });
    unreachableStep = true;
    await rest(true);
    await rebates.nth(0).fill('925');
    await op.getByRole('button', { name: 'Save rebate programs' }).click();
    await op.getByText("Can't reach Koala right now. Nothing was saved.").first().waitFor({ timeout: 20000 });
    check(
      (await op.getByText('Only the owner can change the rebate programs.').count()) === 0,
      "saving the rebate programs while Koala is down says \"Can't reach Koala right now. Nothing was saved.\", not \"Only the owner can change the rebate programs.\"",
    );
    await op.screenshot({ path: SHOTS + '22b-rebates-unreachable.png' });
    await rest(false);
    unreachableStep = false;
    check(psql("select value->'programs'->0->'tiers'->0->>'rebate' from app_settings where key = 'blower_door'") === '900', 'and nothing was saved');
  }
}

// ---------------------------------------------------------------- Sign in with a name and PIN
step('PIN sign-in: the owner adds a crew person and an office person with no email, PIN 1234');
{
  await op.goto(BASE + '/admin/team');
  const add = op.getByRole('region', { name: 'Add a person' });
  await add.waitFor();
  const pinBox = add.getByLabel('PIN');
  check((await pinBox.inputValue()) === '1234', 'the PIN box starts at 1234');
  await add.getByLabel('Full name').fill('Nina Crew');
  await add.getByLabel('Role').selectOption('crew');
  await add.getByLabel('Crew A').selectOption('member');
  await add.getByRole('button', { name: 'Add person' }).click();
  await add.getByText('Added Nina Crew. They sign in by tapping their name and entering the PIN.').waitFor({ timeout: 15000 });
  check(
    psql("select role || ' ' || pin_sign_in || ' ' || active || ' ' || coalesce(email::text, 'no-email') from profiles where full_name = 'Nina Crew'") === 'crew true true no-email',
    'Nina Crew is on the team as crew, listed for PIN sign-in, with no email',
  );
  check(
    psql("select count(*) from crew_members cm join profiles p on p.id = cm.profile_id join crews c on c.id = cm.crew_id where p.full_name = 'Nina Crew' and c.name = 'Crew A' and not cm.is_lead") === '1',
    'and a member of Crew A, chosen on the same form',
  );
  check(
    psql("select count(*) from auth.users u join profiles p on p.id = u.id where p.full_name = 'Nina Crew' and u.email = 'pin.' || p.id || '@example.com'") === '1',
    'her login is the made-up pin.<id>@example.com address',
  );
  for (let i = 0; i < 50 && (await add.getByLabel('Full name').inputValue()) !== ''; i++) await op.waitForTimeout(100);
  check((await pinBox.inputValue()) === '1234' && (await add.getByLabel('Full name').inputValue()) === '', 'the form is ready for the next person, PIN back at 1234');
  await add.getByLabel('Full name').fill('Oren Office');
  await add.getByLabel('Role').selectOption('office');
  await add.getByRole('button', { name: 'Add person' }).click();
  await add.getByText('Added Oren Office. They sign in by tapping their name and entering the PIN.').waitFor({ timeout: 15000 });
  check(psql("select role || ' ' || pin_sign_in from profiles where full_name = 'Oren Office'") === 'office true', 'Oren Office is added as office');
  await add.getByLabel('Full name').fill(' nina  crew ');
  await add.getByRole('button', { name: 'Add person' }).click();
  await add.getByText(/Someone on the sign-in page is already called nina\s+crew\./).waitFor({ timeout: 15000 });
  check(psql("select count(*) from profiles where lower(full_name) = 'nina crew'") === '1', 'a second "Nina Crew" is refused: two alike names on the sign-in page');
  await op.screenshot({ path: SHOTS + '30-team-add-pin-person.png', fullPage: true });
}

step('PIN sign-in: the sign-in page lists the names, with no email');
const pinCtx = await browser.newContext(phone);
const pinPage = await pinCtx.newPage();
pinPage.on('console', (m) => m.type() === 'error' && logs.push(`PIN ${m.text()} (${m.location().url})`));
pinPage.on('pageerror', (e) => logs.push('PIN PAGEERROR ' + e.message));
const tokenCalls = () => {
  const f = `${process.env.E2E_STORAGE}/token-calls.log`;
  return existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};
const namesList = pinPage.getByRole('region', { name: 'Tap your name' });
const pad = pinPage.getByRole('group', { name: 'PIN pad' });
const typePin = async (pin) => {
  for (const d of pin) await pad.getByRole('button', { name: d, exact: true }).click();
};
const signInAs = async (label, pin) => {
  await namesList.getByRole('button', { name: label, exact: true }).click();
  await pad.waitFor();
  await typePin(pin);
};
const signOut = async () => {
  await pinPage.getByRole('button', { name: 'Me', exact: true }).click();
  await pinPage.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Sign out' }).click();
  await pinPage.waitForURL(BASE + '/login');
  await namesList.waitFor();
};
{
  await pinPage.goto(BASE + '/login');
  await namesList.waitFor();
  const labels = (await namesList.getByRole('button').allInnerTexts()).map((t) => t.trim());
  check(JSON.stringify(labels) === JSON.stringify(['Oren · Office', 'Nina · Crew']), `the sign-in page lists the PIN people, office first: ${labels.join(', ')}`);
  const html = await pinPage.content();
  check(!/@example\.com|@koala\.test|pin\.[0-9a-f-]{36}/.test(html) && !/Olivia|Eddie|Carl/.test(html), 'no email or login address on the page, and nobody who signs in by email');
  check(
    (await pinPage.getByRole('heading', { name: 'Have a work email? Sign in with a code' }).count()) === 1 && (await pinPage.getByRole('textbox', { name: /^Work email/ }).count()) === 1,
    'the email-code form is still there, below',
  );
  await pinPage.screenshot({ path: SHOTS + '31-sign-in-names.png', fullPage: true });
}

step('PIN sign-in: a wrong PIN says how many tries are left; 5 lock the name, even for the right PIN');
{
  await signInAs('Oren · Office', '9999');
  await pinPage.getByText('Wrong PIN. 4 tries left.').waitFor({ timeout: 15000 });
  check(true, 'a wrong PIN says "Wrong PIN. 4 tries left."');
  await pinPage.screenshot({ path: SHOTS + '32-pin-wrong.png', fullPage: true });
  for (const [pin, said] of [
    ['1111', 'Wrong PIN. 3 tries left.'],
    ['2222', 'Wrong PIN. 2 tries left.'],
    ['3333', 'Wrong PIN. 1 try left.'],
    ['4444', 'Too many tries. Try again in 15 minutes.'],
  ]) {
    await typePin(pin);
    await pinPage.getByText(said).waitFor({ timeout: 15000 });
  }
  check(true, 'the next wrong PINs count down to "1 try left", and the fifth locks the name for 15 minutes');
  check(psql("select a.failed || ' ' || (a.locked_until > now() + interval '14 minutes') from pin_attempts a join profiles p on p.id = a.profile_id where p.full_name = 'Oren Office'") === '5 true', 'pin_attempts: 5 wrong, locked for 15 minutes');
  const before = tokenCalls().length;
  await typePin('1234');
  await pinPage.getByText('Too many tries. Try again in 15 minutes.').waitFor({ timeout: 15000 });
  check(new URL(pinPage.url()).pathname === '/login' && tokenCalls().length === before, 'the right PIN is refused while locked, and never reaches the sign-in service');
  await pinPage.screenshot({ path: SHOTS + '33-pin-locked.png', fullPage: true });
  await pinPage.getByRole('button', { name: 'Back', exact: true }).click();
  await namesList.waitFor();
}

step('PIN sign-in: the crew person signs in with 1234 and lands on the crew app');
{
  await signInAs('Nina · Crew', '1234');
  await pinPage.waitForURL(BASE + '/crew', { timeout: 20000 });
  await pinPage.getByRole('heading', { name: 'Jobs' }).waitFor({ timeout: 15000 });
  check(!/\$\s?\d/.test(await pinPage.locator('body').innerText()), 'Nina lands on /crew, her home: no prices');
  check(tokenCalls().at(-1)?.ok === true && psql("select count(*) from pin_attempts a join profiles p on p.id = a.profile_id where p.full_name = 'Nina Crew'") === '0', 'signed in through Supabase with her derived password; no wrong PINs counted');
  const field = await pinPage.request.get(BASE + '/estimates', { maxRedirects: 0 });
  check(field.status() === 307 && (field.headers()['location'] ?? '').includes('/no-access'), 'and a priced page sends her to "not your page"');
  await pinPage.getByRole('button', { name: 'Me', exact: true }).click();
  const menu = pinPage.getByRole('dialog', { name: 'Menu' });
  const menuText = await menu.innerText();
  check(menuText.includes('Nina Crew') && !/@example\.com|pin\./.test(menuText), 'her menu shows her name, never the made-up login address');
  await pinPage.screenshot({ path: SHOTS + '34-crew-signed-in-menu.png' });
}

step('PIN sign-in: Change my PIN, then the old PIN no longer works');
{
  const menu = pinPage.getByRole('dialog', { name: 'Menu' });
  await menu.getByRole('button', { name: 'Change my PIN' }).click();
  await menu.getByLabel('Current PIN').fill('1235');
  await menu.getByLabel('New PIN (4 digits)').fill('2468');
  await menu.getByLabel('New PIN again').fill('2468');
  await menu.getByRole('button', { name: 'Save new PIN' }).click();
  await menu.getByText('Wrong PIN. 4 tries left.').waitFor({ timeout: 15000 });
  check(
    psql("select a.failed from pin_device_attempts a join profiles p on p.id = a.profile_id where p.full_name = 'Nina Crew'") === '1',
    "a wrong current PIN is refused and counts toward the lockout (this phone's own count: she signed in on it)",
  );
  await menu.getByLabel('Current PIN').fill('1234');
  await menu.getByLabel('New PIN again').fill('2469');
  await menu.getByRole('button', { name: 'Save new PIN' }).click();
  await menu.getByText("The new PINs don't match. Type the same 4 digits twice.").waitFor();
  await menu.getByLabel('New PIN again').fill('2468');
  await menu.getByRole('button', { name: 'Save new PIN' }).click();
  await menu.getByText('Your PIN is changed. Use the new one next time you sign in.').waitFor({ timeout: 15000 });
  check(
    psql("select (select count(*) from pin_attempts a join profiles p on p.id = a.profile_id where p.full_name = 'Nina Crew') + (select count(*) from pin_device_attempts a join profiles p on p.id = a.profile_id where p.full_name = 'Nina Crew')") === '0',
    'Change my PIN works, and the right current PIN clears the count',
  );
  await pinPage.screenshot({ path: SHOTS + '35-change-pin.png' });
  await pinPage.keyboard.press('Escape');
  await pinPage.reload();
  await pinPage.getByRole('heading', { name: 'Jobs' }).waitFor({ timeout: 15000 });
  check(new URL(pinPage.url()).pathname === '/crew', 'and she is still signed in on this phone');
  await signOut();
  await signInAs('Nina · Crew', '1234');
  await pinPage.getByText('Wrong PIN. 4 tries left.').waitFor({ timeout: 15000 });
  check(new URL(pinPage.url()).pathname === '/login', 'the old PIN 1234 no longer works');
  await typePin('2468');
  await pinPage.waitForURL(BASE + '/crew', { timeout: 20000 });
  check(true, 'the new PIN 2468 does');
  await signOut();
}

step("PIN sign-in: the owner's Reset PIN restores 1234 and clears the lock");
{
  await op.goto(BASE + '/admin/team');
  const card = op.locator('li', { has: op.getByLabel('New PIN for Oren Office') });
  check((await card.getByText('Locked: too many wrong PINs').count()) === 1, 'the team page shows Oren is locked out');
  check((await card.getByText('Signs in with name and PIN').count()) === 1, 'and that he signs in with his name and PIN');
  check((await card.getByLabel('New PIN for Oren Office').inputValue()) === '1234', 'Reset PIN offers 1234');
  await card.getByRole('button', { name: 'Reset PIN' }).click();
  await card.getByText('New PIN set for Oren Office. The old PIN no longer works, and any lock is cleared.').waitFor({ timeout: 15000 });
  check(psql("select count(*) from pin_attempts a join profiles p on p.id = a.profile_id where p.full_name = 'Oren Office'") === '0', 'the lock is cleared');
  await op.screenshot({ path: SHOTS + '36-team-reset-pin.png', fullPage: true });
  await signInAs('Oren · Office', '1234');
  await pinPage.waitForURL(BASE + '/estimates', { timeout: 20000 });
  check(true, 'Oren signs in with 1234 at once and lands on the estimates, the office home');
  await pinCtx.close();
}

step('PIN sign-in: a stranger cannot lock a person out of the phone she signs in on');
{
  const ninaId = psql("select id from profiles where full_name = 'Nina Crew'");
  const herCtx = await browser.newContext(phone);
  const her = await herCtx.newPage();
  her.on('console', (m) => m.type() === 'error' && logs.push(`HER ${m.text()} (${m.location().url})`));
  her.on('pageerror', (e) => logs.push('HER PAGEERROR ' + e.message));
  const herNames = her.getByRole('region', { name: 'Tap your name' });
  const herPad = her.getByRole('group', { name: 'PIN pad' });
  const herSignIn = async (pin) => {
    await herNames.getByRole('button', { name: 'Nina · Crew', exact: true }).click();
    await herPad.waitFor();
    for (const d of pin) await herPad.getByRole('button', { name: d, exact: true }).click();
  };
  await her.goto(BASE + '/login');
  await herSignIn('2468');
  await her.waitForURL(BASE + '/crew', { timeout: 20000 });
  const known = (await herCtx.cookies()).find((c) => c.name === 'koala_pin_device');
  check(
    Boolean(known) && known.httpOnly && known.sameSite === 'Lax' && known.path === '/' && !known.value.includes(ninaId) && known.expires > Date.now() / 1000 + 300 * 86400,
    'signing in remembers her phone: an httpOnly cookie that lasts over a year and does not name her',
  );
  await her.getByRole('button', { name: 'Me', exact: true }).click();
  await her.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Sign out' }).click();
  await her.waitForURL(BASE + '/login');
  await herNames.waitFor();
  check((await herCtx.cookies()).some((c) => c.name === 'koala_pin_device' && c.value === known.value), 'signing out keeps the phone known');

  // A stranger's script: no cookies, the ids read off the sign-in page, wrong PINs for her name.
  const stranger = await pw.request.newContext({ baseURL: BASE });
  const loginHtml = await (await stranger.get('/login')).text();
  check(loginHtml.includes(ninaId), "the script finds her id on the sign-in page");
  const said = [];
  for (const pin of ['0000', '1111', '2222', '3333', '4444']) said.push((await (await stranger.post('/auth/pin', { data: { id: ninaId, pin } })).json()).message);
  check(said.at(-1) === 'Too many tries. Try again in 15 minutes.', `5 wrong PINs from the script lock her name for strangers (${said.join(' / ')})`);
  const right = await (await stranger.post('/auth/pin', { data: { id: ninaId, pin: '2468' } })).json();
  check(right.ok === false && right.message === 'Too many tries. Try again in 15 minutes.', 'and the script cannot guess on: even the right PIN is refused, so guessing stays at 5 tries per 15 minutes');
  const forged = await (await stranger.post('/auth/pin', { data: { id: ninaId, pin: '2468' }, headers: { cookie: `koala_pin_device=${known.value.split('.')[0]}.${'A'.repeat(22)}` } })).json();
  check(forged.ok === false && forged.message === 'Too many tries. Try again in 15 minutes.', 'a made-up phone cookie does not get the script round the lock');
  check(psql(`select failed || ' ' || (locked_until > now() + interval '14 minutes') from pin_attempts where profile_id = '${ninaId}'`) === '5 true', 'pin_attempts: her name is locked for 15 minutes');

  // Her own phone counts its own wrong PINs, and the right PIN gets her in.
  await herSignIn('1357');
  await her.getByText('Wrong PIN. 4 tries left.').waitFor({ timeout: 15000 });
  check(psql(`select failed from pin_device_attempts where profile_id = '${ninaId}'`) === '1', 'a wrong PIN on her phone says "Wrong PIN. 4 tries left.": its own count, not the locked name\'s');
  await her.screenshot({ path: SHOTS + '37-known-phone-wrong-pin.png', fullPage: true });
  for (const d of '2468') await herPad.getByRole('button', { name: d, exact: true }).click();
  await her.waitForURL(BASE + '/crew', { timeout: 20000 });
  await her.getByRole('heading', { name: 'Jobs' }).waitFor({ timeout: 15000 });
  check(true, 'she signs in on her phone with the right PIN while her name is locked for strangers');
  check(
    psql(`select count(*) from pin_device_attempts where profile_id = '${ninaId}'`) === '0' && psql(`select failed from pin_attempts where profile_id = '${ninaId}'`) === '5',
    "her right PIN clears her phone's count, and leaves the stranger's lock as it is",
  );

  // A phone she has never signed in on is a stranger's: it waits out the lock, or the owner resets her PIN.
  const newCtx = await browser.newContext(phone);
  const fresh = await newCtx.newPage();
  fresh.on('console', (m) => m.type() === 'error' && logs.push(`NEW ${m.text()} (${m.location().url})`));
  fresh.on('pageerror', (e) => logs.push('NEW PAGEERROR ' + e.message));
  await fresh.goto(BASE + '/login');
  await fresh.getByRole('region', { name: 'Tap your name' }).getByRole('button', { name: 'Nina · Crew', exact: true }).click();
  const freshPad = fresh.getByRole('group', { name: 'PIN pad' });
  await freshPad.waitFor();
  for (const d of '2468') await freshPad.getByRole('button', { name: d, exact: true }).click();
  await fresh.getByText('Too many tries. Try again in 15 minutes.').waitFor({ timeout: 15000 });
  check(new URL(fresh.url()).pathname === '/login', 'a phone she never signed in on is held by the lock like the script');
  await stranger.dispose();
  await newCtx.close();
  await herCtx.close();
}

// ---------------------------------------------------------------- Load list (notes for the crew)
// The estimator writes notes for the crew on an estimate that is signed and scheduled for today; the
// crew app's Load list shows today's materials summed and rounded up, the owner's always-bring list,
// a blower door kit for the test-out still to do, and the notes; ticks survive a reload and no
// signal; the office adds a note the crew sees after a sync; no price anywhere on the crew's
// screens; the customer's quote page and PDF never carry the notes.
const LOAD_CREW_NOTES = 'Gate code 4411. Dog in the back yard.\nCustomer paid the $500 deposit (about $1,200 left).';
const LOAD_OFFICE_NOTES = 'Park on the street.\nBring the 28 ft ladder for the garage attic.';
const { inflateSync } = await import('node:zlib');
/** A PDF's text: each content stream inflated, its text runs decoded (as lib/quotes tests read it). */
const pdfText = (buf) => {
  const raw = buf.toString('latin1');
  const out = [];
  const re = /stream\r?\n/g;
  let m;
  while ((m = re.exec(raw))) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    let body;
    try {
      body = inflateSync(Buffer.from(raw.slice(start, end), 'latin1')).toString('latin1');
    } catch {
      continue;
    }
    for (const r of body.matchAll(/\[((?:<[0-9a-fA-F]*>|[-\d.\s])*)\]\s*TJ|<([0-9a-fA-F]*)>\s*Tj/g)) {
      out.push([...(r[1] ?? `<${r[2]}>`).matchAll(/<([0-9a-fA-F]*)>/g)].map((h) => Buffer.from(h[1], 'hex').toString('latin1')).join(''));
    }
    re.lastIndex = end;
  }
  return out.join('');
};
const UNIT_MANY = { board_ft: 'board ft', bag: 'bags', sqft: 'sq ft', linear_ft: 'linear ft', hour: 'hours', each: 'each' };
const UNIT_ONE = { ...UNIT_MANY, bag: 'bag', hour: 'hour' };
const qtyWords = (q, unit) => `${q.toLocaleString('en-US')}${unit ? ` ${(q === 1 ? UNIT_ONE : UNIT_MANY)[unit]}` : ''}`;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
let loadEstimate;
let loadJobId;
let loadLink;
let loadExpected = [];

step('load list: the estimator writes notes for the crew on an estimate, sends it, and the customer signs');
{
  await page.goto(BASE + '/field');
  await page.getByRole('heading', { name: 'Estimates' }).waitFor();
  await page.getByRole('button', { name: 'New estimate', exact: true }).click();
  await page.getByLabel('First name').fill('Dana');
  await page.getByLabel('Last name').fill('Loader');
  await page.getByLabel('Email').fill('dana@example.com');
  await page.getByLabel('Street address').fill('7 Loading Dock Rd');
  await page.getByLabel('ZIP').fill('19711');
  await page.getByLabel('Notes for the quote').fill('Both attics in one visit.');
  check((await page.getByText('Never printed on the quote. The crew sees it on the job.', { exact: true }).count()) === 1, 'the Customer step has "Notes for the crew": never printed on the quote');
  await page.getByLabel('Notes for the crew').fill(LOAD_CREW_NOTES);
  await page.screenshot({ path: SHOTS + '30-crew-notes-customer-step.png', fullPage: true });
  await page.getByRole('button', { name: 'Next' }).click();
  // Two attics: the load list adds their material up before rounding.
  await page.getByRole('button', { name: '+ Attic' }).click();
  await page.getByLabel('Square feet').fill('1000');
  await page.getByRole('button', { name: '+ Attic' }).click();
  await page.getByLabel('Square feet').fill('640');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByText('Better', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Next' }).click();
  // The drive time, from the Send checklist's Fix (readiness walk W6).
  await page.locator('li[data-check="drive"][data-ok="no"]').getByRole('button', { name: 'Add drive time' }).click();
  await page.locator('#drive-minutes').fill('20');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.waitForTimeout(3500); // let auto-sync run
  loadEstimate = psql("select e.id from estimates e join customers c on c.id = e.customer_id where c.last_name = 'Loader'");
  await waitForDb(`select client_doc->>'crewNotes' from estimates where id = '${loadEstimate}'`, LOAD_CREW_NOTES, 'the notes for the crew sync with the estimate (client_doc.crewNotes)');
  await page.getByRole('button', { name: /Send quote to customer/ }).click();
  await page.getByText(/Quote v1 sent/).waitFor({ timeout: 30000 });
  loadLink = await page.locator('a[href*="/q/"]').first().getAttribute('href');
  check(psql(`select count(*) from quotes where estimate_id = '${loadEstimate}' and snapshot::text like '%4411%'`) === '0', 'the quote as sent (its document and frozen inputs) carries no note for the crew');

  const lc = await browser.newContext(phone);
  const lcp = await lc.newPage();
  lcp.on('console', (m) => m.type() === 'error' && !expected(m) && logs.push('LOAD CUSTOMER ' + m.text()));
  lcp.on('pageerror', (e) => logs.push('LOAD CUSTOMER PAGEERROR ' + e.message));
  await lcp.goto(loadLink);
  await lcp.getByRole('button', { name: 'Review and sign' }).waitFor();
  const quoteText = await lcp.locator('body').innerText();
  check(quoteText.includes('Both attics in one visit.') && !quoteText.includes('4411') && !quoteText.includes('Dog in the back yard'), "the customer's quote page shows the notes for the quote, never the notes for the crew");
  const token = new URL(loadLink, BASE).pathname.split('/').pop();
  const sentPdf = pdfText(Buffer.from(await (await lc.request.get(BASE + `/api/public/quotes/${token}/pdf`)).body()));
  check(sentPdf.includes('Dana Loader') && sentPdf.includes('Both attics') && !sentPdf.includes('4411') && !sentPdf.includes('Dog in the back'), "the quote PDF prints the customer and the notes for the quote, never the notes for the crew");
  await lcp.getByRole('button', { name: 'Review and sign' }).click();
  await lcp.getByLabel(/full name/i).fill('Dana Loader');
  const canvas = lcp.locator('canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  await lcp.mouse.move(box.x + 20, box.y + box.height / 2);
  await lcp.mouse.down();
  for (let i = 1; i <= 12; i++) await lcp.mouse.move(box.x + 20 + i * 20, box.y + box.height / 2 + (i % 2 ? -15 : 15));
  await lcp.mouse.up();
  await lcp.getByRole('checkbox').check();
  await lcp.getByRole('button', { name: /^Sign and accept/ }).click();
  await lcp.getByRole('heading', { name: /thank you/i }).waitFor({ timeout: 30000 });
  check(!(await lcp.locator('body').innerText()).includes('4411'), 'nor the thank-you page');
  const signedPdf = pdfText(Buffer.from(await (await lc.request.get(BASE + `/api/public/quotes/${token}/pdf`)).body()));
  check(signedPdf.includes('Dana Loader') && !signedPdf.includes('4411') && !signedPdf.includes('Dog in the back'), 'nor the signed PDF');
  await lc.close();
  loadJobId = psql(`select id from jobs where estimate_id = '${loadEstimate}'`);
  check(/^[0-9a-f-]{36}$/.test(loadJobId), 'signing made the job');
  // What the crew should load: each material of the signed option, added up over the two attics, then rounded up.
  const rows = psql(
    `select name || '|' || unit || '|' || total || '|' || areas from (
       select crew_text_without_prices(l->>'description') as name, coalesce(l->>'unit', '') as unit, sum((l->>'qty')::numeric) as total, count(*) as areas
         from quotes q, jsonb_array_elements(q.snapshot->'options') o, jsonb_array_elements(o->'lines') l
        where q.estimate_id = '${loadEstimate}' and q.status = 'signed' and o->>'tier' = q.signed_tier::text and l->>'kind' = 'material'
          and coalesce((l->>'qty')::numeric, 1) > 0 -- a quantity of 0 installs nothing: not loaded
        group by 1, 2) x order by name`,
  )
    .split('\n')
    .filter(Boolean);
  loadExpected = rows.map((r) => {
    const [name, unit, sum, areas] = r.split('|');
    return { name, unit: unit || null, sum: Number(sum), areas: Number(areas), qty: Math.ceil(Math.round(Number(sum) * 1e6) / 1e6) };
  });
  console.log('  materials to load:', loadExpected.map((e) => `${e.name}: ${e.sum} over ${e.areas} areas -> ${qtyWords(e.qty, e.unit)}`).join('; '));
  check(loadExpected.length > 0 && loadExpected.some((e) => e.areas === 2), 'the signed option has material in both attics');
}

step('load list: the office schedules the job for today with Crew A, and sees what the crew loads');
{
  // A test-in on the estimate: the crew still has the test-out to do, so the load list adds the kit.
  psql(`insert into blower_door_tests (id, estimate_id, kind, cfm, pa, exponent, cfm50, recorded_by) values (gen_random_uuid(), '${loadEstimate}', 'test_in', 5000, 50, 0.65, 5000, '${EST.id}')`);
  await op.goto(BASE + '/jobs/' + loadJobId);
  await op.locator('select[name="crew_id"]').selectOption({ label: 'Crew A' });
  await op.locator('input[name="scheduled_start"]').fill(today);
  await op.getByRole('button', { name: 'Save schedule' }).click();
  await waitForDb(`select (crew_id is not null)::text || ':' || scheduled_start from jobs where id = '${loadJobId}'`, `true:${today}`, 'the job is scheduled for Crew A today');
  await op.reload();
  const notesCard = op.getByRole('region', { name: 'Notes for the crew' });
  check((await notesCard.getByTestId('estimator-crew-notes').innerText()).includes('Gate code 4411. Dog in the back yard.'), "the office job page shows the estimator's notes for the crew, read-only");
  const loads = await op.getByRole('region', { name: 'What the crew loads' }).innerText();
  check(loadExpected.every((e) => loads.includes(e.name) && loads.includes(qtyWords(e.qty, e.unit))), `and what the crew loads: ${loadExpected.map((e) => `${qtyWords(e.qty, e.unit)} ${e.name}`).join(', ')}`);
  check(loads.includes('Ladders') && loads.includes('Insulation blower and hoses'), "with the owner's always-bring list");
  await op.getByRole('region', { name: 'Notes for the crew' }).scrollIntoViewIfNeeded();
  await op.screenshot({ path: SHOTS + '31-office-crew-notes.png', fullPage: true });
}

step("load list: the crew app shows today's load list, summed and rounded up, with the always-bring list, the kit and the notes");
{
  await cpg.goto(BASE + '/crew');
  await cpg.getByRole('heading', { name: 'Jobs' }).waitFor();
  const list = cpg.getByTestId('load-list');
  await list.getByText('Dana Loader').waitFor({ timeout: 20000 });
  check((await list.getByRole('tab', { name: 'Today' }).getAttribute('aria-selected')) === 'true', 'the Load list is at the top of the crew home, on Today');
  for (const e of loadExpected) {
    const row = list.getByRole('checkbox', { name: new RegExp(escapeRe(e.name)) });
    const text = (await row.innerText()).replace(/\s+/g, ' ');
    check(text.includes(qtyWords(e.qty, e.unit)), `"${e.name}": ${qtyWords(e.qty, e.unit)} (${e.sum} added up over ${e.areas} area${e.areas === 1 ? '' : 's'}, rounded up once)`);
  }
  for (const item of ['Insulation blower and hoses', 'Ladders', 'Respirators and safety glasses', 'Tarps and drop cloths', 'Utility knives and tape measure']) {
    check((await list.getByRole('checkbox', { name: item, exact: true }).count()) === 1, `always bring: ${item}`);
  }
  await list.getByRole('checkbox', { name: 'Blower door kit (test-out at 7 Loading Dock Rd)' }).waitFor({ timeout: 20000 });
  check(true, 'the estimate has a test-in and the job no test-out: "Blower door kit (test-out at 7 Loading Dock Rd)"');
  const listText = await list.innerText();
  check(listText.includes('Gate code 4411. Dog in the back yard.') && listText.includes('Customer paid the deposit.'), "the estimator's notes are under the job, the $ amounts taken out");
  check(!/\$/.test(await cpg.locator('body').innerText()), 'no $ anywhere on the crew home');
  const api = await cpg.evaluate(async () => (await fetch('/api/crew/jobs')).text());
  check(!/\$|price|revenue|cost/i.test(api), 'nor in what the crew app downloads');
  // Big targets at 390 px: every box and button on the list is at least 44 px tall and wide.
  const small = await list.evaluate((el) =>
    [...el.querySelectorAll('button, a[href], [role=checkbox], [role=tab]')]
      .map((b) => ({ b, r: b.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && (r.width < 44 || r.height < 44))
      .map(({ b, r }) => `${b.textContent.trim().slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`),
  );
  check(small.length === 0, `every tap target on the load list is at least 44 px at 390 px wide${small.length ? `: ${small.join(', ')}` : ''}`);
  const overflow = await cpg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 0, 'and nothing runs off the side of a 390 px phone');
  await list.scrollIntoViewIfNeeded();
  await cpg.screenshot({ path: SHOTS + '32-crew-load-list.png', fullPage: true });
  for (const theme of ['night', 'sun']) {
    await cpg.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await cpg.screenshot({ path: SHOTS + `32-crew-load-list-${theme}.png`, fullPage: true });
  }
  await cpg.evaluate(() => document.documentElement.removeAttribute('data-theme'));
  await list.getByRole('tab', { name: 'Tomorrow' }).click();
  await list.getByText(/no job starts tomorrow/).waitFor();
  check(true, 'Tomorrow has its own list (nothing starts tomorrow here)');
  await list.getByRole('tab', { name: 'Today' }).click();
}

step('load list: a tick stays after a reload and with no signal');
{
  const list = cpg.getByTestId('load-list');
  const first = list.getByRole('checkbox', { name: new RegExp(escapeRe(loadExpected[0].name)) });
  await first.click();
  await cpg.waitForFunction(() => document.querySelector('[data-testid=load-progress]')?.textContent?.startsWith('1 of'));
  check((await first.getAttribute('aria-checked')) === 'true', `ticked "${loadExpected[0].name}" off`);
  await cpg.reload();
  await cpg.getByTestId('load-list').getByText('Dana Loader').waitFor({ timeout: 20000 });
  // The list draws from the phone's copy first and its ticks a moment later: wait for the tick.
  const ticked = (list, name) => list.getByRole('checkbox', { name, exact: typeof name === 'string', checked: true }).waitFor({ timeout: 10000 }).then(() => true, () => false);
  check(await ticked(cpg.getByTestId('load-list'), new RegExp(escapeRe(loadExpected[0].name))), 'the tick is still there after a reload');
  await cctx.setOffline(true);
  offlineStep = true;
  await cpg.reload();
  const offlineList = cpg.getByTestId('load-list');
  await offlineList.getByText('Dana Loader').waitFor({ timeout: 20000 });
  check(await ticked(offlineList, new RegExp(escapeRe(loadExpected[0].name))), 'with no signal the list opens with the tick');
  await offlineList.getByRole('checkbox', { name: 'Ladders', exact: true }).click();
  await cpg.waitForFunction(() => document.querySelector('[data-testid=load-progress]')?.textContent?.startsWith('2 of'));
  await cpg.reload();
  await cpg.getByTestId('load-list').getByText('Dana Loader').waitFor({ timeout: 20000 });
  check(await ticked(cpg.getByTestId('load-list'), 'Ladders'), 'a tick made with no signal stays too');
  check((await cpg.getByTestId('load-progress').innerText()).startsWith('2 of'), 'two lines loaded');
  await cpg.screenshot({ path: SHOTS + '33-crew-load-list-offline.png', fullPage: true });
  await cctx.setOffline(false);
  offlineStep = false;
  await cpg.evaluate(() => window.dispatchEvent(new Event('online')));
}

// Review LOAD-TICK-1: a tick holds the amount it was ticked at. The phone's stored tick is set to
// fewer than the day needs now, as when the crew ticks the evening before and the office then moves
// a second job onto the day: the row must not count as loaded, and must say what changed.
step('load list: a material ticked at another amount than the day needs now shows unticked, with what changed');
{
  const first = loadExpected[0];
  const was = first.qty > 1 ? Math.floor(first.qty / 3) || 1 : 2;
  const meta = (write) =>
    cpg.evaluate(
      async ({ key, write }) => {
        const db = await new Promise((res, rej) => {
          const r = indexedDB.open('koala-crew');
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
        try {
          const tx = db.transaction('meta', 'readwrite');
          const store = tx.objectStore('meta');
          const row = await new Promise((res, rej) => {
            const r = store.get(key);
            r.onsuccess = () => res(r.result);
            r.onerror = () => rej(r.error);
          });
          const amounts = Object.entries(row?.value ?? {}).filter(([, v]) => v !== null && typeof v === 'object');
          if (write !== null && amounts.length === 1) store.put({ ...row, value: { ...row.value, [amounts[0][0]]: { ...amounts[0][1], qty: write } } });
          await new Promise((res, rej) => {
            tx.oncomplete = res;
            tx.onerror = () => rej(tx.error);
          });
          return amounts.map(([k, v]) => ({ k, v }));
        } finally {
          db.close();
        }
      },
      { key: `load:${CREW.id}:${today}`, write },
    );
  const kept = await meta(null);
  check(kept.length === 1 && kept[0].v.qty === first.qty && kept[0].v.plusUnknown === false, `the phone keeps the tick of "${first.name}" with the amount it was ticked at (${qtyWords(first.qty, first.unit)})`);
  await meta(was);
  await cpg.reload();
  const list = cpg.getByTestId('load-list');
  await list.getByText('Dana Loader').waitFor({ timeout: 20000 });
  const row = list.getByRole('checkbox', { name: new RegExp(escapeRe(first.name)) });
  const changed = `Changed after it was ticked: was ${qtyWords(was, first.unit)}, now ${qtyWords(first.qty, first.unit)}.`;
  await row.getByText(changed).waitFor({ timeout: 20000 });
  check((await row.getAttribute('aria-checked')) === 'false', `ticked at ${qtyWords(was, first.unit)}, "${first.name}" is not loaded now that the day needs ${qtyWords(first.qty, first.unit)}: "${changed}"`);
  check((await cpg.getByTestId('load-progress').innerText()).startsWith('1 of'), 'and it is not counted as loaded (Ladders still is)');
  await list.scrollIntoViewIfNeeded();
  await cpg.screenshot({ path: SHOTS + '33-crew-load-list-changed.png', fullPage: true });
  await row.click();
  await cpg.waitForFunction(() => document.querySelector('[data-testid=load-progress]')?.textContent?.startsWith('2 of'));
  check((await row.getAttribute('aria-checked')) === 'true' && (await list.getByTestId('load-changed').count()) === 0, 'ticked again once the truck is checked: loaded, and the change note is gone');
  const again = await meta(null);
  check(again.length === 1 && again[0].v.qty === first.qty, `the tick now holds ${qtyWords(first.qty, first.unit)}`);
}

step('load list: the office adds a note for the crew; the crew sees it after a sync');
{
  await op.goto(BASE + '/jobs/' + loadJobId);
  const notesCard = op.getByRole('region', { name: 'Notes for the crew' });
  await notesCard.getByLabel(/From the office/).fill(LOAD_OFFICE_NOTES);
  await notesCard.getByRole('button', { name: 'Save notes for the crew' }).click();
  await notesCard.getByText('Notes saved. The crew sees them on the job after their next sync.').waitFor({ timeout: 15000 });
  check(psql(`select crew_notes from jobs where id = '${loadJobId}'`) === LOAD_OFFICE_NOTES, 'the office saves notes for the crew on the job');
  check(psql(`select count(*) from audit_log where action = 'job.crew_notes' and row_id = '${loadJobId}' and actor_id = '${OWNER.id}'`) === '1', 'and the change is audited with who made it');
  await cpg.goto(BASE + '/crew');
  await cpg.getByRole('heading', { name: 'Jobs' }).waitFor();
  await cpg.getByRole('button', { name: 'Sync now' }).click();
  const list = cpg.getByTestId('load-list');
  await list.getByText('Bring the 28 ft ladder for the garage attic.').waitFor({ timeout: 20000 });
  check((await list.getByRole('note', { name: 'From the office' }).innerText()).includes('Park on the street.'), "after a sync the crew sees the office's note under the job, with the estimator's");
  await list.getByRole('button', { name: /Dana Loader/ }).click();
  const notes = cpg.getByRole('region', { name: 'Notes for the crew' });
  await notes.waitFor();
  const notesText = await notes.innerText();
  check(notesText.includes('Gate code 4411') && notesText.includes('Park on the street.'), "the crew's job page has both notes at the top");
  const bring = await cpg.getByRole('region', { name: 'Load the truck' }).innerText();
  check(loadExpected.every((e) => bring.includes(e.name) && bring.includes(qtyWords(e.qty, e.unit))), "and \"Load the truck\" with this job's materials");
  // The customer's prices on Koala's own quote (the owner's decision, Dec 2026): the Price card, item by
  // item, and the price signed; never a cost or margin, and no $ anywhere else (the notes keep theirs out).
  const priceCard = cpg.locator('section[aria-labelledby="signed-price-title"]');
  await priceCard.waitFor({ timeout: 20000 });
  const priceText = await priceCard.innerText();
  const signedFor = psql(`select to_char(q.signed_price, 'FM999,999') from jobs j join quotes q on q.id = j.quote_id where j.id = '${loadJobId}'`);
  check(/Signed for\s*\$[\d,]+/.test(priceText) && priceText.includes(`$${signedFor}`) && !/cost|margin|loaded/i.test(priceText),
    `the crew sees the price the customer signed for ($${signedFor}), item by item, never a cost or margin: ${priceText.replace(/\s+/g, ' ')}`);
  check(!/\$/.test((await cpg.locator('body').innerText()).replace(priceText, '')), 'no $ anywhere else on the crew job page');
  await cpg.screenshot({ path: SHOTS + '34-crew-job-notes.png', fullPage: true });
  await cpg.goto(BASE + '/crew');
  await cpg.getByRole('heading', { name: 'Jobs' }).waitFor();
}

step('load list: the owner edits the always-bring list on Pricing; the crew gets it on the next sync');
{
  await op.goto(BASE + '/admin/pricing#load-list');
  const box = op.getByLabel(/Always bring, one item per line/);
  const before = await box.inputValue();
  check(before.split('\n').includes('Ladders'), 'Pricing shows the always-bring list, one item per line');
  await box.fill(`${before}\nExtension cords`);
  const form = box.locator('xpath=ancestor::form[1]');
  await form.getByRole('button', { name: 'Save the always-bring list' }).click();
  await form.getByText('Saved.').waitFor({ timeout: 15000 });
  check(psql("select value->'always_bring'->>5 from app_settings where key = 'load_list'") === 'Extension cords', 'the owner adds "Extension cords"');
  check(psql(`select count(*) from audit_log where table_name = 'app_settings' and row_id = 'load_list' and actor_id = '${OWNER.id}'`) !== '0', 'and the change is audited with who made it');
  await cpg.getByRole('button', { name: 'Sync now' }).click();
  await cpg.getByTestId('load-list').getByRole('checkbox', { name: 'Extension cords', exact: true }).waitFor({ timeout: 20000 });
  check(true, 'the crew gets it on their next sync');
  check(!/\$/.test(await cpg.locator('body').innerText()), 'still no $ on the crew home');
}

step('load list: an always-bring item written with slashes wraps on the Load list and on the tech sheet at 360 px, never cut off');
{
  // One long word with no space ("Respirators/goggles/gloves/Tyvek/booties") is wider than a 360 px
  // phone's row: it wraps inside its row, on the Load list and on the job's Load the truck card.
  const SLASHED = 'Respirators/goggles/gloves/Tyvek/booties';
  await op.goto(BASE + '/admin/pricing#load-list');
  const box = op.getByLabel(/Always bring, one item per line/);
  const before = await box.inputValue();
  const form = box.locator('xpath=ancestor::form[1]');
  const saveList = async (text) => {
    await box.fill(text);
    await form.getByRole('button', { name: 'Save the always-bring list' }).click();
    await form.getByText('Saved.').waitFor({ timeout: 15000 });
  };
  await saveList(`${before}\n${SLASHED}`);
  await cpg.getByRole('button', { name: 'Sync now' }).click();
  await cpg.getByTestId('load-list').getByRole('checkbox', { name: SLASHED, exact: true }).waitFor({ timeout: 20000 });
  /** Each always-bring row holding the slashed item: its words all inside the row and the list, none cut off. */
  const slashedRows = (scope) => cpg.evaluate(({ scope, word }) =>
    [...document.querySelectorAll(`${scope} [data-equipment]`)]
      .filter((e) => e.textContent.includes(word))
      .map((e) => {
        const list = e.closest('ul');
        const r = e.getBoundingClientRect();
        const l = list.getBoundingClientRect();
        return { inside: e.scrollWidth <= e.clientWidth + 1 && list.scrollWidth <= list.clientWidth + 1 && r.right <= l.right + 0.5, lines: Math.round(r.height / parseFloat(getComputedStyle(e).lineHeight)) };
      }), { scope, word: SLASHED });
  await cpg.setViewportSize({ width: 360, height: 800 });
  try {
    await cpg.goto(BASE + '/crew');
    await cpg.getByTestId('load-list').getByRole('checkbox', { name: SLASHED, exact: true }).waitFor({ timeout: 20000 });
    const onList = await slashedRows('[data-testid=load-list]');
    check(onList.length === 1 && onList.every((r) => r.inside && r.lines >= 2), `360 px, the Load list: "${SLASHED}" wraps inside its row (${JSON.stringify(onList)})`);
    await cpg.goto(BASE + `/crew?j=${loadJobId}`);
    await cpg.getByTestId('load-truck').getByRole('checkbox', { name: SLASHED, exact: true }).waitFor({ timeout: 20000 });
    const onSheet = await slashedRows('[data-testid=load-truck]');
    check(onSheet.length === 1 && onSheet.every((r) => r.inside && r.lines >= 2), `360 px, the tech sheet's Load the truck: "${SLASHED}" wraps inside its row (${JSON.stringify(onSheet)})`);
    check(await cpg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'and nothing runs off the side of a 360 px phone');
    const small = await cpg.getByTestId('load-truck').evaluate((el) =>
      [...el.querySelectorAll('[role=checkbox]')].map((b) => b.getBoundingClientRect()).filter((r) => r.width > 0 && (r.width < 48 || r.height < 48)).length);
    check(small === 0, 'every box on Load the truck still at least 48 px');
    await cpg.getByTestId('load-truck').screenshot({ path: SHOTS + '34b-crew-truck-360-slashed-always-bring.png' });
  } finally {
    await cpg.setViewportSize({ width: 390, height: 844 });
    await saveList(before);
  }
  await cpg.goto(BASE + '/crew');
  await cpg.getByRole('heading', { name: 'Jobs' }).waitFor();
  await cpg.getByRole('button', { name: 'Sync now' }).click();
  await cpg.getByTestId('load-list').getByRole('checkbox', { name: SLASHED, exact: true }).waitFor({ state: 'detached', timeout: 20000 });
  check(true, 'the list back as it was');
}

// ---------------------------------------------------------------- Booked appointments (CSV import)
// The owner imports the booking system's appointment download (the synthetic fixture, its days
// moved to today and the next six days, its crew person renamed to this run's crew member) through
// /appointments/import: the preview's counts, one person matched by hand, Save. The office imports
// the same file again: nothing changes. The office then imports a shorter file covering fewer days:
// the one appointment missing on those days is marked removed, the days the file does not cover are
// left alone. The estimator sees their estimate visits on the field app (online, then with no
// signal), starts an estimate from one with no signal (customer and address filled in) and, once it
// syncs, the visit is linked to it. Crew A sees its installs with the parts and notes and no price,
// with no signal too; a crew B member sees none. Console errors on these screens fail the run here
// (the list at the end only prints them).
const SOURCE_LABEL = 'ServiceMinder'; // lib/appointments/serviceminder.ts SOURCE_LABEL
const apptErrors = [];
const watchErrors = (p, who) => {
  p.on('console', (m) => m.type() === 'error' && !expected(m) && apptErrors.push(`${who} ${m.text()} (${m.location().url})`));
  p.on('pageerror', (e) => apptErrors.push(`${who} PAGEERROR ${e.message}`));
};
const noConsoleErrors = (where) => {
  const errs = apptErrors.splice(0);
  check(errs.length === 0, `no console errors on ${where}${errs.length ? `: ${errs.join(' | ')}` : ''}`);
};
const plusDays = (ymd, n) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const mdy = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${m}/${d}/${y}`;
};
// The fixture's December rows, on today and the next days (the field and crew apps show today and
// the next 7 days); its two time-zone rows (March and November) are for the unit tests only.
const BOOKING_DAY = { 90001: 0, 90002: 0, 90003: 1, 90004: 2, 90005: 3, 90006: 6 };
const ALL_BOOKINGS = Object.keys(BOOKING_DAY);
const fixtureCsv = readFileSync(new URL('../../lib/appointments/__fixtures__/serviceminder-sample.csv', import.meta.url), 'utf8');
const [csvHeader, ...csvRecords] = fixtureCsv.split(/\r?\n(?=\d{5},C\d{3},)/);
const bookingCsv = (ids) =>
  Buffer.from(
    [
      csvHeader,
      ...csvRecords
        .filter((r) => ids.includes(r.slice(0, 5)))
        .map((r) =>
          r
            .trimEnd()
            .replace(/\d{1,2}\/\d{1,2}\/\d{4}(?= \d{1,2}:\d{2}:\d{2} [AP]M)/, mdy(plusDays(today, BOOKING_DAY[r.slice(0, 5)])))
            .replaceAll('Kendall Crewman', 'Carl Crew'),
        ),
    ].join('\r\n') + '\r\n',
  );
const apptId = (externalId) => psql(`select id from appointments where source = 'serviceminder' and external_id = '${externalId}'`);
const fileInput = (p) => p.locator('input[type=file][accept=".csv,text/csv"]');
// A row of the /appointments table: its customer sits in a <details> (opens to the detail), which a
// row's accessible name leaves out, so rows are found by their text.
const tableRow = (p, customer) => p.locator('tr', { hasText: customer });
const saveLine = (p, added, updated, unchanged, removed) => p.getByText(`Saving adds ${added}, updates ${updated}, leaves ${unchanged} as they are and marks ${removed} removed.`);
const mappingAudits = () => psql("select count(*) from audit_log where table_name in ('appointment_people', 'appointment_service_kinds', 'appointment_hidden_parts')");
const listIds = (scope) => scope.locator('li[data-appointment]').evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute('data-appointment')))].sort());
// Labels and tags are drawn in capitals (innerText follows the CSS), so card text is compared without case.
const has = (text, parts) => parts.every((t) => text.toLowerCase().includes(t.toLowerCase()));
const sameIds = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const smallTargets = (scope) =>
  scope.evaluate((el) =>
    [...el.querySelectorAll('button, a[href]')]
      .map((b) => ({ b, r: b.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && (r.width < 44 || r.height < 44))
      .map(({ b, r }) => `${b.textContent.trim().slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`),
  );
const apx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await apx.addCookies([sessionCookie(OWNER)]);
const ap = await apx.newPage();
ap.on('console', (m) => m.type() === 'error' && !expected(m) && logs.push(`APPOINTMENTS ${m.text()} (${m.location().url})`));
ap.on('pageerror', (e) => logs.push('APPOINTMENTS PAGEERROR ' + e.message));
watchErrors(ap, 'OWNER');
watchErrors(page, 'FIELD');
watchErrors(cpg, 'CREW');
let visitId; // 90001: Pat Example's estimate visit today, assigned to the estimator by the owner's choice
let draftId; // the estimate the estimator starts from it

step('appointments: the owner imports the booking download: the preview counts, one person matched by hand, Save');
{
  // Installs are scheduled in ServiceMinder from here on, as the booked jobs migration sets it on a
  // database that already has a ServiceMinder download (production). Until now Koala worked as
  // before: the jobs above were made by signing.
  psql(`insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value`);
  await ap.goto(BASE + '/appointments');
  await ap.getByRole('heading', { name: 'Schedule', level: 1 }).waitFor();
  check((await ap.getByText('No appointments in the next 30 days').count()) === 1 && (await ap.getByText('No import yet.').count()) === 1, 'before any import, /appointments says there is none, and no import yet');
  check((await ap.getByText('All times are Eastern.').count()) === 1, 'and that the times are Eastern');
  await ap.getByRole('link', { name: `Import from ${SOURCE_LABEL}` }).first().click();
  await ap.waitForURL(BASE + '/appointments/import');
  await fileInput(ap).setInputFiles({ name: 'appointments-e2e.csv', mimeType: 'text/csv', buffer: bookingCsv(ALL_BOOKINGS) });
  await ap.getByRole('heading', { name: '2. Check the preview' }).waitFor({ timeout: 20000 });
  await saveLine(ap, 6, 0, 0, 0).waitFor({ timeout: 20000 });
  check((await ap.locator('main').innerText()).includes('appointments-e2e.csv: 6 appointments read.'), 'the preview reads the 6 appointments of the file, with no problem');
  const kpis = (await ap.getByRole('region', { name: 'What saving would do' }).locator('dd.gauge').allInnerTexts()).map((t) => t.trim());
  check(JSON.stringify(kpis) === JSON.stringify(['6', '0', '0', '0']), `and counts 6 added, 0 updated, 0 unchanged, 0 removed (${kpis.join(' / ')})`);
  check((await ap.getByLabel('First day').inputValue()) === today && (await ap.getByLabel('Last day').inputValue()) === plusDays(today, 6), 'the days it covers are suggested from its first and last appointment');
  check(
    (await ap.getByRole('combobox', { name: 'Kind of Evaluation' }).inputValue()) === 'estimate' && (await ap.getByRole('combobox', { name: 'Kind of Residential Retrofit' }).inputValue()) === 'install',
    'the services are guessed: Evaluation an estimate visit, Residential Retrofit an install',
  );
  const carl = psql(`select id from profiles where full_name = 'Carl Crew'`);
  check((await ap.getByRole('combobox', { name: 'Team member for Carl Crew' }).inputValue()) === carl, 'Carl Crew is matched to the team member of that name');
  check((await ap.getByRole('combobox', { name: 'Team member for Riley Tester' }).inputValue()) === '', 'Riley Tester matches nobody on the team');
  const shown = async (name) => ap.getByRole('checkbox', { name: new RegExp(`^${escapeRe(name)}`) }).isChecked();
  check((await shown('Closed Cell 2" LP')) && (await shown('Air Sealing')) && !(await shown('Sales')) && !(await shown('Fall Rebate')) && !(await shown('Tax Credit Paperwork')), 'parts about money (Sales, a rebate, tax paperwork) start hidden from the crews, the materials shown');
  await ap.screenshot({ path: SHOTS + '40-appointments-import-preview.png', fullPage: true });
  // The one choice made by hand: Riley Tester is the estimator.
  await ap.getByRole('combobox', { name: 'Team member for Riley Tester' }).selectOption({ label: 'Eddie Estimator · Estimator' });
  await ap.getByRole('row', { name: /Pat Example/ }).getByText('Eddie Estimator', { exact: true }).waitFor({ timeout: 20000 });
  await saveLine(ap, 6, 0, 0, 0).waitFor({ timeout: 20000 });
  check(true, "with Riley Tester chosen as Eddie Estimator, the preview gives Pat Example's visit to Eddie; still 6 to add");
  await ap.getByRole('button', { name: 'Save import' }).click();
  await ap.getByText('Imported 6 appointments: 6 added · 0 updated · 0 unchanged · 0 removed.').waitFor({ timeout: 30000 });
  check((await ap.getByText('Saved', { exact: true }).count()) === 1, 'Save import: "Saved. Imported 6 appointments: 6 added · 0 updated · 0 unchanged · 0 removed."');
  visitId = apptId('90001');
  check(
    psql("select count(*) || ':' || count(*) filter (where status = 'scheduled') || ':' || count(*) filter (where kind = 'estimate') || ':' || count(*) filter (where kind = 'install') from appointments") === '6:6:3:3',
    'the database has the 6 appointments, scheduled: 3 estimate visits and 3 installs',
  );
  check(psql(`select assigned_profile_id from appointments where id = '${visitId}'`) === EST.id, "Pat Example's visit is the estimator's");
  check(
    psql("select count(*) from appointments a join crews c on c.id = a.crew_id where a.kind = 'install' and c.name = 'Crew A'") === '3',
    "the 3 installs are Crew A's (the crew of Carl Crew, named on each)",
  );
  check(psql("select array_to_string(crew_parts, '|') from appointments where external_id = '90003'") === 'Closed Cell 2" LP ×3|Air Sealing', 'the crew sees "Closed Cell 2" LP ×3" and "Air Sealing" on Alex Sample\'s install, not the sales or rebate lines');
  check(
    psql(`select count(*) || ':' || min(added) || ':' || min(imported_by::text) || ':' || min(window_start::text) || ':' || min(window_end::text) from appointment_imports`) === `1:6:${OWNER.id}:${today}:${plusDays(today, 6)}`,
    'the import is recorded: 6 added, by the owner, over the days of the file',
  );
  check(psql(`select profile_id from appointment_people where name = 'Riley Tester'`) === EST.id, 'the choice is kept for the next file');
  check(psql(`select count(*) from audit_log where table_name = 'appointment_people' and actor_id = '${OWNER.id}'`) !== '0', 'and audited with who made it');
  await ap.getByRole('link', { name: 'See the appointments' }).click();
  await ap.waitForURL(BASE + '/appointments');
  await tableRow(ap, 'Pat Example').waitFor();
  const head = await ap.locator('main').innerText();
  check(/Last import: .+ by Olivia Owner \(appointments-e2e\.csv\): 6 added · 0 updated · 0 unchanged · 0 removed\./.test(head), 'the list says when the last import was, by whom, from which file, and what it did');
  check(['Pat Example', 'Sam Placeholder', 'Alex Sample', 'Jordan Placeholder', 'Casey Example', 'Drew Sample'].every((n) => head.includes(n)), 'and lists the 6 appointments by day');
  const patRow = tableRow(ap, 'Pat Example');
  check(has(await patRow.innerText(), ['Eddie Estimator', 'Estimate visit']), "Pat Example's row: an estimate visit, Eddie Estimator goes");
  check(has(await tableRow(ap, 'Alex Sample').innerText(), ['Crew A']), "Alex Sample's row: an install, Crew A goes");
  await patRow.locator('summary').first().click();
  check((await patRow.locator('a[href^="tel:"]').count()) === 1, 'a row opens to the phone, address and notes');
  await ap.screenshot({ path: SHOTS + '41-appointments-list.png', fullPage: true });
  noConsoleErrors('/appointments and /appointments/import');
}

const OFFICE = { id: psql("select id from profiles where full_name = 'Oren Office'"), email: psql("select u.email from auth.users u join profiles p on p.id = u.id where p.full_name = 'Oren Office'") };
const ofx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await ofx.addCookies([sessionCookie(OFFICE)]);
const of = await ofx.newPage();
of.on('console', (m) => m.type() === 'error' && !expected(m) && logs.push(`OFFICE APPOINTMENTS ${m.text()} (${m.location().url})`));
of.on('pageerror', (e) => logs.push('OFFICE APPOINTMENTS PAGEERROR ' + e.message));
watchErrors(of, 'OFFICE');

step('appointments: the office imports the same file again: nothing changes');
{
  const before = psql("select count(*) || ':' || max(updated_at)::text || ':' || string_agg(content_hash, ',' order by external_id) from appointments");
  const auditsBefore = mappingAudits();
  await of.goto(BASE + '/appointments/import');
  await fileInput(of).setInputFiles({ name: 'appointments-e2e.csv', mimeType: 'text/csv', buffer: bookingCsv(ALL_BOOKINGS) });
  await saveLine(of, 0, 0, 6, 0).waitFor({ timeout: 20000 });
  check(true, 'the preview of the same file: 0 added, 0 updated, 6 unchanged, 0 removed');
  check((await of.getByRole('combobox', { name: 'Team member for Riley Tester' }).inputValue()) === EST.id, "the owner's choice for Riley Tester is used again");
  await of.getByRole('button', { name: 'Save import' }).click();
  await of.getByText('Imported 6 appointments: 0 added · 0 updated · 6 unchanged · 0 removed.').waitFor({ timeout: 30000 });
  check(true, 'Save: "Imported 6 appointments: 0 added · 0 updated · 6 unchanged · 0 removed."');
  check(psql("select count(*) || ':' || max(updated_at)::text || ':' || string_agg(content_hash, ',' order by external_id) from appointments") === before, 'the appointments are as they were: same rows, same content, not even their updated time changed');
  check(psql(`select count(*) || ':' || count(*) filter (where imported_by = '${OFFICE.id}' and unchanged = 6 and added = 0 and updated = 0 and removed = 0) from appointment_imports`) === '2:1', 'the second import is recorded, by the office: 6 unchanged');
  check(mappingAudits() === auditsBefore, 'and saves no choice again (nothing new in the audit log)');
  await of.goto(BASE + '/appointments');
  check(/Last import: .+ by Oren Office \(appointments-e2e\.csv\): 0 added · 0 updated · 6 unchanged · 0 removed\./.test(await of.locator('main').innerText()), 'the list names the office as the last import');
  noConsoleErrors('the office import');
}

step('appointments: the estimator sees their own estimate visits on the field app');
{
  const later = apptId('90005');
  await page.goto(BASE + '/field');
  await page.getByRole('heading', { name: 'Estimates' }).waitFor();
  const section = page.locator('section[aria-labelledby="booked-visits"]');
  const card = page.locator(`li[data-appointment="${visitId}"]`);
  await card.waitFor({ timeout: 20000 });
  await page.locator(`li[data-appointment="${later}"]`).waitFor({ timeout: 20000 });
  check(sameIds(await listIds(section), [visitId, later]), "the home shows the estimator's two estimate visits (Pat Example today, Casey Example later this week): no install, nobody else's visit");
  check((await page.getByRole('list', { name: 'Booked visits this week' }).locator(`li[data-appointment="${visitId}"]`).count()) === 1, 'Pat Example is under This week');
  const cardText = await card.innerText();
  const cardOk = has(cardText, ['Pat Example', '12 Sample Street', 'Testville', 'Evaluation', 'Booking notes', 'Ask for "Pat Jr." at the door, ring twice', 'Neighbor']);
  check(cardOk, `the card: the customer, street and town, the service, the booking notes and answer${cardOk ? '' : ` (${cardText.replace(/\s+/g, ' ')})`}`);
  check(((await card.getByRole('link', { name: 'Call Pat' }).getAttribute('href')) ?? '').startsWith('tel:') && (await card.getByRole('link', { name: 'Directions' }).count()) === 1, 'with Call Pat and Directions');
  check((await card.getByRole('button', { name: 'Start estimate' }).count()) === 1, 'and Start estimate');
  check((await page.getByText(/^Booked visits as of /).count()) === 0, 'online and just synced, no "as of" line');
  const small = await smallTargets(section);
  check(small.length === 0, `every button and link on the booked visits is at least 44 px${small.length ? `: ${small.join(', ')}` : ''}`);
  check((await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0, 'and nothing runs off the side of a 390 px phone');
  await section.scrollIntoViewIfNeeded();
  await page.screenshot({ path: SHOTS + '42-field-booked-visits.png', fullPage: true });
  noConsoleErrors('the field app with booked visits');
}

step('appointments: with no signal the visits are still there; Start estimate fills in the customer and the address');
{
  await ctx.setOffline(true);
  offlineStep = true;
  await page.reload();
  await page.getByRole('heading', { name: 'Estimates' }).waitFor({ timeout: 15000 });
  const card = page.locator(`li[data-appointment="${visitId}"]`);
  await card.waitFor({ timeout: 20000 });
  await page.getByText(/^Booked visits as of /).waitFor({ timeout: 15000 });
  check(true, 'offline, the booked visits open from the phone, with "Booked visits as of …"');
  await page.screenshot({ path: SHOTS + '43-field-booked-visits-offline.png', fullPage: true });
  await card.getByRole('button', { name: 'Start estimate' }).click();
  await page.getByLabel('First name').waitFor();
  await page.waitForURL(/\/field\?e=[0-9a-f-]{36}$/);
  draftId = new URL(page.url()).searchParams.get('e');
  const val = (label) => page.getByLabel(label).inputValue();
  const got = { first: await val('First name'), last: await val('Last name'), email: await val('Email'), street: await val('Street address'), city: await val('City'), state: await val('State'), zip: await val('ZIP') };
  check(
    JSON.stringify(got) === JSON.stringify({ first: 'Pat', last: 'Example', email: 'pat.example@example.com', street: '12 Sample Street', city: 'Testville', state: 'PA', zip: '19001' }),
    `Start estimate fills in the first and last name, email, street, town, state and ZIP from the booking: ${Object.values(got).join(', ')}`,
  );
  check((await page.getByLabel('Mobile phone').inputValue()).includes('010-0101'), 'and the phone');
  check((await page.getByLabel('Notes for the quote').inputValue()) === '' && (await page.getByLabel('Notes for the crew').inputValue()) === '', "the booking's notes go into neither the quote's notes nor the crew's");
  await page.screenshot({ path: SHOTS + '44-field-start-from-visit.png', fullPage: true });
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: '+ Attic' }).click();
  await page.getByLabel('Square feet').fill('1000');
  await page.waitForTimeout(800); // the editor saves 400 ms after typing
  await page.getByRole('button', { name: 'Back to estimates' }).click();
  await card.waitFor();
  check((await card.getByRole('button', { name: 'Open estimate' }).count()) === 1, 'back on the list, the visit offers Open estimate');
  await ctx.setOffline(false);
  offlineStep = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await waitForDb(`select count(*) from estimates where id = '${draftId}'`, '1', 'back online, the estimate syncs', 45000);
  await waitForDb(`select estimate_id from appointments where id = '${visitId}'`, draftId, 'and the visit is linked to it', 30000);
  check(
    psql(`select c.first_name || ' ' || c.last_name || '|' || coalesce(c.email::text, '') || '|' || p.street || '|' || p.city || '|' || p.state || '|' || p.zip from estimates e join customers c on c.id = e.customer_id join properties p on p.id = e.property_id where e.id = '${draftId}'`) ===
      'Pat Example|pat.example@example.com|12 Sample Street|Testville|PA|19001',
    "the synced estimate has the booking's customer and address",
  );
  check(psql(`select count(*) from audit_log where action = 'appointments.link_estimate' and row_id = '${visitId}' and actor_id = '${EST.id}'`) === '1', 'the link is audited with who made it');
  await card.getByRole('button', { name: 'Open estimate' }).click();
  await page.waitForURL(BASE + `/field?e=${draftId}`);
  check((await page.getByLabel('First name').inputValue()) === 'Pat', 'Open estimate opens the same estimate');
  check(psql("select count(*) from estimates e join customers c on c.id = e.customer_id where c.first_name = 'Pat' and c.last_name = 'Example'") === '1', 'never a second one');
  await page.getByRole('button', { name: 'Back to estimates' }).click();
  await card.waitFor();
  noConsoleErrors('the field app: start an estimate from a visit, offline then online');
}

step('appointments: the office imports a shorter file over fewer days: the one missing appointment is marked removed');
{
  await of.goto(BASE + '/appointments/import');
  // Sam Placeholder (today) and Drew Sample (in six days) are not in this file, which covers today to the 3rd day.
  await fileInput(of).setInputFiles({ name: 'appointments-e2e-short.csv', mimeType: 'text/csv', buffer: bookingCsv(['90001', '90003', '90004', '90005']) });
  await saveLine(of, 0, 0, 4, 1).waitFor({ timeout: 20000 });
  check((await of.getByLabel('First day').inputValue()) === today && (await of.getByLabel('Last day').inputValue()) === plusDays(today, 3), 'the days suggested are the shorter file\'s: today to the 3rd day');
  const removed = of.getByRole('list', { name: 'Marked removed' });
  check(has(await removed.innerText(), ['Sam Placeholder']) && !/Drew Sample/i.test(await removed.innerText()), 'Sam Placeholder (today, not in the file) would be marked removed; Drew Sample, on a day the file does not cover, would not');
  await of.getByLabel('Last day').fill(plusDays(today, 6));
  await saveLine(of, 0, 0, 4, 2).waitFor({ timeout: 20000 });
  check(has(await removed.innerText(), ['Drew Sample']), 'over the wider days the preview would mark Drew Sample removed too');
  await of.getByLabel('Last day').fill(plusDays(today, 3));
  await saveLine(of, 0, 0, 4, 1).waitFor({ timeout: 20000 });
  check(true, 'back to the narrower days: 1 removed');
  await of.screenshot({ path: SHOTS + '45-appointments-import-removed.png', fullPage: true });
  await of.getByRole('button', { name: 'Save import' }).click();
  await of.getByText('Imported 4 appointments: 0 added · 0 updated · 4 unchanged · 1 removed.').waitFor({ timeout: 30000 });
  check(true, 'Save: "Imported 4 appointments: 0 added · 0 updated · 4 unchanged · 1 removed."');
  check(psql("select string_agg(external_id || ':' || status, ',' order by external_id) from appointments") === '90001:scheduled,90002:removed,90003:scheduled,90004:scheduled,90005:scheduled,90006:scheduled', 'only Sam Placeholder is removed; Drew Sample, outside the days, stays booked');
  check(psql(`select estimate_id from appointments where id = '${visitId}'`) === draftId, 'the import leaves the link to the estimate alone');
  await of.goto(BASE + '/appointments');
  const sam = tableRow(of, 'Sam Placeholder');
  check(has(await sam.innerText(), [`Removed from ${SOURCE_LABEL}`]), `the list keeps Sam Placeholder, marked "Removed from ${SOURCE_LABEL}"`);
  const pat = tableRow(of, 'Pat Example');
  await pat.locator('summary').first().click();
  check((await pat.getByRole('link', { name: 'Open the estimate started from this visit' }).getAttribute('href')) === `/field?e=${draftId}`, "Pat Example's row links to the estimate started from the visit");
  await of.screenshot({ path: SHOTS + '46-appointments-list-removed.png', fullPage: true });
  noConsoleErrors('the office import of a shorter file');
}

// Booked installs are jobs (20261205000001_booked_jobs.sql): each install the import saved is a job
// on Jobs and one card on the crew app (never a job card and a booked-install card for one house).
const plainCard = (p, name) =>
  p.evaluate((n) => [...document.querySelectorAll('button')].filter((b) => !b.closest('[data-testid="load-list"]') && b.textContent.includes(n)).length, name);
const bookedRows = () =>
  psql(
    `select string_agg(a.external_id || ':' || (j.quote_id is null) || ':' || j.status || ':' || j.scheduled_start || ':' || coalesce(c.name, '-'), ',' order by a.external_id)
       from job_bookings b join appointments a on a.id = b.appointment_id join jobs j on j.id = b.job_id left join crews c on c.id = j.crew_id`,
  );

step("booked jobs: each of crew A's booked installs is one job card, with the booking's parts and notes, never a price");
{
  check(
    bookedRows() === `90003:true:scheduled:${plusDays(today, 1)}:Crew A,90004:true:scheduled:${plusDays(today, 2)}:Crew A,90006:true:scheduled:${plusDays(today, 6)}:Crew A`,
    "the import made a job of each install, with no quote yet: scheduled on the booking's day (tomorrow, in 2 days, in 6 days) for Crew A",
  );
  check(psql(`select count(distinct job_id) from job_bookings`) === '3', 'three houses, three jobs');
  await cpg.goto(BASE + '/crew');
  await cpg.getByRole('heading', { name: 'Jobs' }).waitFor();
  await cpg.getByRole('button', { name: 'Sync now' }).click();
  for (const name of ['Alex Sample', 'Jordan Placeholder', 'Drew Sample']) await cpg.locator('button', { hasText: name }).first().waitFor({ timeout: 20000 });
  await cpg.waitForTimeout(800); // the booked-install copy is stored after the jobs
  const counts = await Promise.all(['Alex Sample', 'Jordan Placeholder', 'Drew Sample'].map((n) => plainCard(cpg, n)));
  check(counts.every((c) => c === 1), `the crew home has one job card for each house (${counts.join(', ')})`);
  check((await cpg.getByTestId('crew-appointments').count()) === 0, 'and no booked-install card besides: the booking shows as its job');
  const apiText = await cpg.evaluate(async () => (await fetch('/api/crew/appointments')).text());
  check(JSON.parse(apiText).appointments.length === 0, 'the booked-installs download has none of them (each is a job)');
  const jobsText = await cpg.evaluate(async () => (await fetch('/api/crew/jobs')).text());
  check(!/\$\s?\d/.test(jobsText) && !/price|revenue|cost|margin/i.test(jobsText), 'the jobs download has no $ amount, no price, cost, revenue or margin');
  const keys = new Set();
  const walk = (v) => (Array.isArray(v) ? v.forEach(walk) : v && typeof v === 'object' ? Object.entries(v).forEach(([k, x]) => (keys.add(k), walk(x))) : null);
  walk(JSON.parse(jobsText));
  check(![...keys].some((k) => /price|cost|revenue|margin|financ|email/i.test(k)), 'and no key about money or an email');
  check((await cpg.locator('body').innerText()).search(/\$/) === -1, 'no $ anywhere on the crew home');
  await cpg.screenshot({ path: SHOTS + '47-crew-booked-jobs.png', fullPage: true });
  await cpg.locator('button', { hasText: 'Alex Sample' }).first().click();
  const booking = cpg.getByTestId('crew-job-booking');
  await booking.waitFor({ timeout: 15000 });
  const text = await booking.innerText();
  check(
    has(await cpg.locator('body').innerText(), ['What the booking says', 'no Koala quote on it yet']) &&
      has(text, ['Residential Retrofit', 'Closed Cell 2" LP', '×3', 'Air Sealing', 'Heads up', 'Dog in yard - use the side gate', 'Booking notes', 'Total 450.00 due at the end, bring the invoice.', 'Attic access', 'Pull-down stairs']),
    "Alex Sample's job: what the booking says (the service, the parts with how many, the flash message, the notes with the $ amounts taken out, the answers)",
  );
  check(!/Sales|Rebate|Mornings only|@example\.com/i.test(text) && !/\$/.test(await cpg.locator('body').innerText()), 'no sales or rebate line, no constraint, no email, no $');
  check((await cpg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0, 'and nothing runs off the side of a 390 px phone');
  await cpg.screenshot({ path: SHOTS + '47a-crew-booked-job.png', fullPage: true });
  await cpg.getByRole('button', { name: 'Back to jobs', exact: true }).click();
  const list = cpg.getByTestId('load-list');
  await list.getByRole('tab', { name: 'Tomorrow' }).click();
  await list.getByText('Alex Sample').first().waitFor({ timeout: 15000 });
  const loadText = await list.innerText();
  check(has(loadText, ['Alex Sample', 'Closed Cell 2" LP', 'Air Sealing']) && !/Sales/i.test(loadText), "the Load list's Tomorrow has Alex Sample's job with its booking's parts");
  await list.getByRole('tab', { name: 'Today' }).click();
  noConsoleErrors('the crew home with booked jobs');
}

step('booked jobs: with no signal the crew still has them');
{
  await cctx.setOffline(true);
  offlineStep = true;
  await cpg.reload();
  await cpg.getByRole('heading', { name: 'Jobs' }).waitFor({ timeout: 15000 });
  await cpg.locator('button', { hasText: 'Alex Sample' }).first().waitFor({ timeout: 20000 });
  check((await plainCard(cpg, 'Alex Sample')) === 1, "offline, Alex Sample's job opens from the phone, one card");
  await cpg.locator('button', { hasText: 'Alex Sample' }).first().click();
  await cpg.getByTestId('crew-job-booking').waitFor({ timeout: 15000 });
  check(has(await cpg.getByTestId('crew-job-booking').innerText(), ['Closed Cell 2" LP']) && !/\$/.test(await cpg.locator('body').innerText()), 'with its parts, and still no $');
  await cpg.screenshot({ path: SHOTS + '48-crew-booked-job-offline.png', fullPage: true });
  await cpg.getByRole('button', { name: 'Back to jobs', exact: true }).click();
  await cctx.setOffline(false);
  offlineStep = false;
  await cpg.evaluate(() => window.dispatchEvent(new Event('online')));
  noConsoleErrors('the crew home with no signal');
}

step('appointments: a member of another crew sees none of them');
{
  const BEA = { id: '44444444-4444-4444-8444-444444444444', email: 'crew-b@koala.test' };
  const made = await fetch(`http://localhost:${process.env.MOCK_PORT}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { authorization: `Bearer ${sign({ role: 'service_role' })}`, 'content-type': 'application/json' },
    body: JSON.stringify({ id: BEA.id, email: BEA.email, password: 'e2e-crew-b-password' }),
  });
  check(made.ok, 'a crew B member is made (Bea Builder)');
  psql(
    `insert into profiles (id, role, full_name, email) values ('${BEA.id}', 'crew', 'Bea Builder', '${BEA.email}'); insert into crews (name, size, blended_hourly_cost) values ('Crew B', 2, 38); insert into crew_members (crew_id, profile_id, is_lead) select id, '${BEA.id}', true from crews where name = 'Crew B'`,
  );
  const bctx = await browser.newContext(phone);
  await bctx.addCookies([sessionCookie(BEA)]);
  const bp = await bctx.newPage();
  bp.on('console', (m) => m.type() === 'error' && !expected(m) && logs.push(`CREW B ${m.text()} (${m.location().url})`));
  bp.on('pageerror', (e) => logs.push('CREW B PAGEERROR ' + e.message));
  watchErrors(bp, 'CREW B');
  await bp.goto(BASE + '/crew');
  await bp.getByRole('heading', { name: 'Jobs' }).waitFor();
  // The phone's own copy of her booked installs, once the first sync stored it.
  const copy = () =>
    bp.evaluate(async (key) => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open('koala-crew');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      try {
        if (!db.objectStoreNames.contains('meta')) return null;
        const row = await new Promise((res, rej) => {
          const r = db.transaction('meta').objectStore('meta').get(key);
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
        return row?.value ?? null;
      } finally {
        db.close();
      }
    }, `appointments:${BEA.id}`);
  let stored = null;
  for (let i = 0; i < 40 && !stored; i++) {
    stored = await copy();
    if (!stored) await bp.waitForTimeout(500);
  }
  check(stored !== null && Array.isArray(stored.items) && stored.items.length === 0, "her phone synced its booked installs: none (Crew A's are not hers)");
  const bApi = JSON.parse(await bp.evaluate(async () => (await fetch('/api/crew/appointments')).text()));
  check(Array.isArray(bApi.appointments) && bApi.appointments.length === 0, 'the download has none');
  await bp.getByText('No jobs for your crew right now').waitFor({ timeout: 15000 });
  const bBody = await bp.locator('body').innerText();
  check((await bp.getByTestId('crew-appointments').count()) === 0 && !/Alex Sample|Jordan Placeholder|Drew Sample/.test(bBody), 'and her crew home shows no booked install');
  await bp.screenshot({ path: SHOTS + '49-crew-b-no-installs.png', fullPage: true });
  noConsoleErrors("crew B's home");
  await bctx.close();
}

// The booked-appointment review fixes, on the real screens: a visit linked to someone else's estimate,
// a long link in the booking notes on a phone, a dropped connection on the import page, and the
// copies of booked appointments on a shared phone.
// The booked-appointment copies (meta 'appointments:<id>') in one of the phone's databases.
const apptCopies = (p, dbName) =>
  p.evaluate(async (name) => {
    if (!(await indexedDB.databases()).some((d) => d.name === name)) return [];
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    try {
      if (!db.objectStoreNames.contains('meta')) return [];
      const keys = await new Promise((res, rej) => {
        const r = db.transaction('meta').objectStore('meta').getAllKeys();
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      return keys.filter((k) => String(k).startsWith('appointments:'));
    } finally {
      db.close();
    }
  }, dbName);

step("appointments: a visit linked to someone else's estimate says so on the estimator's phone: no second estimate, no Open estimate that cannot open");
{
  // Casey Example's visit (the estimator's) linked to an estimate of the owner's, as when a visit
  // moves from one estimator to another after the first started an estimate from it.
  const later = apptId('90005');
  const ELSEWHERE = '7a000000-0000-4000-8000-0000000000e1';
  psql(
    `insert into customers (id, first_name, last_name) values ('7a000000-0000-4000-8000-0000000000c1', 'Robin', 'Elsewhere'); ` +
      `insert into properties (id, customer_id, street, city, zip) values ('7a000000-0000-4000-8000-0000000000d1', '7a000000-0000-4000-8000-0000000000c1', '9 Fake Lane', 'Testville', '19001'); ` +
      `insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash) ` +
      `select '${ELSEWHERE}', '7a000000-0000-4000-8000-0000000000c1', '7a000000-0000-4000-8000-0000000000d1', '${OWNER.id}', 'draft', id, '{}', 'e2e-elsewhere' from coefficient_sets where status = 'active'; ` +
      `update appointments set estimate_id = '${ELSEWHERE}' where id = '${later}'`,
  );
  const api = JSON.parse(await page.evaluate(async () => (await fetch('/api/field/appointments')).text()));
  check(
    api.appointments.find((a) => a.id === later)?.estimateId === null && api.appointments.find((a) => a.id === later)?.estimateElsewhere === true,
    "the estimator's download has the visit with no estimate of his to open, saying someone else made one (never which)",
  );
  check(!JSON.stringify(api).includes(ELSEWHERE), "the owner's estimate id is not in his download");
  check(api.appointments.find((a) => a.id === visitId)?.estimateId === draftId, 'his own visit still has his own estimate');
  await Promise.all([page.waitForResponse((r) => r.url().endsWith('/api/field/appointments') && r.ok()), page.goto(BASE + '/field')]);
  await page.getByRole('heading', { name: 'Estimates' }).waitFor();
  const card = page.locator(`li[data-appointment="${later}"]`);
  await card.waitFor({ timeout: 20000 });
  await page.waitForTimeout(800); // the downloaded copy is stored, then the list redraws
  await card.getByTestId('estimate-elsewhere').waitFor({ timeout: 15000 });
  check(
    (await card.innerText()).includes('Someone else started the estimate for this visit.') &&
      (await card.getByRole('button', { name: 'Start estimate' }).count()) === 0 &&
      (await card.getByRole('button', { name: 'Open estimate' }).count()) === 0,
    "the card says someone else started the estimate: no Start estimate (a second estimate never links), no Open estimate for the owner's",
  );
  await page.goto(BASE + '/appointments');
  const row = page.locator('li', { hasText: 'Casey Example' }).first();
  await row.locator('summary').first().click();
  const rowText = await row.innerText();
  check(rowText.includes('Someone else started the estimate for this visit.') && (await row.locator('a[href^="/field?e="]').count()) === 0, "/appointments says someone else started its estimate, with no link he cannot open");
  await page.screenshot({ path: SHOTS + '50-appointments-estimate-elsewhere.png', fullPage: true });
  psql(`delete from estimates where id = '${ELSEWHERE}'; delete from customers where id = '7a000000-0000-4000-8000-0000000000c1'`);
  check(psql(`select estimate_id is null from appointments where id = '${later}'`) === 't', 'the visit is free again once that estimate is gone');
  await page.goto(BASE + '/field');
  await page.getByRole('heading', { name: 'Estimates' }).waitFor();
  noConsoleErrors('a visit linked to someone else\'s estimate');
}

step('appointments: a long link in the booking notes wraps on a 390 px phone (the field card and the list), never off the side');
{
  const LINK = 'https://example.test/bookings/attachments/0123456789abcdef0123456789abcdef/photo-front-of-house.jpg';
  const tail = `chr(10) || 'Photos: ${LINK}'`;
  psql(`update appointments set notes = notes || ${tail} where id = '${visitId}'`);
  await Promise.all([page.waitForResponse((r) => r.url().endsWith('/api/field/appointments') && r.ok()), page.goto(BASE + '/field')]);
  const card = page.locator(`li[data-appointment="${visitId}"]`);
  await card.getByText(LINK, { exact: false }).waitFor({ timeout: 20000 });
  const clipped = await card.evaluate((el) =>
    [...el.querySelectorAll('p, dd')].filter((e) => e.textContent.includes('photo-front-of-house') && e.scrollWidth > e.clientWidth + 1).map((e) => `${e.tagName} ${e.scrollWidth}>${e.clientWidth}`),
  );
  check(clipped.length === 0, `the field card wraps the link inside the card, nothing cut off${clipped.length ? `: ${clipped.join(', ')}` : ''}`);
  check((await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0, 'and the field app does not get wider than the phone');
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: SHOTS + '51-field-long-link.png', fullPage: true });
  const opx = await browser.newContext(phone);
  await opx.addCookies([sessionCookie(OWNER)]);
  const op = await opx.newPage();
  watchErrors(op, 'OWNER PHONE');
  await op.goto(BASE + '/appointments');
  await op.getByRole('heading', { name: 'Schedule', level: 1 }).waitFor();
  await op.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
  await op.getByText(LINK, { exact: false }).first().waitFor();
  const wide = await op.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(wide <= 0, `/appointments with every row opened stays 390 px wide on a phone (${wide} px over)`);
  await op.screenshot({ path: SHOTS + '52-appointments-long-link-390.png', fullPage: true });
  noConsoleErrors('the long link on the field card and /appointments at 390 px');
  // The Schedule tab on the owner's phone (it "did nothing" on a phone, Dec 2026): a tap opens the
  // Schedule in the app, and when the app's own request for the page never answers, the tab says it
  // is working at once and the browser loads the page itself a few seconds later.
  await op.goto(BASE + '/estimates');
  await op.evaluate(() => (window.__samePage = true));
  const scheduleTab = op.locator('nav[data-shell-tabbar] a', { hasText: 'Schedule' });
  await scheduleTab.tap();
  await op.waitForURL(BASE + '/appointments');
  await op.getByRole('heading', { name: 'Schedule', level: 1 }).waitFor();
  check((await op.evaluate(() => window.__samePage === true)) && (await op.locator('nav[data-shell-tabbar] a[aria-busy]').count()) === 0, 'the Schedule tab opens the Schedule in the app, and nothing stays busy');
  await op.goto(BASE + '/estimates');
  await op.evaluate(() => (window.__samePage = true));
  const hang = () => {};
  await op.route(/\/appointments\?_rsc=/, hang);
  await scheduleTab.tap();
  await op.locator('nav[data-shell-tabbar] a[aria-busy="true"]', { hasText: 'Schedule' }).waitFor({ timeout: 2000 });
  await op.waitForURL(BASE + '/appointments', { timeout: 10000 });
  await op.getByRole('heading', { name: 'Schedule', level: 1 }).waitFor();
  check((await op.evaluate(() => window.__samePage !== true)), "when the app's request for the Schedule never answers, the tab shows it is working and the browser loads the page itself");
  await op.unroute(/\/appointments\?_rsc=/, hang);
  // The request held on purpose ends when the page loads: only that may be in the console.
  const tapErrors = apptErrors.splice(0).filter((e) => !/_rsc=|Failed to fetch|aborted|ERR_/i.test(e));
  check(tapErrors.length === 0, `no console errors from the Schedule tab${tapErrors.length ? `: ${tapErrors.join(' | ')}` : ''}`);
  await opx.close();
  psql(`update appointments set notes = left(notes, length(notes) - length(${tail})) where id = '${visitId}'`);
  check(psql(`select notes from appointments where id = '${visitId}'`) === 'Ask for "Pat Jr." at the door, ring twice', 'the notes are as imported again');
}

step('appointments: a dropped connection on the import page says "Not checked", and choosing the same file again works');
{
  const dir = mkdtempSync(join(tmpdir(), 'koala-e2e-'));
  const csvPath = join(dir, 'appointments-e2e-short.csv');
  writeFileSync(csvPath, bookingCsv(['90001', '90003', '90004', '90005']));
  // The real file chooser: Chrome gives no change event when the same file is chosen again in the same picker.
  const pick = async () => {
    const [chooser] = await Promise.all([of.waitForEvent('filechooser'), fileInput(of).click()]);
    await chooser.setFiles(csvPath);
  };
  await of.goto(BASE + '/appointments/import');
  await of.getByRole('heading', { name: '1. Choose the file' }).waitFor();
  offlineStep = true; // the preview's request fails on purpose
  const drop = (r) => (r.request().method() === 'POST' ? r.abort('internetdisconnected') : r.continue());
  await of.route('**/appointments/import', drop);
  await pick();
  await of.getByText("Can't reach Koala right now. Check the signal and choose the file again.").waitFor({ timeout: 20000 });
  check((await of.getByText('Not checked', { exact: true }).count()) === 1 && (await of.getByText('This file cannot be imported').count()) === 0, 'with the connection dropped: "Not checked", not that the file cannot be imported');
  await of.screenshot({ path: SHOTS + '53-appointments-import-no-connection.png', fullPage: true });
  await of.unroute('**/appointments/import', drop);
  offlineStep = false;
  await pick();
  await of.getByRole('heading', { name: '2. Check the preview' }).waitFor({ timeout: 20000 });
  await saveLine(of, 0, 0, 4, 0).waitFor({ timeout: 20000 });
  check((await of.getByText("Can't reach Koala right now.", { exact: false }).count()) === 0, 'back online, choosing the same file again previews it: 4 unchanged, none removed (nothing saved)');
  rmSync(dir, { recursive: true, force: true });
  noConsoleErrors('the import page with a dropped connection');
}

step('appointments: on a shared phone, a crew member opening the crew app drops the estimator\'s booked visits, and signing out drops the crew\'s');
{
  const sx = await browser.newContext(phone);
  await sx.addCookies([sessionCookie(EST)]);
  const sp = await sx.newPage();
  watchErrors(sp, 'SHARED PHONE');
  await sp.goto(BASE + '/field');
  await sp.getByRole('heading', { name: 'Estimates' }).waitFor();
  await sp.locator(`li[data-appointment="${visitId}"]`).waitFor({ timeout: 20000 });
  check(JSON.stringify(await apptCopies(sp, 'koala-estimator')) === JSON.stringify([`appointments:${EST.id}`]), "the estimator's phone keeps his booked visits (customers' names, phones and notes)");
  // P1-B: the Roof lookup page keeps his recent lookups on the phone, for no signal (customers' addresses too).
  await sp.goto(BASE + '/field/roof');
  await sp.getByRole('heading', { name: 'Recent lookups' }).waitFor();
  // Every listed lookup with numbers is kept (one at a time, in the background): wait for them all,
  // so none is still being fetched when the next person's session takes over this page.
  const listed = sp.locator('section', { has: sp.getByRole('heading', { name: 'Recent lookups' }) }).locator('li', { hasText: /attic floor/ });
  await listed.first().waitFor({ timeout: 15000 });
  const want = await listed.count();
  const kept = await phoneRoofLookupsUntil(sp, (rows) => rows.length >= want, 30000);
  check(kept.length >= want && want > 0 && kept.every((r) => r.ownerId === EST.id), `the estimator's recent lookups are kept on the shared phone, as his own (${kept.length} of ${want} listed)`);
  // His session ends without Sign out; a crew member signs in on the same phone and opens the crew app.
  await sx.clearCookies();
  await sx.addCookies([sessionCookie(CREW)]);
  await sp.goto(BASE + '/crew');
  await sp.getByRole('heading', { name: 'Jobs' }).waitFor();
  // The crew's booked installs are its jobs now: wait for one, and for the crew's own copy.
  await sp.locator('button', { hasText: 'Drew Sample' }).first().waitFor({ timeout: 20000 });
  for (let i = 0; i < 40 && (await apptCopies(sp, 'koala-crew')).length === 0; i++) await sp.waitForTimeout(500);
  check((await apptCopies(sp, 'koala-estimator')).length === 0, "opening the crew app drops the estimator's booked visits from the field app's copy");
  check((await phoneRoofLookupsUntil(sp, (rows) => rows.length === 0, 5000)).length === 0, 'and the satellite lookups he saved on the phone (P1-B)');
  check(JSON.stringify(await apptCopies(sp, 'koala-crew')) === JSON.stringify([`appointments:${CREW.id}`]), "the crew's own booked installs are on the phone");
  await sp.getByRole('button', { name: 'Me', exact: true }).click();
  await sp.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Sign out' }).click();
  await sp.waitForURL(BASE + '/login');
  check((await apptCopies(sp, 'koala-crew')).length === 0 && (await apptCopies(sp, 'koala-estimator')).length === 0, 'signing out leaves no booked appointment on the phone');
  noConsoleErrors('the shared phone');
  await sx.close();
}

// ---------------------------------------------------------------- Booked jobs, end to end
// An install booked in ServiceMinder is a job on Jobs (its date and crew read-only, from the
// booking) and one card on the crew app; the crew starts it, enters the actuals, completes it and
// saves the test-out; the office verifies. A quote signed in Koala makes no job: it waits on Jobs,
// with the booked job it may be for (Possible match), and the office links it; Unlink takes it off.
// Still one job, the same job.
let alexJob;
let jordanJob;
/** The customer signs the quote at `link` (the quote page, Review and sign, a drawn signature). */
const customerSigns = async (link, name) => {
  const sc = await browser.newContext(phone);
  const scp = await sc.newPage();
  scp.on('console', (m) => m.type() === 'error' && !expected(m) && logs.push('BOOKED CUSTOMER ' + m.text()));
  scp.on('pageerror', (e) => logs.push('BOOKED CUSTOMER PAGEERROR ' + e.message));
  await scp.goto(link);
  await scp.getByRole('button', { name: 'Review and sign' }).click();
  await scp.getByLabel(/full name/i).fill(name);
  const canvas = scp.locator('canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  await scp.mouse.move(box.x + 20, box.y + box.height / 2);
  await scp.mouse.down();
  for (let i = 1; i <= 12; i++) await scp.mouse.move(box.x + 20 + i * 20, box.y + box.height / 2 + (i % 2 ? -15 : 15));
  await scp.mouse.up();
  await scp.getByRole('checkbox').check();
  await scp.getByRole('button', { name: /^Sign and accept/ }).click();
  await scp.getByRole('heading', { name: /thank you/i }).waitFor({ timeout: 30000 });
  await sc.close();
};

step('booked jobs: on Jobs each install is one job, its date and crew from ServiceMinder and read-only');
{
  alexJob = psql(`select job_id from job_bookings where appointment_id = '${apptId('90003')}'`);
  jordanJob = psql(`select job_id from job_bookings where appointment_id = '${apptId('90004')}'`);
  await op.goto(BASE + '/jobs');
  await op.getByRole('heading', { name: 'Jobs', level: 1 }).waitFor();
  for (const name of ['Alex Sample', 'Jordan Placeholder', 'Drew Sample']) {
    check((await op.getByRole('link', { name, exact: true }).count()) === 1, `Jobs lists ${name}'s booked install once`);
  }
  const jordanRow = op.getByRole('row', { name: /Jordan Placeholder/ });
  check(has(await jordanRow.innerText(), ['Booked in ServiceMinder', 'Crew A']), "Jordan Placeholder's row: Booked in ServiceMinder, Crew A");
  // ServiceMinder is not connected yet (no key saved: no update reads it): the booked jobs are as before
  // proposals were read. Nothing is "being read", nothing asks, and the figures say what they said.
  const listText = await op.locator('main').innerText();
  check(
    !/being read/i.test(listText) && !listText.includes('Choose the proposal') && has(await jordanRow.innerText(), ['No quote yet']) && (await op.getByTestId('sold-in-serviceminder-price').count()) === 0,
    'before ServiceMinder is connected, no job on Jobs is "being read" or asks: No quote yet',
  );
  await op.screenshot({ path: SHOTS + '54-jobs-booked.png', fullPage: true });
  await op.goto(BASE + '/jobs/' + jordanJob);
  await op.getByTestId('schedule-from-booking').waitFor();
  check(
    (await op.getByTestId('schedule-from-booking').innerText()).includes('The date, days and crew follow the ServiceMinder booking. Change them in ServiceMinder: they come in with the next update or import.') &&
      (await op.locator('select[name="crew_id"]').count()) === 0 &&
      (await op.locator('input[name="scheduled_start"]').count()) === 0,
    'the job page shows its date and crew from the booking, read-only (no crew or date to change)',
  );
  check(has(await op.locator('main').innerText(), ['ServiceMinder booking', 'Residential Retrofit']), 'and the booking it follows');
  const jobText = await op.locator('main').innerText();
  check(
    !/being read/i.test(jobText) && jobText.includes('No quote on this job yet') && (await op.getByTestId('sold-in-serviceminder').count()) === 0 &&
      (await op.getByTestId('sold-not-read-yet').innerText()) === 'What this job was sold for in ServiceMinder shows here once automatic updates from ServiceMinder run.',
    'and its page says only, in one line, that what was sold shows once automatic updates run: nothing "being read", nothing to choose',
  );
  await op.screenshot({ path: SHOTS + '55-job-booked.png', fullPage: true });
  noConsoleErrors('Jobs with booked installs');
}

step("booked jobs: the crew starts Alex Sample's job, enters the actuals, completes it and saves the test-out; the office verifies");
{
  await cpg.goto(BASE + `/crew?j=${alexJob}`);
  await cpg.getByRole('button', { name: 'Start job' }).click();
  await cpg.getByRole('button', { name: 'Complete job' }).waitFor({ timeout: 15000 });
  await waitForDb(`select status from jobs where id = '${alexJob}'`, 'in_progress', 'the crew started the booked job');
  await cpg.getByLabel('Person-hours').fill('14');
  await cpg.getByLabel('Drive, one way (min)').fill('20');
  await cpg.getByLabel('Days on site').fill('1');
  await cpg.getByLabel('Crew size').fill('2');
  await cpg.getByRole('button', { name: 'Complete job' }).click();
  await waitForDb(`select status from jobs where id = '${alexJob}'`, 'completed', 'and completed it', 45000);
  check(
    psql(`select count(*) from job_actuals where job_id = '${alexJob}' and area_id is null and actual_hours = 14 and actual_days = 1 and actual_crew_size = 2`) === '1',
    'its whole-job actuals synced: 14 person-hours, 1 day, 2 people (no quote, so the hours are the whole job)',
  );
  await cpg.goto(BASE + `/crew?j=${alexJob}`);
  await cpg.getByRole('link', { name: /blower door test/ }).click();
  await cpg.waitForURL(/\/field\/blower-door\?job=/);
  const testOut = cpg.locator('section[aria-labelledby="bd-test_out"]'); // no test-in on a booked job: both tests have fields
  await testOut.getByLabel('Fan flow (CFM)').fill('3000');
  await testOut.getByLabel('House pressure (Pa)').fill('50');
  await testOut.getByRole('button', { name: 'Save test-out' }).click();
  await waitForDb(
    `select count(*) || ':' || bool_and(estimate_id is null) from blower_door_tests where job_id = '${alexJob}' and kind = 'test_out'`,
    '1:true',
    'the test-out is saved on the booked job (no estimate to keep it on)',
  );
  await cpg.goto(BASE + '/crew');
  await cpg.getByRole('heading', { name: 'Jobs' }).waitFor();
  await op.goto(BASE + '/jobs/' + alexJob);
  await op.getByRole('button', { name: 'Verify actuals' }).click();
  await waitForDb(`select bool_and(verified_at is not null)::text from job_actuals where job_id = '${alexJob}'`, 'true', 'the office verifies its actuals');
  check(psql(`select count(*) from jobs j join job_bookings b on b.job_id = j.id where b.appointment_id = '${apptId('90003')}'`) === '1', 'still one job for the house');
  await op.screenshot({ path: SHOTS + '56-job-booked-verified.png', fullPage: true });
  noConsoleErrors('a booked job from start to verified');
}

step('booked jobs: a quote signed in Koala for Jordan Placeholder waits for its booking; the office links it to the job booked for them, and can unlink it: still one job');
{
  const jobsBefore = psql('select count(*) from jobs');
  await page.goto(BASE + '/field');
  await page.getByRole('heading', { name: 'Estimates' }).waitFor();
  await page.getByRole('button', { name: 'New estimate', exact: true }).click();
  await page.getByLabel('First name').fill('Jordan');
  await page.getByLabel('Last name').fill('Placeholder');
  await page.getByLabel('Email').fill('jordan.p@example.com');
  await page.getByLabel('Mobile phone').fill('(555) 010-0104');
  await page.getByLabel('Street address').fill('78 Nowhere Lane');
  await page.getByLabel('ZIP').fill('08001');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: '+ Attic' }).click();
  await page.getByLabel('Square feet').fill('800');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByText('Better', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.locator('li[data-check="drive"][data-ok="no"]').getByRole('button', { name: 'Add drive time' }).click();
  await page.locator('#drive-minutes').fill('20');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.waitForTimeout(3500); // let auto-sync run
  await page.getByRole('button', { name: /Send quote to customer/ }).click();
  await page.getByText(/Quote v1 sent/).waitFor({ timeout: 30000 });
  const link = await page.locator('a[href*="/q/"]').first().getAttribute('href');
  const jordanEstimate = psql("select e.id from estimates e join customers c on c.id = e.customer_id where c.first_name = 'Jordan' and c.last_name = 'Placeholder'");
  check(psql(`select count(*) from jobs where estimate_id = '${jordanEstimate}'`) === '0', 'sent, not signed: no job of its own');
  await customerSigns(link, 'Jordan Placeholder');
  await waitForDb(`select q.status from quotes q where q.estimate_id = '${jordanEstimate}' order by q.version desc limit 1`, 'signed', 'the customer signs');
  check(psql(`select count(*) from jobs where estimate_id = '${jordanEstimate}'`) === '0' && psql('select count(*) from jobs') === jobsBefore, 'signing makes no job: the quote waits for its booking');
  await op.goto(BASE + '/jobs');
  const waiting = op.getByTestId('waiting-for-booking');
  await waiting.waitFor({ timeout: 20000 });
  const waitingText = await waiting.innerText();
  check(
    has(waitingText, ['Signed, waiting for a booking', 'Jordan Placeholder', '78 Nowhere Lane', 'Possible match: same phone, email and address']),
    'Jobs lists the signed quote under "Signed, waiting for a booking", with the job booked for Jordan as its Possible match (same phone, email and address)',
  );
  const match = waiting.locator(`[data-possible-job="${jordanJob}"]`);
  check((await match.count()) === 1, 'the possible match is the job booked for Jordan Placeholder');
  check((await op.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0, 'nothing runs off the side');
  await op.screenshot({ path: SHOTS + '56a-jobs-signed-waiting.png', fullPage: true });
  // On a phone the reason the office checks before Link is there in full, and nothing runs off the side.
  await op.setViewportSize({ width: 390, height: 844 });
  const reasonTag = match.getByText('Possible match: same phone, email and address');
  check(
    (await reasonTag.isVisible()) && (await reasonTag.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)) &&
      (await op.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0,
    'at 390 px the Possible match reason shows in full (never "Possible match: s…") and Jobs stays 390 px wide',
  );
  await op.screenshot({ path: SHOTS + '56a-jobs-signed-waiting-390.png', fullPage: true });
  await op.setViewportSize({ width: 1280, height: 900 });
  await match.getByRole('button', { name: 'Link' }).click();
  await waitForDb(`select coalesce(quote_id::text, '') <> '' from jobs where id = '${jordanJob}'`, 't', 'one tap links the quote to the booked job', 30000);
  check(psql('select count(*) from jobs') === jobsBefore, 'no job made or deleted: the job count is the same');
  check(
    psql(`select (estimate_id = '${jordanEstimate}') || ':' || status || ':' || scheduled_start || ':' || c.name from jobs j join crews c on c.id = j.crew_id where j.id = '${jordanJob}'`) ===
      `true:scheduled:${plusDays(today, 2)}:Crew A`,
    'the job has the signed quote now; its date and crew still follow the booking (in 2 days, Crew A)',
  );
  check(psql(`select count(*) from audit_log where action = 'job.quote_linked' and row_id = '${jordanJob}' and actor_id = '${OWNER.id}'`) === '1', 'the link is audited with who made it');
  await op.goto(BASE + '/jobs');
  await op.getByRole('heading', { name: 'Jobs', level: 1 }).waitFor();
  // Jordan's quote waits no more. What still waits is the quote Dana Loader signed earlier in this
  // flow, while signing made the job: that job has no booking, and no crew started it or entered
  // actuals, so its quote waits for its install, with a link to the job Koala made for it.
  const stillWaiting = op.getByTestId('waiting-for-booking');
  const stillText = (await stillWaiting.count()) === 1 ? await stillWaiting.innerText() : '';
  check(!stillText.includes('Jordan Placeholder'), 'Jordan’s quote waits no more');
  check(
    (await stillWaiting.locator('[data-waiting-quote]').count()) === 1 &&
      has(stillText, ['Dana Loader', 'Signed before installs followed ServiceMinder']) &&
      (await stillWaiting.locator(`a[href="/jobs/${loadJobId}"]`).count()) === 1,
    'what still waits is the quote Dana Loader signed before installs followed ServiceMinder, with a link to the job Koala made for it',
  );
  check((await op.getByRole('link', { name: 'Jordan Placeholder', exact: true }).count()) === 1, 'and Jobs has one row for Jordan');
  await cpg.getByRole('button', { name: 'Sync now' }).click();
  await cpg.waitForTimeout(1500);
  check((await plainCard(cpg, 'Jordan Placeholder')) === 1, 'the crew still has one card for the house');
  // Unlink on the job's page: the quote waits again; the job keeps its booking, date and crew.
  await op.goto(BASE + '/jobs/' + jordanJob);
  const quoteCard = op.getByTestId('job-quote-link');
  await quoteCard.getByRole('button', { name: 'Unlink quote' }).click();
  await waitForDb(`select coalesce(quote_id::text, '-') from jobs where id = '${jordanJob}'`, '-', 'Unlink takes the quote off', 30000);
  check(
    psql(`select status || ':' || scheduled_start || ':' || c.name from jobs j join crews c on c.id = j.crew_id where j.id = '${jordanJob}'`) === `scheduled:${plusDays(today, 2)}:Crew A`,
    'the job keeps its booking, date and crew',
  );
  // The crew phone had the quote's scope; after the Unlink its whole job asks for the person-hours
  // again, with no empty area rows left over, and what the crew types reaches the job.
  await cpg.goto(BASE + '/crew');
  await cpg.getByRole('button', { name: 'Sync now' }).click();
  await cpg.waitForTimeout(1500);
  await cpg.goto(BASE + `/crew?j=${jordanJob}`);
  await cpg.getByLabel('Days on site').waitFor({ timeout: 15000 });
  check(
    (await cpg.getByLabel('Person-hours').count()) === 1 && (await cpg.getByText('Other area').count()) === 0 && (await cpg.getByText('Not part of this job any more').count()) === 0,
    'unlinked: the crew phone asks for the whole job’s person-hours, with no empty area rows from the old quote',
  );
  await cpg.getByLabel('Person-hours').fill('12');
  await cpg.getByLabel('Drive, one way (min)').fill('20');
  await cpg.getByLabel('Days on site').fill('1');
  await cpg.getByLabel('Crew size').fill('2');
  await waitForDb(
    `select actual_hours::int || ':' || actual_drive_minutes::int from job_actuals where job_id = '${jordanJob}' and area_id is null`,
    '12:20',
    'and the person-hours the crew types reach the job',
    30000,
  );
  // On a phone the job page's Possible match fits: no scrolling sideways to find Link.
  await op.setViewportSize({ width: 390, height: 844 });
  await op.goto(BASE + '/jobs/' + jordanJob);
  const again = op.getByTestId('job-quote-link');
  await again.getByText('Possible match: same phone, email and address').waitFor({ timeout: 20000 });
  const linkBox = await again.getByRole('button', { name: 'Link' }).boundingBox();
  check(
    (await op.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0 && linkBox !== null && linkBox.x + linkBox.width <= 390,
    `at 390 px the job page with a Possible match stays 390 px wide, Link on screen (its right edge at ${Math.round((linkBox?.x ?? 0) + (linkBox?.width ?? 0))} px)`,
  );
  await op.screenshot({ path: SHOTS + '56b-job-possible-quote-390.png', fullPage: true });
  await op.setViewportSize({ width: 1280, height: 900 });
  await op.goto(BASE + '/jobs/' + jordanJob);
  await op.getByTestId('job-quote-link').getByText('Possible match: same phone, email and address').waitFor({ timeout: 20000 });
  await op.screenshot({ path: SHOTS + '56b-job-possible-quote.png', fullPage: true });
  await op.getByTestId('job-quote-link').getByRole('button', { name: 'Link' }).click();
  await waitForDb(`select coalesce(quote_id::text, '') <> '' from jobs where id = '${jordanJob}'`, 't', 'and Link on the job page puts it back', 30000);
  check(psql('select count(*) from jobs') === jobsBefore, 'still the same jobs');
  // Linked again: the crew corrects the drive time; the person-hours already on the job stay.
  await cpg.goto(BASE + '/crew');
  await cpg.getByRole('button', { name: 'Sync now' }).click();
  await cpg.waitForTimeout(1500);
  await cpg.goto(BASE + `/crew?j=${jordanJob}`);
  await cpg.getByLabel('Drive, one way (min)').waitFor({ timeout: 15000 });
  await cpg.getByLabel('Drive, one way (min)').fill('21');
  await waitForDb(
    `select coalesce(actual_hours::int::text, 'none') || ':' || actual_drive_minutes::int from job_actuals where job_id = '${jordanJob}' and area_id is null`,
    '12:21',
    'linked again, the crew’s drive-time fix keeps the 12 person-hours on the job (never sent as blank)',
    30000,
  );
  noConsoleErrors('a quote signed for a booked install');
}

// ---------------------------------------------------------------- Visits connect to estimates
// A visit weeks ahead is on the estimator's phone; a new estimate for its customer links to it on
// its first sync; the owner starts an estimate from another visit on the Schedule, and the visit is
// linked to it. The owner's Estimates page lists the visits with no estimate yet.
step("visits: a visit 20 days ahead is on the estimator's phone, under Later, and on the owner's Estimates page");
{
  const casey = apptId('90005');
  psql(`update appointments set starts_at = starts_at + interval '17 days' where id = '${casey}'`);
  const day = new Date(plusDays(today, 20) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  await Promise.all([page.waitForResponse((r) => r.url().endsWith('/api/field/appointments') && r.ok()), page.goto(BASE + '/field')]);
  await page.getByRole('heading', { name: 'Estimates' }).waitFor();
  const later = page.getByRole('list', { name: 'Booked visits later' });
  await later.locator(`li[data-appointment="${casey}"]`).waitFor({ timeout: 20000 });
  check((await later.locator(`li[data-appointment="${casey}"]`).innerText()).includes(day), `Casey Example's visit, 20 days ahead (${day}), is under Later`);
  await page.getByRole('list', { name: 'Booked visits later' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: SHOTS + '57-field-visit-later.png', fullPage: true });
  await op.goto(BASE + '/estimates');
  const strip = op.getByRole('region', { name: /booked visits? with no estimate yet$/ });
  await strip.waitFor();
  const stripText = await strip.innerText();
  check(stripText.includes('1 booked visit with no estimate yet') && stripText.includes('Casey Example'), "the owner's Estimates page lists the one booked visit with no estimate yet");
  check((await strip.locator(`a[href="/field?appt=${casey}"]`).count()) === 1, 'with Start estimate on it');
  await strip.scrollIntoViewIfNeeded();
  await op.screenshot({ path: SHOTS + '58-estimates-booked-visits.png' });
  noConsoleErrors('a visit 20 days ahead');
}

step('visits: a new estimate for Casey Example links to the visit booked for them on its first sync');
{
  const casey = apptId('90005');
  await page.getByRole('button', { name: 'New estimate', exact: true }).click();
  await page.getByLabel('First name').fill('Casey');
  await page.getByLabel('Last name').fill('Example');
  await page.getByLabel('Mobile phone').fill('555-010-0105');
  await page.getByLabel('Street address').fill('90 Pretend Court');
  await page.getByLabel('ZIP').fill('19002');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: '+ Attic' }).click();
  await page.getByLabel('Square feet').fill('900');
  await page.waitForTimeout(800); // the editor saves 400 ms after typing
  await page.getByRole('button', { name: 'Back to estimates' }).click();
  await page.getByRole('button', { name: 'Sync now' }).click();
  await waitForDb("select count(*) from estimates e join customers c on c.id = e.customer_id where c.first_name = 'Casey' and c.last_name = 'Example'", '1', 'the estimate syncs', 45000);
  const caseyEstimate = psql("select e.id from estimates e join customers c on c.id = e.customer_id where c.first_name = 'Casey' and c.last_name = 'Example'");
  await waitForDb(`select coalesce(estimate_id::text, '') from appointments where id = '${casey}'`, caseyEstimate, 'and the visit with the same phone is linked to it', 30000);
  check(psql(`select count(*) from audit_log where action = 'appointments.link_estimate' and row_id = '${casey}' and actor_id = '${EST.id}'`) === '1', 'the link is audited with who made it');
  await Promise.all([page.waitForResponse((r) => r.url().endsWith('/api/field/appointments') && r.ok()), page.getByRole('button', { name: 'Sync now' }).click()]);
  const card = page.locator(`li[data-appointment="${casey}"]`);
  await card.getByRole('button', { name: 'Open estimate' }).waitFor({ timeout: 20000 });
  check(true, 'the visit offers Open estimate');
  await op.goto(BASE + '/estimates');
  await op.getByRole('heading', { name: 'Estimates', level: 1 }).waitFor();
  check((await op.getByRole('region', { name: /booked visits? with no estimate yet$/ }).count()) === 0, "the owner's Estimates page no longer lists it: no visit is waiting for an estimate");
  noConsoleErrors('a new estimate linked to its visit');
}

step('visits: the owner starts an estimate from a visit on the Schedule, on a phone, and the visit is linked to it');
{
  // Sam Placeholder's visit comes back with the full file (the shorter one marked it removed).
  await of.goto(BASE + '/appointments/import');
  await fileInput(of).setInputFiles({ name: 'appointments-e2e.csv', mimeType: 'text/csv', buffer: bookingCsv(ALL_BOOKINGS) });
  await of.getByRole('heading', { name: '2. Check the preview' }).waitFor({ timeout: 20000 });
  await of.getByRole('button', { name: 'Save import' }).click();
  await of.getByText(/^Imported 6 appointments:/).waitFor({ timeout: 30000 });
  const sam = apptId('90002');
  check(psql(`select status || ':' || (estimate_id is null) || ':' || (assigned_profile_id is null) from appointments where id = '${sam}'`) === 'scheduled:true:true', "Sam Placeholder's visit is booked again, with no estimate and no one in Koala to go");
  const ox = await browser.newContext(phone);
  await ox.addCookies([sessionCookie(OWNER)]);
  const o = await ox.newPage();
  o.on('console', (m) => m.type() === 'error' && !expected(m) && logs.push(`OWNER PHONE ${m.text()} (${m.location().url})`));
  o.on('pageerror', (e) => logs.push('OWNER PHONE PAGEERROR ' + e.message));
  await o.goto(BASE + '/appointments');
  await o.getByRole('heading', { name: 'Schedule', level: 1 }).waitFor();
  const row = o.locator('li', { hasText: 'Sam Placeholder' }).first();
  await row.locator('summary').first().click();
  const controls = row.locator(`[data-visit-estimate="${sam}"]`);
  await controls.waitFor();
  check((await controls.innerText()).includes('No estimate for this visit yet.'), 'the visit says it has no estimate yet');
  const start = controls.getByRole('link', { name: 'Start estimate' });
  check((await start.getAttribute('href')) === `/field?appt=${sam}`, 'and offers Start estimate (the field app on that visit)');
  await controls.getByText('Link an estimate', { exact: true }).click();
  const picker = controls.getByLabel('Estimate');
  check((await picker.locator('option').count()) > 1 && (await picker.inputValue()) === '', 'and Link an estimate, listing the estimates with no visit, none picked (none is for this customer)');
  const small = await smallTargets(controls);
  check(small.length === 0, `every button and link there is at least 44 px${small.length ? `: ${small.join(', ')}` : ''}`);
  check((await o.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0, 'and nothing runs off the side of a 390 px phone');
  await controls.scrollIntoViewIfNeeded();
  await o.screenshot({ path: SHOTS + '59-schedule-visit-start-link.png', fullPage: true });
  await start.click();
  await o.waitForURL(/\/field\?e=[0-9a-f-]{36}$/, { timeout: 30000 });
  const ownerDraft = new URL(o.url()).searchParams.get('e');
  await o.getByLabel('First name').waitFor();
  const got = [await o.getByLabel('First name').inputValue(), await o.getByLabel('Last name').inputValue(), await o.getByLabel('Street address').inputValue()];
  check(
    got.join('|') === 'Sam|Placeholder|34 Fictional Ave, Apt 2',
    `the owner's phone starts the estimate with the booking's customer and address, unit included (a visit not on the owner's own list): ${got.join(', ')}`,
  );
  await o.getByRole('button', { name: 'Next' }).click();
  await o.getByRole('button', { name: '+ Attic' }).click();
  await o.getByLabel('Square feet').fill('600');
  await o.waitForTimeout(800);
  await o.getByRole('button', { name: 'Back to estimates' }).click();
  await o.getByRole('button', { name: 'Sync now' }).click();
  await waitForDb(`select count(*) from estimates where id = '${ownerDraft}'`, '1', 'the estimate syncs', 45000);
  await waitForDb(`select coalesce(estimate_id::text, '') from appointments where id = '${sam}'`, ownerDraft, 'and the visit is linked to it', 30000);
  check(psql(`select count(*) from audit_log where action = 'appointments.link_estimate' and row_id = '${sam}' and actor_id = '${OWNER.id}'`) === '1', 'by the owner, audited');
  await o.goto(BASE + '/appointments');
  const again = o.locator('li', { hasText: 'Sam Placeholder' }).first();
  await again.locator('summary').first().click();
  check((await again.getByRole('link', { name: 'Open the estimate started from this visit' }).getAttribute('href')) === `/field?e=${ownerDraft}`, 'the Schedule now links the visit to its estimate');
  noConsoleErrors('the owner starting an estimate from the Schedule');
  await ox.close();
}

// ---------------------------------------------------------------- Automatic updates from ServiceMinder
// The owner connects ServiceMinder (its stand-in, tests/mocks/serviceminder.mjs, serving the same
// bookings the office imported by hand): the key is sealed and only its last 4 characters ever show;
// Test connection shows the import's preview and writes nothing; turned on, the first update finds
// every appointment exactly as the manual import left it. Then: moves, new bookings and a
// cancellation come in with Sync now, and the jobs follow as after a manual import (an install
// moved a day moves its job, a new install is a job, a cancelled one with the crew's hours on it is
// flagged, the crews' phones get them); two Sync nows at once run one update and change no job;
// ServiceMinder down and a wrong key are said in plain words and change nothing; opening the app runs
// an update once the last is over an hour old (its background download never does); the office chooses for the names new in
// ServiceMinder; the office sees the status only and an estimator nothing; the owner disconnects.
const SM_KEY = 'sm-test-key-0000-1111-2222-3333'; // tests/mocks/serviceminder.mjs MOCK_API_KEY
const SM_USER = '4242'; // its MOCK_USER_ID
const SM_USER_EMAIL = 'owner@example.com'; // that user's email in its MOCK_USERS (the owner types it; Koala keeps the id)
const smControl = async (o) => (await fetch(`http://localhost:${process.env.MOCK_PORT}/serviceminder/__e2e/serviceminder`, { method: 'POST', body: JSON.stringify(o) })).json();
/** The bookings as ServiceMinder's download has them: the fixture's rows on this run's days, a day or a start moved, an Id copied, a status column. */
const smCsv = (list, { status = false } = {}) => {
  const recs = list.map(({ id, as, day, time, cancelled }) => {
    let r = csvRecords
      .find((x) => x.slice(0, 5) === id)
      .trimEnd()
      .replace(/\d{1,2}\/\d{1,2}\/\d{4}(?= \d{1,2}:\d{2}:\d{2} [AP]M)/, mdy(plusDays(today, day ?? BOOKING_DAY[id])))
      .replaceAll('Kendall Crewman', 'Carl Crew');
    if (time) r = r.replace(/(\d{1,2}\/\d{1,2}\/\d{4} )\d{1,2}:\d{2}:\d{2} [AP]M/, `$1${time}`);
    if (as) r = `${as},C${as.slice(-3)}${r.slice(10)}`;
    return status ? `${r},${cancelled ? 'Cancelled' : 'Scheduled'}` : r;
  });
  return [status ? `${csvHeader},Status` : csvHeader, ...recs].join('\r\n') + '\r\n';
};
// Every booking of the fixture: Sam Placeholder's visit is booked again by the full file above.
const SM_ROWS = ['90001', '90002', '90003', '90004', '90005', '90006'].map((id) => ({ id }));
const apptState = () => psql("select string_agg(external_id || ':' || status || ':' || content_hash, ',' order by external_id) from appointments where source = 'serviceminder'");
const smState = () => JSON.parse(psql('select row_to_json(s) from appointment_sync_state s'));
/** The names waiting for a choice, as "services | people", each list sorted (jsonb orders the keys its own way). */
const waiting = () => {
  const n = smState().needs_choice;
  return `${[...n.services].sort().join(',')} | ${[...n.people].sort().join(',')}`;
};
// The people ServiceMinder names that Koala has no saved choice for and no team member of that full
// name: the helpers on the installs, and Sam Placeholder's lead (the full file booked that visit
// again, and the manual import saves no choice it was not given).
const SM_WAITING = ['Blake Installer', 'Jamie Office', 'Morgan Sample', 'Taylor Fieldhand'];
const syncAudits = () => Number(psql("select count(*) from audit_log where action = 'appointments.sync'"));
/** Sync now waits a minute after the last run (someone tapping again and again); these steps come quicker. */
const letSyncNowRun = () => psql("update appointment_sync_state set last_success_at = last_success_at - interval '2 minutes', last_finished_at = last_finished_at - interval '2 minutes'");
// Everything the app sends the owner's browser while the key is pasted, tested and turned on.
const sentToOwner = [];
const keepSent = async (r) => {
  if (!r.url().startsWith(BASE)) return;
  try {
    sentToOwner.push(await r.text());
  } catch {
    // a redirect or an aborted request has no body
  }
};

// A Save tapped before the page's JavaScript has loaded (a slow phone) must never be the browser's own
// GET of the form, which would put the key in the address bar, the history and the request log: the
// form posts to its server action, and the page comes back with the answer (here a refused user id,
// so nothing is saved and the owner's connection below starts from nothing).
step("automatic updates: a Save before the page's JavaScript has loaded posts the form: the key is never in the address");
{
  await smControl({ reset: true, csv: smCsv(SM_ROWS) });
  const noJs = await browser.newContext({ ...phone, javaScriptEnabled: false });
  await noJs.addCookies([sessionCookie(OWNER)]);
  const np = await noJs.newPage();
  const asked = [];
  np.on('request', (r) => asked.push(`${r.method()} ${r.url()}`));
  await np.goto(BASE + '/appointments/import');
  const conn = np.getByTestId('serviceminder-connect');
  await conn.getByLabel('ServiceMinder API key').fill(SM_KEY);
  await conn.getByLabel("ServiceMinder user's email").fill('not a user id!');
  await conn.getByRole('button', { name: 'Save', exact: true }).click();
  await np.getByText('Type the email of the ServiceMinder user the downloads run as', { exact: false }).waitFor({ timeout: 20000 });
  check(
    new URL(np.url()).pathname === '/appointments/import' && new URL(np.url()).search === '' && !asked.some((u) => u.includes(SM_KEY) || /[?&](apiKey|userId)=/.test(u)),
    `the address never has the key or the user id (${np.url()}), nor does any request's`,
  );
  check(asked.some((u) => u === `POST ${BASE}/appointments/import`), 'Save posted the form to the page (its server action), not a GET');
  check(psql('select count(*) from serviceminder_connection') === '0' && psql("select count(*) from audit_log where action = 'serviceminder.connect'") === '0', 'the refused user id saved nothing');
  await np.screenshot({ path: SHOTS + '53b-serviceminder-save-without-javascript.png', fullPage: true });
  await noJs.close();
}

step("automatic updates: the owner connects ServiceMinder with the user's email: the key is sealed, only its last 4 characters and the user's id ever show");
{
  await smControl({ reset: true, csv: smCsv(SM_ROWS) });
  ap.on('response', keepSent);
  await ap.goto(BASE + '/appointments/import');
  const conn = ap.getByTestId('serviceminder-connect');
  await conn.getByRole('heading', { name: 'Connect ServiceMinder' }).waitFor();
  check(has(await conn.getByTestId('serviceminder-status').innerText(), ['Not connected']), 'the owner sees Connect ServiceMinder, not connected yet');
  await conn.getByLabel('ServiceMinder API key').fill(SM_KEY);
  await conn.getByLabel("ServiceMinder user's email").fill(SM_USER_EMAIL.toUpperCase());
  await conn.getByRole('button', { name: 'Save', exact: true }).click();
  await conn.getByText(`Saved the key ending in 3333, as ServiceMinder user ${SM_USER} (the active user with that email). Now test the connection.`).waitFor({ timeout: 20000 });
  // The section's status line (the Saved message above says the same words: read the status line itself).
  await conn.getByTestId('serviceminder-status').getByText(`The key ending in 3333, as ServiceMinder user ${SM_USER}`, { exact: false }).waitFor({ timeout: 20000 });
  check(true, `Save with the user's email: "Saved the key ending in 3333, as ServiceMinder user ${SM_USER}", and the section shows only the key's last 4 characters and the user's id`);
  check(
    (await smControl({})).calls.some((c) => c.path === '/api/user/all' && c.rightKey) &&
      psql(`select count(*) from serviceminder_connection where sm_user_id = '${SM_USER}'`) === '1' &&
      psql(`select count(*) from audit_log where action = 'serviceminder.connect' and (coalesce(context::text, '') || coalesce(after::text, '') || coalesce(before::text, '')) ilike '%${SM_USER_EMAIL}%'`) === '0',
    "Koala looked the email up in ServiceMinder's users with the key and kept only that user's id: the email is in no row and no audit",
  );
  check(
    psql(`select api_key_sealed like 'v1.%' and position('${SM_KEY}' in api_key_sealed) = 0 and key_last4 = '3333' and sm_user_id = '${SM_USER}' and saved_by = '${OWNER.id}' from serviceminder_connection`) === 't',
    'the database holds the key sealed (never in the clear), its last 4 characters, the user id and who saved it',
  );
  check(
    psql(`select count(*) from audit_log where action = 'serviceminder.connect' and actor_id = '${OWNER.id}'`) === '1' &&
      psql(`select count(*) from audit_log where (coalesce(context::text, '') || coalesce(after::text, '') || coalesce(before::text, '')) like '%${SM_KEY.slice(-8)}%'`) === '0',
    'saving is audited with who did it, and the key is nowhere in the audit log',
  );
  check(await conn.getByRole('button', { name: 'Turn on automatic updates' }).isDisabled(), 'automatic updates cannot be turned on before a test');
  await ap.screenshot({ path: SHOTS + '54-serviceminder-connected.png', fullPage: true });
  noConsoleErrors('Connect ServiceMinder');
}

step('automatic updates: Test connection shows the import preview of the days an update covers, and writes nothing');
{
  const before = apptState();
  const imports = psql('select count(*) from appointment_imports');
  const conn = ap.getByTestId('serviceminder-connect');
  await conn.getByRole('button', { name: 'Test connection' }).click();
  const test = ap.getByTestId('serviceminder-test');
  await test.waitFor({ timeout: 90000 });
  const tt = await test.innerText();
  check(
    has(tt, ['ServiceMinder answered', '6 appointments', '(the days an update covers)', 'download', 'Nothing was saved: this is what the first update would do']),
    'ServiceMinder answered: 6 appointments from 14 days back to 180 ahead (the days an update covers), from its download, nothing saved',
  );
  const kpis = await test.locator('dl > div').evaluateAll((els) => els.map((e) => `${e.querySelector('dt').textContent}=${e.querySelector('dd').textContent}`));
  check(kpis.join(' ') === 'Added=0 Changed=0 Unchanged=6 Removed=0', `the same counts a manual import of this download would show: ${kpis.join(' ')}`);
  check(has(tt, ['waiting for a choice', ...SM_WAITING]), 'and the people new to Koala, waiting for a choice (never guessed)');
  check(apptState() === before && psql('select count(*) from appointment_imports') === imports, 'no appointment and no import was written');
  check(smState().test_ok_at !== null && !smState().auto_sync, 'the test is recorded; automatic updates still off');
  await ap.screenshot({ path: SHOTS + '55-serviceminder-test.png', fullPage: true });
  noConsoleErrors('Test connection');
}

step('automatic updates: turned on, the first update finds every appointment exactly as the manual import left it');
{
  const before = apptState();
  const conn = ap.getByTestId('serviceminder-connect');
  await conn.getByRole('button', { name: 'Turn on automatic updates' }).click();
  await conn.getByText('Automatic updates are on. Updated from ServiceMinder: 0 added · 0 updated · 6 unchanged · 0 removed.', { exact: false }).waitFor({ timeout: 90000 });
  check(true, 'Turn on: "Updated from ServiceMinder: 0 added · 0 updated · 6 unchanged · 0 removed"');
  check(apptState() === before, 'every appointment is exactly as the manual import left it: same status, same content hash');
  check(
    psql("select count(*) || ':' || coalesce(min(imported_by::text), 'nobody') || ':' || min(window_start::text) || ':' || min(window_end::text) || ':' || min(unchanged) from appointment_imports where filename = 'ServiceMinder automatic update'") ===
      `1:nobody:${plusDays(today, -14)}:${plusDays(today, 180)}:6`,
    'recorded as an import by the automatic update, over 14 days back to 180 days ahead',
  );
  const s = smState();
  check(s.auto_sync && s.last_status === 'ok' && s.last_via === 'download' && s.last_complete === true && s.last_trigger === 'now', 'on; the update was complete, from the download');
  check(waiting() === ` | ${SM_WAITING.join(',')}`, `the names that need a choice are kept: ${waiting()}`);
  const ctx = psql("select context::text from audit_log where action = 'appointments.sync' order by id desc limit 1");
  check(/"unchanged": 6/.test(ctx) && !/Sample|Example|Placeholder|Installer|Fieldhand|Office|Rd|Ave|@|555/.test(ctx), `the update is audited with counts only: ${ctx}`);
  ap.off('response', keepSent);
  check(sentToOwner.length > 0 && sentToOwner.every((t) => !t.includes(SM_KEY)), `nothing the app sent the owner's browser has the key (${sentToOwner.length} answers)`);
  noConsoleErrors('turning automatic updates on');
}

step('automatic updates: the Schedule page says when it was last updated, with Sync now and the names that need a choice');
{
  await ap.goto(BASE + '/appointments');
  const bar = ap.getByTestId('sync-bar');
  await bar.waitFor();
  check(/^Last updated \d{1,2}:\d{2}\s?[AP]M/.test(await bar.getByTestId('sync-updated').innerText()), `"${await bar.getByTestId('sync-updated').innerText()}"`);
  check(has(await bar.innerText(), ['Needs a choice', ...SM_WAITING]) && (await bar.getByRole('link', { name: 'Choose' }).getAttribute('href')) === '/appointments/import#choices', 'the names that need a choice, with Choose');
  check((await bar.getByRole('button', { name: 'Sync now' }).count()) === 1, 'and Sync now');
  await ap.screenshot({ path: SHOTS + '56-schedule-last-updated.png', fullPage: true });
  noConsoleErrors('the Schedule page with automatic updates');
}

step('automatic updates: moves, new bookings and a cancellation in ServiceMinder come in with Sync now, and the jobs follow');
{
  // Casey Example's visit moved to 4:30 PM and a second visit booked (90011); Drew Sample's install
  // moved a day later, and another customer's install booked at that house (90012); Jordan
  // Placeholder's install cancelled.
  await smControl({
    csv: smCsv(
      [
        { id: '90001' },
        { id: '90002' },
        { id: '90003' },
        { id: '90004', cancelled: true },
        { id: '90005', time: '4:30:00 PM' },
        { id: '90006', day: 7 },
        { id: '90005', as: '90011', time: '9:00:00 AM' },
        { id: '90006', as: '90012', day: 9 },
      ],
      { status: true },
    ),
  });
  const drewJob = psql(`select job_id from job_bookings where appointment_id = '${apptId('90006')}'`);
  const jobsBefore = Number(psql('select count(*) from jobs'));
  letSyncNowRun();
  await of.goto(BASE + '/appointments');
  const bar = of.getByTestId('sync-bar');
  await bar.getByRole('button', { name: 'Sync now' }).click();
  await bar.getByText('Updated from ServiceMinder: 2 added · 2 updated · 3 unchanged · 1 removed.', { exact: false }).waitFor({ timeout: 90000 });
  check(true, 'the office\'s Sync now: "2 added · 2 updated · 3 unchanged · 1 removed"');
  check(psql("select status from appointments where external_id = '90004'") === 'removed', 'the cancelled install is marked removed');
  check(psql("select to_char(starts_at at time zone 'America/New_York', 'HH24:MI') from appointments where external_id = '90005'") === '16:30', 'the moved visit has its new time');
  check(psql(`select status || ':' || kind || ':' || assigned_profile_id from appointments where external_id = '90011'`) === `scheduled:estimate:${EST.id}`, "the new visit is booked, the estimator's (the saved choice)");
  // The jobs follow, as after a manual import: the booked jobs trigger runs when the update is saved.
  check(
    psql(`select j.id || ':' || j.status || ':' || j.scheduled_start from jobs j join job_bookings b on b.job_id = j.id where b.appointment_id = '${apptId('90006')}'`) ===
      `${drewJob}:scheduled:${plusDays(today, 7)}`,
    "Drew Sample's job moved to the install's new day (the same job)",
  );
  const newJob = psql(`select job_id from job_bookings where appointment_id = '${apptId('90012')}'`);
  check(
    newJob !== '' && newJob !== drewJob &&
      psql(`select j.status || ':' || j.scheduled_start || ':' || c.name || ':' || (j.quote_id is null) from jobs j join crews c on c.id = j.crew_id where j.id = '${newJob}'`) ===
        `scheduled:${plusDays(today, 9)}:Crew A:true`,
    "the new install is a job of its own (another customer), on its day, Crew A's, with no quote yet",
  );
  check(Number(psql('select count(*) from jobs')) === jobsBefore + 1, 'one job more, no other made or removed');
  check(
    psql(`select status || ':' || coalesce(booking_flag, '-') || ':' || (quote_id is not null) from jobs where id = '${jordanJob}'`) === 'scheduled:booking_removed:true',
    "Jordan Placeholder's job, with the crew's person-hours on it, is kept and flagged: its booking is gone (never cancelled with work recorded)",
  );
  check(
    psql("select count(*) from audit_log where action like 'job.%' and actor_id is null and at > now() - interval '5 minutes'") !== '0',
    'the job changes are audited, by the server',
  );
  const crewJobs = JSON.parse(await cpg.evaluate(async () => (await fetch('/api/crew/jobs', { headers: { 'x-koala-crew-app': 'bookings' } })).text())).jobs;
  const crewJob = (id) => crewJobs.find((j) => j.jobId === id);
  check(
    crewJob(newJob)?.scheduledStart === plusDays(today, 9) && crewJob(drewJob)?.scheduledStart === plusDays(today, 7),
    "Crew A's phone has the new install's job and Drew Sample's on its new day",
  );
  const crewApi = JSON.parse(await cpg.evaluate(async () => (await fetch('/api/crew/appointments')).text()));
  check(!crewApi.appointments.some((a) => [apptId('90004'), apptId('90006'), apptId('90012')].includes(a.id)), "the crew's booked installs list has neither the cancelled install nor the jobs (a job is one card)");
  await of.goto(BASE + '/jobs');
  await of.getByRole('heading', { name: 'Jobs', level: 1 }).waitFor();
  check(has(await of.getByRole('row', { name: /Jordan Placeholder/ }).first().innerText(), ['Booking removed']), "Jobs tags Jordan Placeholder's job: Booking removed");
  check((await of.getByRole('link', { name: 'Drew Sample', exact: true }).count()) === 2, 'and lists the new install at that house as a job of its own');
  await of.screenshot({ path: SHOTS + '56c-jobs-after-sync-now.png', fullPage: true });
  await of.goto(BASE + '/appointments');
  check(has(await of.locator('main').innerText(), ['Casey Example', '4:30 PM']), 'the list shows the visit at its new time');
  noConsoleErrors('Sync now');
}

step('automatic updates: two Sync nows at once run one update');
{
  await smControl({ scenario: { readyAfterPolls: 3 } });
  letSyncNowRun();
  const jobsState = () => psql("select count(*) || ':' || md5(coalesce(string_agg(row_to_json(j)::text, ',' order by j.id), '')) from jobs j");
  const jobsBefore = jobsState();
  await ap.goto(BASE + '/appointments');
  await of.goto(BASE + '/appointments');
  const before = syncAudits();
  await Promise.all([ap.getByTestId('sync-bar').getByRole('button', { name: 'Sync now' }).click(), of.getByTestId('sync-bar').getByRole('button', { name: 'Sync now' }).click()]);
  const said = async (p) => {
    const b = p.getByTestId('sync-bar');
    await b.getByText(/Updated from ServiceMinder|already running/).first().waitFor({ timeout: 90000 });
    return b.innerText();
  };
  const [a, b] = await Promise.all([said(ap), said(of)]);
  check([a, b].filter((t) => /already running/.test(t)).length === 1 && [a, b].filter((t) => /Updated from ServiceMinder/.test(t)).length === 1, 'one runs the update, the other is told one is already running');
  check(syncAudits() === before + 1, 'and one update is recorded');
  check(jobsState() === jobsBefore, 'the same bookings again: no job changes');
  await smControl({ scenario: { readyAfterPolls: 1 } });
}

step('automatic updates: ServiceMinder down, or a wrong key, is said in plain words and changes nothing');
{
  const before = apptState();
  await smControl({ scenario: { down: true } });
  letSyncNowRun();
  const audits = syncAudits();
  await of.goto(BASE + '/appointments');
  await of.getByTestId('sync-bar').getByRole('button', { name: 'Sync now' }).click();
  await of.getByText('ServiceMinder is having trouble right now (HTTP 503). Koala tries again later.').first().waitFor({ timeout: 90000 });
  await of.reload();
  check(/The \d{1,2}:\d{2}\s?[AP]M update did not work: ServiceMinder did not answer/.test(await of.getByTestId('sync-bar').innerText()), 'the Schedule page says the update did not work: ServiceMinder did not answer');
  check(/^Last updated/.test(await of.getByTestId('sync-updated').innerText()), 'and still says when it last worked');
  await smControl({ scenario: { down: false }, apiKey: 'sm-rotated-key-9999-8888' });
  // Sync now a moment after the failure: not yet (a minute after the last run), said in words.
  await of.getByTestId('sync-bar').getByRole('button', { name: 'Sync now' }).click();
  await of.getByText('one ran less than a minute ago', { exact: false }).first().waitFor({ timeout: 30000 });
  check(syncAudits() === audits + 1, 'Sync now a moment after the last run runs nothing, and says why');
  letSyncNowRun();
  await of.reload();
  await of.getByTestId('sync-bar').getByRole('button', { name: 'Sync now' }).click();
  await of.getByText('ServiceMinder did not accept the API key.', { exact: false }).first().waitFor({ timeout: 90000 });
  await of.reload();
  check(/update did not work: ServiceMinder did not accept the API key/.test(await of.getByTestId('sync-bar').innerText()), 'a wrong key: "ServiceMinder did not accept the API key", with what to do');
  check((await of.getByTestId('sync-bar').innerText()).includes('Koala does not try this key again on its own'), 'and that Koala does not try that key again on its own');
  psql("update appointment_sync_state set last_success_at = now() - interval '2 hours', last_finished_at = now() - interval '2 hours'");
  check(psql("select appointment_sync_claim('open', 3600, 300, 300) is null and appointment_sync_claim('cron', 900, 0, 300) is null") === 't', 'a refused key: no app opening and no nightly run tries it again, hours later');
  await of.screenshot({ path: SHOTS + '57-schedule-sync-error.png', fullPage: true });
  check(apptState() === before, 'no appointment changed');
  check(psql("select count(*) from audit_log where action = 'appointments.sync' and context->>'error_kind' in ('unavailable', 'bad_key')") === '2', 'both failures are audited, by kind');
  await smControl({ apiKey: SM_KEY });
  noConsoleErrors('ServiceMinder down and a wrong key');
}

// Updates check the download against the columns of the test they were turned on with: when it loses
// one, every update stops, and a good test alone changes nothing while they are on. Turn on again with
// this test (under the test) keeps them on and makes its columns the ones updates expect.
step("automatic updates: ServiceMinder's download changed: a test, then Turn on again with this test, lets updates run again");
{
  const before = apptState();
  await smControl({ scenario: { dropColumns: ['Notes'] } });
  letSyncNowRun();
  await ap.goto(BASE + '/appointments/import');
  const conn = ap.getByTestId('serviceminder-connect');
  await conn.getByRole('button', { name: 'Sync now' }).click();
  await conn.getByText("ServiceMinder's download has no Notes column any more, so nothing was updated", { exact: false }).first().waitFor({ timeout: 90000 });
  check(smState().last_error_kind === 'columns_changed' && apptState() === before, 'the update stops on the lost column: nothing changed');
  await conn.getByRole('button', { name: 'Test connection' }).click();
  const test = ap.getByTestId('serviceminder-test');
  await test.waitFor({ timeout: 90000 });
  check(has(await test.innerText(), ['Missing: Notes.', 'Turn on again with this test']), 'the test says the download has no Notes column, and offers Turn on again with this test');
  check(smState().auto_sync && smState().expected_columns.includes('Notes'), 'the test alone changes nothing: still on, still expecting Notes');
  await test.getByRole('button', { name: 'Turn on again with this test' }).click();
  await conn.getByText('Automatic updates are on. Updated from ServiceMinder:', { exact: false }).waitFor({ timeout: 90000 });
  const s = smState();
  check(s.auto_sync && s.last_status === 'ok' && !s.expected_columns.includes('Notes'), 'still on, and the update ran with the columns the test read');
  await smControl({ scenario: { dropColumns: [] } });
  noConsoleErrors('turning on again with a test');
}

step('automatic updates: opening the app runs an update once the last one is over an hour old; its background download never does');
{
  psql("update appointment_sync_state set last_success_at = now() - interval '50 minutes', last_finished_at = now() - interval '50 minutes', last_status = 'ok', last_error_kind = null, last_error = null");
  const before = syncAudits();
  // Under an hour: neither opening the field app nor its background download runs one.
  await Promise.all([page.waitForResponse((r) => r.url().endsWith('/api/field/appointments')), page.goto(BASE + '/field')]);
  await page.waitForTimeout(3000);
  check(syncAudits() === before, 'updated 50 minutes ago: opening the field app runs nothing');
  psql("update appointment_sync_state set last_success_at = now() - interval '70 minutes', last_finished_at = now() - interval '70 minutes'");
  // The background download (asked for straight away, as the phone does every minute) never starts one.
  for (let i = 0; i < 3; i++) await page.evaluate(async () => (await fetch('/api/field/appointments')).status);
  await page.waitForTimeout(3000);
  check(syncAudits() === before, "the field app's background download runs nothing, even with the last update over an hour old");
  // The server asks the database at most once a minute, so open the field app until it has.
  let ran = false;
  for (let i = 0; i < 16 && !ran; i++) {
    await Promise.all([page.waitForResponse((r) => r.url().endsWith('/api/field/appointments')), page.goto(BASE + '/field')]);
    await page.waitForTimeout(6000);
    ran = psql("select last_trigger = 'open' and last_success_at > now() - interval '2 minutes' from appointment_sync_state") === 't';
  }
  check(ran, 'the estimator opening the field app ran it (as "open")');
  check(syncAudits() === before + 1, 'once');
  await page.goto(BASE + '/field');
  await page.waitForTimeout(3000);
  check(syncAudits() === before + 1, 'and not again while it is fresh');
}

step('automatic updates: the office chooses for the names new in ServiceMinder; the update applies them');
{
  letSyncNowRun();
  await of.goto(BASE + '/appointments/import');
  const choices = of.getByTestId('serviceminder-choices');
  await choices.waitFor();
  for (const name of SM_WAITING) await choices.getByLabel(`Team member for ${name}`).selectOption('none');
  await choices.getByRole('button', { name: 'Save choices' }).click();
  await choices.getByText(`Saved your choice for ${SM_WAITING.length} names. Updated from ServiceMinder:`, { exact: false }).waitFor({ timeout: 90000 });
  check(true, 'Save choices: saved, and an update ran');
  check(
    psql(`select string_agg(name || ':' || coalesce(profile_id::text, 'nobody'), ',' order by name) from appointment_people where name in (${SM_WAITING.map((n) => `'${n}'`).join(', ')})`) ===
      SM_WAITING.map((n) => `${n}:nobody`).join(','),
    'each saved as not on the team',
  );
  check(psql(`select count(*) from audit_log where table_name = 'appointment_people' and actor_id = '${OFFICE.id}'`) !== '0', 'audited with who chose');
  check(waiting() === ' | ', `nothing waits for a choice any more (${waiting()})`);
  await of.goto(BASE + '/appointments');
  check(!(await of.getByTestId('sync-bar').innerText()).includes('Needs a choice'), 'the Schedule page no longer asks');
  noConsoleErrors('the choices for new names');
}

// ---------------------------------------------------------------- Proposals from ServiceMinder
// The franchise writes its proposals in ServiceMinder. Each automatic update reads them too, after
// the appointments (tests/mocks/serviceminder.mjs proposal/query and proposal/details, made-up
// customers, the owner's sample numbers: 4,510.00), and which proposal each booking was booked from
// (appointments/query RootProposalId). Test connection counts them, and how many installs name their
// proposal; Sync now brings them in, and the job ServiceMinder says was booked from a proposal shows
// it; the owner sees every line and the total on the job, the Jobs list the sold price, Estimates the
// open and accepted ones; a job booked by hand (none named) asks the office, whose one tap the next
// update keeps (and Remove and No proposal for this job undo and say none); the crew sees the scope
// with no price; an estimator only their own visits' customers'; ServiceMinder's proposals down never
// stops the appointments, and the status bar says so.
const SM_SAMPLE_LINES = [
  ['Fiberglass', 2700, 'Install fiberglass blown-in to R-49 1050SQFT'],
  ['Insulation Removal and Disposal', 1600, 'Remove and dispose of the old attic insulation 1050SQFT'],
  ['Home Air Sealing', 1850, 'Seal the attic bypasses and top plates'],
  ['Sales', 60, 'Baffle attic space at the eaves'],
  ['Closed Cell 2" LP', 600, 'Closed cell foam on the basement rim joists 130LNFT'],
  ['Closed Cell 2" LP', 1200, 'Closed cell foam on the crawl space walls 210SQFT'],
  ['Air Seal Rebate', -900, '20% Reduction'],
  ['R-30 Rebate', -1100, null],
  ['Rim Joist Rebate', -200, null],
  ['Foundation Wall Rebate', -600, null],
  ['Sales', -700, 'Bonus Rebate (Valid Until 12/31)'],
];
const smLine = (i, part, total, description) => ({
  Id: 880000 + i, Quantity: 1, UnitPrice: total, UnitCost: Math.round(total * 40) / 100, Discount: 0, ExtendedTotal: total, LineTax: 0,
  Taxable: false, IsInternal: false, LineDescription: description, Notes: null, SortIndex: i, Part: { Id: 990 + i, Name: part }, ProposalOption: null,
});
const smProposal = ({ id, contact, name, street, city, zip, accepted = null, date, title, lines }) => ({
  Id: id, ContactId: contact,
  Contact: { Id: contact, Name: name, Address1: street, Address2: null, City: city, State: 'PA', Zip: zip, Phone: '(555) 010-0199', Email: 'proposal.customer@example.com' },
  ClientUrl: `https://example.com/p/${id}`, Date: date ?? plusDays(today, -14), Status: accepted ? 'Accepted' : 'Open', AcceptedDate: accepted,
  ServiceId: 31, ServiceName: 'Residential Retrofit', Description: null, Duration: 480, BasePrice: 0, UnitPrice: 0, Quantity: 1, Tax: 0, Taxable: false,
  Title: title, OwnerUserId: 4242, ServiceAgentId: 77, ProposalLines: lines, ChangeOrderForProposalId: null, BundleWithProposalId: null,
  Updated: new Date().toISOString().slice(0, 19),
});
const drew = { name: 'Drew Sample', street: '11 Madeup Blvd', city: 'Sampleton', zip: '19003' };
const SM_PROPOSALS = [
  smProposal({ id: 70001, contact: 'C506', ...drew, accepted: plusDays(today, -10), title: 'Attic, basement and crawl space', lines: SM_SAMPLE_LINES.map(([p, t, d], i) => smLine(i, p, t, d)) }),
  smProposal({ id: 70010, contact: 'C012', ...drew, accepted: plusDays(today, -6), title: 'Garage attic: fiberglass', lines: [smLine(0, 'Fiberglass', 1500, 'Garage attic 600SQFT')] }),
  smProposal({ id: 70011, contact: 'C012', ...drew, accepted: plusDays(today, -3), title: 'Garage attic: cellulose', lines: [smLine(0, 'Cellulose', 1700, 'Garage attic 600SQFT')] }),
  smProposal({ id: 70020, contact: 'C505', name: 'Casey Example', street: '90 Pretend Court', city: 'Testville', zip: '19002', date: plusDays(today, -1), title: 'Attic air sealing and insulation',
    lines: [smLine(0, 'Home Air Sealing', 1250, 'Seal the attic floor'), smLine(1, 'Fiberglass', 1900, 'Attic 800SQFT')] }),
];
/** What ServiceMinder has now (a step that adds proposals keeps the ones before). */
let smProposalsNow = SM_PROPOSALS;
const jobOf = (externalId) => psql(`select job_id from job_bookings where appointment_id = '${apptId(externalId)}'`);
const proposalCalls = async () => (await smControl({})).calls.filter((c) => c.path.startsWith('/api/proposal/'));
/** Amounts of the sample that must never reach a crew: its prices, with or without a $ and cents. */
const PRICE_WORDS = /\$|2,?700|1,?600|1,?850|4,?510|-?9\d\d\.\d\d|1,?100|-200|-600|-700|1,?500|1,?700|\.00\b/;
/**
 * The page fits a 390 px phone: no sideways scroll. On a phone (isMobile) the layout viewport grows to
 * what the page needs, so scrollWidth - innerWidth is always 0 there: the width itself must stay 390.
 */
const fitsPhone = (pg) => pg.evaluate(() => window.innerWidth === 390 && document.documentElement.scrollWidth <= 390);
// The tech sheet's Price and rebates is short; every line at its price is folded under one tap: open it.
const openPriceLines = async (pg) => {
  const lines = pg.getByTestId('crew-sold-lines');
  if ((await lines.count()) && !(await lines.evaluate((d) => d.open))) await lines.locator('summary').click();
};

// ServiceMinder's own record: Drew Sample's install was booked from 70001; the install at that house
// for the other customer (90012) was booked by hand (none named).
const SM_ROOTS = { 90006: 70001, 90012: 0 };

step('proposals: Test connection counts the proposals the first update would bring, and the installs that name theirs; saves none');
{
  await smControl({ proposals: SM_PROPOSALS, roots: SM_ROOTS });
  // (The updates so far read where each booking came from too: none named yet. The test saves nothing over it.)
  const rootsNow = () => psql("select count(*) || ':' || count(root_proposal_id) from serviceminder_appointment_roots");
  const rootsBefore = rootsNow();
  await ap.goto(BASE + '/appointments/import');
  await ap.getByTestId('serviceminder-connect').getByRole('button', { name: 'Test connection' }).click();
  const tp = ap.getByTestId('serviceminder-test-proposals');
  await tp.waitFor({ timeout: 90000 });
  const t = await tp.innerText();
  check(has(t, ['3 accepted, 1 open', 'The first update would add 4 and change 0', 'Nothing was saved']), `the test counts them: "${t}"`);
  const links = await ap.getByTestId('serviceminder-test-links').innerText();
  check(/^1 of \d+ installs on these days name their ServiceMinder proposal\./.test(links) && links.includes('asks the office to choose the proposal'), `and how many installs name their proposal: "${links}"`);
  check(psql('select count(*) from serviceminder_proposals') === '0' && rootsNow() === rootsBefore && rootsBefore.endsWith(':0'), `and saves none (${rootsBefore})`);
  check((await proposalCalls()).every((c) => c.path === '/api/proposal/query' && c.rightKey && c.body.Take === 500), 'asking only for the lists (pages of 500), with the key, no details');
  noConsoleErrors('Test connection with proposals');
}

step('proposals: Sync now reads every proposal from ServiceMinder, and the job booked from one shows it');
{
  const before = apptState();
  await smControl({ proposals: SM_PROPOSALS, roots: SM_ROOTS, reset: false });
  letSyncNowRun();
  await of.goto(BASE + '/appointments');
  const bar = of.getByTestId('sync-bar');
  await bar.getByRole('button', { name: 'Sync now' }).click();
  await bar.getByText('Proposals: 4 new, 0 changed, 1 to choose on their jobs.', { exact: false }).waitFor({ timeout: 90000 });
  check(true, 'Sync now: "Proposals: 4 new, 0 changed, 1 to choose on their jobs."');
  check(apptState() === before, 'the appointments are as they were');
  check(psql('select total from serviceminder_proposals where id = 70001') === '4510.00', "the owner's sample is saved at 4,510.00");
  check(psql("select count(*) from serviceminder_proposal_lines where raw::text ilike '%cost%'") === '0', 'no line keeps a cost');
  check(psql(`select a.external_id || ':' || coalesce(r.root_proposal_id::text, '-') from serviceminder_appointment_roots r join appointments a on a.id = r.booking_id where a.external_id in ('90006', '90012') order by 1`).split('\n').join(',') === '90006:70001,90012:-', "ServiceMinder's record of where each booking came from is kept");
  check(psql(`select proposal_id || ':' || via || ':' || in_total from serviceminder_job_listed where job_id = '${jobOf('90006')}'`) === '70001:root:true', "it is on Drew Sample's booked job, booked from it");
  check(
    psql(`select string_agg(kind || ':' || proposal_id, ',' order by proposal_id) from serviceminder_job_offers where job_id = '${jobOf('90012')}'`) === 'possible:70010,possible:70011',
    'the install booked by hand: its two accepted proposals possible, never a guess',
  );
  const calls = await proposalCalls();
  check(calls.filter((c) => c.path === '/api/proposal/details').map((c) => c.body.Id).sort().join(',') === '70001,70010,70011,70020', 'each proposal\'s lines from its details, once');
  check(psql('select last_status from serviceminder_proposal_sync') === 'ok', 'the read is recorded: ok');
  const ctx = psql("select string_agg(context::text, ' ') from audit_log where action like 'serviceminder.proposal%'");
  check(!/Sample|Example|example\.com|Madeup|Pretend|555|4510|2700/.test(ctx), `audited with counts only: ${ctx}`);
  await of.reload();
  check(/^Proposals last read \d{1,2}:\d{2}\s?[AP]M/.test(await of.getByTestId('sync-proposals').innerText()), 'the Schedule page says when the proposals were last read');
  noConsoleErrors('Sync now with proposals');
}

step("proposals: the owner sees what was sold on the job: every line, rebates as negatives, the 4,510.00 total, the customer's copy");
{
  await ap.goto(BASE + `/jobs/${jobOf('90006')}`);
  const card = ap.locator('section[aria-labelledby="sold-title"]');
  await card.waitFor();
  const t = await card.innerText();
  check(
    has(t, ['Attic, basement and crawl space', 'Accepted', 'Residential Retrofit', 'Fiberglass', 'Insulation Removal and Disposal', 'Home Air Sealing', 'Air Seal Rebate', 'R-30 Rebate', 'Rim Joist Rebate', 'Foundation Wall Rebate', 'Bonus Rebate (Valid Until 12/31)', '$2,700.00', '-$900.00', '-$1,100.00', '-$700.00']),
    'every line, Item, Description and Price, the rebates as negatives',
  );
  check((await card.getByTestId('proposal-total').innerText()) === '$4,510.00', 'the total: $4,510.00');
  check((await card.getByTestId('proposal-customer-link').getAttribute('href')) === 'https://example.com/p/70001', "a button opens the customer's copy");
  check(has(t, ['Booked from this proposal in ServiceMinder']), 'and says ServiceMinder says the job was booked from it');
  check(has(await ap.locator('main').innerText(), ['Sold in ServiceMinder', '$4,510.00']), 'and About this job says what it was sold for');
  await ap.screenshot({ path: SHOTS + '60-job-sold-in-serviceminder.png', fullPage: true });
  // On a phone, in the dark: nothing runs off the side.
  const darkx = await browser.newContext({ ...phone, colorScheme: 'dark' });
  await darkx.addCookies([sessionCookie(OWNER)]);
  const dk = await darkx.newPage();
  watchErrors(dk, 'OWNER-PHONE');
  await dk.goto(BASE + `/jobs/${jobOf('90006')}`);
  await dk.getByTestId('sold-in-serviceminder').waitFor();
  check(await fitsPhone(dk), 'on a 390 px phone in dark mode nothing runs off the side');
  await dk.screenshot({ path: SHOTS + '60a-job-sold-phone-dark.png', fullPage: true });
  await dk.goto(BASE + '/estimates');
  await dk.getByTestId('serviceminder-proposals').waitFor();
  check(await fitsPhone(dk), 'and the Estimates list too');
  await dk.screenshot({ path: SHOTS + '60b-estimates-from-serviceminder-phone-dark.png', fullPage: true });
  await dk.goto(BASE + '/jobs');
  await dk.getByRole('heading', { name: 'Jobs', level: 1 }).waitFor();
  check(await fitsPhone(dk), 'and the Jobs list too, with its sold prices and "Choose the proposal"');
  await darkx.close();
  await ap.goto(BASE + '/jobs');
  await ap.getByRole('heading', { name: 'Jobs', level: 1 }).waitFor();
  const price = ap.locator('table [data-testid="sold-in-serviceminder-price"]').first();
  check(has(await price.innerText(), ['$4,510', 'ServiceMinder']), 'the Jobs list shows the sold price, from ServiceMinder');
  check((await ap.getByText('Choose the proposal', { exact: true }).count()) > 0, 'and the job booked by hand says "Choose the proposal"');
  noConsoleErrors('the job sold in ServiceMinder');
}

// Rebate revenue (the owner's decision, 2026-12-23): Energize Delaware pays the business the rebates a
// ServiceMinder proposal takes off the customer's price. The customer's total stays what it is on
// every screen and paper; the owner and the office also read what the program pays and the job's
// revenue (the sample: 4,510.00 + 3,500.00 = 8,010.00, the 700.00 "Bonus Rebate" under Sales
// included: the program pays it too). The owner says which lines the program pays on Admin > Rebate programs.
/** Where the screenshots for the owner go (made-up data only), beside the run's own. */
const REBATE_SHOTS = (process.env.REBATE_SHOTS ?? SHOTS).replace(/\/?$/, '/');
const jobMoneyNow = (job) => psql(`select sold_total || '|' || program_rebates || '|' || sales_tax || '|' || revenue from serviceminder_job_revenue(array['${job}']::uuid[])`);
step("rebate revenue: the job page and Jobs count what Energize Delaware pays on top of the customer's 4,510.00; the owner says which lines the program pays");
{
  const job = jobOf('90006');
  check(jobMoneyNow(job) === '4510.00|3500.00|0.00|8010.00', `the database, read by Jobs and the job page alike: the customer pays 4,510.00, the program 3,500.00, revenue 8,010.00 (${jobMoneyNow(job)})`);
  await ap.goto(BASE + `/jobs/${job}`);
  const card = ap.locator('section[aria-labelledby="sold-title"]');
  await card.waitFor();
  const summary = (await card.getByTestId('sold-revenue').innerText()).replace(/\s+/g, ' ');
  check(summary === 'Customer pays $4,510.00 Energize Delaware pays $3,500.00 Job revenue $8,010.00', `under the sold price: "${summary}"`);
  check((await card.getByTestId('proposal-total').innerText()) === '$4,510.00', "the proposal's total is still the customer's: $4,510.00");
  const tagged = await card.locator('tr[data-line]').filter({ hasText: 'Energize Delaware pays us' }).evaluateAll((trs) => trs.map((tr) => tr.getAttribute('data-line')).join(','));
  check(tagged === 'l6,l7,l8,l9,l10', `each of the four rebate lines, and the "Bonus Rebate" under Sales, says "Energize Delaware pays us" (${tagged})`);
  check((await ap.getByTestId('job-revenue').innerText()) === '$8,010', 'the Costs card counts the job\'s revenue: $8,010');
  check((await ap.getByTestId('job-revenue-includes').innerText()) === 'Includes $3,500 that Energize Delaware pays.', 'and says "Includes $3,500 that Energize Delaware pays."');
  check((await ap.getByTestId('job-revenue-tax').count()) === 0, 'with no sales tax in the price (Delaware has none) the Costs card says nothing about tax');
  check(has(await ap.locator('main').innerText(), ['Sold in ServiceMinder', '$4,510.00']), 'About this job still says what the customer pays');
  await ap.screenshot({ path: REBATE_SHOTS + 'rebate-job-page-desktop-light.png', fullPage: true });
  await card.screenshot({ path: REBATE_SHOTS + 'rebate-job-sold-card-desktop-light.png' });
  // On a 390 px phone, light: the summary and the tags fit.
  const lightx = await browser.newContext({ ...phone, colorScheme: 'light' });
  await lightx.addCookies([sessionCookie(OWNER)]);
  const lp = await lightx.newPage();
  watchErrors(lp, 'OWNER-PHONE');
  await lp.goto(BASE + `/jobs/${job}`);
  await lp.getByTestId('sold-revenue').waitFor();
  check(await fitsPhone(lp), 'on a 390 px phone the summary and the tags fit: nothing runs off the side');
  await lp.screenshot({ path: REBATE_SHOTS + 'rebate-job-page-390-light.png', fullPage: true });
  await lp.locator('section[aria-labelledby="sold-title"]').screenshot({ path: REBATE_SHOTS + 'rebate-job-sold-card-390-light.png' });
  // The same page in the dark theme.
  await lp.emulateMedia({ colorScheme: 'dark' });
  check((await lp.getByTestId('sold-revenue').innerText()).replace(/\s+/g, ' ') === summary, 'in the dark theme the phone shows the same summary');
  await lp.screenshot({ path: REBATE_SHOTS + 'rebate-job-page-390-dark.png', fullPage: true });
  await lp.emulateMedia({ colorScheme: 'light' });
  await lp.goto(BASE + '/jobs');
  await lp.getByRole('heading', { name: 'Jobs', level: 1 }).waitFor();
  check(await fitsPhone(lp) && (await lp.getByTestId('program-pays').first().innerText()).replace(/\s+/g, ' ').includes('+ $3,500 Energize Delaware'), 'and the Jobs list too, "+ $3,500 Energize Delaware" beside the price');
  await lp.screenshot({ path: REBATE_SHOTS + 'rebate-jobs-list-390-light.png', fullPage: true });
  await lightx.close();

  // The Jobs list: the customer's price on the row, what the program pays beside it, the figures at revenue.
  await ap.goto(BASE + '/jobs');
  await ap.getByRole('heading', { name: 'Jobs', level: 1 }).waitFor();
  const price = (await ap.locator('table [data-testid="sold-in-serviceminder-price"]').first().innerText()).replace(/\s+/g, ' ');
  check(has(price, ['$4,510', 'ServiceMinder', '+ $3,500 Energize Delaware']) && !price.includes('8,010'), `the row keeps the customer's price and adds what the program pays: "${price}"`);
  // In the table the price column is narrow: the price and what the program pays stay inside their cell.
  const insideCell = await ap.evaluate(() => {
    const cell = document.querySelector('table [data-testid="program-pays"]').closest('td').getBoundingClientRect();
    return [...document.querySelectorAll('table [data-testid="sold-in-serviceminder-price"] span')].every((el) => {
      const r = el.getBoundingClientRect();
      return r.width === 0 || (r.left >= cell.left - 0.5 && r.right <= cell.right + 0.5);
    });
  });
  check(insideCell, 'the price and "+ $3,500 Energize Delaware" stay inside the Price column of the table');
  const figures = (await ap.locator('main').innerText()).replace(/\s+/g, ' ');
  check(/\$[\d,]+ signed work, \$3,500 of it from Energize Delaware/.test(figures), 'the figures for open jobs say how much of the signed work comes from Energize Delaware');
  check(figures.includes('plus the rebates Energize Delaware pays you for it'), 'and the note under them says a ServiceMinder job counts what its customer pays plus those rebates');
  // The total of the stage is the sum of what its rows show (each price plus what the program pays).
  const stageSum = await ap.evaluate((href) => {
    const money = (t) => Number(t.replace(/[^0-9.]/g, ''));
    const rows = [...document.querySelector(`table a[href="${href}"]`).closest('section').querySelectorAll('tbody tr')];
    return rows.reduce((sum, tr) => {
      const priceEl = tr.querySelector('td:last-child .gauge-m');
      const program = tr.querySelector('[data-testid=program-pays] .whitespace-nowrap');
      return sum + Math.round(((priceEl ? money(priceEl.innerText) : 0) + (program ? money(program.innerText) : 0)) * 100);
    }, 0) / 100;
  }, `/jobs/${job}`);
  const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: Number.isInteger(stageSum) ? 0 : 2, maximumFractionDigits: 2 }).format(stageSum);
  check(stageSum >= 8010 && figures.includes(`${usd} signed work, $3,500 of it from Energize Delaware`), `that stage's signed work is what its rows show, added up: each price plus what the program pays (${usd})`);
  await ap.screenshot({ path: REBATE_SHOTS + 'rebate-jobs-list-desktop-light.png', fullPage: true });

  // A change order booked on a job of its own takes back a rebate given on a proposal Koala does not
  // have. For this check alone the job's proposal is made that change order (written straight to the
  // database, with a line that adds 100.00 under a rebate part), then put back as it was.
  psql(
    `insert into serviceminder_proposal_lines select (jsonb_populate_record(l, '{"line_no": 41, "line_id": null, "part_name": "Air Seal Rebate", "description": "Rebate taken back", "line_total": 100.00, "unit_price": 100.00}')).* from serviceminder_proposal_lines l where l.proposal_id = 70001 and l.line_no = 10`,
  );
  psql('update serviceminder_proposals set total = 4610.00, change_order_for = 79999 where id = 70001');
  check(
    psql(`select sold_total || '|' || coalesce(program_rebates::text, '-') || '|' || coalesce(revenue::text, '-') || '|' || waits_for from serviceminder_job_revenue(array['${job}']::uuid[])`) === '4610.00|-|-|79999',
    'while the proposal it changes is not read, what the program pays and the revenue are not known, only what the customer pays',
  );
  await ap.goto(BASE + `/jobs/${job}`);
  await card.waitFor();
  check(
    has(await card.getByTestId('revenue-waits').innerText(), ['A change order on this job may take back a rebate given on proposal #79999, and Koala does not have that proposal’s lines yet.']) &&
      (await card.getByTestId('sold-revenue').count()) === 0 && (await ap.getByTestId('job-revenue').innerText()) === 'Not known yet',
    'the job page says why its revenue is not known yet, and the Costs card shows no number',
  );
  await ap.screenshot({ path: REBATE_SHOTS + 'rebate-job-page-revenue-waits-desktop-light.png', fullPage: true });
  await ap.goto(BASE + '/jobs');
  await ap.getByRole('heading', { name: 'Jobs', level: 1 }).waitFor();
  check((await ap.locator('table [data-testid="revenue-waits"]').first().innerText()) === 'Revenue not known yet' && has((await ap.locator('main').innerText()).replace(/\s+/g, ' '), ['A job marked Revenue not known yet counts only what its customer pays']), 'and Jobs marks the row and says what the figures count');
  {
    const wx = await browser.newContext({ ...phone, colorScheme: 'light' });
    await wx.addCookies([sessionCookie(OWNER)]);
    const wp = await wx.newPage();
    watchErrors(wp, 'OWNER-PHONE');
    await wp.goto(BASE + `/jobs/${job}`);
    await wp.getByTestId('revenue-waits').waitFor();
    check(await fitsPhone(wp), 'the sentence fits a 390 px phone');
    await wp.screenshot({ path: REBATE_SHOTS + 'rebate-job-page-revenue-waits-390-light.png', fullPage: true });
    await wp.goto(BASE + '/jobs');
    await wp.getByTestId('revenue-waits').first().waitFor();
    check(await fitsPhone(wp), 'and so does the Jobs list');
    await wx.close();
  }
  psql('delete from serviceminder_proposal_lines where proposal_id = 70001 and line_no = 41');
  psql('update serviceminder_proposals set total = 4510.00, change_order_for = null where id = 70001');
  check(jobMoneyNow(job) === '4510.00|3500.00|0.00|8010.00', `put back as it was (${jobMoneyNow(job)})`);

  // Admin > Rebate programs: each rebate or discount part seen, the rule's answer chosen.
  await ap.goto(BASE + '/admin/rebates');
  const lines = ap.locator('section[aria-labelledby="rebate-lines-title"]');
  await lines.waitFor();
  const partRow = (key) => lines.locator(`fieldset[data-rebate-part="${key}"]`);
  const chosen = (key) => partRow(key).locator('input[type=radio]:checked').getAttribute('value');
  const listed = await lines.locator('fieldset[data-rebate-part]').evaluateAll((fs) => fs.map((f) => f.getAttribute('data-rebate-part')).join(','));
  check(listed === 'air seal rebate,foundation wall rebate,r-30 rebate,rim joist rebate,sales: rebate', `the card lists the rebate and discount parts Koala has seen, never a part of work, Sales last (${listed})`);
  check(has(await partRow('air seal rebate').innerText(), ['Air Seal Rebate', 'Takes money off on 1 proposal', 'The program pays us this', 'Our own discount']) && (await chosen('air seal rebate')) === 'program', 'a rebate part starts as "The program pays us this"');
  check(has(await partRow('sales: rebate').innerText(), ['Sales lines that say “rebate”', 'Takes money off on 1 proposal']) && (await chosen('sales: rebate')) === 'program', 'the Sales lines that say "rebate" are a row of their own and start as "The program pays us this"');
  check(
    has((await lines.innerText()).replace(/\s+/g, ' '), ['Each row below is a part with lines that take money off. The choice is for those lines only, never for the work written under the same part.']),
    'the card says each row is a part with lines that take money off, and that the choice is for those lines only',
  );
  check(
    has((await lines.innerText()).replace(/\s+/g, ' '), ['Tell it here which lines are which.', 'A choice you change here changes every job’s revenue, past and finished jobs too.', 'On a change order, work added or taken off is not counted as a rebate, and a rebate taken back comes off what the program pays. A Sales line that says “rebate” can be read as a rebate even when it is work, so leave that word out of a line that is work.']),
    'the owner is asked to say which lines are which, and the card says a changed choice changes past jobs too, and to leave the word rebate out of Sales lines that are work',
  );
  check((await lines.getByLabel('Who pays you the rebates').inputValue()) === 'Energize Delaware', 'who pays the rebates: Energize Delaware');
  // The owner says the R-30 Rebate is the business's own discount: the job follows at once.
  await partRow('r-30 rebate').getByText('Our own discount', { exact: true }).click();
  await lines.getByRole('button', { name: 'Save rebate lines' }).click();
  await lines.getByText('Saved. Every job’s revenue follows these choices now, past and finished jobs too.').waitFor({ timeout: 15000 });
  check(psql("select value->'parts'->>'r-30 rebate' from app_settings where key = 'rebate_revenue'") === 'own', "the owner's choice is saved");
  check(psql("select count(*) from audit_log where table_name = 'app_settings' and row_id = 'rebate_revenue' and actor_id = '11111111-1111-4111-8111-111111111111'") !== '0', 'and audited with who made it');
  check(jobMoneyNow(job) === '4510.00|2400.00|0.00|6910.00', `the job's revenue follows: 4,510.00 + 2,400.00 = 6,910.00 (${jobMoneyNow(job)})`);
  await ap.reload();
  await lines.waitFor();
  check((await chosen('r-30 rebate')) === 'own' && has(await partRow('r-30 rebate').innerText(), ['Your choice']), 'the card shows the choice as the owner\'s own');
  await ap.screenshot({ path: REBATE_SHOTS + 'rebate-programs-page-desktop-light.png', fullPage: true });
  await lines.screenshot({ path: REBATE_SHOTS + 'rebate-programs-lines-card-desktop-light.png' });
  await of.goto(BASE + `/jobs/${job}`);
  const ofSummary = (await of.getByTestId('sold-revenue').innerText()).replace(/\s+/g, ' ');
  check(ofSummary === 'Customer pays $4,510.00 Energize Delaware pays $2,400.00 Job revenue $6,910.00', `the office reads the same on the job: "${ofSummary}"`);
  check((await of.locator('section[aria-labelledby="sold-title"] tr[data-line]').filter({ hasText: 'Energize Delaware pays us' }).count()) === 4, 'four rebate lines are the program\'s now');
  // The office reads the card and changes nothing.
  await of.goto(BASE + '/admin/rebates');
  const ofLines = of.locator('section[aria-labelledby="rebate-lines-title"]');
  await ofLines.waitFor();
  check((await ofLines.getByRole('button', { name: 'Save rebate lines' }).count()) === 0 && (await ofLines.locator('fieldset[data-rebate-part="r-30 rebate"] input[type=radio]:checked').isDisabled()), 'the office reads the same choices and cannot change them');
  check(
    has(await ofLines.locator('fieldset[data-rebate-part="r-30 rebate"]').innerText(), ['The owner’s choice']) && !has(await ofLines.innerText(), ['Your choice']),
    'and reads the changed choice as "The owner’s choice", never as its own',
  );
  {
    const officeCard = (await ofLines.innerText()).replace(/\s+/g, ' ');
    check(has(officeCard, ['The owner says here which lines are which.']) && !has(officeCard, ['Tell it here']), 'the office, who saves nothing here, reads "The owner says here which lines are which", never "Tell it here"');
  }
  // With no rebate or discount line read yet, the card never points at rows that are not there. For
  // this check alone every line that takes money off is set aside (as an option not chosen is), then
  // put back as it was.
  {
    psql('create table e2e_lines_set_aside as select proposal_id, line_no from serviceminder_proposal_lines where line_total < 0 and counted');
    psql('update serviceminder_proposal_lines l set counted = false from e2e_lines_set_aside x where x.proposal_id = l.proposal_id and x.line_no = l.line_no');
    check(psql('select count(*) from serviceminder_rebate_parts()') === '0', 'no rebate or discount line is left to list');
    for (const [who, pg, card] of [['the owner', ap, lines], ['the office', of, ofLines]]) {
      await pg.reload();
      await card.waitFor();
      const t = (await card.innerText()).replace(/\s+/g, ' ');
      check(
        has(t, ['Koala has not read a ServiceMinder proposal with a rebate or a discount line yet.', 'Koala adds the rebates the program pays you to each job’s revenue on Jobs and on the job’s page.']) &&
          !has(t, ['Each row below']) && !has(t, ['which lines are which']) && (await card.locator('fieldset[data-rebate-part]').count()) === 0,
        `with no line to choose for, ${who} reads no "Each row below" and no "which lines are which": "${t.slice(0, 420)}"`,
      );
    }
    await lines.screenshot({ path: REBATE_SHOTS + 'rebate-programs-no-lines-yet-desktop-light.png' });
    {
      const ex = await browser.newContext({ ...phone, colorScheme: 'light' });
      await ex.addCookies([sessionCookie(OWNER)]);
      const ep = await ex.newPage();
      watchErrors(ep, 'OWNER-PHONE');
      await ep.goto(BASE + '/admin/rebates');
      const ec = ep.locator('section[aria-labelledby="rebate-lines-title"]');
      await ec.waitFor();
      check(!has(await ec.innerText(), ['Each row below']) && (await fitsPhone(ep)), 'the same on a 390 px phone, and the page is no wider than the phone');
      await ec.screenshot({ path: REBATE_SHOTS + 'rebate-programs-no-lines-yet-390-light.png' });
      await ex.close();
    }
    psql('update serviceminder_proposal_lines l set counted = true from e2e_lines_set_aside x where x.proposal_id = l.proposal_id and x.line_no = l.line_no');
    psql('drop table e2e_lines_set_aside');
    check(jobMoneyNow(job) === '4510.00|2400.00|0.00|6910.00', `the lines are put back as they were (${jobMoneyNow(job)})`);
    await ap.reload();
    await lines.waitFor();
    await of.reload();
    await ofLines.waitFor();
    check((await lines.locator('fieldset[data-rebate-part]').count()) === 5, 'and the card lists its five rows again');
  }
  // A name with markup signs is refused in plain words; the saved name stays.
  await lines.getByLabel('Who pays you the rebates').fill('<b>Energize</b> Delaware');
  await lines.getByRole('button', { name: 'Save rebate lines' }).click();
  await lines.getByText('Use only letters, numbers, spaces and plain punctuation in the name of who pays the rebates (no < or >).').waitFor({ timeout: 15000 });
  check(psql("select value->>'payer' from app_settings where key = 'rebate_revenue'") === 'Energize Delaware', 'a name with < or > is refused and the saved name stays');
  // A name made only of a "filler" letter that draws nothing (U+3164) is refused the same way: the
  // app never shows a blank where the program's name should be.
  await lines.getByLabel('Who pays you the rebates').fill('\u3164');
  await lines.getByRole('button', { name: 'Save rebate lines' }).click();
  await lines.getByText('Use only letters, numbers, spaces and plain punctuation in the name of who pays the rebates (no < or >).').waitFor({ timeout: 15000 });
  check(psql("select value->>'payer' from app_settings where key = 'rebate_revenue'") === 'Energize Delaware', 'a name that is only an invisible filler letter is refused and the saved name stays');
  await lines.getByLabel('Who pays you the rebates').fill('Energize Delaware');
  // On a 390 px phone the answer to Save sits under the button when there is no room beside it: a
  // refusal and "Saved." read as sentences, never as a column a word or two wide. And a generic name
  // the owner types ("The rebate program") is saved as typed, never answered "Saved" with the old name kept.
  {
    const px = await browser.newContext({ ...phone, colorScheme: 'light' });
    await px.addCookies([sessionCookie(OWNER)]);
    const pp = await px.newPage();
    watchErrors(pp, 'OWNER-PHONE');
    await pp.goto(BASE + '/admin/rebates');
    const card = pp.locator('section[aria-labelledby="rebate-lines-title"]');
    await card.waitFor();
    const widthOf = async (text) => {
      const said = card.getByText(text);
      await said.waitFor({ timeout: 15000 });
      return Math.round((await said.boundingBox()).width);
    };
    await card.getByLabel('Who pays you the rebates').fill('<b>x</b>');
    await card.getByRole('button', { name: 'Save rebate lines' }).click();
    const refusalWidth = await widthOf('Use only letters, numbers, spaces and plain punctuation in the name of who pays the rebates (no < or >).');
    check(refusalWidth >= 200, `on a 390 px phone the refusal reads as a sentence under the button, not a thin column beside it (${refusalWidth} px wide)`);
    await card.getByLabel('Who pays you the rebates').fill('The rebate program');
    await card.getByRole('button', { name: 'Save rebate lines' }).click();
    const savedWidth = await widthOf('Saved. Every job’s revenue follows these choices now, past and finished jobs too.');
    check(savedWidth >= 200, `and so does "Saved. ..." (${savedWidth} px wide)`);
    check(psql("select value->>'payer' from app_settings where key = 'rebate_revenue'") === 'The rebate program', 'the generic name "The rebate program" is saved as the owner typed it');
    check(await fitsPhone(pp), 'and the page is no wider than the phone');
    await card.locator('form').screenshot({ path: REBATE_SHOTS + 'rebate-programs-saved-390-light.png' });
    await pp.goto(BASE + `/jobs/${job}`);
    await pp.getByTestId('sold-revenue').waitFor();
    check(has((await pp.getByTestId('sold-revenue').innerText()).replace(/\s+/g, ' '), ['The rebate program pays $2,400.00']), 'the job page says "The rebate program pays" at once');
    await pp.goto(BASE + '/admin/rebates');
    await card.waitFor();
    await card.getByLabel('Who pays you the rebates').fill('Energize Delaware');
    await card.getByRole('button', { name: 'Save rebate lines' }).click();
    await waitForDb("select value->>'payer' from app_settings where key = 'rebate_revenue'", 'Energize Delaware', 'and the owner puts Energize Delaware back');
    await pp.screenshot({ path: REBATE_SHOTS + 'rebate-programs-page-390-light.png', fullPage: true });
    await px.close();
  }
  // The lines under Sales are two rows, each switched on its own. For this step alone the proposal gets
  // a coupon under Sales beside its "Bonus Rebate" (-50.00, written straight to the database as an
  // update would save it, the customer's total with it), then loses it again.
  psql(
    `insert into serviceminder_proposal_lines select (jsonb_populate_record(l, '{"line_no": 40, "line_id": null, "part_name": "Sales", "description": "Neighbor coupon", "line_total": -50.00, "unit_price": -50.00}')).* from serviceminder_proposal_lines l where l.proposal_id = 70001 and l.line_no = 10`,
  );
  psql('update serviceminder_proposals set total = 4460.00 where id = 70001');
  check(jobMoneyNow(job) === '4460.00|2400.00|0.00|6860.00', `side by side under Sales: the bonus rebate is the program's, the coupon the business's own discount (${jobMoneyNow(job)})`);
  await ap.reload();
  await lines.waitFor();
  const oneLine = async (key) => (await partRow(key).innerText()).replace(/\s+/g, ' ');
  check(
    has(await oneLine('sales: rebate'), ['Sales lines that say “rebate”', 'such as “Bonus Rebate (Valid until 12/31)”']) && (await chosen('sales: rebate')) === 'program' &&
      has(await oneLine('sales'), ['Other Sales lines (your own discounts)', 'do not say “rebate”, such as a coupon or a price cut']) && (await chosen('sales')) === 'own',
    `the card has a row for each: "${await oneLine('sales: rebate')}" and "${await oneLine('sales')}"`,
  );
  await lines.screenshot({ path: REBATE_SHOTS + 'rebate-programs-two-sales-rows-desktop-light.png' });
  {
    const sx = await browser.newContext({ ...phone, colorScheme: 'light' });
    await sx.addCookies([sessionCookie(OWNER)]);
    const sp = await sx.newPage();
    watchErrors(sp, 'OWNER-PHONE');
    await sp.goto(BASE + '/admin/rebates');
    const sc = sp.locator('section[aria-labelledby="rebate-lines-title"]');
    await sc.waitFor();
    check(await fitsPhone(sp), 'and the card with both rows fits a 390 px phone');
    await sc.screenshot({ path: REBATE_SHOTS + 'rebate-programs-two-sales-rows-390-light.png' });
    await sx.close();
  }
  await ap.goto(BASE + `/jobs/${job}`);
  {
    const sold = ap.locator('section[aria-labelledby="sold-title"]');
    await sold.waitFor();
    check(
      has(await sold.locator('tr[data-line="l10"]').innerText(), ['Bonus Rebate', 'Energize Delaware pays us']) && !/pays us/i.test(await sold.locator('tr[data-line="l40"]').innerText()),
      'on the job page the bonus rebate says "Energize Delaware pays us" and the coupon does not',
    );
  }
  await ap.goto(BASE + '/admin/rebates');
  await lines.waitFor();
  // The owner says the bonus rebate is the business's own: only that row changes. Then back.
  await partRow('sales: rebate').getByText('Our own discount', { exact: true }).click();
  await lines.getByRole('button', { name: 'Save rebate lines' }).click();
  await waitForDb("select value->'parts'->>'sales: rebate' from app_settings where key = 'rebate_revenue'", 'own', 'the owner says the bonus rebates under Sales are the business\'s own');
  check(jobMoneyNow(job) === '4460.00|1700.00|0.00|6160.00', `the bonus is then no revenue: 2,400.00 - 700.00 from the program (${jobMoneyNow(job)})`);
  await ap.reload();
  await lines.waitFor();
  await partRow('sales: rebate').getByText('The program pays us this', { exact: true }).click();
  // The owner says the program pays the other Sales lines too: that row stops calling them "your own
  // discounts" and says what that counts; the 50.00 coupon is then in the job's revenue. Then back.
  await partRow('sales').getByText('The program pays us this', { exact: true }).click();
  await lines.getByRole('button', { name: 'Save rebate lines' }).click();
  await waitForDb("select (value->'parts'->>'sales: rebate') || ' ' || (value->'parts'->>'sales') from app_settings where key = 'rebate_revenue'", 'program program', 'the owner says the program pays both kinds of Sales line');
  await ap.reload();
  await lines.waitFor();
  const salesRow = await oneLine('sales');
  check(
    has(salesRow, [
      'Other Sales lines',
      'Your choice',
      'They are set as paid by the program, so every coupon and price cut under Sales is counted as a rebate it pays you. On a change order, one of these lines is counted only when the proposal has no Sales work it could be taking off.',
    ]) && !has(salesRow, ['your own discounts']),
    `the Sales row no longer says "your own discounts" once the program pays them: "${salesRow}"`,
  );
  check(jobMoneyNow(job) === '4460.00|2450.00|0.00|6910.00', `the coupon counts as the program's while that holds: 2,400.00 + 50.00 (${jobMoneyNow(job)})`);
  await ap.screenshot({ path: REBATE_SHOTS + 'rebate-programs-sales-program-desktop-light.png', fullPage: true });
  await partRow('sales').getByText('Our own discount', { exact: true }).click();
  await lines.getByRole('button', { name: 'Save rebate lines' }).click();
  await waitForDb("select value->'parts'->>'sales' from app_settings where key = 'rebate_revenue'", 'own', 'and puts the other Sales lines back to "Our own discount"');
  await ap.reload();
  await lines.waitFor();
  check(has(await partRow('sales').innerText(), ['Other Sales lines (your own discounts)']), 'the row says "Other Sales lines (your own discounts)" again');
  psql('delete from serviceminder_proposal_lines where proposal_id = 70001 and line_no = 40');
  psql('update serviceminder_proposals set total = 4510.00 where id = 70001');
  check(jobMoneyNow(job) === '4510.00|2400.00|0.00|6910.00', 'the coupon is taken out again');
  await ap.reload();
  await lines.waitFor();
  // A name that is one long unbroken word (a web address, 60 characters): it wraps inside the Jobs
  // figures and their note on a 390 px phone, never cut off, never wider than the phone.
  const longName = 'www.' + 'energyprogram'.repeat(4) + '.org';
  await lines.getByLabel('Who pays you the rebates').fill(longName);
  await lines.getByRole('button', { name: 'Save rebate lines' }).click();
  await waitForDb("select value->>'payer' from app_settings where key = 'rebate_revenue'", longName, 'the owner names the payer with one long unbroken word (60 characters)');
  {
    const lx = await browser.newContext({ ...phone, colorScheme: 'light' });
    await lx.addCookies([sessionCookie(OWNER)]);
    const lp = await lx.newPage();
    watchErrors(lp, 'OWNER-PHONE');
    await lp.goto(BASE + '/jobs');
    await lp.getByRole('heading', { name: 'Jobs', level: 1 }).waitFor();
    const strip = lp.locator('section[aria-label="Figures for open jobs"]');
    check(has(await strip.innerText(), [`of it from ${longName}`, `plus the rebates ${longName} pays you`]), 'the Jobs figures and their note carry the long name');
    const cut = await strip.evaluate((el) => {
      const dl = el.querySelector('dl');
      return dl.scrollWidth > dl.clientWidth || [...el.querySelectorAll('dd, p')].some((x) => x.scrollWidth > x.clientWidth + 1);
    });
    check(!cut && (await fitsPhone(lp)), 'on a 390 px phone the long name wraps inside the figures and the note: nothing is cut off and the page is no wider than the phone');
    await lp.screenshot({ path: REBATE_SHOTS + 'rebate-jobs-list-long-name-390-light.png', fullPage: true });
    await lp.goto(BASE + `/jobs/${job}`);
    await lp.getByTestId('sold-revenue').waitFor();
    check(await fitsPhone(lp), 'and the job page fits with that name too');
    await lx.close();
  }
  await ap.reload();
  await lines.waitFor();
  await lines.getByLabel('Who pays you the rebates').fill('Energize Delaware');
  await lines.getByRole('button', { name: 'Save rebate lines' }).click();
  await waitForDb("select value->>'payer' from app_settings where key = 'rebate_revenue'", 'Energize Delaware', 'the owner puts the name back: Energize Delaware');
  await ap.reload();
  await lines.waitFor();
  // Back to the rule's answer.
  await partRow('r-30 rebate').getByText('The program pays us this', { exact: true }).click();
  await lines.getByRole('button', { name: 'Save rebate lines' }).click();
  await waitForDb("select value->'parts'->>'r-30 rebate' from app_settings where key = 'rebate_revenue'", 'program', 'the owner puts the R-30 Rebate back to "The program pays us this"');
  check(jobMoneyNow(job) === '4510.00|3500.00|0.00|8010.00', 'and the job is back to 8,010.00');
  check(psql('select total from serviceminder_proposals where id = 70001') === '4510.00', "the proposal itself never changed: the customer's 4,510.00");
  noConsoleErrors('rebate revenue');
}

step('quote check: the owner alone sees what each ServiceMinder quote leaves after job costs; a typed size, a note, Leave out, its own settings; nothing else moves');
{
  // Four more made-up quotes, taken away again at the end of the step.
  const q = (s) => `'${s.replace(/'/g, "''")}'`;
  const addQuote = (id, name, days, accepted, lines) => {
    psql(
      `insert into serviceminder_proposals (id, contact_id, customer_name, street, city, state, zip, proposal_date, status, accepted_on, is_open, title, service_price, tax, total, lines_read, head_hash, lines_hash)
       values (${id}, 'QX${id}', ${q(name)}, '${id - 79000} Invented Way', 'Testville', 'DE', '19700', current_date - ${days}, '${accepted ? 'Accepted' : 'Open'}', ${accepted ? 'current_date' : 'null'}, ${!accepted}, 'Insulation', 0, 0, ${lines.reduce((a, l) => a + l[2], 0)}, true, md5('${id}'), md5('${id}'))`,
    );
    lines.forEach(([part, words, total], i) =>
      psql(`insert into serviceminder_proposal_lines (proposal_id, line_no, line_id, part_name, description, quantity, unit_price, line_total) values (${id}, ${i}, ${id * 10 + i}, ${q(part)}, ${q(words)}, 1, ${total}, ${total})`),
    );
  };
  addQuote(79001, 'Morgan Example', 1, true, [['Fiberglass', 'Install fiberglass blown-in insulation to achieve up to R-49. Adding on average R-30 to existing. 1320SqFt total', 4100], ['R-30 Rebate', '', -1100], ['Attic-Hatch Master', 'Hatch cover', 200]]);
  addQuote(79002, 'Riley Pretend', 2, false, [['Insulation Removal and Disposal', 'Remove and dispose of the old insulation 1380SQFT', 1200]]);
  addQuote(79003, 'Avery Madeup', 3, false, [['Closed Cell 2" LP', 'High pressure spray foam. Installed to basement rim joists 140LNFT', 600]]);
  addQuote(79004, 'Jordan Testcase', 4, false, [['Cellulose', 'Adding R-30 to 382 SQFT of lower attic. Also adding R-30 to 1042SQFT', 2900]]);
  // Everything that must not move: Pricing, estimates and their quotes, jobs, ServiceMinder's proposals.
  const others = () =>
    ['app_settings', 'crews', 'materials', 'coefficients', 'estimates', 'jobs', 'serviceminder_proposals', 'serviceminder_proposal_lines']
      .map((t) => psql(`select coalesce(md5(string_agg(x::text, '|' order by x::text)), '-') from ${t} x`))
      .join(',');
  const before = others();
  const flat = async (l) => (await l.innerText()).replace(/\s+/g, ' ');

  await ap.goto(BASE + '/admin/pricing');
  await ap.getByRole('link', { name: 'Quote check' }).first().click();
  await ap.getByRole('heading', { name: 'Quote check', level: 1 }).waitFor();
  const row = (id) => ap.locator(`li[data-quote="${id}"]`);
  const total = (k) => ap.locator(`tr[data-total="${k}"]`);
  check(has(await flat(row(79001)), ['Morgan Example', 'OK', 'Sold', 'You receive $4,300. $200 of extras is left out of this check, so $4,100 is for the work checked.', 'Left $']), `a sold quote that leaves enough is OK, the rebate the program pays counted, the hatch cover left out and said: "${await flat(row(79001))}"`);
  check(has(await flat(row(79002)), ['Riley Pretend', 'Below job cost', 'Open']), `a quote under its job cost: "${await flat(row(79002))}"`);
  check(has(await flat(row(79003)), ['Avery Madeup', 'Low', 'Open']), `a quote that leaves less than the owner's share: "${await flat(row(79003))}"`);
  check(has(await flat(row(79004)), ['Jordan Testcase', 'Can’t tell yet']) && !has(await flat(row(79004)), ['You receive']), `two sizes on a line: not guessed: "${await flat(row(79004))}"`);
  const [y, m, d] = psql('select proposal_date::text from serviceminder_proposals where id = 79001').split('-').map(Number);
  const day = `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${d}, ${y}`;
  check(has(await flat(row(79001)), [day]), `the quote has the day ServiceMinder gives, ${day}`);
  check(has(await flat(row(79004)), ['Cellulose: the words give more than one size']), 'the reason names the part it is about');
  check((await ap.getByTestId('overhead-note').innerText()) === 'Overhead is not included, so what is left still has to pay for rent, office, insurance and advertising.', 'overhead is said to be left out, by the totals');
  check((await ap.getByTestId('guesses').locator('li').count()) > 0, 'the starting guesses in Pricing are listed by the totals');
  const words = await ap.locator('main').innerText();
  check(!/profit|break-?even|Koala[’']s price|minimum|margin|underbid|estimator/i.test(words), 'none of the dropped words, and nothing about a person');
  await ap.screenshot({ path: SHOTS + 'quote-check-desktop.png', fullPage: true });

  check(await ap.getByRole('region', { name: 'Totals by kind of quote' }).evaluate((e) => e.scrollWidth <= e.clientWidth), 'the table of totals shows every column on a desktop, nothing cut off');

  // One quote: every line, the words its size was read from, and the owner's own size.
  await row(79004).getByRole('link').click();
  await ap.getByRole('heading', { name: 'Jordan Testcase', level: 1 }).waitFor();
  await ap.getByText('Type the right size').click();
  await ap.locator('input[name="size"]').fill('1424');
  await ap.getByLabel('R-value added').fill('30');
  await ap.getByRole('button', { name: 'Save my size' }).click();
  await ap.getByText('Your size', { exact: true }).waitFor({ timeout: 15000 });
  check(psql("select size || ':' || unit || ':' || added_r || ':' || (updated_by = '" + OWNER.id + "') from quote_check_lines where proposal_id = 79004").replace(/\.0+(?=:)/g, '') === '1424:sqft:30:true', "the size is kept in Koala, as the owner's");
  check(psql(`select count(*) from audit_log where table_name = 'quote_check_lines' and actor_id = '${OWNER.id}'`) === '1', 'and audited');
  await ap.reload();
  check(!has(await flat(ap.locator('main')), ['Koala can’t tell yet.']) && has(await flat(ap.getByTestId('money')), ['The customer pays $2,900.00', 'Job cost $']), 'the quote is checked with the size the owner typed');
  await ap.locator('textarea[name="note"]').fill('Two attics, sizes added up.');
  await ap.getByRole('switch', { name: 'Leave out' }).click();
  await ap.locator('input[name="reason"]').fill('Test quote');
  await ap.getByRole('button', { name: 'Save the note' }).click();
  await ap.getByText('Saved. This quote is left out of the totals.').waitFor({ timeout: 15000 });
  // Two kinds of work on one line: asked, and once a size is saved the missing cost is said beside every figure.
  addQuote(79006, 'Casey Invented', 5, false, [['Fiberglass', 'Remove existing insulation and adding R-49. 1200SQFT total', 4400], ['Sales', 'Garage shelving', 1000], ['Sales', '10% discount on the whole job', -540]]);
  const withTwo = others();
  await ap.goto(BASE + '/admin/quote-check');
  check(has(await flat(row(79006)), ['Can’t tell yet', 'its cost would be missing.', 'Open the quote to answer.']) && !/save a size/i.test(await flat(row(79006))), `the list gives the reason and not what to type: "${await flat(row(79006))}"`);
  await row(79006).getByRole('link').click();
  await ap.getByRole('heading', { name: 'Casey Invented', level: 1 }).waitFor();
  await ap.getByText('Type the right size').click();
  check(has(await flat(ap.locator('main')), ['If you save a size here, Koala checks the quote without that cost']), 'the line says what saving the size does');
  await ap.getByRole('button', { name: 'Save my size' }).click();
  await ap.getByText('Your size', { exact: true }).waitFor({ timeout: 15000 });
  await ap.reload();
  const lacks = 'The cost of removing the old insulation is not in this check, so less is left than shown.';
  check((await ap.getByText(lacks).count()) === 2 && has(await flat(ap.locator('main')), ['For the work checked $3,960.00', '$440.00 comes off the work checked and $100.00 off the extras left out', '2 people, 20 minutes each way']), 'the missing cost is said at the top and beside the money, and the discount on the whole job is shared with the extras');
  await ap.goto(BASE + '/admin/quote-check');
  check(has(await flat(row(79006)), ['Job cost $', lacks]) && has(await flat(ap.locator('main')), ['1 quote in these totals lacks a cost Koala knows of', 'Each job is done by a crew of 2', 'Koala adds 10 percent to the drive time.']), 'and on the list and by the totals, with what the drive is made of');
  await ap.goto(BASE + '/admin/quote-check/print');
  check(has(await flat(ap.getByTestId('print-table')), [lacks]) && has(await (await apx.request.get(BASE + '/admin/quote-check/download')).text(), [lacks]), 'and on paper and in the download');
  check(others() === withTwo, 'nothing else changed');
  psql('delete from quote_check_lines where proposal_id = 79006');
  psql('delete from serviceminder_proposal_lines where proposal_id = 79006');
  psql('delete from serviceminder_proposals where id = 79006');

  await ap.goto(BASE + '/admin/quote-check/79003');
  check(has(await flat(ap.locator('main')), ['The quote says high pressure foam. Koala prices it at your kit cost.', '140 linear ft', 'Read from “140LNFT”']), 'high pressure foam in the words is noted; the length and its words are shown');
  await ap.goto(BASE + '/admin/quote-check/79001');
  const money = await flat(ap.getByTestId('money'));
  check(has(money, ['The customer pays $3,200.00', 'Energize Delaware pays you $1,100.00', 'You receive $4,300.00', 'For the work checked $4,100.00', 'at $30 an hour', 'Job cost $', 'Left $']), `one quote's money: "${money}"`);
  await ap.screenshot({ path: SHOTS + 'quote-check-one-desktop.png', fullPage: true });

  // Back on the list: left out of the totals and marked. The filter and the settings.
  await ap.goto(BASE + '/admin/quote-check');
  check(has(await flat(row(79004)), ['Left out', 'Your note: Two attics, sizes added up.']) && has(await flat(ap.locator('main')), ['You left 1 quote out.']), 'the quote left out stays on the list, marked, and out of the totals');
  const low = Number(await total('all').locator('td').nth(2).innerText());
  await ap.getByRole('link', { name: 'Below job cost', exact: true }).click();
  await ap.waitForURL(/result=below/);
  await row(79001).waitFor({ state: 'detached' });
  check((await row(79002).count()) === 1, 'the filter shows only the quotes below job cost');
  await row(79002).getByRole('link').click();
  await ap.getByRole('heading', { name: 'Riley Pretend', level: 1 }).waitFor();
  await ap.getByRole('main').getByRole('link', { name: 'Quote check' }).click();
  await ap.waitForURL(/\/admin\/quote-check\?.*result=below#quotes$/);
  await row(79002).waitFor();
  check((await row(79001).count()) === 0, 'a quote leads back to the list as it was: the same filter');
  check(await ap.getByRole('heading', { name: 'The quotes' }).evaluate((e) => e.getBoundingClientRect().top >= 0 && e.getBoundingClientRect().top < innerHeight), 'and the quotes stay in sight after the tap');
  await ap.goto(BASE + '/admin/quote-check');
  await ap.getByLabel('Share left after job costs (%)').fill('70');
  await ap.getByRole('button', { name: 'Save these numbers' }).click();
  await ap.getByText('Saved. Every quote here is checked with these numbers. Pricing did not change.').waitFor({ timeout: 15000 });
  await ap.reload();
  check(has(await flat(row(79001)), ['Low']) && Number(await total('all').locator('td').nth(2).innerText()) > low, "with a share of 70 percent the OK quote is Low: the check follows its own settings");
  check(has(await flat(ap.getByTestId('guesses')), ['20 minute drive', 'rim joist 1 ft high']), 'saving the share alone confirms neither the drive nor the rim joist: both are still listed as guesses');
  await ap.getByLabel('Share left after job costs (%)').fill('40');
  await ap.getByRole('button', { name: 'Save these numbers' }).click();
  await waitForDb('select keep_share::float from quote_check_settings', '0.4', 'the owner puts it back to 40 percent');
  check(others() === before, 'Pricing, estimates, jobs and the ServiceMinder proposals are exactly as they were');

  // Download and the print view.
  const file = await apx.request.get(BASE + '/admin/quote-check/download');
  const csv = await file.text();
  check(file.status() === 200 && /attachment; filename="quote-check-/.test(file.headers()['content-disposition'] ?? '') && /no-store/.test(file.headers()['cache-control'] ?? '') && has(csv, ['79001,', 'Riley Pretend', 'Below job cost', 'Left out: Test quote', 'For the work checked', 'Overhead is not included', 'moderately hard to reach']), 'Download gives the period as a CSV file with the words about how far to trust it, never kept by a cache');
  await ap.goto(BASE + '/admin/quote-check/print');
  await ap.getByTestId('print-table').waitFor();
  await ap.emulateMedia({ media: 'print' });
  check(!(await ap.getByRole('button', { name: /Print/ }).isVisible()) && has(await flat(ap.getByTestId('print-table')), [day, 'Morgan Example', 'Jordan Testcase']), 'the print view has every quote and none of the buttons');
  check(has(await flat(ap.locator('main')), ['20 minute drive', 'moderately hard to reach', '$200 of extras is left out of this check.']) && (await total('all').isVisible()), 'on paper too: what every job is taken to be, the extras left out, and the table of totals');
  await ap.screenshot({ path: SHOTS + 'quote-check-print.png', fullPage: true });
  await ap.emulateMedia({ media: null });

  // On a phone, light and dark.
  for (const colorScheme of ['light', 'dark']) {
    const qx = await browser.newContext({ ...phone, colorScheme });
    await qx.addCookies([sessionCookie(OWNER)]);
    const qp = await qx.newPage();
    watchErrors(qp, 'OWNER-PHONE');
    await qp.goto(BASE + '/admin/quote-check');
    await qp.getByTestId('quotes').waitFor();
    check(await fitsPhone(qp), `the list fits a 390 px phone (${colorScheme})`);
    const all = qp.locator('[data-total-block="all"]');
    check((await all.isVisible()) && has(await flat(all), ['How many', 'You receive $', 'For the work checked $', 'Job cost $', 'Left $', 'More needed $']) && (await all.evaluate((e) => e.scrollWidth <= e.clientWidth)), `every total is in sight on a phone, dollars too (${colorScheme})`);
    await qp.screenshot({ path: SHOTS + `quote-check-phone-${colorScheme}.png`, fullPage: true });
    await qp.getByRole('group', { name: 'Result' }).getByRole('link', { name: 'Below job cost', exact: true }).click();
    await qp.waitForURL(/result=below/);
    await qp.locator('li[data-quote="79001"]').waitFor({ state: 'detached' });
    check(await qp.getByRole('heading', { name: 'The quotes' }).evaluate((e) => e.getBoundingClientRect().top >= 0 && e.getBoundingClientRect().top < innerHeight / 2), `a filter tapped on a phone leaves the quotes in sight (${colorScheme})`);
    await qp.locator('li[data-quote="79002"]').getByRole('link').click();
    await qp.getByRole('heading', { name: 'Riley Pretend', level: 1 }).waitFor();
    await qp.getByRole('main').getByRole('link', { name: 'Quote check' }).click();
    await qp.waitForURL(/result=below#quotes$/);
    const quotesAt = qp.getByRole('heading', { name: 'The quotes' });
    await quotesAt.waitFor();
    await qp.waitForFunction(() => { const h = [...document.querySelectorAll('h2')].find((x) => x.textContent === 'The quotes'); const y = h?.getBoundingClientRect().top ?? -1; return y >= 0 && y < innerHeight / 2; }, null, { timeout: 5000 }).catch(() => {});
    check(await quotesAt.evaluate((e) => e.getBoundingClientRect().top >= 0 && e.getBoundingClientRect().top < innerHeight / 2), `the way back from a quote on a phone ends at the quotes, not at the top (${colorScheme})`);
    await qp.goto(BASE + '/admin/quote-check/79004');
    await qp.getByText('Change your size').click();
    check(await fitsPhone(qp), `one quote with its size form open fits too (${colorScheme})`);
    await qp.screenshot({ path: SHOTS + `quote-check-one-phone-${colorScheme}.png`, fullPage: true });
    await qp.goto(BASE + '/admin/quote-check/print');
    const slide = qp.getByRole('region', { name: 'Every quote of the period' });
    await slide.focus();
    check((await fitsPhone(qp)) && (await qp.getByText('Slide the table sideways to see the dollars.').isVisible()) && (await slide.evaluate((e) => document.activeElement === e && e.scrollWidth > e.clientWidth)), `the print view says that its wide table slides, by hand or by keyboard (${colorScheme})`);
    await qp.screenshot({ path: SHOTS + `quote-check-print-phone-${colorScheme}.png`, fullPage: true });
    await qx.close();
  }

  // Nobody else: not in their menu, not by its address, not the file, not the database.
  for (const [who, user] of [['the office', OFFICE], ['an estimator', EST], ['a crew member', CREW]]) {
    const nx = await browser.newContext();
    await nx.addCookies([sessionCookie(user)]);
    for (const path of ['', '/79001', '/print', '/download']) {
      const r = await nx.request.get(BASE + '/admin/quote-check' + path, { maxRedirects: 0 });
      const body = await r.text();
      // Signed in, and told whose page it is: never a mere trip to the sign-in page.
      const refused = path === '/download' ? r.status() === 403 : r.status() === 307 && (r.headers()['location'] ?? '').includes('/no-access');
      check(refused && !/Morgan Example|Job cost/.test(body), `${who} cannot open /admin/quote-check${path} (${r.status()} ${r.headers()['location'] ?? ''})`);
    }
    const np = await nx.newPage();
    await np.goto(BASE + (user === CREW ? '/crew' : '/jobs'));
    check((await np.locator('a[href*="quote-check"]').count()) === 0, `${who} has no Quote check in the menu`);
    await nx.close();
    const token = sign({ sub: user.id, role: 'authenticated', aud: 'authenticated' });
    const headers = { apikey: 'anon', Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const rest = `http://localhost:${process.env.MOCK_PORT}/rest/v1/`;
    const read = await (await fetch(rest + 'rpc/quote_check_read', { method: 'POST', headers, body: JSON.stringify({ p_from: null, p_through: null, p_limit: 1000, p_offset: 0, p_ids: null }) })).text();
    check(!/Morgan|customer_pays/.test(read), `${who} reads no quote from the database (${read.slice(0, 80)})`);
    for (const t of ['quote_check_settings', 'quote_check_lines', 'quote_check_quotes']) {
      const got = await (await fetch(rest + t, { headers })).text();
      check(got === '[]' || /42501/.test(got), `${who} reads nothing in ${t}`);
    }
  }

  // A newer quote for the same customer, house and work: the older one says so on its own page as on the list.
  addQuote(79005, 'Avery Madeup', 0, false, [['Closed Cell 2" LP', 'Installed to basement rim joists 140LNFT', 900]]);
  psql("update serviceminder_proposals n set contact_id = o.contact_id, street = o.street from serviceminder_proposals o where n.id = 79005 and o.id = 79003");
  await ap.goto(BASE + '/admin/quote-check');
  check(has(await flat(row(79003)), ['Replaced by 79005']), 'the list marks the quote a newer one replaces');
  await ap.goto(BASE + '/admin/quote-check/79003');
  check(has(await flat(ap.locator('main')), ['Replaced by 79005', 'This one is not in the totals.']), 'and so does its own page');
  psql('delete from serviceminder_proposal_lines where proposal_id = 79005');
  psql('delete from serviceminder_proposals where id = 79005');

  // ServiceMinder joins the quote the owner left out to another one, each naming the other, both accepted: one quote, and said, until the owner decides again.
  psql('update serviceminder_proposals set accepted_on = current_date, is_open = false where id in (79002, 79004)');
  psql('update serviceminder_proposals set bundle_with = case id when 79004 then 79002 else 79004 end where id in (79002, 79004)');
  await ap.goto(BASE + '/admin/quote-check');
  const lost = 'You left out quote 79004 (Test quote) before ServiceMinder joined it to this one.';
  check((await row(79004).count()) === 0 && has(await flat(row(79002)), [lost]) && has(await flat(ap.locator('main')), ['1 quote in these totals holds one you left out before']), 'a quote left out and then joined to another is not dropped in silence, nor are two that name each other');
  await row(79002).getByRole('link').click();
  await ap.getByText(lost).waitFor();
  await ap.locator('textarea[name="note"]').fill('Counted together.');
  await ap.getByRole('button', { name: 'Save the note' }).click();
  await ap.getByText('Saved.', { exact: true }).waitFor({ timeout: 15000 });
  await ap.goto(BASE + '/admin/quote-check');
  check(!has(await flat(ap.locator('main')), [lost]) && has(await flat(row(79002)), ['Your note: Counted together.', 'You left it out before it joined quote 79002: Test quote']), 'the owner decided: no longer asked, and why it was left out is kept');

  psql('delete from quote_check_lines where proposal_id between 79001 and 79004');
  psql('delete from quote_check_quotes where id between 79001 and 79004');
  psql('delete from serviceminder_proposal_lines where proposal_id between 79001 and 79004');
  psql('delete from serviceminder_proposals where id between 79001 and 79004');
  noConsoleErrors('quote check');
}

step('proposals: an install booked by hand: the office uses one with one tap (Remove and No proposal for this job undo it), and the next update keeps the choice');
{
  const job = jobOf('90012');
  await of.goto(BASE + `/jobs/${job}`);
  const possible = of.getByTestId('sold-possible');
  await possible.waitFor();
  check((await possible.getByRole('button', { name: 'Use for this job' }).count()) === 2, 'each possible one has Use for this job');
  // On a phone, in the dark: the possible ones and No proposal for this job fit 390 px.
  const askx = await browser.newContext({ ...phone, colorScheme: 'dark' });
  await askx.addCookies([sessionCookie(OFFICE)]);
  const ask = await askx.newPage();
  watchErrors(ask, 'OFFICE-PHONE');
  await ask.goto(BASE + `/jobs/${job}`);
  await ask.getByTestId('sold-possible').getByRole('button', { name: 'No proposal for this job' }).waitFor();
  check(await fitsPhone(ask), 'the job asking for its proposal fits a 390 px phone in dark mode');
  await ask.screenshot({ path: SHOTS + '61a-job-choose-proposal-phone-dark.png', fullPage: true });
  await askx.close();
  const card = of.locator('section[aria-labelledby="sold-title"]');
  const tapUse = async (id) => {
    await of.getByTestId('sold-possible').locator(`li[data-proposal-offered="${id}"]`).getByRole('button', { name: 'Use for this job' }).click();
    await card.locator(`article[data-proposal="${id}"]`).getByText('Added by the office').waitFor({ timeout: 20000 });
  };
  await tapUse(70011);
  // The card answers at once: the chosen proposal is the job's, marked as the office's choice.
  const chosen = card.locator('article[data-proposal="70011"]');
  check((await of.getByTestId('sold-possible').count()) === 0 && has(await chosen.innerText(), ['Garage attic: cellulose', '$1,700.00']), 'the card shows the chosen one, nothing left to choose');
  const links = () => psql(`select string_agg(proposal_id || ':' || via, ',' order by proposal_id) from serviceminder_job_listed where job_id = '${job}'`);
  check(links() === '70011:office', "the office's choice is the job's; the other is offered beside it");
  // Remove: asked again; No proposal for this job: the Jobs list stops asking; Remove that too; use it again.
  await chosen.getByRole('button', { name: 'Remove' }).click();
  await of.getByTestId('sold-possible').waitFor({ timeout: 20000 });
  await of.getByTestId('sold-possible').getByRole('button', { name: 'No proposal for this job' }).click();
  await of.getByTestId('no-proposal').waitFor({ timeout: 20000 });
  check(psql(`select asks || ':' || (no_proposal is not null) from serviceminder_job_summary where job_id = '${job}'`) === 'false:true', 'no proposal for this job: not asked any more');
  await of.getByTestId('no-proposal').getByRole('button', { name: 'Remove' }).click();
  await of.getByTestId('sold-possible').waitFor({ timeout: 20000 });
  await tapUse(70011);
  check(links() === '70011:office', 'used again');
  check(psql(`select count(*) from audit_log where action = 'serviceminder.proposal_used' and actor_id = '${OFFICE.id}'`) === '2', 'audited, with who chose');
  check(psql(`select count(*) from audit_log where action in ('serviceminder.proposal_removed', 'serviceminder.proposal_none') and actor_id = '${OFFICE.id}'`) === '3', 'each Remove and No proposal audited');
  letSyncNowRun();
  await of.goto(BASE + '/appointments');
  await of.getByTestId('sync-bar').getByRole('button', { name: 'Sync now' }).click();
  await of.getByTestId('sync-bar').getByText('Updated from ServiceMinder:', { exact: false }).waitFor({ timeout: 90000 });
  check(links() === '70011:office', 'the next update keeps it');
  noConsoleErrors('choosing the proposal');
}

step("proposals: the crew sees the scope on its phone at the customer's prices, the rebates as negative lines; an older crew app gets the work as before");
{
  // The app from before prices (no x-koala-crew-prices): the work on the card, as it always got it.
  const jobs = JSON.parse(
    await cpg.evaluate(async () => (await fetch('/api/crew/jobs', { headers: { 'x-koala-crew-app': 'bookings', 'x-koala-crew-scope': 'serviceminder' } })).text()),
  ).jobs;
  const drewJob = jobs.find((j) => j.jobId === jobOf('90006'));
  check(
    (drewJob?.soldScope ?? []).map((l) => l.part).join(' | ') === 'Fiberglass | Insulation Removal and Disposal | Home Air Sealing | Sales | Closed Cell 2" LP | Closed Cell 2" LP',
    `the scope sold: the parts and the work under Sales, no rebate, no Sales money line (${(drewJob?.soldScope ?? []).map((l) => l.part).join(' | ')})`,
  );
  check(
    (drewJob?.soldScope ?? []).filter((l) => l.part === 'Sales').map((l) => l.description).join(' | ') === 'Baffle attic space at the eaves',
    'the work on the Sales line reaches the crew (its words, never its price); the "Bonus Rebate" under Sales never does',
  );
  const scopeText = JSON.stringify(jobs.map((j) => j.soldScope ?? []));
  check(!PRICE_WORDS.test(scopeText) && !/rebate|bonus|valid until/i.test(scopeText), `an app from before prices: no $, no digits that are prices and no rebate in any job's scope: ${scopeText}`);
  // The app that shows prices: every line at the customer's price, the rebates negative, the proposal's total.
  const priced = JSON.parse(
    await cpg.evaluate(async () => (await fetch('/api/crew/jobs', { headers: { 'x-koala-crew-app': 'bookings', 'x-koala-crew-scope': 'serviceminder', 'x-koala-crew-prices': 'customer' } })).text()),
  ).jobs;
  const drewPriced = priced.find((j) => j.jobId === jobOf('90006'));
  const sum = (drewPriced?.soldScope ?? []).reduce((a, l) => a + (l.lineTotal ?? 0), 0);
  check(
    (drewPriced?.soldScope ?? []).filter((l) => l.kind === 'money').map((l) => `${l.part} ${l.lineTotal}`).join(' | ') === 'Air Seal Rebate -900 | R-30 Rebate -1100 | Rim Joist Rebate -200 | Foundation Wall Rebate -600 | Sales -700',
    `the rebates and the Bonus Rebate under Sales as negative lines: ${(drewPriced?.soldScope ?? []).filter((l) => l.kind === 'money').map((l) => `${l.part} ${l.lineTotal}`).join(' | ')}`,
  );
  check(drewPriced?.soldPrices?.proposals?.[0]?.total === 4510 && Math.round(sum * 100) === 451000, `the proposal's total, 4,510.00 as the office reads it, and the lines add up to it (${sum})`);
  const pricedKeys = new Set();
  const walkKeys = (v) => (Array.isArray(v) ? v.forEach(walkKeys) : v && typeof v === 'object' ? Object.entries(v).forEach(([k, x]) => (pricedKeys.add(k), walkKeys(x))) : null);
  walkKeys(priced);
  check(![...pricedKeys].some((k) => /cost|margin|loaded|wage|hourly|revenue/i.test(k)), 'and never a cost, margin, pay or revenue key in what the crew app downloads');
  check(jobs.find((j) => j.jobId === jobOf('90012'))?.soldScope?.[0]?.part === 'Cellulose', "the office's choice reaches the crew too");
  const older = JSON.parse(await cpg.evaluate(async () => (await fetch('/api/crew/jobs', { headers: { 'x-koala-crew-app': 'bookings' } })).text())).jobs;
  const olderNotes = older.find((j) => j.jobId === jobOf('90006'))?.notes?.estimator ?? '';
  check(olderNotes.includes('Scope sold in ServiceMinder:') && olderNotes.includes('Fiberglass: 1,050 sq ft') && !PRICE_WORDS.test(olderNotes), 'an app that does not show the scope gets it in its notes, no price');
  check(!older.some((j) => 'soldScope' in j), 'and no field it does not know');
  await cpg.goto(BASE + '/crew');
  await cpg.getByRole('heading', { name: 'Jobs' }).waitFor();
  await cpg.getByRole('button', { name: 'Sync now' }).click();
  await cpg.waitForTimeout(1500);
  // Drew Sample's install, its card naming what was sold (the other install's says Cellulose).
  await cpg.locator('button', { hasText: 'Insulation Removal and Disposal' }).first().click();
  const scope = cpg.getByTestId('crew-sold-scope');
  await scope.waitFor({ timeout: 20000 });
  check(!(await cpg.getByTestId('crew-sold-lines').evaluate((d) => d.open)) && (await scope.innerText()).includes('Work and add-ons'), 'Price and rebates is short: each line at its price is one tap away');
  await openPriceLines(cpg);
  const st = await scope.innerText();
  check(has(st, ['Fiberglass', '1,050 sq ft', 'Insulation Removal and Disposal', 'Closed Cell 2" LP', '130 linear ft', '210 sq ft', 'Baffle attic space at the eaves']),
    'the crew phone shows the scope: item, how much, what to do, the work under Sales too');
  check(has(st, ['$2,700', '$1,600', '$1,850', '$60', '$600', '$1,200', 'Air Seal Rebate', '-$900', 'R-30 Rebate', '-$1,100', 'Bonus Rebate (Valid Until 12/31)', '-$700']),
    `and every line at the customer's price, the rebates as negative lines, whole dollars: ${st.replace(/\s+/g, ' ')}`);
  check((await scope.getByTestId('crew-proposal-total').innerText()) === '$4,510', 'the proposal\'s total: $4,510, as the office\'s job page reads it');
  check((await scope.locator('li[data-kind="money"]').count()) === 5 && !/\.00\b/.test(st), 'five money lines; no cents where an amount is whole');
  check(!/cost|margin/i.test(await cpg.locator('body').innerText()), 'never a cost or margin on the job');
  // Rebate revenue is the owner's and the office's: the crew's card is as it was (the customer's prices, the
  // rebates as lines that take money off, the customer's total), with nothing of what the program pays the business.
  const crewBody = await cpg.locator('body').innerText();
  check(!/Energize Delaware|pays us|revenue|Customer pays|\$3,500/i.test(crewBody), 'the crew app says nothing of what Energize Delaware pays the business, nor any revenue');
  check(!/Energize|program_rebates|programPays|pays us|salesTax/i.test(JSON.stringify(priced)), 'nor does anything the crew app downloads');
  check(await fitsPhone(cpg), 'and nothing runs off the side of a 390 px phone');
  await cpg.screenshot({ path: SHOTS + '61-crew-sold-scope.png', fullPage: true });
  for (const scheme of ['light', 'dark']) {
    await cpg.emulateMedia({ colorScheme: scheme });
    check(await fitsPhone(cpg), `${scheme}: the priced Scope card fits a 390 px phone`);
    await cpg.locator('[aria-labelledby="sold-scope-title"]').screenshot({ path: SHOTS + `61a-crew-scope-prices-${scheme}.png` });
  }
  await cpg.emulateMedia({ colorScheme: 'light' });
  await cpg.getByRole('button', { name: 'Back to jobs', exact: true }).click();
  const rest = (path, sub) => fetch(`http://localhost:${process.env.MOCK_PORT}/rest/v1/${path}`, { headers: { apikey: 'anon', Authorization: `Bearer ${sign({ sub, role: 'authenticated', aud: 'authenticated' })}` } });
  for (const t of ['serviceminder_proposals', 'serviceminder_proposal_lines', 'serviceminder_proposal_urls', 'serviceminder_job_listed', 'serviceminder_job_offers', 'serviceminder_job_summary', 'app_settings?key=eq.rebate_revenue&']) {
    const r = await rest(t.includes('?') ? `${t}select=*` : `${t}?select=*`, CREW.id);
    check(r.ok && JSON.stringify(await r.json()) === '[]', `a crew member reads nothing of ${t} through the API`);
  }
  // What the business earns is read through three database functions. A crew member who calls them
  // through the API gets no row; the office gets its rows; nobody signed out can call them.
  const call = (fn, args, sub) =>
    fetch(`http://localhost:${process.env.MOCK_PORT}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: 'anon', 'Content-Type': 'application/json', ...(sub ? { Authorization: `Bearer ${sign({ sub, role: 'authenticated', aud: 'authenticated' })}` } : {}) },
      body: JSON.stringify(args),
    });
  for (const [fn, args] of [
    ['serviceminder_job_revenue', { p_jobs: [jobOf('90006')] }],
    ['serviceminder_rebate_lines', { p_proposals: [70001] }],
    ['serviceminder_rebate_parts', {}],
  ]) {
    const asCrew = await call(fn, args, CREW.id);
    check(asCrew.ok && JSON.stringify(await asCrew.json()) === '[]', `a crew member who calls ${fn} through the API gets no row`);
    const asOffice = await call(fn, args, OFFICE.id);
    check(asOffice.ok && (await asOffice.json()).length > 0, `the office gets its rows from ${fn}`);
    check(!(await call(fn, args, null)).ok, `and nobody signed out can call ${fn}`);
  }
  noConsoleErrors('the crew scope');
}

step("proposals: Estimates lists them; an estimator sees only their own visits' customers', never the customer's link or a job");
{
  await ap.goto(BASE + '/estimates');
  const sec = ap.getByTestId('serviceminder-proposals').locator('xpath=..');
  await sec.waitFor();
  const t = await sec.innerText();
  check(has(t, ['From ServiceMinder', '4 proposals written in ServiceMinder', 'Drew Sample', 'Casey Example', '$4,510.00', '$3,150.00', 'Open']), 'the owner sees the open and accepted ones, newest first, with their totals');
  check(
    (await sec.locator('li[data-sm-proposal]').evaluateAll((els) => els.map((e) => e.getAttribute('data-sm-proposal')))).join(',') === '70020,70011,70010,70001',
    'newest first',
  );
  check((await sec.locator('li[data-sm-proposal="70001"]').getByRole('link', { name: 'Its job' }).getAttribute('href')) === `/jobs/${jobOf('90006')}`, 'an accepted one links to its job');
  await ap.screenshot({ path: SHOTS + '62-estimates-from-serviceminder.png', fullPage: true });
  await page.goto(BASE + '/estimates');
  const es = page.getByTestId('serviceminder-proposals').locator('xpath=..');
  await es.waitFor();
  const et = await es.innerText();
  check(has(et, ['Casey Example', '$3,150.00']) && !/Drew Sample/.test(et), "the estimator sees their own visit's customer's proposal only");
  check((await es.getByRole('link').count()) === 0, "with no link to a job or the customer's copy");
  const rest = (path, sub) => fetch(`http://localhost:${process.env.MOCK_PORT}/rest/v1/${path}`, { headers: { apikey: 'anon', Authorization: `Bearer ${sign({ sub, role: 'authenticated', aud: 'authenticated' })}` } });
  const mine = await (await rest('serviceminder_proposals?select=id', EST.id)).json();
  check(JSON.stringify(mine) === '[{"id":70020}]', `through the API too: ${JSON.stringify(mine)}`);
  check(JSON.stringify(await (await rest('serviceminder_proposal_urls?select=*', EST.id)).json()) === '[]', "never the customer's link");
  noConsoleErrors('the proposals on Estimates');
}

step("proposals: ServiceMinder's proposals down: the appointments still update, and the status bar says so in plain words");
{
  await smControl({ scenario: { proposalsDown: true } });
  letSyncNowRun();
  await of.goto(BASE + '/appointments');
  const bar = of.getByTestId('sync-bar');
  await bar.getByRole('button', { name: 'Sync now' }).click();
  await bar.getByText('The proposals could not be read this time', { exact: false }).waitFor({ timeout: 90000 });
  check(smState().last_status === 'ok', 'the appointments update worked');
  check(psql('select last_status from serviceminder_proposal_sync') === 'failed', 'the proposals read is recorded as failed, on its own');
  await of.reload();
  check(has(await of.getByTestId('sync-proposals-problem').innerText(), ['HTTP 503', 'The appointments came in as usual']), 'the status bar says so plainly');
  check(psql('select total from serviceminder_proposals where id = 70001') === '4510.00', 'what was read before stays');
  await of.screenshot({ path: SHOTS + '63-schedule-proposals-failed.png', fullPage: true });
  await smControl({ scenario: { proposalsDown: false } });
  noConsoleErrors('the proposals down');
}

step('proposals: a change order not accepted yet and an option not chosen: the job still fits a 390 px phone, every tag in full');
{
  // The customer has not signed a change order yet, and the sample offers cellulose as an option they did not choose.
  const optionLine = { ...smLine(11, 'Cellulose', 3100, 'Blown cellulose to R-49 instead of fiberglass 1050SQFT'), ProposalOption: { Id: 1, Name: 'Better: cellulose instead of fiberglass', Selected: false } };
  const changeOrder = {
    ...smProposal({ id: 70004, contact: 'C506', ...drew, date: plusDays(today, -1), title: 'Change order: garage ceiling', lines: [smLine(0, 'Garage Ceiling Batts', 500, 'Batts over the garage 300SQFT')] }),
    ChangeOrderForProposalId: 70001,
  };
  const updated = new Date().toISOString().slice(0, 19);
  smProposalsNow = [{ ...SM_PROPOSALS[0], ProposalLines: [...SM_PROPOSALS[0].ProposalLines, optionLine], Updated: updated }, ...SM_PROPOSALS.slice(1), { ...changeOrder, Updated: updated }];
  await smControl({ proposals: smProposalsNow, reset: false });
  letSyncNowRun();
  await of.goto(BASE + '/appointments');
  const bar = of.getByTestId('sync-bar');
  await bar.getByRole('button', { name: 'Sync now' }).click();
  await bar.getByText('Proposals: 1 new', { exact: false }).waitFor({ timeout: 90000 });
  const job = jobOf('90006');
  check(
    psql(`select string_agg(proposal_id || ':' || via || ':' || in_total, ',' order by proposal_id) from serviceminder_job_listed where job_id = '${job}'`) === '70001:root:true,70004:change_order:false',
    'the change order is listed with the sold proposal, not counted',
  );
  check(psql('select total from serviceminder_proposals where id = 70001') === '4510.00', 'the option not chosen is not in the 4,510.00');
  for (const scheme of ['dark', 'light']) {
    const ctx = await browser.newContext({ ...phone, colorScheme: scheme });
    await ctx.addCookies([sessionCookie(OWNER)]);
    const pg = await ctx.newPage();
    watchErrors(pg, `OWNER-PHONE-${scheme}`);
    await pg.goto(BASE + `/jobs/${job}`);
    const card = pg.locator('section[aria-labelledby="sold-title"]');
    await card.locator('article[data-proposal="70004"]').waitFor();
    check(await fitsPhone(pg), `${scheme}: the job page stays 390 px wide (no sideways scroll)`);
    const tags = await card.evaluate((el) =>
      ['Not accepted yet: not in the sold price', 'Not chosen: not in the total', 'Option: Better: cellulose instead of fiberglass'].map((words) => {
        const inner = [...el.querySelectorAll('span')].find((x) => x.textContent === words && x.children.length === 0);
        if (!inner) return { words, found: false };
        const tag = inner.parentElement;
        const box = tag.getBoundingClientRect();
        const holder = tag.closest('article, td').getBoundingClientRect();
        return { words, found: true, whole: inner.scrollWidth <= inner.clientWidth + 1 && tag.scrollWidth <= tag.clientWidth + 1, inside: box.left >= holder.left - 0.5 && box.right <= holder.right + 0.5 };
      }),
    );
    for (const t of tags) check(t.found && t.whole && t.inside, `${scheme}: "${t.words}" shows in full, inside its card (${JSON.stringify(t)})`);
    check((await card.getByTestId('proposal-total').first().innerText()) === '$4,510.00', `${scheme}: the total stays $4,510.00`);
    await pg.screenshot({ path: SHOTS + `64-job-sold-change-order-phone-${scheme}.png`, fullPage: true });
    await ctx.close();
  }
  noConsoleErrors('a change order not accepted yet on a phone');
}

step("proposals: ServiceMinder refuses one proposal's lines: said once, not asked for again that day, never \"with the next update\"");
{
  // A new customer's open proposal whose details ServiceMinder refuses ("Proposal not found."), though its lists carry it.
  const refusedOne = smProposal({ id: 70031, contact: 'C777', name: 'Robin Example', street: '31 Invented Way', city: 'Testville', zip: '19004', date: today, title: 'Garage walls',
    lines: [smLine(0, 'Spray Foam Walls', 2200, 'Garage walls 300SQFT')] });
  await smControl({ proposals: [...smProposalsNow, refusedOne], scenario: { detailsRefused: [70031] }, reset: false });
  const syncOnce = async (words) => {
    letSyncNowRun();
    await of.goto(BASE + '/appointments');
    const bar = of.getByTestId('sync-bar');
    await bar.getByRole('button', { name: 'Sync now' }).click();
    // The sentence may show twice: in Sync now's answer and in the status line under it.
    await bar.getByText(words, { exact: false }).first().waitFor({ timeout: 90000 });
  };
  await syncOnce('Koala asks for its lines again tomorrow');
  const asked = async () => (await proposalCalls()).filter((c) => c.path === '/api/proposal/details' && Number(c.body.Id) === 70031).length;
  check((await asked()) === 1, 'its details were asked for once');
  check(psql('select details_refusals || \':\' || lines_read || \':\' || (gone_at is null) from serviceminder_proposals where id = 70031') === '1:false:true', 'the refusal is remembered (not gone: ServiceMinder still lists it)');
  await of.reload();
  const problem = await of.getByTestId('sync-proposals-problem').innerText();
  check(has(problem, ['ServiceMinder refused its proposal 70031', 'Proposal not found', 'Koala asks for its lines again tomorrow']) && !/next update/.test(problem), 'the status bar says so once, in plain words');
  // The next update that day: not asked again, nothing to say.
  await syncOnce('Proposals: 0 new');
  check((await asked()) === 1, 'not asked for again the same day');
  check(psql('select last_status from serviceminder_proposal_sync') === 'ok', 'the read is ok');
  await of.reload();
  check((await of.getByTestId('sync-proposals-problem').count()) === 0, 'and the status bar has nothing to say');
  // Estimates lists it, its total "being read" (ServiceMinder still has it), never a wrong word.
  await ap.goto(BASE + '/estimates');
  const row = ap.getByTestId('serviceminder-proposals').locator('xpath=..').locator('li[data-sm-proposal="70031"]');
  check(has(await row.innerText(), ['Robin Example', 'Total being read']), 'Estimates lists it, its total being read');
  await smControl({ scenario: { detailsRefused: [] } });
  smProposalsNow = [...smProposalsNow, refusedOne];
  noConsoleErrors('a proposal whose lines ServiceMinder refuses');
}

step('proposals: ServiceMinder deletes a proposal Koala has read: the next full read leaves it off Estimates, and says so once');
{
  // The office deletes Casey Example's open proposal in ServiceMinder. The next update is a full one (the last was a day ago).
  await smControl({ proposals: smProposalsNow.filter((p) => p.Id !== 70020), reset: false });
  psql("update serviceminder_proposal_sync set full_at = full_at - interval '2 days'");
  letSyncNowRun();
  await of.goto(BASE + '/appointments');
  const bar = of.getByTestId('sync-bar');
  await bar.getByRole('button', { name: 'Sync now' }).click();
  await bar.getByText('ServiceMinder no longer has proposal 70020', { exact: false }).first().waitFor({ timeout: 90000 });
  check(psql('select last_mode || \':\' || (gone_at is not null) from serviceminder_proposal_sync, serviceminder_proposals where id = 70020') === 'full:true', 'a full read found it gone');
  check(psql("select count(*) from serviceminder_proposals where gone_at is not null") === '1', 'only that one');
  await ap.goto(BASE + '/estimates');
  const sec = ap.getByTestId('serviceminder-proposals').locator('xpath=..');
  await sec.waitFor();
  check((await sec.locator('li[data-sm-proposal="70020"]').count()) === 0 && (await sec.locator('li[data-sm-proposal="70001"]').count()) === 1, 'Estimates no longer lists it; the others stay');
  await page.goto(BASE + '/estimates');
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  check((await page.getByTestId('serviceminder-proposals').count()) === 0, "the estimator's list (their visit's customer had only that one) is gone with it");
  // Said once: the next update has nothing to say.
  letSyncNowRun();
  await of.goto(BASE + '/appointments');
  await of.getByTestId('sync-bar').getByRole('button', { name: 'Sync now' }).click();
  await of.getByTestId('sync-bar').getByText('Proposals: 0 new', { exact: false }).first().waitFor({ timeout: 90000 });
  await of.reload();
  check((await of.getByTestId('sync-proposals-problem').count()) === 0, 'and the status bar has nothing more to say');
  noConsoleErrors('a proposal deleted in ServiceMinder');
}

step('proposals: an accepted change order takes the crawl space walls off: the owner sees 3,310.00; the crew reads "Taken off", never as work, and the same prices');
{
  // Drew Sample drops the crawl space walls: the office writes a change order in ServiceMinder and the customer accepts it.
  const takeOff = {
    ...smProposal({ id: 70005, contact: 'C506', ...drew, accepted: plusDays(today, -1), date: plusDays(today, -1), title: 'Change order: no crawl space walls',
      lines: [smLine(0, 'Closed Cell 2" LP', -1200, 'Take off: closed cell foam on the crawl space walls 210SQFT')] }),
    ChangeOrderForProposalId: 70001,
  };
  smProposalsNow = [...smProposalsNow.filter((p) => p.Id !== 70020), takeOff];
  await smControl({ proposals: smProposalsNow, reset: false });
  letSyncNowRun();
  await of.goto(BASE + '/appointments');
  const bar = of.getByTestId('sync-bar');
  await bar.getByRole('button', { name: 'Sync now' }).click();
  await bar.getByText('Proposals: 1 new', { exact: false }).first().waitFor({ timeout: 90000 });
  const job = jobOf('90006');
  check(psql(`select sold_total from serviceminder_job_summary where job_id = '${job}'`) === '3310.00', 'the change order counts with its proposal: 3,310.00');
  check(jobMoneyNow(job) === '3310.00|3500.00|0.00|6810.00', `work taken off is no rebate: Energize Delaware still pays 3,500.00, revenue 3,310.00 + 3,500.00 = 6,810.00 (${jobMoneyNow(job)})`);
  await ap.goto(BASE + `/jobs/${job}`);
  const sold = ap.getByTestId('sold-total');
  await sold.waitFor();
  check((await sold.innerText()).includes('$3,310.00'), 'the owner sees the sold price, all told: $3,310.00');
  const revenueNow = (await ap.getByTestId('sold-revenue').innerText()).replace(/\s+/g, ' ');
  check(revenueNow === 'Customer pays $3,310.00 Energize Delaware pays $3,500.00 Job revenue $6,810.00', `and under it: "${revenueNow}"`);
  check(!/Energize Delaware/.test(await ap.locator('article[data-proposal="70005"]').innerText()), "the change order's take-off line is not marked as a rebate");
  // Sales tax given back (a franchise whose proposals carry tax; Delaware's carry none, so the
  // stand-in's do not either: for this check alone the change order is given 24.00 of tax taken back,
  // then put back as it was). The customer pays 24.00 less, none of it revenue: the job's revenue and
  // the Jobs figures stay what they were, and each screen says the tax on a line of its own.
  {
    const figuresOf = async () => {
      await ap.goto(BASE + '/jobs');
      await ap.getByRole('heading', { name: 'Jobs', level: 1 }).waitFor();
      return (await ap.locator('section[aria-label="Figures for open jobs"] dl').innerText()).replace(/\s+/g, ' ');
    };
    const before = await figuresOf();
    const was = psql('select tax from serviceminder_proposals where id = 70005');
    psql('update serviceminder_proposals set tax = -24.00, total = -1224.00 where id = 70005');
    check(jobMoneyNow(job) === '3286.00|3500.00|-24.00|6810.00', `tax given back is in what the customer pays and never in revenue (${jobMoneyNow(job)})`);
    const after = await figuresOf();
    check(after === before, `the Jobs figures are the sum of the jobs' revenues: the same as before the tax was given back ("${after}")`);
    const row = (await ap.locator(`table a[href="/jobs/${job}"]`).locator('xpath=ancestor::tr').innerText()).replace(/\s+/g, ' ');
    check(has(row, ['$3,286', '+ $3,500 Energize Delaware', '$24 of sales tax is given back']), `the row says the tax given back: "${row}"`);
    await ap.goto(BASE + `/jobs/${job}`);
    await ap.getByTestId('sold-revenue').waitFor();
    const taxed = (await ap.getByTestId('sold-revenue').innerText()).replace(/\s+/g, ' ');
    check(
      taxed === 'Customer pays $3,286.00 Energize Delaware pays $3,500.00 Sales tax given back (not revenue) -$24.00 Job revenue $6,810.00',
      `the summary shows the tax on its own line, so its rows add up to the revenue: "${taxed}"`,
    );
    check((await ap.getByTestId('job-revenue').innerText()) === '$6,810', 'and the Costs card counts the same revenue: $6,810');
    check(
      (await ap.getByTestId('job-revenue-tax').innerText()) === 'Sales tax of $24 given back to the customer is left out: tax is not revenue.',
      'and says the tax it leaves out, so the customer\'s $3,286.00 plus the $3,500.00 and the revenue shown add up',
    );
    psql(`update serviceminder_proposals set tax = ${was === '' ? 'null' : was}, total = -1200.00 where id = 70005`);
    check(jobMoneyNow(job) === '3310.00|3500.00|0.00|6810.00', 'the change order is put back as it was');
    // Sales tax in the price (24.50 on the proposal): the customer pays 24.50 more, none of it revenue,
    // and the Costs card, far below the Sold card on a phone, says so itself. Then put back.
    const was1 = psql('select coalesce(tax::text, \'null\') || \'|\' || total from serviceminder_proposals where id = 70001').split('|');
    psql('update serviceminder_proposals set tax = 24.50, total = total + 24.50 where id = 70001');
    check(jobMoneyNow(job) === '3334.50|3500.00|24.50|6810.00', `tax in the price is in what the customer pays and never in revenue (${jobMoneyNow(job)})`);
    await ap.reload();
    await ap.getByTestId('sold-revenue').waitFor();
    const collected = (await ap.getByTestId('sold-revenue').innerText()).replace(/\s+/g, ' ');
    check(
      collected === 'Customer pays $3,334.50 Energize Delaware pays $3,500.00 Sales tax collected (not revenue) $24.50 Job revenue $6,810.00',
      `the summary shows the tax collected on its own line: "${collected}"`,
    );
    const costsCard = (await ap.getByTestId('job-costs').locator('xpath=..').innerText()).replace(/\s+/g, ' ');
    check(
      (await ap.getByTestId('job-revenue').innerText()) === '$6,810' &&
        has(costsCard, ['Includes $3,500 that Energize Delaware pays.', 'Sales tax of $24.50 in the customer’s price is left out: tax is not revenue.']),
      `the Costs card says what its revenue includes and what it leaves out: "${costsCard}"`,
    );
    await ap.getByTestId('job-costs').locator('xpath=..').screenshot({ path: REBATE_SHOTS + 'rebate-job-costs-with-tax-desktop-light.png' });
    psql(`update serviceminder_proposals set tax = ${was1[0]}, total = ${was1[1]} where id = 70001`);
    check(jobMoneyNow(job) === '3310.00|3500.00|0.00|6810.00', 'the proposal is put back as it was');
    await ap.reload();
    await ap.getByTestId('sold-revenue').waitFor();
    check((await ap.getByTestId('job-revenue-tax').count()) === 0, 'and with no tax the Costs card says nothing about tax again');
  }
  // A rebate taken back under a part of its own, and a revenue with cents (the fourth review). For
  // this check alone the change order takes 25 cents more off and gets a second line, "Rebate
  // Reversal" +600.00 (the foundation wall rebate taken back with the walls), written straight to the
  // database as an update would save it; then both are put back. The customer pays 3,909.75, the
  // program 600.00 less, and the revenue has cents: every screen shows the same 6,809.75.
  {
    psql("update serviceminder_proposal_lines set line_total = -1200.25, unit_price = -1200.25 where proposal_id = 70005 and line_no = 0");
    psql(
      `insert into serviceminder_proposal_lines select (jsonb_populate_record(l, '{"line_no": 1, "line_id": null, "part_name": "Rebate Reversal", "description": "Foundation wall rebate taken back", "line_total": 600.00, "unit_price": 600.00}')).* from serviceminder_proposal_lines l where l.proposal_id = 70005 and l.line_no = 0`,
    );
    psql('update serviceminder_proposals set total = -600.25 where id = 70005');
    check(jobMoneyNow(job) === '3909.75|2900.00|0.00|6809.75', `a rebate taken back under a part of its own comes off what the program pays: 3,500.00 - 600.00 (${jobMoneyNow(job)})`);
    check(
      psql("select string_agg(line_no || ':' || reads_as || ':' || amount, ',' order by line_no) from serviceminder_rebate_lines(array[70005]::bigint[])") === '1:reversal:-600.00',
      "the change order's line under Rebate Reversal reads as a rebate taken back; its take-off is work",
    );
    await ap.goto(BASE + `/jobs/${job}`);
    await ap.getByTestId('sold-revenue').waitFor();
    const withCents = (await ap.getByTestId('sold-revenue').innerText()).replace(/\s+/g, ' ');
    check(withCents === 'Customer pays $3,909.75 Energize Delaware pays $2,900.00 Job revenue $6,809.75', `the Sold card: "${withCents}"`);
    check(
      has(await ap.locator('article[data-proposal="70005"]').innerText(), ['Rebate Reversal', 'Rebate taken back: Energize Delaware pays us less']),
      'the line under Rebate Reversal is marked "Rebate taken back: Energize Delaware pays us less"',
    );
    check((await ap.getByTestId('job-revenue').innerText()) === '$6,809.75', 'the Costs card shows the same revenue to the cent: $6,809.75, never rounded to $6,810');
    check((await ap.getByTestId('job-revenue-includes').innerText()) === 'Includes $2,900 that Energize Delaware pays.', 'and what of it the program pays');
    await ap.getByTestId('job-costs').locator('xpath=..').screenshot({ path: REBATE_SHOTS + 'rebate-job-costs-with-cents-desktop-light.png' });
    await ap.goto(BASE + '/jobs');
    await ap.getByRole('heading', { name: 'Jobs', level: 1 }).waitFor();
    check(has(await ap.locator(`table a[href="/jobs/${job}"]`).locator('xpath=ancestor::tr').innerText(), ['$3,909.75', '+ $2,900 Energize Delaware']), 'the Jobs row: the customer\'s $3,909.75 and "+ $2,900 Energize Delaware"');
    // The owner's list shows the part a change order adds money under, with its own two answers.
    await ap.goto(BASE + '/admin/rebates');
    const lines = ap.locator('section[aria-labelledby="rebate-lines-title"]');
    await lines.waitFor();
    const reversal = lines.locator('fieldset[data-rebate-part="rebate reversal"]');
    const reversalRow = (await reversal.innerText()).replace(/\s+/g, ' ');
    check(
      has(reversalRow, ['Rebate Reversal', 'Adds money on 1 change order', 'This takes a rebate back', 'This is a fee we charge']) && !has(reversalRow, ['Our own discount']) &&
        (await reversal.locator('input[type=radio]:checked').getAttribute('value')) === 'program',
      `the card lists Rebate Reversal as a part a change order adds money under, "This takes a rebate back" chosen: "${reversalRow}"`,
    );
    check(
      has((await lines.innerText()).replace(/\s+/g, ' '), ['A row that says “Adds money” is a part a change order adds money under: its choice says whether that line takes a rebate back or is a fee you charge.']),
      'and says what such a row is',
    );
    await reversal.scrollIntoViewIfNeeded();
    await lines.screenshot({ path: REBATE_SHOTS + 'rebate-programs-adds-money-row-desktop-light.png' });
    {
      const rx = await browser.newContext({ ...phone, colorScheme: 'light' });
      await rx.addCookies([sessionCookie(OWNER)]);
      const rp = await rx.newPage();
      watchErrors(rp, 'OWNER-PHONE');
      await rp.goto(BASE + '/admin/rebates');
      const rc = rp.locator('section[aria-labelledby="rebate-lines-title"]');
      await rc.waitFor();
      check(await fitsPhone(rp), 'the card with that row fits a 390 px phone');
      await rc.locator('fieldset[data-rebate-part="rebate reversal"]').screenshot({ path: REBATE_SHOTS + 'rebate-programs-adds-money-row-390-light.png' });
      await rx.close();
    }
    // The owner says it is a fee: the line takes nothing back, and the job follows at once. Then back.
    await reversal.getByText('This is a fee we charge', { exact: true }).click();
    await lines.getByRole('button', { name: 'Save rebate lines' }).click();
    await waitForDb("select value->'parts'->>'rebate reversal' from app_settings where key = 'rebate_revenue'", 'own', 'the owner says Rebate Reversal is a fee the business charges');
    check(jobMoneyNow(job) === '3909.75|3500.00|0.00|7409.75', `a fee takes no rebate back: the program pays the whole 3,500.00 again (${jobMoneyNow(job)})`);
    await ap.reload();
    await lines.waitFor();
    await reversal.getByText('This takes a rebate back', { exact: true }).click();
    await lines.getByRole('button', { name: 'Save rebate lines' }).click();
    await waitForDb("select value->'parts'->>'rebate reversal' from app_settings where key = 'rebate_revenue'", 'program', 'and puts it back to "This takes a rebate back"');
    check(jobMoneyNow(job) === '3909.75|2900.00|0.00|6809.75', 'the rebate taken back comes off again');
    // The crew reads prices only: no revenue and no word of who pays reaches a crew phone while the
    // line is there.
    const crewNow = await cpg.evaluate(async () => (await fetch('/api/crew/jobs', { headers: { 'x-koala-crew-app': 'bookings', 'x-koala-crew-scope': 'serviceminder', 'x-koala-crew-prices': 'customer' } })).text());
    check(!/revenue|pays us|Energize Delaware|program_rebates|programPays|reads_as/i.test(crewNow), 'what the crew app downloads has no revenue, no word of who pays a rebate and no payer name');
    psql('delete from serviceminder_proposal_lines where proposal_id = 70005 and line_no = 1');
    psql("update serviceminder_proposal_lines set line_total = -1200.00, unit_price = -1200.00 where proposal_id = 70005 and line_no = 0");
    psql('update serviceminder_proposals set total = -1200.00 where id = 70005');
    check(jobMoneyNow(job) === '3310.00|3500.00|0.00|6810.00', 'the change order is put back as it was');
    check(psql("select count(*) from serviceminder_rebate_parts() where part_key = 'rebate reversal'") === '0', 'and Rebate Reversal is off the list again');
  }
  // The crew's phone: the crawl space walls are no longer work; it reads what was taken off (an app from
  // before prices: no amount).
  const fetchJobs = (headers) => cpg.evaluate(async (h) => (await fetch('/api/crew/jobs', { headers: h })).text(), headers);
  const jobs = JSON.parse(await fetchJobs({ 'x-koala-crew-app': 'bookings', 'x-koala-crew-scope': 'serviceminder' })).jobs;
  const lines = jobs.find((j) => j.jobId === job)?.soldScope ?? [];
  check(
    lines.map((l) => l.part).join(' | ') === 'Fiberglass | Insulation Removal and Disposal | Home Air Sealing | Sales | Closed Cell 2" LP | Taken off: Closed Cell 2" LP',
    `the scope: the rim joists stay, the crawl space walls are taken off (${lines.map((l) => l.part).join(' | ')})`,
  );
  check(lines.at(-1)?.takenOff === true && !lines.some((l) => !l.takenOff && /crawl space walls/i.test(l.description ?? '')), 'marked taken off, and never as work');
  const words = JSON.stringify(lines);
  check(!PRICE_WORDS.test(words) && !/1,?200|3,?310|rebate/i.test(words), `no $ and no digits that are prices: ${words}`);
  const older = JSON.parse(await fetchJobs({ 'x-koala-crew-app': 'bookings' })).jobs;
  const notes = older.find((j) => j.jobId === job)?.notes?.estimator ?? '';
  check(notes.includes('- Taken off: Closed Cell 2" LP: 210 sq ft.') && !PRICE_WORDS.test(notes) && !/1,?200/.test(notes), 'an older app reads it in its notes, no price');
  await cpg.goto(BASE + '/crew');
  await cpg.getByRole('heading', { name: 'Jobs' }).waitFor();
  await cpg.getByRole('button', { name: 'Sync now' }).click();
  await cpg.waitForTimeout(1500);
  const card = cpg.locator('button', { hasText: 'Insulation Removal and Disposal' }).first();
  check(!/Taken off/.test(await card.innerText()), "the job card names the items of work only");
  await card.click();
  const scope = cpg.getByTestId('crew-sold-scope');
  await scope.waitFor({ timeout: 20000 });
  await openPriceLines(cpg);
  const taken = scope.locator('li[data-taken-off="true"]');
  check((await taken.count()) === 1 && has(await taken.innerText(), ['Taken off: Closed Cell 2" LP', '210 sq ft']), 'the Scope card says what was taken off');
  check(!/crawl space walls/i.test(await scope.locator('li[data-kind="work"]').allInnerTexts().then((t) => t.join(' '))), 'the crawl space walls are not on it as work');
  // At the customer's prices: the walls stay listed, crossed out, at their price; the take-off at its
  // amount; each proposal's total; the card's total is the office's sold price.
  const removed = scope.locator('li[data-kind="removed"]');
  check((await removed.count()) === 1 && has(await removed.innerText(), ['Closed cell foam on the crawl space walls 210SQFT', '$1,200', 'Taken off by a change order']), 'the crawl space walls listed as taken off, at their price');
  check(has(await taken.innerText(), ['-$1,200']), 'the take-off at its amount');
  check((await scope.getByTestId('crew-proposal-total').allInnerTexts()).join(' | ') === '$4,510 | -$1,200', 'each proposal\'s total, as the office reads it');
  check((await scope.getByTestId('crew-sold-total').innerText()) === '$3,310', 'and the sold total, $3,310, the same as the office\'s');
  check(await fitsPhone(cpg), 'and nothing runs off the side of a 390 px phone');
  // The Scope card itself (a full-page shot puts the phone's tab bar over its last row).
  for (const scheme of ['light', 'dark']) {
    await cpg.emulateMedia({ colorScheme: scheme });
    check(await fitsPhone(cpg), `${scheme}: the Scope card fits a 390 px phone`);
    await cpg.locator('[aria-labelledby="sold-scope-title"]').screenshot({ path: SHOTS + `65-crew-scope-taken-off-${scheme}.png` });
  }
  await cpg.emulateMedia({ colorScheme: 'light' });
  await cpg.getByRole('button', { name: 'Back to jobs', exact: true }).click();
  noConsoleErrors('a change order that takes work off');
}

step('print proposal: the office prints the ServiceMinder proposal for the customer: the sold card\'s lines, rebates and total, the house, the franchise\'s details; a crew cannot open it');
/** The sold card's rows as the job page shows them: per proposal, each row's price and the total. */
const soldCardRows = (p) =>
  p.locator('section[aria-labelledby="sold-title"] article[data-proposal]').evaluateAll((arts) =>
    arts.map((a) => ({
      id: a.getAttribute('data-proposal'),
      rows: Object.fromEntries([...a.querySelectorAll('tr[data-line]')].map((tr) => [tr.getAttribute('data-line'), tr.querySelector('td:last-child').innerText.trim()])),
      total: a.querySelector('[data-testid=proposal-total]').innerText.trim(),
    })),
  );
/** The printed proposal's rows: per proposal, each row's price and the total. */
const printRows = (p) =>
  p.locator('[data-testid=print-proposal] section[data-proposal]').evaluateAll((secs) =>
    secs.map((s) => ({
      id: s.getAttribute('data-proposal'),
      rows: Object.fromEntries([...s.querySelectorAll('li[data-line]')].map((li) => [li.getAttribute('data-line'), li.querySelector('[data-testid=print-price]').innerText.trim()])),
      total: s.querySelector('[data-testid=print-proposal-total]').innerText.trim(),
    })),
  );
/** Each printed row's price is the sold card's for the same row, and each total too. */
const sameAsCard = (card, printed) =>
  printed.length > 0 && printed.every((b) => {
    const c = card.find((x) => x.id === b.id);
    return c && c.total === b.total && Object.entries(b.rows).every(([k, v]) => c.rows[k] === v);
  });
{
  const job = jobOf('90006');
  await of.goto(BASE + `/jobs/${job}`);
  const card = await soldCardRows(of);
  const cardTotal = await of.getByTestId('sold-total').innerText();
  const printLink = of.getByTestId('print-proposal-link');
  check((await printLink.getAttribute('href')) === `/jobs/${job}/proposal`, 'the sold card has Print proposal');
  await printLink.click();
  await of.waitForURL(`**/jobs/${job}/proposal`);
  const sheet = of.getByTestId('print-proposal');
  await sheet.waitFor({ timeout: 20000 });
  const printed = await printRows(of);
  check(sameAsCard(card, printed), `every printed line and total is the sold card's: ${JSON.stringify(printed)}`);
  check(printed.map((b) => b.id).join(',') === '70001,70005', 'both proposals sold on the job print: the proposal and its change order');
  // What the paper crosses out is what the crew's scope view reads as taken off (the office's read of it),
  // line for line: the removed lines crossed out, the take-off lines as take-offs, nothing else.
  const viewSays = (kind) =>
    psql(
      `set request.jwt.claim.sub = '${OFFICE.id}'; set role authenticated; ` +
        `select coalesce(string_agg(proposal_id || ':l' || line_no, ',' order by proposal_id, line_no), 'none') from crew_serviceminder_scope_view where job_id = '${job}' and kind = '${kind}'`,
    )
      .split('\n')
      .pop();
  const paperSays = (sel) =>
    of.locator('[data-testid=print-proposal] section[data-proposal]').evaluateAll((secs, q) => secs.flatMap((s) => [...s.querySelectorAll(q)].map((li) => `${s.getAttribute('data-proposal')}:${li.getAttribute('data-line')}`)).join(',') || 'none', sel);
  const [removed, takenOff] = [viewSays('removed'), viewSays('taken_off')];
  const [struckOnPaper, offOnPaper] = [await paperSays('li[data-struck=true]'), await paperSays('li[data-kind=taken_off]')];
  check(removed !== 'none' && struckOnPaper === removed && offOnPaper === takenOff, `the paper crosses out exactly what the crew's sheet reads as removed (${struckOnPaper} / ${removed}) and prints its take-offs (${offOnPaper} / ${takenOff})`);
  check((await of.getByTestId('print-total').innerText()).trim() === '$3,310.00' && cardTotal.includes('$3,310.00'), `the sold price all told, $3,310.00, as the job page says it ("${cardTotal}")`);
  const t = await sheet.innerText();
  check(has(t, ['Your home comfort proposal', 'Drew Sample', 'ServiceMinder proposal 70001', 'Air Seal Rebate', '-$900.00', 'Bonus Rebate (Valid Until 12/31)', '-$700.00', 'Taken off by a change order']), 'the rebates print as minus, and the crawl space walls the change order took off are crossed out');
  check((await sheet.locator('li[data-struck=true]').count()) === 1 && (await sheet.locator('li[data-kind=money]').count()) >= 5, 'one line crossed out, the rebates as money lines');
  // Each row headed by what it is, as the crew's tech sheet heads it; a renamed row says what the ticket calls it.
  const sales = await sheet.locator('li[data-line]').filter({ hasText: 'On the ticket as Sales' }).allInnerTexts();
  const heads = await sheet.locator('li[data-line] > span.min-w-0 > span.font-extrabold').allInnerTexts();
  check(
    !heads.includes('Sales') && sales.length === 2 && sales.some((r) => r.includes('Baffles') && r.includes('Baffle attic space at the eaves')) && sales.some((r) => r.includes('Bonus Rebate (Valid Until 12/31)')),
    `no row is headed "Sales": the baffles and the bonus rebate are headed by what they are, "On the ticket as Sales" under each (${heads.join(' | ')})`,
  );
  const markers = await sheet.locator('[data-testid=house-drawing] [data-marker]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-marker')}:${e.getAttribute('data-spot')}`));
  const numbered = await sheet.locator('li[data-line][data-n]').evaluateAll((els) => els.filter((e) => e.getAttribute('data-spot')).map((e) => `${e.getAttribute('data-n')}:${e.getAttribute('data-spot')}`));
  check(markers.length > 0 && markers.join(' ') === numbered.join(' ') && !markers.some((m) => m.endsWith(':crawl_space')), `the house's markers are the numbered lines' (${markers.join(' ')}), none on the crawl space taken off`);
  check(!/cost|margin|\$\d[\d,]*\.\d\d\s*\/\s*hr/i.test(t) && !(await of.locator('main').innerText()).includes('Open the customer'), "no cost or margin, and never the customer's ServiceMinder link");
  // The customer's paper is as it was: nothing of what the rebate program pays the business, nor its revenue.
  check(!/Energize Delaware|pays us|revenue|Customer pays|6,810|\$3,500/i.test(await of.locator('main').innerText()), "the customer's paper says nothing of what Energize Delaware pays the business, nor any revenue");
  // On paper: no menu, no buttons, the sheet only.
  await of.emulateMedia({ media: 'print' });
  const onPaper = await of.evaluate(() => {
    const shown = (el) => !!el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0;
    return { sidebar: shown(document.querySelector('[data-shell-sidebar]')), tabbar: shown(document.querySelector('[data-shell-tabbar]')), buttons: [...document.querySelectorAll('button')].filter(shown).map((b) => b.innerText.trim()), sheet: shown(document.querySelector('[data-testid=print-proposal]')) };
  });
  check(onPaper.sheet && !onPaper.sidebar && !onPaper.tabbar && onPaper.buttons.length === 0, `printed: the sheet, no menu and no buttons (${JSON.stringify(onPaper)})`);
  const pdf = await of.pdf({ preferCSSPageSize: true });
  const sizes = [...pdf.toString('latin1').matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g)].map((m) => `${Math.round(m[1])}x${Math.round(m[2])}`);
  check(sizes.length > 0 && sizes.every((x) => x === '612x792'), `saved as a PDF on US Letter pages: ${sizes.join(', ')}`);
  await of.screenshot({ path: SHOTS + 'custsheet-print-proposal-desktop-print.png', fullPage: true });
  await of.emulateMedia({ media: 'screen' });
  await of.screenshot({ path: SHOTS + 'custsheet-print-proposal-desktop-light.png', fullPage: true });
  for (const [size, opts] of [['390', phone], ['desktop', { viewport: { width: 1280, height: 900 } }]]) {
    for (const scheme of size === '390' ? ['light', 'dark'] : ['dark']) {
      const px = await browser.newContext({ ...opts, colorScheme: scheme });
      await px.addCookies([sessionCookie(OFFICE)]);
      const pp = await px.newPage();
      watchErrors(pp, 'OFFICE-PRINT');
      await pp.goto(BASE + `/jobs/${job}/proposal`);
      await pp.getByTestId('print-proposal').waitFor({ timeout: 20000 });
      if (size === '390') check(await fits390(pp), `the print page fits a 390 px phone (${scheme})`);
      await pp.screenshot({ path: SHOTS + `custsheet-print-proposal-${size}-${scheme}.png`, fullPage: true });
      if (size === '390' && scheme === 'light') {
        await pp.emulateMedia({ media: 'print' });
        await pp.screenshot({ path: SHOTS + 'custsheet-print-proposal-390-print.png', fullPage: true });
      }
      await px.close();
    }
  }
  // A crew member is told whose page it is; a visitor signed out goes to sign in.
  await cpg.goto(BASE + `/jobs/${job}/proposal`);
  await cpg.waitForURL(/\/no-access/);
  check(!(await cpg.locator('body').innerText()).includes('Air Seal Rebate'), 'a crew member cannot open the printed proposal: the no-access page, nothing of it');
  const anon = await browser.newContext(phone);
  const ap2 = await anon.newPage();
  await ap2.goto(BASE + `/jobs/${job}/proposal`);
  await ap2.waitForURL(/\/login/);
  check(!(await ap2.locator('body').innerText()).includes('Air Seal Rebate'), 'signed out: the sign-in page');
  await anon.close();
  await cpg.goto(BASE + '/crew');
  noConsoleErrors('the printed proposal');
}

step('print proposal on Letter paper: the band with the house is page 1 on its own, a long legend and all (the drawing gives up height); a legend too long for that starts page 2 whole; with no line on a spot of the house the band is a heading and the work follows it; a long address wraps on a 390 px phone');
{
  /**
   * The paper as Chromium prints it on Letter: the band laid out at the paper's width (7.5in inside the
   * margins, 720 px), and the PDF's pages: the whole paper, the band alone (the work taken off) and the
   * work alone (the band taken off). A cover holds one page when the band alone prints on one page and
   * the paper is one page longer than the work alone (nothing of the band pushed onto the work's page).
   */
  const onLetter = async (jobId) => {
    const lx = await browser.newContext({ viewport: { width: 720, height: 960 } });
    await lx.addCookies([sessionCookie(OFFICE)]);
    const lp = await lx.newPage();
    watchErrors(lp, 'OFFICE-LETTER');
    await lp.goto(BASE + `/jobs/${jobId}/proposal`);
    await lp.getByTestId('print-proposal').waitFor({ timeout: 20000 });
    await lp.emulateMedia({ media: 'print' });
    const band = await lp.evaluate(() => {
      const h = document.querySelector('[data-testid=print-proposal] > header');
      const r = h.getBoundingClientRect();
      const d = h.querySelector('[data-testid=house-drawing]');
      const legend = h.querySelector('[aria-label="Where the work is"]');
      return {
        cover: h.getAttribute('data-cover') === 'true',
        bottom: Math.round(r.bottom + window.scrollY),
        drawing: d ? `${Math.round(d.getBoundingClientRect().width)}x${Math.round(d.getBoundingClientRect().height)}` : null,
        inside: [d, legend].every((e) => !e || e.getBoundingClientRect().bottom <= r.bottom + 0.5),
        rows: legend ? new Set([...legend.children].map((c) => Math.round(c.getBoundingClientRect().top))).size : 0,
      };
    });
    const pages = PDF_PAGES(await lp.pdf({ preferCSSPageSize: true, printBackground: true, path: SHOTS + `custsheet-print-letter-${jobId.slice(0, 8)}.pdf` }));
    // The band alone: its own page break after it off too (it would start a blank page for whatever
    // empty element follows the sheet); what counts is whether the band itself fits on one page.
    await lp.evaluate(() => {
      const sheet = document.querySelector('[data-testid=print-proposal]');
      window.__work = [...sheet.children].filter((c) => c.tagName !== 'HEADER');
      for (const c of window.__work) c.remove();
      sheet.querySelector(':scope > header').style.breakAfter = 'auto';
    });
    const bandPages = PDF_PAGES(await lp.pdf({ preferCSSPageSize: true, printBackground: true }));
    await lp.evaluate(() => {
      const sheet = document.querySelector('[data-testid=print-proposal]');
      sheet.querySelector(':scope > header').remove();
      sheet.append(...window.__work);
    });
    const workPages = PDF_PAGES(await lp.pdf({ preferCSSPageSize: true, printBackground: true }));
    await lx.close();
    return { ...band, pages, bandPages, workPages };
  };
  const tall = (b) => Number(b.drawing?.split('x')[1] ?? 0);
  const job = jobOf('90006');
  const asSold = await onLetter(job);
  check(asSold.cover && asSold.bottom <= 960 && asSold.inside && asSold.bandPages === 1 && asSold.pages === asSold.workPages + 1, `as sold: the band with the house is page 1 on its own, the work from page 2 (${JSON.stringify(asSold)})`);
  // The proposal with five more spots of work and two long lines off the drawing (each a chip of its own):
  // a legend of five rows. Lines added to Koala's copy for this check only, and taken off again.
  const more = [
    [60, 'Attic-Hatch Master', 250, 'Install the zippered stair cover'],
    [61, 'Sales', 140, 'Vent two bath fans to the back soffit through insulated duct'],
    [62, 'Dense Pack', 2700, 'Dense pack cellulose in the exterior walls 900SQFT'],
    [63, 'Fiberglass', 1180, 'Garage attic fiberglass to R-38 480SQFT'],
    [64, 'Sales', 300, 'Kneewall batts 220SQFT'],
    [65, 'Sales', 900, 'Supply and install a whole-house dehumidifier in the basement with a condensate pump to the sump'],
    [66, 'Sales', 450, 'Install a smart thermostat with remote sensors in the upstairs bedrooms and the finished basement'],
  ];
  const linesBefore = psql('select count(*) from serviceminder_proposal_lines where proposal_id = 70001');
  psql(`insert into serviceminder_proposal_lines (proposal_id, line_no, part_name, description, quantity, unit_price, line_total) values ${more.map(([n, part, t, d]) => `(70001, ${n}, '${part}', '${d}', 1, ${t}, ${t})`).join(', ')}`);
  try {
    const long = await onLetter(job);
    check(
      long.cover && long.rows >= 4 && long.bottom <= 960 && long.inside && tall(long) >= 192 && tall(long) < tall(asSold) && long.bandPages === 1 && long.pages === long.workPages + 1,
      `a legend of ${long.rows} rows: the band is still page 1 on its own, no taller than the page inside its margins (960 px), the drawing smaller but over 2in, the work from page 2 (${JSON.stringify(long)})`,
    );
    // Three more long lines off the drawing, one a product code with no spaces (round 4): short chips
    // ("Attic stairs", "Kneewalls") share their rows, and the legend still fits beside a 2in drawing, so
    // the band is a cover, never a heading that runs its legend onto page 2.
    const offs = [
      [67, 'ProductCodeXJ9000-ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789-SUPERLONGUNBROKENWORD'],
      [68, 'Supply and install item number 1 of the extra equipment list for the mechanical room'],
      [69, 'Supply and install item number 2 of the extra equipment list for the mechanical room'],
    ];
    psql(`insert into serviceminder_proposal_lines (proposal_id, line_no, part_name, description, quantity, unit_price, line_total) values ${offs.map(([n, d]) => `(70001, ${n}, 'Sales', '${d}', 1, 99, 99)`).join(', ')}`);
    const longer = await onLetter(job);
    check(
      longer.cover && longer.rows > long.rows && longer.bottom <= 960 && longer.inside && tall(longer) >= 192 && longer.bandPages === 1 && longer.pages === longer.workPages + 1,
      `a legend of ${longer.rows} rows that fits beside a 2in drawing is a cover: one page, the whole legend on it, the work from page 2 (${JSON.stringify(longer)})`,
    );
    // Ten more: no legend that long fits beside a 2in drawing. The band is a heading, its drawing full
    // size on page 1, and the legend starts page 2 whole: never a row of it left under the drawing.
    psql(`insert into serviceminder_proposal_lines (proposal_id, line_no, part_name, description, quantity, unit_price, line_total) values ${Array.from({ length: 10 }, (_, i) => `(70001, ${70 + i}, 'Sales', 'Supply and install item number ${3 + i} of the extra equipment list for the mechanical room', 1, 99, 99)`).join(', ')}`);
    const hx = await browser.newContext({ viewport: { width: 720, height: 960 } });
    await hx.addCookies([sessionCookie(OFFICE)]);
    const hp = await hx.newPage();
    watchErrors(hp, 'OFFICE-LETTER-HEADING');
    await hp.goto(BASE + `/jobs/${job}/proposal`);
    await hp.getByTestId('print-proposal').waitFor({ timeout: 20000 });
    await hp.emulateMedia({ media: 'print' });
    const heading = await hp.evaluate(() => {
      const h = document.querySelector('[data-testid=print-proposal] > header');
      const d = h.querySelector('[data-testid=house-drawing]');
      const legend = h.querySelector('[aria-label="Where the work is"]');
      return { cover: h.getAttribute('data-cover') === 'true', drawing: d ? Math.round(d.getBoundingClientRect().width) : 0, legend: Math.round(legend.getBoundingClientRect().height), breakBefore: getComputedStyle(legend).breakBefore };
    });
    // The band alone (the work taken off), then the band with only the legend's first chip: both two
    // pages, so not even one chip is left on page 1 under the drawing; and the legend fits a page.
    await hp.evaluate(() => {
      const sheet = document.querySelector('[data-testid=print-proposal]');
      for (const c of [...sheet.children]) if (c.tagName !== 'HEADER') c.remove();
    });
    const headingBand = PDF_PAGES(await hp.pdf({ preferCSSPageSize: true, printBackground: true }));
    await hp.evaluate(() => {
      for (const li of [...document.querySelectorAll('[aria-label="Where the work is"] > li')].slice(1)) li.remove();
    });
    const firstChip = PDF_PAGES(await hp.pdf({ preferCSSPageSize: true, printBackground: true }));
    await hx.close();
    check(
      !heading.cover && heading.drawing >= 600 && heading.breakBefore === 'page' && heading.legend <= 960 - 28 && headingBand === 2 && firstChip === 2,
      `a legend too long for a cover: the band a heading, the drawing full size on page 1, the legend starting page 2 whole (${JSON.stringify({ ...heading, headingBand, firstChip })})`,
    );
  } finally {
    psql('delete from serviceminder_proposal_lines where proposal_id = 70001 and line_no between 60 and 79');
  }
  check(psql('select count(*) from serviceminder_proposal_lines where proposal_id = 70001') === linesBefore, 'the lines added for the check are taken off again');
  // The hand-booked install's proposal (one line) with words that name no spot on the house: no drawing,
  // so the band is a heading and the work follows it on page 1: one page in all. Put back after.
  const hand = jobOf('90012');
  const before70011 = psql("select part_name || '|' || description from serviceminder_proposal_lines where proposal_id = 70011");
  psql("update serviceminder_proposal_lines set part_name = 'Sales', description = 'Supply and install a whole-house dehumidifier' where proposal_id = 70011");
  try {
    const none = await onLetter(hand);
    check(!none.cover && none.drawing === null && none.bandPages === 1 && none.pages === 1 && none.workPages === 1, `no line on a spot of the house: no drawing, the band a heading, the work after it on page 1, one page in all (${JSON.stringify(none)})`);
  } finally {
    const [part, words] = before70011.split('|');
    psql(`update serviceminder_proposal_lines set part_name = '${part}', description = '${words}' where proposal_id = 70011`);
  }
  check(psql("select part_name || '|' || description from serviceminder_proposal_lines where proposal_id = 70011") === before70011, 'and its line is put back');
  // A long unbroken word in the customer's address wraps inside the sheet on a 390 px phone (the sheet
  // cuts off what runs past its edge). The address part put back after.
  const street2 = psql("select coalesce(street2, '') from serviceminder_proposals where id = 70001");
  psql("update serviceminder_proposals set street2 = 'Extraordinarilylongstreetnamewithoutanyspacesatall' where id = 70001");
  try {
    const nx = await browser.newContext(phone);
    await nx.addCookies([sessionCookie(OFFICE)]);
    const np = await nx.newPage();
    watchErrors(np, 'OFFICE-PRINT-390');
    await np.goto(BASE + `/jobs/${job}/proposal`);
    await np.getByTestId('print-proposal').waitFor({ timeout: 20000 });
    const cut = await np.evaluate(() => {
      const sheet = document.querySelector('[data-testid=print-proposal]');
      const edge = sheet.getBoundingClientRect().right;
      const out = [];
      const walk = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (!n.textContent.trim()) continue;
        const r = document.createRange();
        r.selectNodeContents(n);
        const right = Math.max(...[...r.getClientRects()].map((x) => x.right));
        if (right > edge + 0.5) out.push(`${n.textContent.trim().slice(0, 40)} (${Math.round(right)} > ${Math.round(edge)})`);
      }
      return out;
    });
    check((await np.getByTestId('print-proposal').innerText()).includes('Extraordinarilylongstreetnamewithoutanyspacesatall') && cut.length === 0 && (await fits390(np)), `a long word in the address wraps inside the sheet at 390 px: nothing cut off at its edge (${cut.join(' | ') || 'none'})`);
    await np.screenshot({ path: SHOTS + 'custsheet-print-proposal-390-long-address.png' });
    await nx.close();
  } finally {
    psql(`update serviceminder_proposals set street2 = ${street2 ? `'${street2}'` : 'null'} where id = 70001`);
  }
  check(psql("select coalesce(street2, '') from serviceminder_proposals where id = 70001") === street2, 'and the address is put back');
  noConsoleErrors('the printed proposal on Letter paper');
}

step("print proposal: ServiceMinder changed a proposal and its lines are not read again yet: the paper prints none of the lines Koala last read, and the screen says to wait");
{
  // What serviceminder_apply_proposals leaves when an update reads a proposal's new head (accepted, a
  // new status, tax or service) but not its lines (over the update's budget, refused, or waiting a day
  // after a refusal): the old lines kept, lines_read false and the total not known. Put back after.
  const job = jobOf('90006');
  const before = psql('select lines_read || \'|\' || coalesce(total::text, \'\') from serviceminder_proposals where id = 70001');
  const kept = psql('select count(*) from serviceminder_proposal_lines where proposal_id = 70001');
  psql('update serviceminder_proposals set lines_read = false, total = null where id = 70001');
  try {
    await of.goto(BASE + `/jobs/${job}/proposal`);
    const sheet = of.getByTestId('print-proposal');
    await sheet.waitFor({ timeout: 20000 });
    const block = sheet.locator('section[data-proposal="70001"]');
    const t = (await sheet.innerText()).replace(/\s+/g, ' ');
    check(Number(kept) > 0 && (await block.locator('li[data-line]').count()) === 0 && (await sheet.locator('[data-testid=house-drawing]').count()) === 0, `Koala still holds its ${kept} old lines, and none prints: no row, no number, no drawing`);
    check(!/Fiberglass|Air Seal Rebate|Bonus Rebate|\$2,700\.00|-\$900\.00/.test(t), 'nothing of the old lines anywhere on the paper (their words or prices)');
    check((await block.innerText()).includes('The lines of this proposal are not in Koala yet.') && (await block.getByTestId('print-proposal-total').innerText()).trim() === 'Not known', 'the paper says its lines are not in Koala yet, and its total "Not known"');
    const notes = (await of.getByTestId('print-notes').innerText()).replace(/\s+/g, ' ');
    check(
      has(notes, ['Proposal 70001 (Attic, basement and crawl space): ServiceMinder changed it after Koala read its lines', 'wait for them before you hand it to the customer']),
      `the screen names the proposal and says the paper is not ready to hand over: ${notes}`,
    );
    noConsoleErrors('a printed proposal whose lines are not read');
  } finally {
    const [read, total] = before.split('|');
    psql(`update serviceminder_proposals set lines_read = ${read === 't' || read === 'true'}, total = ${total ? total : 'null'} where id = 70001`);
  }
  check(psql('select lines_read || \'|\' || coalesce(total::text, \'\') from serviceminder_proposals where id = 70001') === before, `and the proposal is put back (${before})`);
}

step("proposals: a change order with the crew's labor on a line ServiceMinder marks internal: the office sees it; the crew never reads its hours, rate or amount, nor a total it would show in");
{
  // The office adds a bath fan vent (2 at $150, $50 off the line) and writes the crew's labor on an
  // internal line (16 hours at $40): the customer accepts. Made-up numbers.
  const addOn = {
    ...smProposal({ id: 70006, contact: 'C506', ...drew, accepted: plusDays(today, -1), date: plusDays(today, -1), title: 'Change order: bath fan vent',
      lines: [
        { ...smLine(0, 'Bath Fan Vent', 250, 'Bath fan vent run to the outside'), Quantity: 2, UnitPrice: 150, Discount: 50 },
        { ...smLine(1, 'Installer Labor', 640, 'Crew of 2'), Quantity: 16, UnitPrice: 40, IsInternal: true },
      ] }),
    ChangeOrderForProposalId: 70001,
  };
  smProposalsNow = [...smProposalsNow, addOn];
  await smControl({ proposals: smProposalsNow, reset: false });
  letSyncNowRun();
  await of.goto(BASE + '/appointments');
  const bar = of.getByTestId('sync-bar');
  await bar.getByRole('button', { name: 'Sync now' }).click();
  await bar.getByText('Proposals: 1 new', { exact: false }).first().waitFor({ timeout: 90000 });
  const job = jobOf('90006');
  check(psql(`select sold_total from serviceminder_job_summary where job_id = '${job}'`) === '4200.00', 'the change order counts with its proposal, the labor too: 4,200.00');
  await ap.goto(BASE + `/jobs/${job}`);
  await ap.getByTestId('sold-total').waitFor();
  check((await ap.getByTestId('sold-total').innerText()).includes('$4,200.00') && has(await ap.locator('main').innerText(), ['Installer Labor', '640.00']),
    'the owner sees the sold price, $4,200.00, and the labor line');
  // The crew's download: the bath fan at its price with its own discount; nothing of the labor line, and
  // no total for the change order (the total less its lines would be the labor).
  const priced = JSON.parse(
    await cpg.evaluate(async () => (await fetch('/api/crew/jobs', { headers: { 'x-koala-crew-app': 'bookings', 'x-koala-crew-scope': 'serviceminder', 'x-koala-crew-prices': 'customer' } })).text()),
  ).jobs;
  const mine = priced.find((j) => j.jobId === job);
  const fan = (mine?.soldScope ?? []).find((l) => l.proposalId === 70006);
  check(fan?.part === 'Bath Fan Vent' && fan.quantity === 2 && fan.unitPrice === 150 && fan.discount === 50 && fan.lineTotal === 250,
    `the bath fan at its price, with its own discount: ${JSON.stringify(fan)}`);
  check((mine?.soldScope ?? []).filter((l) => l.proposalId === 70006).length === 1, 'and no other line of the change order (never the labor, not even as an amount)');
  const heads = (mine?.soldPrices?.proposals ?? []).map((p) => `${p.proposalId}:${p.total}:${p.totalOfficeOnly ?? false}`).join(' | ');
  check(heads === '70001:4510:false | 70005:-1200:false | 70006:null:true', `each proposal's total, the change order's kept for the office: ${heads}`);
  const sold = JSON.stringify({ scope: mine?.soldScope, prices: mine?.soldPrices });
  check(!/installer|labor|crew of/i.test(JSON.stringify(mine)) && !/\b(640|890|4,?200)\b/.test(sold), `never the labor line's words or amount, nor a total that holds it, in the job the crew app downloads: ${sold}`);
  check(!(mine?.soldScope ?? []).some((l) => l.quantity === 16 || l.unitPrice === 40), 'nor its hours or rate');
  await cpg.goto(BASE + '/crew');
  await cpg.getByRole('heading', { name: 'Jobs' }).waitFor();
  await cpg.getByRole('button', { name: 'Sync now' }).click();
  await cpg.waitForTimeout(1500);
  await cpg.locator('button', { hasText: 'Insulation Removal and Disposal' }).first().click();
  const scope = cpg.getByTestId('crew-sold-scope');
  await scope.waitFor({ timeout: 20000 });
  await openPriceLines(cpg);
  const st = (await scope.innerText()).replace(/\s+/g, ' ');
  check(has(st, ['Bath Fan Vent', '$250', '2 × $150, less $50']), `the bath fan: how many at what price, less its own discount, beside its amount: ${st}`);
  check((await scope.getByTestId('crew-proposal-total').allInnerTexts()).join(' | ') === '$4,510 | -$1,200 | Not shown', 'the change order\'s total is not shown');
  check((await scope.getByTestId('crew-total-office-only').innerText()).includes('for the office only'), 'and the card says why');
  check((await scope.getByTestId('crew-sold-total').count()) === 0, 'no Sold total: it would hold the labor');
  const body = await cpg.locator('body').innerText();
  check(!/installer|labor|crew of|\$640|\$40\b|\$4,200|\$890/i.test(body), 'nothing of the labor anywhere on the phone');
  // The phone's own copy of its jobs (for no signal): nothing of the labor either.
  const cached = await cpg.evaluate(async (id) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('koala-crew');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    try {
      if (!db.objectStoreNames.contains('jobs')) return '';
      const row = await new Promise((res, rej) => {
        const r = db.transaction('jobs').objectStore('jobs').get(id);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      return JSON.stringify(row ?? null);
    } finally {
      db.close();
    }
  }, job);
  const cachedJob = cached ? (JSON.parse(cached)?.job ?? null) : null;
  const cachedSold = JSON.stringify({ scope: cachedJob?.soldScope, prices: cachedJob?.soldPrices });
  check(cachedSold.includes('Bath Fan Vent') && cachedSold.includes('"totalOfficeOnly":true') && !/installer|labor|crew of/i.test(cached) && !/\b(640|890|4,?200)\b/.test(cachedSold),
    `the phone's copy has the bath fan and no total for the change order, never the labor: ${cachedSold}`);
  check(await fitsPhone(cpg), 'and nothing runs off the side of a 390 px phone');
  await cpg.locator('[aria-labelledby="sold-scope-title"]').screenshot({ path: SHOTS + '65b-crew-scope-office-only-total.png' });
  await cpg.getByRole('button', { name: 'Back to jobs', exact: true }).click();
  noConsoleErrors('a change order with an internal labor line');
}

step("print proposal: the crew's labor on an internal line never prints, nor a total that would hold it");
{
  const job = jobOf('90006');
  await of.goto(BASE + `/jobs/${job}/proposal`);
  const sheet = of.getByTestId('print-proposal');
  await sheet.waitFor({ timeout: 20000 });
  const all = await of.locator('main').innerText();
  check(!/installer|labor|crew of|\$640|\$890|\$4,200/i.test(all), 'nothing of the labor anywhere on the page, nor the total that holds it');
  check(has(await sheet.innerText(), ['Change order: bath fan vent', 'Bath Fan Vent', '$250.00']), 'the bath fan vent prints at its price');
  const totals = await of.locator('[data-testid=print-proposal] [data-testid=print-proposal-total]').allInnerTexts();
  check(totals.join(' | ') === '$4,510.00 | -$1,200.00 | Not shown' && (await of.getByTestId('print-total').innerText()).trim() === 'Not shown', `each total as the card has it, the change order's and the job's not shown: ${totals.join(' | ')}`);
  check((await of.getByTestId('print-notes').innerText()).includes('marks internal'), 'the office is told why, on the screen only');
  // On a 390 px phone the links in the notes ("back to the job") are full 48 px tap targets.
  const nctx = await browser.newContext(phone);
  await nctx.addCookies([sessionCookie(OFFICE)]);
  const np = await nctx.newPage();
  watchErrors(np, 'OFFICE-PRINT-NOTES');
  await np.goto(BASE + `/jobs/${job}/proposal`);
  await np.getByTestId('print-notes').waitFor({ timeout: 20000 });
  const noteLinks = await np.evaluate(() =>
    [...document.querySelector('[data-testid=print-notes]').parentElement.querySelectorAll('a[href]')].map((a) => `${a.textContent.trim()} ${Math.round(a.getBoundingClientRect().height)}`),
  );
  check(noteLinks.length > 0 && noteLinks.every((l) => Number(l.split(' ').pop()) >= 48), `the links in the notes are at least 48 px tall on a 390 px phone (${noteLinks.join(', ')})`);
  await nctx.close();
  noConsoleErrors('the printed proposal with an internal line');
}

step("tech sheet: a job sold in ServiceMinder: its prices and rebates, the work order numbered like the house with each line's price, the line a change order took off crossed out and never ticked, the spray foam rule");
{
  const job = jobOf('90006');
  await cpg.goto(BASE + '/crew');
  await cpg.getByRole('heading', { name: 'Jobs' }).waitFor();
  await cpg.getByRole('button', { name: 'Sync now' }).click();
  await cpg.waitForTimeout(1500);
  await cpg.locator('button', { hasText: 'Insulation Removal and Disposal' }).first().click();
  const wo = cpg.getByTestId('work-order');
  await wo.waitFor({ timeout: 20000 });
  // Five spots in the legend: the band takes the first screen, and Start is still on it, above the tab bar.
  const fold = await mainActionShown(cpg, /^(Start|Start job|Complete|Complete job)$/);
  check(fold.some((b) => b.shown), `390x844, a job with a full legend just opened: its Start or Complete button fully on screen above the tab bar, tappable (${fold.map((b) => `${b.name} ${b.top}-${b.bottom}, tab bar at ${b.floor}`).join('; ')})`);
  // Every row of the work order (data-kind), numbered or not: a line a change order took off has no number.
  const rows = await wo.locator('li[data-kind]').evaluateAll((els) =>
    els.map((e) => ({ n: e.dataset.n ?? '-', spot: e.dataset.spot, struck: e.dataset.struck === 'true', mark: !!e.querySelector('[data-struck-mark]'), title: e.querySelector('h3, h4')?.textContent ?? '', boxes: e.querySelectorAll('[role=checkbox]').length, text: e.innerText })),
  );
  check(
    rows.map((r) => `${r.n} ${r.title}`).join(' | ') ===
      '1 Fiberglass | 2 Insulation Removal and Disposal | 3 Home Air Sealing | 4 Baffles | 5 Closed Cell 2" LP | - Closed Cell 2" LP | 6 Bath Fan Vent',
    `every line of work, the lines to do numbered 1 to 6 with no gap, never a rebate: ${rows.map((r) => `${r.n} ${r.title}`).join(' | ')}`,
  );
  check(!rows.some((r) => /^Taken off/.test(r.title)) && ((await wo.innerText()).match(/crawl space walls/gi) ?? []).length === 1,
    "the crawl space walls the change order took off said once: the line crossed out, never the change order's take-off line again");
  check((await wo.getByTestId('work-progress').innerText()) === '0 of 6 done', `the count uses the same numbers: ${await wo.getByTestId('work-progress').innerText()}`);
  check(rows[3].text.includes('On the ticket as Sales') && (await wo.getByRole('checkbox', { name: 'Done: 4. Baffles', exact: true }).count()) === 1, 'the line under "Sales" titled by what it is (the baffles), saying what the ticket calls it');
  check((await wo.locator('li[data-kind] h3').count()) === rows.length && (await wo.locator('h4').count()) === 0, 'its lines headed one level under the work order');
  check(rows[0].text.includes('Install fiberglass blown-in to R-49 1050SQFT') && rows[0].text.includes('1,050 sq ft') && rows[0].text.includes('$2,700'), 'each with its words, how much and its price');
  check(rows[6].text.includes('$250'), 'the bath fan at its price');
  const struck = rows.filter((r) => r.struck);
  check(struck.length === 1 && struck.every((r) => r.n === '-' && r.mark && r.boxes === 0 && /Taken off by a change order/i.test(r.text) && r.text.includes('$1,200')),
    'the crawl space walls the change order took off: crossed out at their price, with no number (a struck mark) and no box to tick');
  check(rows.filter((r) => !r.struck).every((r) => r.boxes === 1), 'every other line has its box');
  check((await wo.locator('li[data-struck] :is(h3, h4)').first().evaluate((e) => getComputedStyle(e).textDecorationLine)) === 'line-through', 'crossed out');
  const markers = await cpg.locator('[data-testid=house-drawing] [data-marker]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-marker')}:${e.getAttribute('data-spot')}`));
  check(markers.join(',') === '1:attic,2:attic,3:air_sealing,4:baffles,5:rim_joist,6:bath_fan', `markers on the attic, the air sealing, the baffles, the rim joists and the bath fans, numbered like the work order: ${markers.join(',')}`);
  const legend = await cpg.locator('[aria-label="Where the work is"]').innerText();
  check(has(legend, ['Attic', 'Air sealing', 'Baffles', 'Rim joists', 'Bath fans']), `the legend names the spots: ${legend.replace(/\s+/g, ' ')}`);
  const chipName = (n) => cpg.locator(`[aria-label="Where the work is"] li[data-legend="${n}"]`).evaluate((li) => [...li.children].find((e) => !e.classList.contains('sr-only') && !e.hasAttribute('data-legend-numbers')).textContent);
  check((await chipName('1,2')) === 'Attic', `the fiberglass and the old insulation's removal share the attic's chip, named by the place: taking insulation out is not "Attic insulation" (${await chipName('1,2')})`);
  check(
    (await cpg.locator('[aria-label="Where the work is"] li').evaluateAll((els) => els.map((e) => e.getAttribute('data-legend')))).join(' ') === '1,2 3 4 5 6',
    'each spot once, with the numbers of every line on it (the fiberglass and the removal both in the attic)',
  );
  const price = await cpg.locator('[aria-labelledby="sold-scope-title"]').innerText();
  check(has(price, ['Price and rebates', 'Air Seal Rebate', '-$900', 'R-30 Rebate', '-$1,100']) && (await cpg.getByTestId('crew-sold-scope').getByTestId('crew-proposal-total').allInnerTexts()).join(' | ') === '$4,510 | -$1,200 | Not shown',
    "Price and rebates: the customer's prices as before, rebates as minus, each proposal's total (\"Not shown\" for the office's only)");
  check((await cpg.locator('[aria-labelledby="sold-scope-title"] li[data-kind="money"] span.text-save').count()) === 5, 'the rebates in the green of savings');
  const sums = (await cpg.getByTestId('crew-price-summary').innerText()).replace(/\s+/g, ' ');
  check(has(sums, ['Work and add-ons', '$8,010', 'Air Seal Rebate', '-$900', 'Bonus Rebate (Valid Until 12/31)', '-$700', 'Total', '$4,510']) && !sums.includes('Install fiberglass'),
    `Price and rebates is short: what the work and add-ons come to, each rebate, the total: ${sums}`);
  check(!(await cpg.getByTestId('crew-sold-lines').evaluate((d) => d.open)), 'every line at its price folded under one tap');
  check((await cpg.locator('[aria-labelledby="sold-scope-title"] dd.text-save').count()) >= 5, 'its rebates in the green of savings too');
  const truckText = await cpg.getByTestId('load-truck').innerText();
  check(
    has(truckText, ['Fiberglass', '1,050 sq ft', 'Home Air Sealing', 'Baffle attic space at the eaves', 'Closed Cell 2" LP', '130 linear ft', 'From the ticket. Check amounts on site.']) && !/\$|From the estimate/.test(truckText) && !truckText.includes('210 sq ft'),
    `Load the truck: no Koala quote, so the work on the ticket and how much of it, never a price: ${truckText.replace(/\s+/g, ' ')}`,
  );
  const safety = await cpg.getByTestId('safety').innerText();
  check(safety.includes('Spray foam') && safety.includes('Everyone and pets out during the foam work and for 24 hours after.'), 'Safety: the spray foam rule (closed cell foam on the rim joists)');
  check((await cpg.locator('[data-rule="blower-door"]').count()) === 0, 'and no blower door rule: none on this job');
  check(!/cost|margin|installer|labor/i.test(await cpg.locator('body').innerText()), 'never a cost, a margin or the crew\'s labor');
  // Pointing at a line lights its marker.
  await wo.locator('li[data-n="5"]').hover();
  check((await cpg.locator('[data-marker="5"]').getAttribute('data-hot')) === 'true', 'pointing at a line lights its marker on the house');
  await cpg.mouse.move(0, 0);
  // From the top, so the phone's bar sits where it does on the phone.
  await cpg.evaluate(() => window.scrollTo(0, 0));
  const shots = process.env.TECHSHEET_SHOTS ? `${process.env.TECHSHEET_SHOTS.replace(/\/?$/, '/')}` : null;
  for (const scheme of ['light', 'dark']) {
    await cpg.emulateMedia({ colorScheme: scheme });
    check(await fitsPhone(cpg), `${scheme}: the sheet fits a 390 px phone`);
    await cpg.screenshot({ path: SHOTS + `71-crew-tech-sheet-${scheme}.png`, fullPage: true });
    if (shots) await cpg.screenshot({ path: `${shots}${scheme}.png`, fullPage: true });
  }
  await cpg.emulateMedia({ colorScheme: 'light' });
  // The keyboard and a screen reader follow the page's order: on a phone it is the screen's, top to bottom.
  const focusWalk = async (pg) => {
    const out = [];
    await pg.evaluate(() => {
      window.scrollTo(0, 0);
      document.activeElement?.blur();
    });
    for (let i = 0; i < 120; i++) {
      await pg.keyboard.press('Tab');
      const f = await pg.evaluate(() => {
        const e = document.activeElement;
        if (!e || e === document.body) return { done: true };
        if (e.dataset.tabWalk) return { done: true };
        e.dataset.tabWalk = '1';
        if (!e.closest('[data-testid=tech-sheet]')) return { skip: true };
        const r = e.getBoundingClientRect();
        const job = document.querySelector('[data-testid=sheet-job]').getBoundingClientRect();
        return { x: r.left, y: r.top + window.scrollY, right: r.left >= job.left - 1, name: (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30) };
      });
      if (f.done) break;
      if (!f.skip) out.push(f);
    }
    await pg.evaluate(() => document.querySelectorAll('[data-tab-walk]').forEach((e) => delete e.dataset.tabWalk));
    return out;
  };
  const phoneWalk = await focusWalk(cpg);
  const backwards = phoneWalk.findIndex((f, i) => i > 0 && f.y < phoneWalk[i - 1].y - 4);
  check(phoneWalk.length > 5 && backwards === -1, `on a phone the keyboard goes down the sheet as it reads${backwards > 0 ? `: back up from "${phoneWalk[backwards - 1].name}" to "${phoneWalk[backwards].name}"` : ''}`);
  // The office and the owner open the crew app on a desktop too: the work order beside the job.
  const deskx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await deskx.addCookies([sessionCookie(CREW)]);
  const desk = await deskx.newPage();
  watchErrors(desk, 'CREW DESKTOP');
  await desk.goto(BASE + `/crew?j=${job}`);
  await desk.getByTestId('work-order').waitFor({ timeout: 20000 });
  const side = await desk.evaluate(() => {
    const a = document.querySelector('[data-testid=work-order]').getBoundingClientRect();
    const b = document.querySelector('[data-testid=sheet-job]').getBoundingClientRect();
    return { beside: b.left > a.right - 1, top: Math.abs(a.top - b.top) < 200 };
  });
  check(side.beside, 'on a desktop the work order sits beside the job');
  // No tab bar from 1024 px: with the card's Start job or Complete job fully on screen, the Back bar shows
  // the job's status, never a second, short Start or Complete.
  const main = desk.getByRole('button', { name: /^(Start job|Complete job)$/ });
  await main.waitFor({ timeout: 10000 });
  await desk.waitForTimeout(500);
  const deskMain = await main.evaluate((b) => {
    const r = b.getBoundingClientRect();
    const head = document.querySelector('header').getBoundingClientRect();
    return { name: b.textContent.trim(), top: Math.round(r.top), bottom: Math.round(r.bottom), on: r.top >= head.bottom && r.bottom <= window.innerHeight, h: window.innerHeight };
  });
  const bar = desk.getByRole('banner');
  check(deskMain.on && (await desk.getByTestId('quick-action').count()) === 0 && (await bar.getByRole('button').count()) === 1 && /scheduled|in progress|today/i.test(await bar.innerText()),
    `1280x900: ${deskMain.name} on screen (${deskMain.top}-${deskMain.bottom} of ${deskMain.h}), so the Back bar shows the status, no quick Start or Complete: ${(await bar.innerText()).replace(/\s+/g, ' ')}`);
  // The keyboard reads the screen's way: down the work order on the left, then the job on the right;
  // never the right column first and then back to the left.
  const deskWalk = await focusWalk(desk);
  const sides = deskWalk.map((f) => (f.right ? 'R' : 'L')).join('');
  const afterCall = deskWalk.findIndex((f) => /^Call\b/.test(f.name));
  check(/^L+R+$/.test(sides) && (afterCall === -1 || afterCall === deskWalk.length - 1 || deskWalk[afterCall + 1].right),
    `on a desktop the keyboard goes down the work order (left), then the job (right): ${deskWalk.map((f) => `${f.right ? 'R' : 'L'}:${f.name}`).join(' > ')}`);
  await desk.screenshot({ path: SHOTS + '71-crew-tech-sheet-desktop.png', fullPage: true });
  if (shots) await desk.screenshot({ path: `${shots}desktop.png`, fullPage: true });
  await deskx.close();
  noConsoleErrors('the tech sheet of a job sold in ServiceMinder');
}

step('tech sheet: a job a phone cached with an older app (no booking, no notes, no prices, no kinds) still opens with no signal; the next sync brings the rest');
{
  const job = jobOf('90006');
  await cctx.setOffline(true);
  offlineStep = true;
  // The copy an app from before the booking and the prices came would have kept.
  await cpg.evaluate(async (id) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('koala-crew');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    try {
      const row = await new Promise((res, rej) => {
        const r = db.transaction('jobs').objectStore('jobs').get(id);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const j = row.job;
      delete j.booking;
      delete j.notes;
      delete j.soldPrices;
      delete j.signedQuote;
      j.soldScope = (j.soldScope ?? [])
        .filter((l) => !l.kind || ['work', 'taken_off', 'changed'].includes(l.kind))
        .map(({ part, quantity, description, takenOff }) => ({ part, quantity, description, ...(takenOff ? { takenOff } : {}) }));
      await new Promise((res, rej) => {
        const t = db.transaction('jobs', 'readwrite');
        t.objectStore('jobs').put(row);
        t.oncomplete = () => res();
        t.onerror = () => rej(t.error);
      });
    } finally {
      db.close();
    }
  }, job);
  await cpg.goto(BASE + `/crew?j=${job}`);
  await cpg.getByTestId('tech-sheet').waitFor({ timeout: 20000 });
  check((await cpg.getByTestId('sheet-band').getByRole('heading', { level: 1 }).innerText()) === 'Install sheet', 'the sheet opens');
  const titles = await cpg.locator('[data-testid=work-order] li[data-kind] :is(h3, h4)').allInnerTexts();
  check(titles.join(' | ') === 'Fiberglass | Insulation Removal and Disposal | Home Air Sealing | Baffles | Closed Cell 2" LP | Taken off: Closed Cell 2" LP | Bath Fan Vent', `with the work it has: ${titles.join(' | ')}`);
  // Its copy has no line of the crawl space walls (an older app was never sent it): the take-off alone, crossed out, once, with no number.
  const numbers = await cpg.locator('[data-testid=work-order] li[data-kind]').evaluateAll((els) => els.map((e) => e.dataset.n ?? '-'));
  check(numbers.join(' ') === '1 2 3 4 5 - 6', `the lines to do numbered 1 to 6 with no gap, the take-off with none: ${numbers.join(' ')}`);
  check((await cpg.getByText('Not on this phone yet. They come with the next sync with signal.').count()) === 1 && !/\$/.test(await cpg.getByTestId('work-order').innerText()), 'no price until a sync brings them, and says so');
  check(await fitsPhone(cpg), 'and it fits a 390 px phone');
  await cpg.screenshot({ path: SHOTS + '72-crew-tech-sheet-older-copy.png', fullPage: true });
  // A customer whose first name is one long word (a company's), and air sealing the ticket says is blower
  // door assisted, with no reading on the job: Directions and Call side by side where each has room, else
  // one above the other; a long first name is cut short inside its button (the button's name reads it in
  // full), on a phone and beside the work order at 1024 px; and the blower door kit goes on the truck
  // (Safety asks for readings).
  const callFits = () => cpg.evaluate(() => {
    const links = [...document.querySelectorAll('[data-testid=sheet-job] a[href]')];
    const call = links.find((a) => /^tel:/.test(a.getAttribute('href')));
    const dir = links.find((a) => !/^tel:/.test(a.getAttribute('href')));
    const c = call.getBoundingClientRect();
    const d = dir.getBoundingClientRect();
    const spill = Math.max(0, ...[...call.children].map((e) => e.getBoundingClientRect().right - c.right), ...[...dir.children].map((e) => e.getBoundingClientRect().right - d.right));
    // Side by side or one above the other, never one over the other; each its words on one line.
    const apart = d.right <= c.left + 0.5 || d.bottom <= c.top + 0.5;
    const oneLine = [call, dir].every((a) => { const l = a.querySelector('span:not([aria-hidden])'); return l.getBoundingClientRect().height < parseFloat(getComputedStyle(l).fontSize) * 2; });
    return { width: window.innerWidth, page: document.documentElement.scrollWidth, spill: Math.round(spill), apart: apart && oneLine, tall: Math.round(c.height), text: call.textContent.trim() };
  });
  for (const name of ['Bartholomewalexanderson Sample', 'Bartholomew Sample']) {
    await cpg.evaluate(async ({ id, name }) => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open('koala-crew');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      try {
        const row = await new Promise((res, rej) => {
          const r = db.transaction('jobs').objectStore('jobs').get(id);
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
        row.job.customer = { name, phone: '(555) 010-0199' };
        row.job.soldScope = [...row.job.soldScope.filter((l) => l.part !== 'Home Air Sealing'), { part: 'Home Air Sealing', quantity: 1, description: 'Single component foam at the top plates. Blower door assisted.' }];
        await new Promise((res, rej) => {
          const t = db.transaction('jobs', 'readwrite');
          t.objectStore('jobs').put(row);
          t.oncomplete = () => res();
          t.onerror = () => rej(t.error);
        });
      } finally {
        db.close();
      }
    }, { id: job, name });
    for (const width of [390, 360, 1024]) {
      await cpg.setViewportSize({ width, height: 844 });
      await cpg.reload();
      await cpg.getByTestId('sheet-job').getByText(`Call ${name.split(' ')[0]}`).waitFor({ timeout: 20000 });
      const at = await callFits();
      check(at.width === width && at.page <= width && at.spill === 0 && at.apart && at.tall >= 48,
        `${width} px, "${at.text}": the name stays inside its button (${at.spill} px out), on one line, beside or under Directions, never over it, and the page is ${at.page} px wide`);
      if (width === 390 && name.length > 20) await cpg.getByTestId('sheet-job').screenshot({ path: SHOTS + '72c-crew-tech-sheet-long-first-name-390.png' });
    }
  }
  await cpg.setViewportSize(phone.viewport);
  await cpg.reload();
  await cpg.getByTestId('load-truck').waitFor({ timeout: 20000 });
  check((await cpg.locator('[data-rule="blower-door"]').innerText()).includes('blower door assisted'), 'Safety: the air sealing is blower door assisted, take readings');
  const kit = cpg.getByTestId('load-truck').getByRole('checkbox', { name: /^Blower door kit \(for the air sealing at / });
  check((await kit.count()) === 1, `and Load the truck lists the blower door kit for it, with no reading on the job (${(await cpg.getByTestId('load-truck').innerText()).replace(/\s+/g, ' ')})`);
  // Review round 5: the phone's copy changed in place (job fields set, the rest kept), then the sheet reloaded.
  const setCached = (fields) =>
    cpg.evaluate(async ({ id, fields }) => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open('koala-crew');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      try {
        const row = await new Promise((res, rej) => {
          const r = db.transaction('jobs').objectStore('jobs').get(id);
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
        const was = Object.fromEntries(Object.keys(fields).map((k) => [k, row.job[k] ?? null]));
        Object.assign(row.job, fields);
        await new Promise((res, rej) => {
          const t = db.transaction('jobs', 'readwrite');
          t.objectStore('jobs').put(row);
          t.oncomplete = () => res();
          t.onerror = () => rej(t.error);
        });
        return was;
      } finally {
        db.close();
      }
    }, { id: job, fields });
  // Lines that land on no spot of the house, and words that rule out spray foam and the blower door test:
  // no drawing, so the work order never says its numbers match one; no spray foam or blower door rule; no kit.
  const keptScope = (await setCached({
    soldScope: [
      { part: 'Sales', quantity: 1, description: 'Install a dehumidifier' },
      { part: 'Batts', quantity: 1, description: 'R-30 batts, no spray foam' },
      { part: 'Sales', quantity: 1, description: 'Weatherstrip the front door. Blower door test not included.' },
    ],
  })).soldScope;
  await cpg.reload();
  await cpg.getByTestId('work-order').getByText('Install a dehumidifier').first().waitFor({ timeout: 20000 });
  const lede = (await cpg.locator('[data-testid=work-order] > p').first().innerText()).trim();
  check((await cpg.getByTestId('house-drawing').count()) === 0 && lede === 'Tick each item as it is done.', `lines on no spot: no drawing, and the work order says "${lede}", never that its numbers match one`);
  check(
    (await cpg.locator('[data-rule="spray-foam"], [data-rule="blower-door"]').count()) === 0 && (await cpg.getByTestId('load-truck').getByRole('checkbox', { name: /^Blower door kit/ }).count()) === 0,
    '"no spray foam" and "Blower door test not included": no spray foam or blower door rule, and no blower door kit on the truck',
  );
  // A change order takes part of a line off (listed first) and another line off whole: the partial
  // take-off is its own crossed-out line, the whole one said once on the line it took off. The job is done,
  // and has no booked start: the Job card's Arrive is the day it was planned for, never "Completed ...".
  const keptStatus = await setCached({
    status: 'completed',
    startedAt: new Date(Date.now() - 6 * 3600e3).toISOString(),
    completedAt: new Date(Date.now() - 3600e3).toISOString(),
    soldScope: [
      { part: 'Closed Cell 2" LP', quantity: 130, description: 'Closed cell foam on the basement rim joists 130LNFT', kind: 'work', proposalId: 1, lineTotal: 600 },
      { part: 'Closed Cell 2" LP', quantity: 210, description: 'Closed cell foam on the crawl space walls 210SQFT', kind: 'removed', proposalId: 1, lineTotal: 1200 },
      { part: 'Taken off: Closed Cell 2" LP', quantity: 40, description: 'Take off 40LNFT of the rim joists', kind: 'taken_off', takenOff: true, proposalId: 2, lineTotal: -200 },
      { part: 'Taken off: Closed Cell 2" LP', quantity: 210, description: 'Take off: closed cell foam on the crawl space walls 210SQFT', kind: 'taken_off', takenOff: true, proposalId: 2, lineTotal: -1200 },
    ],
  });
  await cpg.reload();
  await cpg.getByTestId('work-order').getByText('Take off 40LNFT of the rim joists').waitFor({ timeout: 20000 });
  const rows = await cpg.locator('[data-testid=work-order] li[data-kind]').evaluateAll((els) => els.map((e) => `${e.dataset.n ?? '-'} ${e.dataset.kind}`));
  check(rows.join(' | ') === '1 work | - removed | - taken_off' && (await cpg.getByTestId('work-order').getByText('Take off: closed cell foam on the crawl space walls 210SQFT').count()) === 0,
    `a partial take-off listed before the whole one stays on the work order, the whole one said once on its line: ${rows.join(' | ')}`);
  const fact = (label) => cpg.getByTestId('sheet-job').locator('dl > div').filter({ has: cpg.locator('dt', { hasText: new RegExp(`^${label}$`) }) }).locator('dd');
  const arrive = (await fact('Arrive').innerText()).trim();
  check(!/^(Completed|Started)\b/.test(arrive) && arrive.length > 0 && (await fact('Completed').count()) === 1, `a completed job with no booked start: Arrive reads "${arrive}" (the day planned), above its Completed row`);
  // Started, with no date at all: no Arrive row; the Started row says when.
  const keptDate = await setCached({ status: 'in_progress', completedAt: null, scheduledStart: null, scheduledDays: null });
  await cpg.reload();
  await cpg.getByTestId('sheet-job').waitFor({ timeout: 20000 });
  await fact('Started').waitFor({ timeout: 20000 });
  check((await fact('Arrive').count()) === 0, 'a job started with no date: no Arrive row, the Started row says when');
  await setCached({ ...keptStatus, scheduledStart: keptDate.scheduledStart, scheduledDays: keptDate.scheduledDays, soldScope: keptScope });
  await cpg.reload();
  await cpg.getByTestId('load-truck').waitFor({ timeout: 20000 });
  // An area named with one long word, with hazards: the Safety card wraps it, the page never scrolls sideways.
  const LONG_AREA = 'Bonusroomkneewallsandatticoverthegaragenorthside';
  await cpg.evaluate(async ({ id, name }) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('koala-crew');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    try {
      const row = await new Promise((res, rej) => {
        const r = db.transaction('jobs').objectStore('jobs').get(id);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      row.job.areas = [
        { areaId: '00000000-0000-4000-8000-00000000a001', name, jobType: 'attic', sqft: 400, accessLevel: 'moderate', removalNeeded: false, prepNotes: null, hazards: ['Vermiculite (possible asbestos)', 'Knob-and-tube wiring'], hazardDisposition: null, scope: [] },
      ];
      await new Promise((res, rej) => {
        const t = db.transaction('jobs', 'readwrite');
        t.objectStore('jobs').put(row);
        t.oncomplete = () => res();
        t.onerror = () => rej(t.error);
      });
    } finally {
      db.close();
    }
  }, { id: job, name: LONG_AREA });
  await cpg.reload();
  await cpg.getByTestId('safety').getByText(`Hazards: ${LONG_AREA}`).waitFor({ timeout: 20000 });
  check(await fitsPhone(cpg), `an area named with one long word: the Safety card wraps it and the sheet still fits a 390 px phone (${await cpg.evaluate(() => document.documentElement.scrollWidth)} px wide)`);
  await cpg.getByTestId('safety').screenshot({ path: SHOTS + '72a-crew-tech-sheet-long-area.png' });
  // A big attic: thirteen lines on one spot. The legend's chip keeps the place name whole beside its
  // numbers (a run as one badge, "1–12", in a column that wraps), and the page never scrolls sideways,
  // on a 390 px phone and on a 360 px one.
  await cpg.evaluate(async (id) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('koala-crew');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    try {
      const row = await new Promise((res, rej) => {
        const r = db.transaction('jobs').objectStore('jobs').get(id);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const zone = (n) => ({ part: `Fiberglass zone ${n}`, quantity: 1, description: `Blown fiberglass in the attic, zone ${n}` });
      row.job.areas = [];
      row.job.soldScope = [...Array.from({ length: 12 }, (_, k) => zone(k + 1)), { part: 'Home Air Sealing', quantity: 1, description: 'Seal the attic bypasses' }, zone(13)];
      await new Promise((res, rej) => {
        const t = db.transaction('jobs', 'readwrite');
        t.objectStore('jobs').put(row);
        t.oncomplete = () => res();
        t.onerror = () => rej(t.error);
      });
    } finally {
      db.close();
    }
  }, job);
  await cpg.reload();
  const bigChip = cpg.locator('[aria-label="Where the work is"] li[data-legend="1,2,3,4,5,6,7,8,9,10,11,12,14"]');
  await bigChip.waitFor({ timeout: 20000 });
  const legendAt = () => cpg.evaluate(() => {
    const chip = document.querySelector('[aria-label="Where the work is"] li[data-legend="1,2,3,4,5,6,7,8,9,10,11,12,14"]');
    const label = [...chip.children].find((e) => !e.classList.contains('sr-only') && !e.hasAttribute('data-legend-numbers'));
    const size = parseFloat(getComputedStyle(label).fontSize);
    return {
      inner: window.innerWidth,
      scroll: document.documentElement.scrollWidth,
      label: label.textContent,
      oneLine: label.getBoundingClientRect().height < size * 2,
      badges: [...chip.querySelectorAll('[aria-hidden=true]')].map((b) => b.textContent).join(' '),
      chip: Math.round(chip.getBoundingClientRect().height),
    };
  });
  for (const width of [390, 360]) {
    await cpg.setViewportSize({ width, height: 844 });
    await cpg.waitForTimeout(200);
    const at = await legendAt();
    check(at.inner === width && at.scroll <= width && at.label === 'Attic insulation' && at.oneLine && at.badges === '1–12 14' && at.chip < 80,
      `${width} px, thirteen lines on the attic: the chip reads "${at.badges} ${at.label}" with the name on one line (${at.chip} px tall), and the page is ${at.scroll} px wide`);
    await cpg.getByTestId('sheet-band').screenshot({ path: SHOTS + `72b-crew-tech-sheet-many-on-one-spot-${width}.png` });
  }
  await cpg.setViewportSize(phone.viewport);
  await cctx.setOffline(false);
  offlineStep = false;
  await cpg.evaluate(() => window.dispatchEvent(new Event('online')));
  await cpg.getByTestId('crew-sold-scope').waitFor({ timeout: 30000 });
  check(true, 'back online, the next sync brings its prices and rebates');
  await cpg.getByText(LONG_AREA).first().waitFor({ state: 'detached', timeout: 30000 });
  check(true, "and the job as the server has it (the long-named area was the phone's copy only)");
  await cpg.getByRole('button', { name: 'Back to jobs', exact: true }).click();
  noConsoleErrors('a job cached by an older app');
}

step('automatic updates: the office sees the status only; an estimator and a crew see none of it');
{
  await of.goto(BASE + '/appointments/import');
  const conn = of.getByTestId('serviceminder-connect');
  const t = await conn.innerText();
  check(has(t, ['Automatic updates from ServiceMinder', 'Connected', 'Automatic updates on']) && /Last updated/.test(t), 'the office sees connected, on, last updated');
  check(
    (await conn.locator('input[name="apiKey"], input[name="userId"]').count()) === 0 && !/ending in|user 4242/i.test(t) && (await conn.getByRole('button', { name: /Test connection|Disconnect|Replace key|Turn (on|off)/ }).count()) === 0,
    'never the key\'s end or the ServiceMinder user, and no Test, Replace, Disconnect or switch',
  );
  await page.goto(BASE + '/appointments');
  await page.getByRole('heading', { name: 'Schedule', level: 1 }).waitFor();
  check((await page.getByTestId('sync-bar').count()) === 0 && !/Last updated/.test(await page.locator('main').innerText()), "an estimator's Schedule page has no sync status");
  const rest = (path, sub) =>
    fetch(`http://localhost:${process.env.MOCK_PORT}/rest/v1/${path}`, { headers: { apikey: 'anon', Authorization: `Bearer ${sign({ sub, role: 'authenticated', aud: 'authenticated' })}` } });
  for (const [who, id] of [['an estimator', EST.id], ['a crew member', CREW.id]]) {
    const r = await rest('appointment_sync_state?select=*', id);
    check(r.ok && JSON.stringify(await r.json()) === '[]', `${who} reads no sync status through the API`);
  }
  for (const [who, id] of [['the owner', OWNER.id], ['the office', OFFICE.id]]) {
    const r = await rest('serviceminder_connection?select=*', id);
    check(r.status === 401 || r.status === 403, `${who} cannot read the stored key through the API (${r.status})`);
  }
  noConsoleErrors('the status for the office');
}

step('automatic updates: the owner disconnects: the key is gone and nothing runs');
{
  await ap.goto(BASE + '/appointments/import');
  const conn = ap.getByTestId('serviceminder-connect');
  ap.once('dialog', (d) => d.accept());
  await conn.getByRole('button', { name: 'Disconnect' }).click();
  await conn.getByText('Disconnected. The key is deleted', { exact: false }).waitFor({ timeout: 20000 });
  const s = smState();
  check(psql('select count(*) from serviceminder_connection') === '0' && !s.connected && !s.auto_sync, 'the key is deleted, not connected, automatic updates off');
  check(psql(`select count(*) from audit_log where action = 'serviceminder.disconnect' and actor_id = '${OWNER.id}'`) === '1', 'audited');
  await ap.goto(BASE + '/appointments');
  check((await ap.getByTestId('sync-bar').getByRole('button', { name: 'Sync now' }).count()) === 0, 'Sync now is no longer offered');
  check((await ap.getByTestId('sync-proposals').count()) === 0 && (await ap.getByTestId('sync-proposals-problem').count()) === 0, 'and the Schedule page says nothing of the proposals: no update reads them');
  // What Koala read stays as it was read, said plainly; nothing is "being read" and nothing asks.
  const job = jobOf('90006');
  await ap.goto(BASE + `/jobs/${job}`);
  await ap.getByTestId('sold-in-serviceminder').waitFor();
  check((await ap.getByTestId('sold-total').innerText()).includes('$4,200.00'), "Drew Sample's job keeps its sold price as read: $4,200.00");
  check(
    (await ap.getByTestId('sold-not-updated').innerText()) === 'This is what Koala last read from ServiceMinder. Automatic updates are not running, so it is not kept up to date.',
    'and says plainly that it is what Koala last read',
  );
  check(!/being read/i.test(await ap.locator('main').innerText()) && (await ap.getByRole('button', { name: 'Use for this job' }).count()) === 0, 'nothing "being read", nothing offered');
  await ap.goto(BASE + '/jobs');
  await ap.getByRole('heading', { name: 'Jobs', level: 1 }).waitFor();
  const listText = await ap.locator('main').innerText();
  check(!/being read/i.test(listText) && !listText.includes('Choose the proposal'), 'the Jobs list: nothing "being read", nothing to choose');
  check((await ap.locator('table [data-testid="sold-in-serviceminder-price"]').count()) > 0, 'and the sold prices read before');
  const crewJobs = JSON.parse(await cpg.evaluate(async () => (await fetch('/api/crew/jobs', { headers: { 'x-koala-crew-app': 'bookings', 'x-koala-crew-scope': 'serviceminder' } })).text())).jobs;
  check((crewJobs.find((j) => j.jobId === job)?.soldScope ?? []).length > 0, "the crew keeps the scope read before");
  const darkx = await browser.newContext({ ...phone, colorScheme: 'dark' });
  await darkx.addCookies([sessionCookie(OWNER)]);
  const dk = await darkx.newPage();
  watchErrors(dk, 'OWNER-PHONE');
  await dk.goto(BASE + `/jobs/${job}`);
  await dk.getByTestId('sold-not-updated').waitFor();
  check(await fitsPhone(dk), 'on a 390 px phone in dark mode nothing runs off the side');
  await dk.screenshot({ path: SHOTS + '67-job-sold-disconnected-phone-dark.png', fullPage: true });
  await darkx.close();
  noConsoleErrors('disconnecting ServiceMinder');
}

step('appointments: an estimator sees only their own visits on /appointments and cannot import; a crew cannot open it');
{
  await page.goto(BASE + '/appointments');
  await page.getByRole('heading', { name: 'Schedule', level: 1 }).waitFor();
  const text = await page.locator('main').innerText();
  check(text.includes('Pat Example') && text.includes('Casey Example') && !/Alex Sample|Jordan Placeholder|Drew Sample|Sam Placeholder/.test(text), "the estimator's /appointments lists only their estimate visits");
  check((await page.getByRole('link', { name: `Import from ${SOURCE_LABEL}` }).count()) === 0, 'with no Import button');
  await page.goto(BASE + '/appointments/import');
  await page.getByRole('heading', { name: 'This page is for the owner and the office' }).waitFor();
  check(new URL(page.url()).pathname === '/no-access', 'and the import page tells them whose page it is');
  await cpg.goto(BASE + '/appointments');
  await cpg.getByRole('heading', { name: 'This page is for the owner, the office and estimators' }).waitFor();
  check(new URL(cpg.url()).pathname === '/no-access', 'a crew on /appointments is told whose page it is');
  await page.goto(BASE + '/field');
  await page.getByRole('heading', { name: 'Estimates' }).waitFor();
  await cpg.goto(BASE + '/crew');
  await cpg.getByRole('heading', { name: 'Jobs' }).waitFor();
  noConsoleErrors('/appointments as the estimator and the crew');
  await apx.close();
  await ofx.close();
}

// The Crew app button for every role and the Roof card on the tech sheet (its own people and jobs).
await roofSheetSteps({ browser, BASE, SHOTS, check, step });

// The garage TV and the owner's page about it (its own people and jobs).
await garageScreenSteps({ browser, BASE, SHOTS, check, step });

console.log('console errors:', logs.length ? logs : 'none');
await browser.close();
