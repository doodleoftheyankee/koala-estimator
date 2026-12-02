// Lookups saved on the phone (P1-B): one row per house (estimate + address, or the Roof lookup
// page's house), with the house check and the choices in it, found again by the same house from
// another estimate, listed for the Roof lookup page with no signal, kept per person and pruned.
// Real IndexedDB semantics (fake-indexeddb). Made-up people and stand-in addresses only.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import crossGable from '@/lib/roof/__fixtures__/roof-takeoff/3-cross-gable.json';
import { compactTakeoff, takeoffSchema, type RoofResult } from '@/lib/roof/lookup';
import { openingNumbers } from '@/lib/roof/recent';
import { db } from './db';
import type { RoofLookup } from './roofLookup';
import { fromRow, getSaved, houseOf, MAX_SAVED_LOOKUPS, ownRows, pruneSaved, putSaved, recentFromRows, sameHouseSaved, savedRow, savedWithLookup, type KeptHouse } from './savedLookups';

const read = (body: unknown): RoofResult => compactTakeoff(takeoffSchema.parse(structuredClone(body)));
const elkton = read(fixture);
const cross = read(crossGable);
const EST = '00000000-0000-4000-8000-0000000007a3';
const OTHER = '00000000-0000-4000-8000-0000000007a4';
const E1 = 'e0000000-0000-4000-8000-000000000001';
const E2 = 'e0000000-0000-4000-8000-000000000002';
const CHECK = { at: '2026-12-01T12:30:00.000Z', by: EST, byName: 'Eddie' };

const lookup = (lookupId: string, result: RoofResult = elkton, extra: Partial<RoofLookup> = {}): RoofLookup => ({ lookupId, result, reused: false, lookedUpAt: '2026-12-01T12:00:00.000Z', pin: null, ...extra });
const house = (last: RoofLookup, extra: Partial<KeptHouse> = {}): KeptHouse => ({ last, overhangIn: null, faces: {}, roles: {}, confirmed: false, check: null, wastePct: null, matchedAddress: last.result.address, ...extra });

beforeEach(async () => {
  await db().roofLookups.clear();
});

describe('savedRow', () => {
  it('keeps the lookup with the house check and the choices in it, found by the address however it is typed', () => {
    const row = savedRow({
      key: `${E1}|16 elkton rd newark de 19711`,
      ownerId: EST,
      estimateId: E1,
      address: '16 Elkton Rd, Newark, DE 19711',
      house: house(lookup('l-1'), { overhangIn: 18, roles: { 'f3-4': 'living' }, confirmed: true, check: CHECK }),
      now: new Date('2026-12-01T12:40:00.000Z'),
    })!;
    expect(row).toMatchObject({
      ownerId: EST,
      estimateId: E1,
      lookupId: 'l-1',
      address: '16 Elkton Rd, Newark, DE 19711',
      label: '12 Elkton Rd, Newark, DE 19711, USA',
      tapped: false,
      by: null,
      unsent: null,
      savedAt: '2026-12-01T12:40:00.000Z',
    });
    expect(row.addressKeys).toEqual(['16 elkton rd newark de 19711']);
    expect(row.lookup.check).toEqual(CHECK);
    expect(row.lookup.choices).toEqual({ overhangIn: 18, roles: { 'f3-4': 'living' }, faces: {}, wastePct: null });
  });

  it("the Roof lookup page's house has no estimate; a Google-style address is found as an estimate would send it", () => {
    const row = savedRow({ key: 'page|12 elkton rd newark de 19711 usa', ownerId: EST, estimateId: null, address: '12 Elkton Rd, Newark, DE 19711, USA', house: house(lookup('l-2')) })!;
    expect(row.estimateId).toBe('');
    expect(row.addressKeys).toEqual(['12 elkton rd newark de 19711 usa', '12 elkton rd newark de 19711']);
  });

  it('a house not checked keeps no check; one checked with no name on it still comes back checked', () => {
    expect(savedRow({ key: 'k', ownerId: EST, estimateId: E1, address: '16 Elkton Rd, Newark, DE 19711', house: house(lookup('l-3'), { confirmed: false, check: CHECK }) })!.lookup.check).toBeNull();
    const old = savedRow({ key: 'k', ownerId: EST, estimateId: E1, address: '16 Elkton Rd, Newark, DE 19711', house: house(lookup('l-3'), { confirmed: true, check: null }), now: new Date('2026-12-01T12:41:00.000Z') })!;
    expect(old.lookup.check).toEqual({ at: '2026-12-01T12:41:00.000Z', by: null, byName: null });
  });

  it('a roof tapped on the photo is titled by the house it was tapped for', () => {
    const tapped = lookup('l-4', { ...elkton, address: null, precision: 'PIN' }, { pin: { lat: 39.6835, lng: -75.7504 } });
    const row = savedRow({ key: 'k', ownerId: EST, estimateId: E1, address: '16 Elkton Rd, Newark, DE 19711', house: house(tapped, { matchedAddress: '12 Elkton Rd, Newark, DE 19711, USA' }) })!;
    expect(row).toMatchObject({ label: 'Roof tapped near 12 Elkton Rd, Newark, DE 19711, USA', tapped: true });
    const nowhere = savedRow({ key: 'k', ownerId: EST, estimateId: null, address: 'Map pin 39.6829,-75.7509', house: house(tapped, { matchedAddress: null }) })!;
    expect(nowhere.label).toBe('Roof tapped at 39.68350, -75.75040');
  });

  it('a row from the recent list keeps its title and who looked it up; nothing is saved for a lookup with no id', () => {
    const row = savedRow({ key: 'k', ownerId: EST, estimateId: null, address: '3 Cross Gable Ct, Newark, DE 19711, USA', house: house(lookup('l-5', cross)), listed: { label: '3 Cross Gable Ct, Newark, DE 19711, USA', tapped: false, by: 'Pat' } })!;
    expect(row).toMatchObject({ label: '3 Cross Gable Ct, Newark, DE 19711, USA', by: 'Pat' });
    expect(savedRow({ key: 'k', ownerId: EST, estimateId: E1, address: 'x', house: house(lookup('')) })).toBeNull();
    expect(savedRow({ key: 'k', ownerId: EST, estimateId: E1, address: 'x', house: { ...house(lookup('l-6')), last: null } })).toBeNull();
  });
});

