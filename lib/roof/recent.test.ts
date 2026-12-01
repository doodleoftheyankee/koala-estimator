import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from './__fixtures__/takeoff.json';
import crossGable from './__fixtures__/roof-takeoff/3-cross-gable.json';
import { nearestHouse, NEAR_M, openingNumbers, readRecentRows, RECENT_COLUMNS, recentLookups, RECENT_LIMIT, recentSummary, SUMMARY_VERSION, type RecentDb, type RecentRow } from './recent';
import { compactTakeoff, RESULT_FORMAT, roofFigures, roundSqft, SQFT_PER_M2, takeoffSchema, type RoofResult } from './lookup';
import { roofStructures, startFaces, structureRoles } from './structures';
import { fromMeters, startRing, toMeters, withTrace } from './trace';
import type { LookupChoices } from './choices';

const read = (body: unknown): RoofResult => compactTakeoff(takeoffSchema.parse(structuredClone(body)));
const ELKTON = read(fixture);

const ME = 'u-me';
const row = (id: string, minutesAgo: number, extra: Partial<RecentRow> = {}): RecentRow => ({
  id,
  created_at: new Date(Date.UTC(2026, 10, 17, 12, 0) - minutesAgo * 60_000).toISOString(),
  created_by: ME,
  address: '12 Elkton Rd, Newark, DE 19711',
  pin_lat: null,
  pin_lng: null,
  matched: '12 Elkton Rd, Newark, DE 19711, USA',
  roof: 237.5,
  result: ELKTON,
  ...extra,
});

