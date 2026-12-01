import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { finishLookup, inheritCheck, lookupExtras, lookupPhoto, reuseKeys, savedLookup, type LookupDb } from './log';
import { compactTakeoff, takeoffSchema, type RoofResult } from './lookup';
import { recentSummary } from './recent';

const fixture = (file: string): RoofResult => compactTakeoff(takeoffSchema.parse(JSON.parse(readFileSync(join(import.meta.dirname, '__fixtures__', 'roof-takeoff', file), 'utf8'))));
const result: RoofResult = fixture('3-cross-gable.json');
/** A contract 1.3 lookup, with Google's own photo. */
const withPhoto: RoofResult = fixture('v1.3/9-garage.json');

type Row = Record<string, unknown>;
const COLUMNS = ['id', 'created_at', 'created_by', 'address', 'address_key', 'pin_lat', 'pin_lng', 'status', 'result', 'error'];

/**
 * A small stand-in for the service-role client on roof_lookups: filters, order, limit and update,
 * refusing an unknown column the way PostgREST does (the whole request fails).
 */
function fakeDb(rows: Row[], { matchedColumn = true, checkColumns = true, summaryColumn = true, photoColumn = true } = {}): LookupDb {
  const columns = new Set([...COLUMNS, ...(matchedColumn ? ['matched_key'] : []), ...(checkColumns ? ['confirmed_at', 'confirmed_by', 'choices'] : []), ...(summaryColumn ? ['summary'] : []), ...(photoColumn ? ['photo'] : [])]);
  const missing = (col: string) => ({ message: `Could not find the '${col}' column of 'roof_lookups' in the schema cache`, code: 'PGRST204' });
  const query = () => {
    const tests: Array<(r: Row) => boolean> = [];
    let bad: string | null = null;
    let patch: Row | null = null;
    let take = Infinity;
    const touch = (col: string) => {
      if (!columns.has(col)) bad ??= col;
    };
    const run = () => {
      if (bad) return { data: null, error: missing(bad) };
      const hit = rows.filter((r) => tests.every((t) => t(r)));
      if (patch) {
        for (const r of hit) Object.assign(r, patch);
        return { data: null, error: null };
      }
      return { data: hit.slice(0, take), error: null };
    };
    const b = {
      select: (cols = '*') => {
        for (const c of cols.split(',').map((x) => x.trim())) if (/^[a-z_]+$/.test(c)) touch(c);
        return b;
      },
      eq: (c: string, v: unknown) => (touch(c), tests.push((r) => r[c] === v), b),
      gte: (c: string, v: string | number) => (touch(c), tests.push((r) => (r[c] as string | number) >= v), b),
      lte: (c: string, v: string | number) => (touch(c), tests.push((r) => (r[c] as string | number) <= v), b),
      in: (c: string, vs: unknown[]) => (touch(c), tests.push((r) => vs.includes(r[c])), b),
      order: (c: string) => (touch(c), rows.sort((x, y) => String(y[c]).localeCompare(String(x[c]))), b),
      limit: (n: number) => ((take = n), b),
      update: (v: Row) => {
        Object.keys(v).forEach(touch);
        patch = v;
        return b;
      },
      then: (ok: (v: ReturnType<typeof run>) => unknown, no?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, no),
    };
    return b;
  };
  return { from: () => query() } as unknown as LookupDb;
}

const now = () => new Date().toISOString();
const done = (over: Row): Row => ({ id: crypto.randomUUID(), created_at: now(), status: 'done', result, address: null, address_key: null, pin_lat: null, pin_lng: null, matched_key: null, ...over });

afterEach(() => vi.restoreAllMocks());

describe('reuseKeys', () => {
  it('adds the key an estimate would send when a Google-style address is typed', () => {
    expect(reuseKeys('12 Elkton Rd, Newark, DE 19711, USA')).toEqual(['12 elkton rd newark de 19711 usa', '12 elkton rd newark de 19711']);
    expect(reuseKeys('12 Elkton Rd, Newark, DE 19711-5401')).toEqual(['12 elkton rd newark de 19711-5401', '12 elkton rd newark de 19711']);
    expect(reuseKeys('12 Elkton Rd, Newark, DE, 19711')).toEqual(['12 elkton rd newark de 19711']);
    expect(reuseKeys('3 Cross Gable Ct')).toEqual(['3 cross gable ct']);
  });
});