describe('fromRow', () => {
  it('a saved row comes back as a saved lookup (no new charge) with its check and choices', () => {
    const row = savedRow({ key: 'k', ownerId: EST, estimateId: E1, address: '16 Elkton Rd, Newark, DE 19711', house: house(lookup('l-1'), { overhangIn: 6, confirmed: true, check: CHECK }), unsent: { confirmed: true } })!;
    const back = fromRow(structuredClone(row))!;
    expect(back.lookup).toMatchObject({ lookupId: 'l-1', reused: true, check: CHECK, choices: { overhangIn: 6 } });
    expect(back.unsent).toEqual({ confirmed: true });
    expect(houseOf(back.lookup)).toMatchObject({ confirmed: true, check: CHECK, overhangIn: 6, roles: {}, faces: {}, matchedAddress: '12 Elkton Rd, Newark, DE 19711, USA' });
  });

  it("a row this app can't read (an older result, a broken row) is nothing", () => {
    const row = savedRow({ key: 'k', ownerId: EST, estimateId: E1, address: 'a', house: house(lookup('l-1')) })!;
    expect(fromRow({ ...row, lookup: { ...row.lookup, result: { ...row.lookup.result, format: 0 } } })).toBeNull();
    expect(fromRow({ ...row, lookup: null })).toBeNull();
    expect(fromRow(null)).toBeNull();
    // Unreadable choices or check: the lookup still opens, with the defaults.
    const loose = fromRow({ ...row, lookup: { ...row.lookup, check: 'yes', choices: { overhangIn: 999 } }, unsent: 'x' })!;
    expect(loose.lookup).toMatchObject({ check: null, choices: null });
    expect(loose.unsent).toBeNull();
  });
});

describe('recentFromRows', () => {
  it('newest first, one row per house and per lookup, with the numbers the lookup opens on', () => {
    const at = (iso: string) => ({ lookedUpAt: iso });
    const rows = [
      savedRow({ key: `${E1}|a`, ownerId: EST, estimateId: E1, address: '16 Elkton Rd, Newark, DE 19711', house: house(lookup('l-1', elkton, at('2026-12-01T10:00:00.000Z'))) })!,
      // The same house on the page, looked up later: one row for the house.
      savedRow({ key: 'page|b', ownerId: EST, estimateId: null, address: '12 Elkton Rd, Newark, DE 19711, USA', house: house(lookup('l-2', elkton, at('2026-12-01T11:00:00.000Z'))) })!,
      // The same lookup handed to a new estimate: listed once.
      savedRow({ key: `${E2}|c`, ownerId: EST, estimateId: E2, address: '3 Cross Gable Ct, Newark, DE 19711', house: house(lookup('l-3', cross, at('2026-12-01T09:00:00.000Z'))) })!,
      savedRow({ key: 'page|d', ownerId: EST, estimateId: null, address: '3 Cross Gable Ct, Newark, DE 19711, USA', house: house(lookup('l-3', cross, at('2026-12-01T09:00:00.000Z'))) })!,
    ];
    const list = recentFromRows(rows);
    expect(list.map((x) => [x.item.id, x.item.label])).toEqual([
      ['l-2', '12 Elkton Rd, Newark, DE 19711, USA'],
      ['l-3', '3 Cross Gable Ct, Newark, DE 19711, USA'],
    ]);
    expect(list[1]!.item).toMatchObject({ lookedUpAt: '2026-12-01T09:00:00.000Z', tapped: false, by: null, ...openingNumbers(cross) });
    expect(list[1]!.lookup).toMatchObject({ lookupId: 'l-3', reused: true });
    expect(recentFromRows(rows, 1)).toHaveLength(1);
  });

  it('with the choices kept with it (an overhang, a traced outline): the numbers it opens on, not Google\'s first ones (review wave 2)', () => {
    const row = savedRow({ key: 'page|t', ownerId: EST, estimateId: null, address: '3 Cross Gable Ct, Newark, DE 19711, USA', house: house(lookup('l-t', cross), { overhangIn: 18 }) })!;
    const [x] = recentFromRows([row]);
    expect(x!.item.atticFloorSqft).toBe(openingNumbers(cross, x!.lookup.choices ?? null).atticFloorSqft);
    expect(x!.item.atticFloorSqft).not.toBe(openingNumbers(cross).atticFloorSqft);
  });
});

