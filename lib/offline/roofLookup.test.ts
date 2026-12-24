// The house lookup store: a lookup the estimator stopped is said once ("Lookup stopped."), and only
// then: not after a lookup that finished with the saved lookup it already had (review).
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import { compactTakeoff, takeoffSchema } from '@/lib/roof/lookup';
import type { LookupChoices } from '@/lib/roof/choices';
import { NO_CHECKS } from '@/lib/roof/insulation';
import { confirmHouse, houseLookup, LookupFailed, linkedLookupNote, seedHouse, selectChecks, selectRake, setLookupChecks, setLookupFaces, setLookupOverhang, setLookupRake, setLookupRoles, setLookupViewer, showLookup, startRoofLookup, stopRoofLookup } from './roofLookup';

const result = compactTakeoff(takeoffSchema.parse(structuredClone(fixture)));

/** fetch that answers the next lookup with `lookupId` (or waits until it is stopped). */
function answer(lookupId: string | null) {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise((resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
          if (lookupId) resolve(new Response(JSON.stringify({ lookupId, result, reused: true, lookedUpAt: '2026-12-01T12:00:00Z' }), { status: 200 }));
        }),
    ),
  );
}
const settle = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => vi.unstubAllGlobals());

describe('a stopped lookup', () => {
  it('is said once it is stopped, and not once a lookup finishes, even with the same saved lookup', async () => {
    const house = { estimateId: null, areaId: null, address: '12 Elkton Rd, Newark, DE 19711' };
    answer('saved-1');
    startRoofLookup(house);
    await settle();
    expect(houseLookup(null, house.address)).toMatchObject({ running: null, stopped: false });
    // The same spot again: the server hands back the same saved lookup. Nothing was stopped.
    answer('saved-1');
    startRoofLookup({ ...house, fresh: false });
    await settle();
    expect(houseLookup(null, house.address).stopped).toBe(false);
    // Stopped: said, with the earlier lookup still on screen.
    answer(null);
    startRoofLookup({ ...house, fresh: true });
    expect(houseLookup(null, house.address).running).not.toBeNull();
    stopRoofLookup(null, house.address);
    await settle();
    expect(houseLookup(null, house.address)).toMatchObject({ running: null, error: null, stopped: true });
    expect(houseLookup(null, house.address).last?.lookupId).toBe('saved-1');
    // Gone at the next thing the estimator does.
    confirmHouse(null, house.address);
    expect(houseLookup(null, house.address).stopped).toBe(false);
  });
});