describe('savedLookup', () => {
  it('finds a lookup of the same house written the way Google writes it', async () => {
    const earlier = done({ address: '12 Elkton Rd, Newark, DE 19711', address_key: '12 elkton rd newark de 19711' });
    const db = fakeDb([earlier]);
    expect((await savedLookup(db, '12 Elkton Rd, Newark, DE 19711, USA', null))?.id).toBe(earlier.id);
    expect((await savedLookup(db, '12 Elkton Rd, Newark, DE 19711-5401', null))?.id).toBe(earlier.id);
    expect(await savedLookup(db, '14 Elkton Rd, Newark, DE 19711', null)).toBeNull();
  });

  it('finds a page lookup by the address Google matched', async () => {
    const page = done({ address: '3 Cross Gable Ct', address_key: '3 cross gable ct', matched_key: '3 cross gable ct newark de 19711' });
    expect((await savedLookup(fakeDb([page]), '3 Cross Gable Ct, Newark, DE 19711', null))?.id).toBe(page.id);
  });

  it('still finds a lookup by what was typed when the matched-address column is not there yet', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const typed = done({ address: '3 Cross Gable Ct', address_key: '3 cross gable ct' });
    const db = fakeDb([typed], { matchedColumn: false });
    expect((await savedLookup(db, '3 cross gable  ct', null))?.id).toBe(typed.id);
    expect(await savedLookup(db, '9 Other St, Newark, DE 19711', null)).toBeNull();
    expect(console.error).toHaveBeenCalledWith('[roof] could not check for a saved lookup', expect.stringContaining('matched_key'));
  });

  it('finds a pin within about 2 m, not one farther away', async () => {
    const pin = done({ pin_lat: 39.68347, pin_lng: -75.75039 });
    const db = fakeDb([pin]);
    expect((await savedLookup(db, null, { lat: 39.683471, lng: -75.750391 }))?.id).toBe(pin.id);
    expect(await savedLookup(db, null, { lat: 39.6835, lng: -75.75039 })).toBeNull();
  });
});

describe('finishLookup', () => {
  it('saves the result and the key of the address Google matched', async () => {
    const row: Row = { id: 'a', status: 'pending', result: null };
    await finishLookup(fakeDb([row]), 'a', result);
    expect(row).toMatchObject({ status: 'done', result, matched_key: '3 cross gable ct newark de 19711' });
  });

  it('saves the numbers the recent list shows, so the list never reads the result again (P1-G)', async () => {
    const row: Row = { id: 'a', status: 'pending', result: null };
    await finishLookup(fakeDb([row]), 'a', result);
    expect(row.summary).toEqual(recentSummary(result));
    expect(row.summary).toMatchObject({ atticFloorSqft: expect.any(Number), deckSqft: expect.any(Number), mainPitch: expect.any(Number) });
  });

  it('still saves the lookup as done, with its matched key, when the summary column is not there yet', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const row: Row = { id: 'a', status: 'pending', result: null };
    await finishLookup(fakeDb([row], { summaryColumn: false }), 'a', result);
    expect(row).toEqual({ id: 'a', status: 'done', result, matched_key: '3 cross gable ct newark de 19711' });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('summary'), expect.stringContaining('summary'));
  });

  it('still saves the lookup as done when the matched-address column is not there yet', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const row: Row = { id: 'a', status: 'pending', result: null };
    const db = fakeDb([row], { matchedColumn: false, summaryColumn: false });
    await finishLookup(db, 'a', result);
    expect(row).toEqual({ id: 'a', status: 'done', result });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('20261118000001'), expect.stringContaining('matched_key'));
    // And it is found again by what was typed.
    Object.assign(row, { created_at: now(), address: '3 Cross Gable Ct', address_key: '3 cross gable ct', pin_lat: null, pin_lng: null });
    expect((await savedLookup(db, '3 Cross Gable Ct', null))?.id).toBe('a');
  });

  it("keeps Google's own photo apart from the result (contract 1.3), so the recent list stays light", async () => {
    const row: Row = { id: 'g', status: 'pending', result: null, photo: null };
    await finishLookup(fakeDb([row]), 'g', withPhoto);
    const { photo, ...rest } = withPhoto;
    expect(photo?.src.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(row.result).toEqual(rest);
    expect(row.result).not.toHaveProperty('photo');
    expect(row.photo).toEqual(photo);
    expect(row.status).toBe('done');
  });

  it('still saves the lookup (without its photo) when the photo column is not there yet', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const row: Row = { id: 'g', status: 'pending', result: null };
    await finishLookup(fakeDb([row], { photoColumn: false }), 'g', withPhoto);
    const rest: Partial<RoofResult> = { ...withPhoto };
    delete rest.photo;
    expect(row).toMatchObject({ status: 'done', result: rest, matched_key: '9 garage ct newark de 19711' });
    expect(row).not.toHaveProperty('photo');
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('20261201000005'), expect.stringContaining('photo'));
  });

  it('adds no matched key for a tapped roof', async () => {
    const row: Row = { id: 'p', status: 'pending', result: null };
    await finishLookup(fakeDb([row]), 'p', { ...result, address: null });
    expect(row).toEqual({ id: 'p', status: 'done', result: { ...result, address: null }, summary: recentSummary({ ...result, address: null }) });
  });
});