describe('recentLookups', () => {
  it('maps a row to the address Google matched and the numbers the lookup opens on', () => {
    const [r] = recentLookups([row('a', 5)], ME);
    expect(r).toMatchObject({ id: 'a', lookedUpAt: '2026-11-17T11:55:00.000Z', label: '12 Elkton Rd, Newark, DE 19711, USA', tapped: false, by: null, roofSqft: 237.5 * SQFT_PER_M2, mainPitch: 6 });
    // Not Roof Takeoff's own attic floor (1,970 / 2,160, counting the garage): the dock's, with the
    // lower roof nobody answered left out (1,450 / 1,620) and said as what it would add (+520).
    expect([roundSqft(r!.atticFloorSqft!), roundSqft(r!.deckSqft!), r!.lowerRoofSqft]).toEqual([1450, 1620, 520]);
  });

  it('is exactly what the screen opens on, for every house', () => {
    for (const result of [ELKTON, read(crossGable)]) {
      const structures = roofStructures(result);
      const roles = structureRoles(result, structures, {});
      const f = roofFigures(result, { overhangIn: 12, ...startFaces(result, structures, roles, 'house') });
      expect(openingNumbers(result)).toMatchObject({ atticFloorSqft: f.floorSqft, deckSqft: f.deckSqft, mainPitch: f.mainPitch });
    }
    // A house with no lower roof asks nothing.
    expect(openingNumbers(read(crossGable)).lowerRoofSqft).toBeNull();
  });

  it("parts left out that add up to more than the whole roof give no numbers, never a bare 0 (open issue 5)", () => {
    const many: RoofResult = { ...ELKTON, segments: Array.from({ length: 24 }, (_, i) => ({ ...ELKTON.segments[i % 5]!, n: i + 1 })), faces: [] };
    const n = openingNumbers(many);
    expect([n.atticFloorSqft, n.deckSqft]).toEqual([null, null]);
    // The lower roof is said by its own number, as the screen says it (its floor inside the walls).
    expect(n.lowerRoofSqft).toBeGreaterThan(0);
  });

  it('a row whose result this app cannot read has no numbers (never Roof Takeoff\'s attic floor)', () => {
    const [r] = recentLookups([row('old', 5, { result: { format: 1 }, segments: [{ rise: 6, groundM2: 74.3 }] })], ME);
    expect(r).toMatchObject({ atticFloorSqft: null, deckSqft: null, lowerRoofSqft: null, mainPitch: 6 });
  });

  it('lists each house once (its newest lookup), newest first', () => {
    const rows = [
      row('old', 60),
      row('typed-differently', 30, { address: '12 elkton rd newark de', matched: '12 Elkton Rd, Newark, DE 19711, USA' }),
      row('other', 45, { address: '3 Cross Gable Ct', matched: '3 Cross Gable Ct, Newark, DE 19711, USA' }),
      row('newest', 1),
    ];
    expect(recentLookups(rows, ME).map((r) => r.id)).toEqual(['newest', 'other']);
  });

  it('a tapped roof has no address: it is listed by its spot', () => {
    const pins = [
      row('pin', 2, { address: null, matched: null, pin_lat: 39.68347, pin_lng: -75.75039 }),
      row('same pin', 3, { address: null, matched: null, pin_lat: 39.683471, pin_lng: -75.750391 }),
      row('other pin', 4, { address: null, matched: null, pin_lat: 39.6835, pin_lng: -75.7504 }),
    ];
    const out = recentLookups(pins, ME);
    expect(out.map((r) => r.id)).toEqual(['pin', 'other pin']);
    expect(out[0]).toMatchObject({ label: 'Roof tapped at 39.68347, -75.75039', tapped: true });
    expect(out[1]!.label).toBe('Roof tapped at 39.68350, -75.75040');
  });

  it('a tapped roof near a house looked up by its address is titled by that house', () => {
    const elkton = { lat: 39.6833743, lng: -75.7503689 };
    const rows = [
      row('pin', 1, { address: null, matched: null, pin_lat: 39.68347, pin_lng: -75.75039, point: { lat: 39.68347, lng: -75.75039 } }),
      row('house', 5, { point: elkton }),
      row('far pin', 6, { address: null, matched: null, pin_lat: 39.6829, pin_lng: -75.7509, point: { lat: 39.6829, lng: -75.7509 } }),
      row('typed only', 7, { address: '3 Cross Gable Ct', matched: null, point: { lat: 39.681482, lng: -75.7499942 } }),
      row('pin by the typed one', 8, { address: null, matched: null, pin_lat: 39.68152, pin_lng: -75.75002 }),
    ];
    expect(recentLookups(rows, ME).map((r) => [r.id, r.label, r.tapped])).toEqual([
      ['pin', 'Roof tapped near 12 Elkton Rd, Newark, DE 19711, USA', true],
      ['house', '12 Elkton Rd, Newark, DE 19711, USA', false],
      // About 70 m away: too far to say which house it is near.
      ['far pin', 'Roof tapped at 39.68290, -75.75090', true],
      ['typed only', '3 Cross Gable Ct', false],
      ['pin by the typed one', 'Roof tapped near 3 Cross Gable Ct', true],
    ]);
    // The nearest of two; nothing for a spot with no house near, or for rows without a place.
    const neighbour = row('b', 2, { matched: '14 Elkton Rd, Newark, DE 19711, USA', point: { lat: 39.68348, lng: -75.7504 } });
    expect(nearestHouse([row('a', 1, { point: elkton }), neighbour], { lat: 39.68347, lng: -75.75039 })).toBe('14 Elkton Rd, Newark, DE 19711, USA');
    expect(nearestHouse([row('a', 1, { point: elkton })], { lat: 39.69, lng: -75.75 })).toBeNull();
    expect(nearestHouse([row('a', 1, { point: 'here' }), row('b', 2)], elkton)).toBeNull();
    expect(NEAR_M).toBe(60);
  });

  it("names who looked it up when it was someone else (the owner's list)", () => {
    const out = recentLookups([row('a', 1, { created_by: 'u-pat' }), row('b', 2, { created_by: 'u-gone', matched: '9 Carport Ct, Newark, DE 19711, USA' })], ME, { 'u-pat': 'Pat Lee' });
    expect(out.map((r) => r.by)).toEqual(['Pat Lee', 'Someone else']);
  });

  it('keeps going when a number is missing or broken', () => {
    const [r] = recentLookups([row('a', 1, { roof: null, result: 'broken', matched: 42 })], ME);
    expect(r).toMatchObject({ label: '12 Elkton Rd, Newark, DE 19711', atticFloorSqft: null, roofSqft: null, mainPitch: null });
    expect(recentLookups([row('a', 1, { result: null, segments: [{ rise: 'six' }, null, { rise: 8, groundM2: 10 }] })], ME)[0]!.mainPitch).toBe(8);
  });

  it(`shows at most ${RECENT_LIMIT}`, () => {
    const rows = Array.from({ length: 25 }, (_, i) => row(`r${i}`, i, { matched: `${i + 1} Elkton Rd, Newark, DE 19711, USA` }));
    const out = recentLookups(rows, ME);
    expect(out).toHaveLength(RECENT_LIMIT);
    expect(out[0]!.id).toBe('r0');
    expect(recentLookups(rows, ME, {}, 3)).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------------------------
// The query behind the list (P1-G): summary columns, never the stored result's faces and outline
// ---------------------------------------------------------------------------------------------

type Table = Record<string, unknown>;
interface Query {
  columns: string;
  filters: Array<[string, string, unknown]>;
  order: [string, boolean] | null;
  limit: number | null;
}

/**
 * A stand-in for the person's client on roof_lookups that records each query and answers with the
 * columns asked for ("alias:result->key" reads that key of the stored result), refusing a column the
 * table doesn't have the way PostgREST does (the whole request fails).
 */
function fakeDb(table: Table[], { summaryColumn = true, refuse = '' } = {}) {
  const queries: Query[] = [];
  const value = (row: Table, path: string) => path.split('->').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Table)[k] : undefined), row);
  const run = (q: Query) => {
    const cols = q.columns.split(',').map((c) => c.trim());
    if (refuse) return { data: null, error: { code: '42501', message: refuse } };
    if (!summaryColumn && cols.includes('summary')) return { data: null, error: { code: '42703', message: 'column roof_lookups.summary does not exist' } };
    let hit = table.filter((r) =>
      q.filters.every(([op, c, v]) => (op === 'in' ? (v as unknown[]).includes(r[c]) : c === 'result->>format' ? String(value(r, 'result->format')) === v : r[c] === v)),
    );
    if (q.order) hit = [...hit].sort((a, b) => String(b[q.order![0]]).localeCompare(String(a[q.order![0]])));
    if (q.limit !== null) hit = hit.slice(0, q.limit);
    return { data: hit.map((r) => Object.fromEntries(cols.map((c) => (c.includes(':') ? [c.split(':')[0], value(r, c.split(':')[1]!) ?? null] : [c, r[c] ?? null])))), error: null };
  };
  const db = {
    from: (name: string) => {
      expect(name).toBe('roof_lookups');
      const q: Query = { columns: '', filters: [], order: null, limit: null };
      queries.push(q);
      const b = {
        select: (c: string) => ((q.columns = c), b),
        eq: (c: string, v: unknown) => (q.filters.push(['eq', c, v]), b),
        in: (c: string, v: unknown[]) => (q.filters.push(['in', c, v]), b),
        order: (c: string, o?: { ascending?: boolean }) => ((q.order = [c, o?.ascending ?? true]), b),
        limit: (n: number) => ((q.limit = n), b),
        then: (ok: (v: ReturnType<typeof run>) => unknown, no?: (e: unknown) => unknown) => Promise.resolve(run(q)).then(ok, no),
      };
      return b;
    },
  };
  return { db: db as unknown as RecentDb, queries };
}

/** A finished lookup as roof_lookups stores it, with the summary written as it finished (or not, for an older one). */
const stored = (id: string, minutesAgo: number, result: RoofResult, over: Table = {}): Table => ({
  id,
  created_at: new Date(Date.UTC(2026, 10, 17, 12, 0) - minutesAgo * 60_000).toISOString(),
  created_by: ME,
  address: result.address,
  pin_lat: null,
  pin_lng: null,
  status: 'done',
  result,
  summary: recentSummary(result),
  ...over,
});

describe('readRecentRows (P1-G)', () => {
  afterEach(() => vi.restoreAllMocks());
  const CROSS = read(crossGable);

  it('reads summary columns only: never the stored result, its faces, outline or edges', () => {
    const cols = RECENT_COLUMNS.split(',').map((c) => c.trim());
    expect(cols).not.toContain('result');
    expect(RECENT_COLUMNS).not.toMatch(/segments|faces|outline|edges|takeoff/);
    // Every part of the stored result it reads is one small value.
    expect(cols.filter((c) => c.includes('result'))).toEqual(['matched:result->address', 'point:result->point', 'roof:result->roofM2']);
    expect(cols).toContain('summary');
  });

  it('asks for the newest finished lookups of this format, and nothing more when each has its summary', async () => {
    const { db, queries } = fakeDb([stored('a', 1, ELKTON), stored('b', 2, CROSS), stored('c', 3, ELKTON, { status: 'failed' })]);
    const rows = await readRecentRows(db);
    expect(queries).toEqual([
      { columns: RECENT_COLUMNS, filters: [['eq', 'status', 'done'], ['eq', 'result->>format', String(RESULT_FORMAT)]], order: ['created_at', false], limit: RECENT_LIMIT * 4 },
    ]);
    expect(rows.map((r) => [r.id, 'result' in r])).toEqual([
      ['a', false],
      ['b', false],
    ]);
    // The numbers come from the summary, exactly what the lookup opens on.
    const out = recentLookups(rows, ME);
    expect(out.map((r) => [r.atticFloorSqft, r.deckSqft, r.lowerRoofSqft, r.mainPitch])).toEqual(
      [ELKTON, CROSS].map((x) => {
        const o = openingNumbers(x);
        return [o.atticFloorSqft, o.deckSqft, o.lowerRoofSqft, o.mainPitch];
      }),
    );
    expect(out[0]).toMatchObject({ label: '12 Elkton Rd, Newark, DE 19711, USA', roofSqft: ELKTON.roofM2 * SQFT_PER_M2 });
  });

  it('reads the result only of a listed lookup saved before summaries (or with an older one)', async () => {
    const table = [
      stored('new', 1, ELKTON),
      stored('older', 2, CROSS, { summary: null }),
      // The same house as "older", looked up before it: not listed, so its result is not read.
      stored('same house', 3, CROSS, { summary: null }),
      stored('stale', 4, { ...CROSS, address: '9 Carport Ct, Newark, DE 19711, USA' }, { summary: { ...recentSummary(CROSS), v: SUMMARY_VERSION - 1 } }),
    ];
    const { db, queries } = fakeDb(table);
    const rows = await readRecentRows(db);
    expect(queries).toHaveLength(2);
    expect(queries[1]).toEqual({ columns: 'id, result, choices', filters: [['in', 'id', ['older', 'stale']]], order: null, limit: null });
    const out = recentLookups(rows, ME);
    expect(out.map((r) => r.id)).toEqual(['new', 'older', 'stale']);
    expect(out[1]).toMatchObject({ atticFloorSqft: openingNumbers(CROSS).atticFloorSqft, deckSqft: openingNumbers(CROSS).deckSqft });
    expect(out[2]!.atticFloorSqft).toBe(openingNumbers(CROSS).atticFloorSqft);
  });

  it('still lists lookups before the summary column is there (its migration not run yet)', async () => {
    const { db, queries } = fakeDb([stored('a', 1, ELKTON), stored('b', 2, CROSS)], { summaryColumn: false });
    const out = recentLookups(await readRecentRows(db), ME);
    expect(queries.map((q) => q.columns)).toEqual([RECENT_COLUMNS, RECENT_COLUMNS.replace(', summary', ''), 'id, result, choices']);
    expect(out.map((r) => r.atticFloorSqft)).toEqual([openingNumbers(ELKTON).atticFloorSqft, openingNumbers(CROSS).atticFloorSqft]);
  });

  it('a summary that is broken is not trusted', async () => {
    const { db, queries } = fakeDb([stored('a', 1, ELKTON, { summary: { v: SUMMARY_VERSION, atticFloorSqft: 'lots' } })]);
    const out = recentLookups(await readRecentRows(db), ME);
    expect(queries).toHaveLength(2);
    expect(out[0]!.atticFloorSqft).toBe(openingNumbers(ELKTON).atticFloorSqft);
  });

  it('fails plainly when the rows cannot be read', async () => {
    const { db } = fakeDb([stored('a', 1, ELKTON)], { refuse: 'permission denied for table roof_lookups' });
    await expect(readRecentRows(db)).rejects.toThrow('permission denied for table roof_lookups');
  });
});

// Review (wave 2): a row says the numbers its lookup opens on, which follow the choices saved with
// it (the outline traced on the photo, the other buildings, the overhang, the answers): the summary
// is written again as they are saved, and an older row is worked out from its result and its choices.
describe('the numbers follow the choices saved with the lookup', () => {
  const CROSS = read(crossGable);
  const ring = startRing(CROSS);
  const xy = toMeters(ring, ring[0]!);
  const east = xy.map((p, i) => ({ i, x: p[0] })).sort((a, b) => b.x - a.x).slice(0, 2).map((e) => e.i);
  const grown = fromMeters(xy.map((p, i) => (east.includes(i) ? ([p[0] + 2, p[1]] as [number, number]) : p)), ring[0]!);
  const choices: LookupChoices = {
    overhangIn: 18,
    roles: {},
    faces: {},
    wastePct: null,
    trace: { ring: grown, by: 'Eddie', at: '2026-12-01T12:00:00.000Z', checked: false },
  };
  /** What the screen opens on with these choices (useTakeoff). */
  const screen = (r: RoofResult, c: LookupChoices) => {
    const t = withTrace(r, c.trace ?? null);
    const structures = roofStructures(t);
    const roles = structureRoles(t, structures, c.roles);
    return roofFigures(t, { overhangIn: c.overhangIn ?? 12, ...(c.faces.house ?? startFaces(t, structures, roles, 'house')) });
  };

  it('openingNumbers with the choices is the screen with them; none is as before', () => {
    const f = screen(CROSS, choices);
    expect(openingNumbers(CROSS, choices)).toMatchObject({ atticFloorSqft: f.floorSqft, deckSqft: f.deckSqft });
    expect(roundSqft(f.floorSqft)).not.toBe(roundSqft(openingNumbers(CROSS).atticFloorSqft!));
    expect(openingNumbers(CROSS, null)).toEqual(openingNumbers(CROSS));
    expect(recentSummary(CROSS, choices)).toEqual({ v: SUMMARY_VERSION, ...openingNumbers(CROSS, choices) });
  });

  it('a row read from its result uses the choices saved with it', async () => {
    const { db } = fakeDb([stored('old', 1, CROSS, { summary: null, choices })]);
    const [r] = recentLookups(await readRecentRows(db), ME);
    expect(r!.atticFloorSqft).toBe(screen(CROSS, choices).floorSqft);
  });
});