// P1-A: the house check and the choices are saved with the lookup (PATCH /api/roof/[id]) and come
// back with it (a reload, a saved lookup, New lookup of the same house), instead of starting over.
describe('the house check and the choices are remembered with the lookup', () => {
  type Call = { url: string; method: string; body: Record<string, unknown> | null };
  let calls: Call[] = [];
  /** fetch: POST /api/roof answers `lookups` in turn; PATCH /api/roof/[id] answers `patched`. */
  function server(lookups: Array<Record<string, unknown>>, patched: (id: string, body: Record<string, unknown>) => Record<string, unknown> = (id) => ({ lookupId: id, check: null, choices: null })) {
    calls = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
        // A save also says when the phone sent it (app/api/roof/[id] keeps the choices sent last): left out here.
        if (init?.method === 'PATCH') {
          expect(body?.sentAt).toEqual(expect.any(Number));
          delete body?.sentAt;
          delete body?.sentNow;
        }
        calls.push({ url, method: init?.method ?? 'GET', body });
        if (init?.method === 'PATCH') return new Response(JSON.stringify(patched(url.split('/').pop()!, body!)), { status: 200 });
        const next = lookups.shift();
        return new Response(JSON.stringify({ result, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', check: null, choices: null, ...next }), { status: 200 });
      }),
    );
  }
  /** The saves sent for these lookups (an earlier test's waiting saves may still go out meanwhile). */
  const saves = (...ids: string[]) => calls.filter((c) => c.method === 'PATCH' && ids.some((id) => c.url === `/api/roof/${id}`));
  const CHECK = { at: '2026-12-01T12:30:00.000Z', by: 'u-pat', byName: 'Pat' };
  const SAVED: LookupChoices = { overhangIn: 18, roles: { 'f3-4': 'garage' }, faces: { house: { excluded: [3, 4, 5], unmatchedOut: true } }, wastePct: null };
  let n = 0;
  const house = () => ({ estimateId: null, areaId: null, address: `${++n} Remember Ln, Newark, DE 19711` });

  afterEach(() => {
    vi.useRealTimers();
    setLookupViewer(null);
  });

  it('a saved lookup comes back checked, with its overhang, answers and faces (not reset)', async () => {
    const h = house();
    server([{ lookupId: 'remembered-1', check: CHECK, choices: SAVED }]);
    startRoofLookup(h);
    await settle();
    expect(houseLookup(null, h.address)).toMatchObject({ confirmed: true, check: CHECK, overhangIn: 18, roles: { 'f3-4': 'garage' }, faces: SAVED.faces, wastePct: null });
    // Nothing new to save.
    await new Promise((r) => setTimeout(r, 900));
    expect(saves('remembered-1')).toEqual([]);
  });

  it('one opened from the recent lookups too', () => {
    const h = house();
    showLookup(null, h.address, { lookupId: 'saved-2', result, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', pin: null, check: CHECK, choices: SAVED });
    expect(houseLookup(null, h.address)).toMatchObject({ confirmed: true, check: CHECK, overhangIn: 18, roles: { 'f3-4': 'garage' } });
    showLookup(null, h.address, { lookupId: 'saved-3', result, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', pin: null });
    expect(houseLookup(null, h.address)).toMatchObject({ confirmed: false, check: null, roles: {}, faces: {} });
  });

  it('Right house is saved at once, as the person using the app; the server says who', async () => {
    setLookupViewer({ userId: 'u-eddie', fullName: 'Eddie Estimator' });
    const h = house();
    server([{ lookupId: 'look-1' }], (id) => ({ lookupId: id, check: { at: '2026-12-01T12:31:00.000Z', by: 'u-eddie', byName: 'Eddie' }, choices: null }));
    startRoofLookup(h);
    await settle();
    expect(houseLookup(null, h.address).confirmed).toBe(false);
    confirmHouse(null, h.address);
    expect(houseLookup(null, h.address)).toMatchObject({ confirmed: true, check: { by: 'u-eddie', byName: 'Eddie' } });
    await new Promise((r) => setTimeout(r, 20));
    expect(saves('look-1')).toEqual([{ url: '/api/roof/look-1', method: 'PATCH', body: { confirmed: true } }]);
    expect(houseLookup(null, h.address).check).toEqual({ at: '2026-12-01T12:31:00.000Z', by: 'u-eddie', byName: 'Eddie' });
  });

  it('the choices are saved once the estimator stops changing them (one request for several changes)', async () => {
    const h = house();
    server([{ lookupId: 'look-2' }]);
    startRoofLookup(h);
    await settle();
    setLookupOverhang(null, h.address, 6);
    setLookupRoles(null, h.address, { 'f3-4': 'living' });
    setLookupOverhang(null, h.address, 18);
    expect(saves('look-2')).toEqual([]);
    await new Promise((r) => setTimeout(r, 900));
    expect(saves('look-2')).toEqual([{ url: '/api/roof/look-2', method: 'PATCH', body: { choices: { overhangIn: 18, roles: { 'f3-4': 'living' }, faces: {}, wastePct: null } } }]);
  });

  it('New lookup says which lookup it replaces; the same house comes back checked (server), the answers start over, the overhang stays and is saved with it', async () => {
    const h = house();
    server([{ lookupId: 'old-1', check: CHECK, choices: SAVED }, { lookupId: 'new-1', reused: false, check: CHECK, choices: null }]);
    startRoofLookup(h);
    await settle();
    startRoofLookup({ ...h, fresh: true });
    await settle();
    const post = calls.filter((c) => c.method === 'POST');
    expect(post[1]!.body).toMatchObject({ address: h.address, fresh: true, replaces: 'old-1' });
    expect(post[0]!.body).not.toHaveProperty('replaces');
    expect(houseLookup(null, h.address)).toMatchObject({ confirmed: true, check: CHECK, overhangIn: 18, roles: {}, faces: {} });
    await new Promise((r) => setTimeout(r, 900));
    expect(saves('old-1', 'new-1')).toEqual([{ url: '/api/roof/new-1', method: 'PATCH', body: { choices: { overhangIn: 18, roles: {}, faces: {}, wastePct: null } } }]);
  });

  it('another house (the server kept no check): asked again', async () => {
    const h = house();
    server([{ lookupId: 'old-2', check: CHECK }, { lookupId: 'new-2', reused: false, check: null }]);
    startRoofLookup(h);
    await settle();
    startRoofLookup({ ...h, fresh: true });
    await settle();
    expect(houseLookup(null, h.address)).toMatchObject({ confirmed: false, check: null });
  });

  it('a roof tapped instead (Wrong house?) takes the check off the lookup it replaces, and keeps nothing from it', async () => {
    const h = house();
    server([{ lookupId: 'addr-1', check: CHECK, choices: SAVED }, { lookupId: 'pin-1', reused: false }]);
    startRoofLookup(h);
    await settle();
    startRoofLookup({ ...h, pin: { lat: 39.6835, lng: -75.7504 } });
    await settle();
    const post = calls.filter((c) => c.method === 'POST');
    expect(post[1]!.body).not.toHaveProperty('replaces');
    expect(houseLookup(null, h.address)).toMatchObject({ confirmed: false, check: null, roles: {} });
    await new Promise((r) => setTimeout(r, 20));
    expect(saves('addr-1')).toEqual([{ url: '/api/roof/addr-1', method: 'PATCH', body: { confirmed: false } }]);
  });

  it('a lookup the server sent no id for is never saved', async () => {
    const h = house();
    server([{ lookupId: '' }]);
    startRoofLookup(h);
    await settle();
    confirmHouse(null, h.address);
    setLookupOverhang(null, h.address, 6);
    await new Promise((r) => setTimeout(r, 900));
    expect(calls.filter((c) => c.method === 'PATCH' && c.url === '/api/roof/')).toEqual([]);
  });
});

describe('a lookup the server gave up on', () => {
  it('says it took too long, as a timeout (Try again can work), when the host cut it off with no answer of its own', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Gateway Timeout</html>', { status: 504 })));
    const house = { estimateId: null, areaId: null, address: '7 Slow Ln, Newark, DE 19711' };
    startRoofLookup(house);
    await settle();
    await settle();
    const error = houseLookup(null, house.address).error;
    expect(error?.message).toBe('The lookup took too long. Try again, or measure by hand.');
    expect(error?.code).toBe('timeout');
  });

  it("keeps the server's own code and words", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Google has no roof data for this house. Measure it by hand.', code: 'no_roof_data' }), { status: 404 })));
    const house = { estimateId: null, areaId: null, address: '5 No Roof Ln, Newark, DE 19711' };
    startRoofLookup(house);
    await settle();
    await settle();
    expect(houseLookup(null, house.address).error).toMatchObject({ code: 'no_roof_data', message: 'Google has no roof data for this house. Measure it by hand.' });
  });
});

describe("the rakes' own overhang and the on-site checklist (P1-F)", () => {
  it('are the house\'s: kept across a new lookup of it, one answer at a time', async () => {
    const house = { estimateId: null, areaId: null, address: '3 Cross Gable Ct, Newark, DE 19711' };
    expect(selectRake(houseLookup(null, house.address))).toBeNull();
    expect(selectChecks(houseLookup(null, house.address))).toEqual(NO_CHECKS);
    setLookupRake(null, house.address, 6);
    setLookupChecks(null, house.address, { kneeWalls: 'no' });
    setLookupChecks(null, house.address, { atticAccess: 'stairs', floors: 2 });
    answer('fresh-1');
    startRoofLookup({ ...house, fresh: true });
    await settle();
    const h = houseLookup(null, house.address);
    expect(h.last?.lookupId).toBe('fresh-1');
    expect(selectRake(h)).toBe(6);
    expect(selectChecks(h)).toEqual({ ...NO_CHECKS, kneeWalls: 'no', atticAccess: 'stairs', floors: 2 });
    setLookupRake(null, house.address, null);
    expect(selectRake(houseLookup(null, house.address))).toBeNull();
  });

  it('go with a lookup handed to a new estimate, and an older seed without them reads as nothing set', () => {
    const lookup = { lookupId: 'seed-1', result, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', pin: null };
    const base = { lookup, overhangIn: 12, faces: {}, confirmed: true, wastePct: null };
    seedHouse({ ...base, estimateId: '00000000-0000-4000-8000-000000000001', address: '12 Elkton Rd, Newark, DE 19711', rakeIn: 0, checks: { ...NO_CHECKS, finishedRooms: 'yes' } });
    const a = houseLookup('00000000-0000-4000-8000-000000000001', '12 Elkton Rd, Newark, DE 19711');
    expect(selectRake(a)).toBe(0);
    expect(selectChecks(a).finishedRooms).toBe('yes');
    seedHouse({ ...base, estimateId: '00000000-0000-4000-8000-000000000002', address: '12 Elkton Rd, Newark, DE 19711' });
    const b = houseLookup('00000000-0000-4000-8000-000000000002', '12 Elkton Rd, Newark, DE 19711');
    expect(selectRake(b)).toBeNull();
    expect(selectChecks(b)).toEqual(NO_CHECKS);
  });
});

describe('a face toggle (P1-G)', () => {
  it('keeps the answers about the roof parts as they were, so nothing worked out from them changes', () => {
    const address = '3 Stable Answers Ln, Newark, DE 19711';
    showLookup(null, address, { lookupId: 'stable', result, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', pin: null });
    setLookupRoles(null, address, { garage: 'garage' });
    const answers = houseLookup(null, address).roles;
    // A face toggle answers nothing (faceChange gives no answers): the same answers object.
    setLookupRoles(null, address, {}, { house: { excluded: [2], unmatchedOut: false } });
    expect(houseLookup(null, address).roles).toBe(answers);
    expect(houseLookup(null, address).faces.house).toEqual({ excluded: [2], unmatchedOut: false });
    setLookupFaces(null, address, 'house', { excluded: [3], unmatchedOut: false }, { garage: 'garage' });
    expect(houseLookup(null, address).roles).toBe(answers);
    // A real answer is a new one.
    setLookupRoles(null, address, { garage: 'living' });
    expect(houseLookup(null, address).roles).toEqual({ garage: 'living' });
    expect(houseLookup(null, address).roles).not.toBe(answers);
  });
});

describe('a lookup opened from a link (a job’s Roof card) that does not open', () => {
  it('is someone else’s only when the server refuses it to an estimator; else it says its own reason', () => {
    const missing = new LookupFailed('That lookup could not be found.', 'not_found');
    expect(linkedLookupNote(missing, 'estimator', true)).toBe('This lookup was made by someone else. Tap Look up to see this roof.');
    expect(linkedLookupNote(missing, 'owner', true)).toBe('That lookup could not be found.');
    const down = new LookupFailed("Couldn't reach the server. Try again.", 'unreachable');
    const broken = new LookupFailed('Could not read the lookup: x', 'failed');
    for (const role of ['owner', 'office', 'estimator']) {
      expect(linkedLookupNote(down, role, true)).toBe("Couldn't reach the server. Try again.");
      expect(linkedLookupNote(broken, role, true)).not.toMatch(/someone else|Look up/);
      expect(linkedLookupNote(new Error('x'), role, true)).toBe('That lookup could not be opened. Try again.');
    }
  });
});
