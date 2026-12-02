import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from './__fixtures__/takeoff.json';
import { LOOKUP_TIMEOUT_MS, PARTNER_BUDGET_MS } from './lookup';
import { errorFor, fetchSatellite, fetchTakeoff, RoofLookupError, type RoofService } from './takeoff';

const BASE = 'https://roof.example.test';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A stand-in fetch that records each call and answers with `answer`. */
function service(answer: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const svc: RoofService = {
    baseUrl: BASE,
    key: 'partner-123',
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return answer(String(input), init ?? {});
    }) as typeof fetch,
  };
  return { svc, calls };
}

/** Waits until the request is aborted, like a server that never answers. */
const hang = (_: string, init: RequestInit) =>
  new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)));

async function failure(p: Promise<unknown>): Promise<RoofLookupError> {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(RoofLookupError);
  return e as RoofLookupError;
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('fetchTakeoff', () => {
  it('asks Roof Takeoff with the partner key and returns the compact result', async () => {
    const { svc, calls } = service(() => json(200, fixture));
    const r = await fetchTakeoff('12 Elkton Rd, Newark, DE 19711', svc);
    expect(calls).toHaveLength(1);
    // Google's files 30 m around the building (contract 1.3 aroundM; a v1.2 server ignores it), so a
    // detached garage or shed is in them.
    expect(calls[0]!.url).toBe(`${BASE}/api/takeoff?address=12+Elkton+Rd%2C+Newark%2C+DE+19711&aroundM=30`);
    expect(new Headers(calls[0]!.init.headers).get('x-partner-key')).toBe('partner-123');
    expect(r.footprintM2).toBe(217);
    expect(r.segments).toHaveLength(5);
  });

  it('says plainly when Roof Takeoff turns the key away', async () => {
    for (const status of [401, 403]) {
      const { svc } = service(() => json(status, { error: 'This tool needs an access code.' }));
      const e = await failure(fetchTakeoff('12 Elkton Rd', svc));
      expect(e.message).toBe('The lookup service turned us away. Ask the office to check the Roof Takeoff key.');
      expect([e.status, e.code]).toEqual([502, 'refused']);
    }
  });

  it("passes Google's not-found message through", async () => {
    const { svc } = service(() => json(404, { error: "Google couldn't find that address. Check the spelling, or add the town and state." }));
    const e = await failure(fetchTakeoff('1 Nowhere Ln', svc));
    expect(e.message).toBe("Google couldn't find that address. Check the spelling, or add the town and state.");
    expect([e.status, e.code]).toEqual([404, 'not_found']);
    const bare = await failure(fetchTakeoff('1 Nowhere Ln', service(() => new Response('', { status: 404 })).svc));
    expect(bare.message).toMatch(/couldn't find that address or has no roof data/);
  });

  it("says no roof data in this app's terms (Roof Takeoff's own text points to steps this app doesn't have)", async () => {
    const { svc } = service(() => json(404, { error: 'Google has no roof data for this spot. Tap the right roof on the image, or measure it from photos.' }));
    const e = await failure(fetchTakeoff('12 Elkton Rd', svc));
    expect(e.message).toBe('Google has no roof data for this house. Measure it by hand.');
    // Its own code (P1-C): the phone offers Measure by hand for it, and never Try again.
    expect([e.status, e.code]).toEqual([404, 'no_roof_data']);
  });

  it('looks up a spot on the map by lat and lng', async () => {
    const { svc, calls } = service(() => json(200, { ...fixture, place: { address: null, lat: 39.68347, lng: -75.75039, precision: 'PIN' } }));
    const r = await fetchTakeoff({ lat: 39.68347, lng: -75.75039 }, svc);
    expect(calls[0]!.url).toBe(`${BASE}/api/takeoff?lat=39.68347&lng=-75.75039&aroundM=30`);
    expect(new Headers(calls[0]!.init.headers).get('x-partner-key')).toBe('partner-123');
    expect([r.address, r.precision]).toEqual([null, 'PIN']);
  });

  it('maps busy and server problems to plain messages', async () => {
    const busy = await failure(fetchTakeoff('x', service(() => json(429, { error: 'Google is busy' })).svc));
    expect([busy.status, busy.code]).toEqual([429, 'busy']);
    expect(busy.message).toMatch(/busy/);
    const broken = await failure(fetchTakeoff('x', service(() => json(500, { error: 'The server has no GOOGLE_MAPS_API_KEY set.' })).svc));
    expect([broken.status, broken.code]).toEqual([502, 'failed']);
    expect(broken.message).toBe('The lookup service had a problem. Try again in a minute, or measure by hand.');
    const html = await failure(fetchTakeoff('x', service(() => new Response('<html>Bad gateway</html>', { status: 502 })).svc));
    expect(html.code).toBe('failed');
  });

  it("refuses an answer that doesn't match the contract", async () => {
    const e = await failure(fetchTakeoff('x', service(() => json(200, { ...fixture, attic: null })).svc));
    expect([e.status, e.code]).toEqual([502, 'bad_response']);
    const notJson = await failure(fetchTakeoff('x', service(() => new Response('ok', { status: 200 })).svc));
    expect(notJson.code).toBe('bad_response');
  });

  it('gives up after the timeout', async () => {
    const e = await failure(fetchTakeoff('x', service(hang).svc, undefined, 20));
    expect([e.status, e.code]).toEqual([504, 'timeout']);
    expect(e.message).toMatch(/took too long/);
  });

  it("passes Roof Takeoff's own timeout through, in its words when it sends some (P1-G)", async () => {
    // Its function stopped at its own limit (the platform's 504, no JSON): said as a timeout, not a fault.
    const bare = await failure(fetchTakeoff('x', service(() => new Response('An error occurred with your deployment', { status: 504 })).svc));
    expect([bare.status, bare.code]).toEqual([504, 'timeout']);
    expect(bare.message).toBe('The lookup took too long. Try again, or measure by hand.');
    const theirs = await failure(fetchTakeoff('x', service(() => json(504, { error: 'Google took too long to answer. Try again in a minute.' })).svc));
    expect([theirs.status, theirs.code, theirs.message]).toEqual([504, 'timeout', 'Google took too long to answer. Try again in a minute.']);
  });

  it('stops when the phone stops waiting', async () => {
    const stop = new AbortController();
    const p = fetchTakeoff('x', service(hang).svc, stop.signal, 10_000);
    stop.abort();
    const e = await failure(p);
    expect(e.code).toBe('aborted');
  });

  it('says when Roof Takeoff cannot be reached', async () => {
    const e = await failure(fetchTakeoff('x', service(() => Promise.reject(new TypeError('fetch failed'))).svc));
    expect([e.status, e.code]).toEqual([502, 'unreachable']);
  });

  it('reads no roof data from the code Roof Takeoff sends (contract 1.3), not from its wording', () => {
    const place = { address: '12 No Roof Rd, Newark, DE 19711, USA', lat: 39.683, lng: -75.753, precision: 'GEOMETRIC_CENTER', partialMatch: false, types: ['route'] };
    const byCode = errorFor(404, { error: 'Nothing to measure on this spot.', code: 'NO_ROOF_DATA', place });
    expect([byCode.status, byCode.code, byCode.message]).toEqual([404, 'no_roof_data', 'Google has no roof data for this house. Measure it by hand.']);
    // The point Google found is kept, so a later step can show the photo there and offer tracing.
    expect(byCode.place).toEqual({ address: '12 No Roof Rd, Newark, DE 19711, USA', point: { lat: 39.683, lng: -75.753 }, precision: 'GEOMETRIC_CENTER' });
    // The code wins over wording that would have matched.
    const notFound = errorFor(404, { error: 'No roof data, as Google found no such address.', code: 'ADDRESS_NOT_FOUND' });
    expect([notFound.message, notFound.place]).toEqual(['No roof data, as Google found no such address.', null]);
    // A code this app doesn't know: the wording alone, as from a v1.2 server.
    expect(errorFor(404, { error: 'Google has no roof data for this spot.', code: 'SOMETHING_NEW' }).message).toBe('Google has no roof data for this house. Measure it by hand.');
    // No code (v1.2): the wording, and no point.
    expect(errorFor(404, { error: 'Google has no roof data for this spot. Tap the right roof on the image, or measure it from photos.' }).place).toBeNull();
    // A broken place is left out; the error is the same.
    const broken = errorFor(404, { error: 'x', code: 'NO_ROOF_DATA', place: { lat: 'north', lng: 1 } });
    expect([broken.message, broken.place]).toEqual(['Google has no roof data for this house. Measure it by hand.', null]);
  });

  it('reads a contract 1.3 answer: the same numbers, and Google\'s own photo with it', async () => {
    const v13 = JSON.parse(readFileSync(join(import.meta.dirname, '__fixtures__', 'roof-takeoff', 'v1.3', '9-garage.json'), 'utf8'));
    const r = await fetchTakeoff('9 Garage Ct, Newark, DE 19711', service(() => json(200, v13)).svc);
    expect(r.footprintM2).toBe(v13.attic.footprintM2);
    expect(r.photo?.src.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(r.otherBuildings).toHaveLength(2);
    // A broken photo is dropped, not the answer.
    const bad = structuredClone(v13);
    bad.photo.image.bounds = { sw: bad.photo.image.bounds.ne, ne: bad.photo.image.bounds.sw };
    const r2 = await fetchTakeoff('9 Garage Ct', service(() => json(200, bad)).svc);
    expect(r2.photo).toBeUndefined();
    expect(r2.footprintM2).toBe(v13.attic.footprintM2);
    const notBase64 = structuredClone(v13);
    notBase64.photo.image.data = '<svg onload=alert(1)>';
    expect((await fetchTakeoff('9 Garage Ct', service(() => json(200, notBase64)).svc)).photo).toBeUndefined();
    const svg = structuredClone(v13);
    svg.photo.image.mime = 'image/svg+xml';
    expect((await fetchTakeoff('9 Garage Ct', service(() => json(200, svg)).svc)).photo).toBeUndefined();
  });

  it('keeps markup and odd characters out of a passed-through message', () => {
    const e = errorFor(404, { error: '<b>No\nroof</b>  here' });
    expect(e.message).toBe('b No roof /b here');
    expect(errorFor(400, { error: 42 }).message).toMatch(/couldn't use that address/);
  });
});

/** `export const maxDuration = N` in a route file, in seconds. */
const maxDurationOf = (file: string) => Number(/export const maxDuration = (\d+);/.exec(readFileSync(file, 'utf8'))?.[1] ?? NaN);
/** Every route and page file under app/ (where Next reads maxDuration). */
function appFiles(dir = join(process.cwd(), 'app')): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? appFiles(p) : /^(route|page)\.tsx?$/.test(name) ? [p] : [];
  });
}

describe('deadlines (P1-G)', () => {
  it("waits longer than Roof Takeoff's own limit, so a lookup it finishes at the limit is not thrown away", () => {
    // Roof Takeoff's vercel.json gives api/takeoff.js maxDuration 60: its answer (or its own timeout) comes by then.
    expect(PARTNER_BUDGET_MS).toBe(60_000);
    expect(LOOKUP_TIMEOUT_MS).toBeGreaterThanOrEqual(PARTNER_BUDGET_MS + 10_000);
  });

  it("gives the routes that wait on Roof Takeoff room for the checks before and the log after, within this project's own limits", () => {
    const roof = ['app/api/roof/route.ts', 'app/api/roof/check/route.ts'].map((f) => join(process.cwd(), f));
    // The longest any other route or page here already runs (the photo reads and the nightly run: 300 s).
    const others = appFiles()
      .filter((f) => !roof.includes(f))
      .map(maxDurationOf)
      .filter(Number.isFinite);
    expect(Math.max(...others)).toBe(300);
    for (const f of roof) {
      const s = maxDurationOf(f);
      expect(s * 1000, f).toBeGreaterThanOrEqual(LOOKUP_TIMEOUT_MS + 10_000);
      expect(s, f).toBeLessThanOrEqual(Math.max(...others));
    }
  });
});

describe('fetchSatellite', () => {
  it('streams the photo back with its type', async () => {
    const png = new Uint8Array([137, 80, 78, 71]);
    const { svc, calls } = service(() => new Response(png, { status: 200, headers: { 'content-type': 'image/png' } }));
    const img = await fetchSatellite({ lat: 39.6834, lng: -75.7504, zoom: 20 }, svc);
    expect(calls[0]!.url).toBe(`${BASE}/api/satellite?lat=39.6834&lng=-75.7504&zoom=20`);
    expect(new Headers(calls[0]!.init.headers).get('x-partner-key')).toBe('partner-123');
    expect(img.contentType).toBe('image/png');
    expect(new Uint8Array(await new Response(img.body).arrayBuffer())).toEqual(png);
  });

  it('refuses anything that is not an image, and maps errors', async () => {
    const html = await failure(fetchSatellite({ lat: 1, lng: 1, zoom: 18 }, service(() => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } })).svc));
    expect(html.code).toBe('bad_response');
    const refused = await failure(fetchSatellite({ lat: 1, lng: 1, zoom: 18 }, service(() => json(401, { error: 'no' })).svc));
    expect(refused.code).toBe('refused');
  });
});