describe('the house check and the choices saved with a lookup (P1-A)', () => {
  const names = async (id: string) => (id === 'u-pat' ? 'Pat Lee' : null);
  const choices = { overhangIn: 18, roles: { 'f3-4': 'garage' }, faces: { house: { excluded: [3, 4, 5], unmatchedOut: true } }, wastePct: null };

  it('reads them back, with the first name of who checked the house', async () => {
    const row = done({ confirmed_at: '2026-12-01T12:30:00.123456+00:00', confirmed_by: 'u-pat', choices });
    expect(await lookupExtras(fakeDb([row]), row.id as string, names)).toEqual({ check: { at: '2026-12-01T12:30:00.123Z', by: 'u-pat', byName: 'Pat' }, choices });
    const plain = done({ confirmed_at: null, confirmed_by: null, choices: null });
    expect(await lookupExtras(fakeDb([plain]), plain.id as string, names)).toEqual({ check: null, choices: null });
    expect(await lookupExtras(fakeDb([]), 'gone', names)).toEqual({ check: null, choices: null });
  });

  it('reads none when the columns are not there yet (the lookup itself still works)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const row = done({});
    expect(await lookupExtras(fakeDb([row], { checkColumns: false }), row.id as string, names)).toEqual({ check: null, choices: null });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('20261202000001'), expect.stringContaining('confirmed_at'));
  });

  it('a New lookup of the same house keeps the check: who and when, copied as the server', async () => {
    const checkedAt = '2026-12-01T07:30:00+00:00';
    const old = done({ confirmed_at: checkedAt, confirmed_by: 'u-pat', choices });
    const fresh = done({ confirmed_at: null, confirmed_by: null, choices: null });
    const db = fakeDb([old, fresh]);
    const nudged = { ...result, outline: result.outline.map((ring) => ring.map((p) => ({ lat: p.lat + 0.000002, lng: p.lng }))) };
    expect(await inheritCheck(db, db, old.id as string, fresh.id as string, nudged, names)).toEqual({ at: '2026-12-01T07:30:00.000Z', by: 'u-pat', byName: 'Pat' });
    expect(fresh).toMatchObject({ confirmed_at: checkedAt, confirmed_by: 'u-pat', choices: null });
  });

  it('not for another house, an unchecked one, one the person may not see, or itself', async () => {
    const old = done({ confirmed_at: '2026-12-01T07:30:00+00:00', confirmed_by: 'u-pat' });
    const unchecked = done({ confirmed_at: null, confirmed_by: null });
    const fresh = done({ confirmed_at: null, confirmed_by: null });
    const db = fakeDb([old, unchecked, fresh]);
    const moved = { ...result, outline: result.outline.map((ring) => ring.map((p) => ({ lat: p.lat + 0.0001, lng: p.lng }))) };
    expect(await inheritCheck(db, db, old.id as string, fresh.id as string, moved, names)).toBeNull();
    expect(await inheritCheck(db, db, unchecked.id as string, fresh.id as string, result, names)).toBeNull();
    // The person's own client (RLS) can't see it: nothing to keep.
    expect(await inheritCheck(fakeDb([]), db, old.id as string, fresh.id as string, result, names)).toBeNull();
    expect(await inheritCheck(db, db, fresh.id as string, fresh.id as string, result, names)).toBeNull();
    expect(fresh).toMatchObject({ confirmed_at: null, confirmed_by: null });
  });
});

describe("a saved lookup's photo", () => {
  it('comes back with the saved lookup used again', async () => {
    const { photo, ...rest } = withPhoto;
    const row = done({ address: '9 Garage Ct, Newark, DE 19711', address_key: '9 garage ct newark de 19711', result: rest, photo });
    const saved = await savedLookup(fakeDb([row]), '9 Garage Ct, Newark, DE 19711', null);
    expect(saved?.result.photo?.src).toMatch(/^data:image\/jpeg;base64,/);
    expect(saved?.result).toEqual(withPhoto);
  });

  it('is read on its own, and only when it is a photo this app can show', async () => {
    const { photo } = withPhoto;
    const db = fakeDb([done({ id: 'a', photo }), done({ id: 'b', photo: null }), done({ id: 'c', photo: { src: 'javascript:alert(1)', width: 1 } })]);
    expect(await lookupPhoto(db, 'a')).toEqual(photo);
    expect(await lookupPhoto(db, 'b')).toBeNull();
    expect(await lookupPhoto(db, 'c')).toBeNull();
    expect(await lookupPhoto(db, 'nope')).toBeNull();
  });

  it('a lookup saved before contract 1.3, or before the photo column, has none, and is used as it is', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const row = done({ address: '3 Cross Gable Ct', address_key: '3 cross gable ct' });
    const saved = await savedLookup(fakeDb([row], { photoColumn: false }), '3 Cross Gable Ct', null);
    expect(saved?.result).toEqual(result);
    expect(await lookupPhoto(fakeDb([row], { photoColumn: false }), row.id as string)).toBeNull();
  });
});