describe('the phone copies in IndexedDB', () => {
  const put = async (key: string, ownerId: string, estimateId: string | null, address: string, lookupId: string, savedAt: string, extra: Partial<KeptHouse> = {}) => {
    const row = savedRow({ key, ownerId, estimateId, address, house: house(lookup(lookupId), extra), now: new Date(savedAt) })!;
    await putSaved(row);
    return row;
  };

  it("are the signed-in person's own: another person's copy of the same house is never read", async () => {
    await put(`${E1}|16 elkton rd newark de 19711`, EST, E1, '16 Elkton Rd, Newark, DE 19711', 'l-1', '2026-12-01T12:00:00.000Z');
    expect((await getSaved(`${E1}|16 elkton rd newark de 19711`, EST))?.lookupId).toBe('l-1');
    expect(await getSaved(`${E1}|16 elkton rd newark de 19711`, OTHER)).toBeNull();
    expect(await sameHouseSaved('16 Elkton Rd, Newark, DE 19711', OTHER)).toBeNull();
    expect(await savedWithLookup('l-1', OTHER)).toBeNull();
    expect((await ownRows(EST)).map((r) => r.lookupId)).toEqual(['l-1']);
    expect(await ownRows(OTHER)).toEqual([]);
  });

  it('the same house from another estimate or the Roof lookup page, the newest used first, however the address was typed', async () => {
    await put(`${E1}|16 elkton rd newark de 19711`, EST, E1, '16 Elkton Rd, Newark, DE 19711', 'l-1', '2026-12-01T12:00:00.000Z');
    await put('page|16 elkton rd newark de 19711 usa', EST, null, '16 Elkton Rd, Newark, DE 19711, USA', 'l-2', '2026-12-01T13:00:00.000Z');
    await put(`${E2}|20 elkton rd newark de 19711`, EST, E2, '20 Elkton Rd, Newark, DE 19711', 'l-3', '2026-12-01T14:00:00.000Z');
    expect((await sameHouseSaved('16 elkton rd,  newark, de 19711', EST))?.lookupId).toBe('l-2');
    expect((await sameHouseSaved('16 Elkton Rd, Newark, DE, 19711', EST))?.lookupId).toBe('l-2');
    expect(await sameHouseSaved('18 Elkton Rd, Newark, DE 19711', EST)).toBeNull();
    expect((await savedWithLookup('l-3', EST))?.key).toBe(`${E2}|20 elkton rd newark de 19711`);
  });

  it(`keep the newest ${MAX_SAVED_LOOKUPS} per person, and never one with a change not sent yet`, async () => {
    const rows = Array.from({ length: 6 }, (_, i) =>
      savedRow({ key: `page|${i}`, ownerId: EST, estimateId: null, address: `${i} Elkton Rd, Newark, DE 19711`, house: house(lookup(`l-${i}`)), now: new Date(Date.UTC(2026, 11, 1, 12, i)), unsent: i === 0 ? { confirmed: true } : null })!,
    );
    await db().roofLookups.bulkPut(rows);
    await put('page|other', OTHER, null, '9 Elkton Rd, Newark, DE 19711', 'l-o', '2026-11-01T12:00:00.000Z');
    await pruneSaved(EST, 3);
    expect((await db().roofLookups.toCollection().primaryKeys()).sort()).toEqual(['page|0', 'page|3', 'page|4', 'page|5', 'page|other']);
  });
});
