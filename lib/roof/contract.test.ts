// Roof Takeoff's own answers, read the way this app reads them. The files in
// __fixtures__/roof-takeoff are exact GET /api/takeoff bodies from the Roof Takeoff repo's mock
// server (npm run mock there: its seven made-up houses, the cross gable again at an 18-inch
// overhang, and the Cape looked up by a spot on the map). With Roof Takeoff's own face choices,
// the attic floor, roof deck and wall run here must be the ones it sent (attic.floorM2, deckM2,
// wallRunM): both apps use the same contract formulas.
//
// __fixtures__/roof-takeoff/v1.3 holds the same lookups answered by contract 1.3 (December 2026),
// asked the way this app asks (aroundM=30), and the mock's two new houses (9 Garage Ct, a house with
// a detached garage, and a pin on that garage; 10 Long Ranch Rd, a 192 ft ranch), plus its two
// not-found answers. Contract 1.3 only adds: with its new keys taken out, each answer is the v1.2
// answer, and this app reads the same numbers from both.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { asFoundPlace, checkOnSite, compactTakeoff, defaultFaces, M_PER_IN, roofFigures, showUnmatched, SQFT_PER_M2, FT_PER_M, takeoffSchema, type RoofResult } from './lookup';
import { roofSource, sourceDetail, sourceNumber, sourceTag } from './sources';
import { errorFor } from './takeoff';
import { roofConfidence } from './confidence';
import { WARNING_CODES } from './warnings';

const dir = join(import.meta.dirname, '__fixtures__', 'roof-takeoff');
const v13dir = join(dir, 'v1.3');
const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
const v13files = readdirSync(v13dir).filter((f) => f.endsWith('.json') && !f.startsWith('error-')).sort();
const load = (d: string, file: string) => JSON.parse(readFileSync(join(d, file), 'utf8'));

/** Roof Takeoff's own numbers for an answer: the same attic floor, roof deck and wall run here. */
function sameNumbers(body: { attic: Record<string, number | null>; segments: Array<{ lower: boolean }> }, r: RoofResult) {
  const a = body.attic;
  expect(r.defaultExcluded).toEqual(a.excluded);
  expect(r.unmatchedM2).toBe(a.unmatchedM2);
  expect(r.sharedWallM).toBe(a.sharedWallM);
  expect(r.segments.map((s) => s.lower)).toEqual(body.segments.map((s) => s.lower));
  expect(defaultFaces(r, 'house')).toEqual({ excluded: a.excluded, unmatchedOut: showUnmatched(r) });
  const overhangIn = Math.round(a.overhangM! / M_PER_IN);
  const f = roofFigures(r, { overhangIn, excluded: r.defaultExcluded, unmatchedOut: false });
  // Roof Takeoff rounds to 0.01 m² and 0.001 m.
  expect(Math.abs(f.floorSqft / SQFT_PER_M2 - a.floorM2!)).toBeLessThan(0.02);
  if (a.deckM2 === null) expect(f.deckSqft).toBeNull();
  else expect(Math.abs(f.deckSqft! / SQFT_PER_M2 - a.deckM2!)).toBeLessThan(0.02);
  expect(Math.abs(f.wallRunFt! / FT_PER_M - a.wallRunM!)).toBeLessThan(0.002);
  return overhangIn;
}

describe("Roof Takeoff's answers (its mock houses)", () => {
  it('has all of them', () => {
    expect(files.length).toBeGreaterThanOrEqual(9);
  });

  for (const file of files) {
    it(`${file}: same attic floor, roof deck and wall run as Roof Takeoff`, () => {
      const body = load(dir, file);
      const parsed = takeoffSchema.safeParse(body);
      expect(parsed.success, JSON.stringify(parsed.error?.issues?.slice(0, 3))).toBe(true);
      const r = compactTakeoff(parsed.data!);

      // Roof Takeoff's own choices: attic.excluded, the parts with no roof data kept. The app starts
      // with the faces Roof Takeoff leaves out, and leaves out the parts with no roof data when it
      // offers the switch (L28).
      const overhangIn = sameNumbers(body, r);

      // Every kind of area can show it and keep where its number came from (P1-A, was a prep note).
      for (const job of ['attic', 'crawlspace', 'garage', 'walls'] as const) {
        const faces = defaultFaces(r, job === 'garage' ? 'garage' : 'house');
        const g = roofFigures(r, { overhangIn, ...faces });
        expect(checkOnSite(r, g, job, false).length).toBeGreaterThanOrEqual(r.warnings.length);
        const source = roofSource(r, sourceNumber(r, g, faces, job, 'floor'), { lookupId: '', confidence: 'check', confirmedBy: null, structures: [], roles: {} }, new Date());
        expect(sourceTag(source)).toMatch(/^Satellite · Check · [A-Z][a-z]{2} \d{4}$/);
        expect(sourceDetail(source, job)).toMatch(/^(Attic floor|Crawlspace floor|Garage ceiling|Wall run) [\d,]+ (sq ft|ft)(?: \(rough\))?, (\d+" eaves off|no eaves taken off)/);
      }
    });
  }

  it('a lookup by a spot on the map comes back as a pin with no address', () => {
    const r = compactTakeoff(takeoffSchema.parse(load(dir, '7-cape-pin.json')));
    expect(r.address).toBeNull();
    expect(r.precision).toBe('PIN');
  });

  it("a v1.2 answer keeps the result it always gave: none of contract 1.3's additions", () => {
    for (const file of files) {
      const r = compactTakeoff(takeoffSchema.parse(load(dir, file)));
      for (const k of ['contract', 'warningCodes', 'photo', 'otherBuildings', 'heights', 'match'] as const) expect(r, `${file} ${k}`).not.toHaveProperty(k);
      for (const e of r.edges) {
        expect(e).not.toHaveProperty('outlineM');
        expect(e).not.toHaveProperty('onOutline');
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Contract 1.3
// ---------------------------------------------------------------------------------------------

/** A v1.3 answer with contract 1.3's keys taken out, and the colour photo's file id (it names the file's size, which aroundM changes). */
function asV12(body: Record<string, unknown>) {
  const b = structuredClone(body) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  for (const k of ['contract', 'warningCodes', 'otherBuildings', 'heights']) delete b[k];
  for (const k of ['partialMatch', 'types', 'roofDistanceM']) delete b.place[k];
  if (b.photo) {
    delete b.photo.image;
    delete b.photo.rgb;
  }
  for (const e of b.edges ?? []) {
    delete e.onOutline;
    delete e.outlineM;
  }
  return b;
}
const ADDED = ['contract', 'warningCodes', 'photo', 'otherBuildings', 'heights', 'match'] as const;
/** A result without what contract 1.3 adds to it. */
function withoutAdded(r: RoofResult) {
  const out = structuredClone(r) as Record<string, unknown> & RoofResult;
  for (const k of ADDED) delete out[k];
  out.edges = out.edges.map(({ type, faces, lengthM, planM, path }) => ({ type, faces, lengthM, planM, path }));
  return out;
}

describe('Roof Takeoff contract 1.3 (its mock houses, asked the way this app asks)', () => {
  it('has every v1.2 lookup again, and the new houses', () => {
    expect(v13files).toEqual(expect.arrayContaining([...files, '9-garage.json', '9-garage-pin.json', '10-long-ranch.json']));
  });

  for (const file of files) {
    it(`${file}: the v1.3 answer is the v1.2 answer plus its additions, and gives the same numbers`, () => {
      const v12 = load(dir, file);
      const v13 = load(v13dir, file);
      expect(v13.contract).toBe('1.3');
      const v12NoFile = structuredClone(v12);
      if (v12NoFile.photo) delete v12NoFile.photo.rgb;
      expect(asV12(v13)).toEqual(v12NoFile);
      const r12 = compactTakeoff(takeoffSchema.parse(v12));
      const r13 = compactTakeoff(takeoffSchema.parse(v13));
      expect(withoutAdded(r13)).toEqual(r12);
      sameNumbers(v13, r13);
      // The same confidence, level and reasons, from the codes as from the wording.
      const now = new Date(2026, 11, 1);
      const c12 = roofConfidence(r12, { confirmed: false, typed: r12.address, now });
      const c13 = roofConfidence(r13, { confirmed: false, typed: r13.address, now });
      expect(c13.all.map((x) => [x.code, x.text, x.warning])).toEqual(c12.all.map((x) => [x.code, x.text, x.warning]));
    });
  }

  for (const file of v13files) {
    it(`${file}: every addition is read`, () => {
      const body = load(v13dir, file);
      const parsed = takeoffSchema.safeParse(body);
      expect(parsed.success, JSON.stringify(parsed.error?.issues?.slice(0, 3))).toBe(true);
      const r = compactTakeoff(parsed.data!);
      sameNumbers(body, r);
      expect(r.contract).toBe('1.3');
      // A code for every warning, in its order, each one this app knows.
      expect(r.warningCodes).toEqual(body.warningCodes);
      for (const c of r.warningCodes!) expect(WARNING_CODES).toContain(c);
      expect(r.match).toEqual({ partial: body.place.partialMatch, types: body.place.types, roofDistanceM: body.place.roofDistanceM });
      // Google's own photo, inline, placed by its outer edges.
      const img = body.photo.image;
      expect(r.photo).toEqual({
        src: `data:${img.mime};base64,${img.data}`,
        width: img.width,
        height: img.height,
        bounds: img.bounds,
        metersPerPixel: img.metersPerPixel,
        imagery: { year: body.photo.imageryDate.year, month: body.photo.imageryDate.month },
      });
      expect(r.otherBuildings).toHaveLength(body.otherBuildings.length);
      r.otherBuildings!.forEach((o, i) => {
        expect(o.center).toEqual(body.otherBuildings[i].center);
        expect(o.areaM2).toBe(body.otherBuildings[i].areaM2);
        expect(o.distanceM).toBe(body.otherBuildings[i].distanceM);
        expect(o.partial).toBe(body.otherBuildings[i].partial);
        expect(o.heightM).toBe(body.otherBuildings[i].heightM);
        expect(o.polys[0]!.length).toBeGreaterThanOrEqual(3);
      });
      expect(r.heights).toEqual(body.heights);
      expect(r.edges.map((e) => [e.onOutline, e.outlineM])).toEqual(body.edges.map((e: { onOutline: boolean; outlineM: number }) => [e.onOutline, e.outlineM]));
    });
  }

  it('9 Garage Ct: the detached garage is another building next to the house, and a pin on it measures the garage', () => {
    const house = compactTakeoff(takeoffSchema.parse(load(v13dir, '9-garage.json')));
    const garage = house.otherBuildings![0]!;
    expect(garage.partial).toBe(false);
    expect(Math.round(garage.areaM2 * SQFT_PER_M2)).toBe(527);
    expect(garage.distanceM).toBeCloseTo(1.77, 2);
    const pin = compactTakeoff(takeoffSchema.parse(load(v13dir, '9-garage-pin.json')));
    expect(pin.precision).toBe('PIN');
    expect(Math.abs(pin.footprintM2 - garage.areaM2)).toBeLessThan(0.5);
    // From the garage, the house is the other building.
    expect(pin.otherBuildings!.some((o) => Math.abs(o.areaM2 - house.footprintM2) < 1)).toBe(true);
  });

  it("10 Long Ranch Rd: a 192 ft ranch is measured at 10 cm, and Google's photo of it stays small", () => {
    const body = load(v13dir, '10-long-ranch.json');
    expect(body.photo.pixel).toBe(0.1);
    const r = compactTakeoff(takeoffSchema.parse(body));
    expect(r.photo!.metersPerPixel).toBeLessThanOrEqual(0.25);
    expect(r.photo!.src.length).toBeLessThan(400_000);
  });

  it('a house Google has no roof data for keeps the point it found; an address it cannot find has none', () => {
    const noRoof = load(v13dir, 'error-no-roof-data.json');
    const e = errorFor(noRoof.status, noRoof.body);
    expect([e.status, e.code, e.message]).toEqual([404, 'no_roof_data', 'Google has no roof data for this house. Measure it by hand.']);
    expect(e.place).toEqual({ address: noRoof.body.place.address, point: { lat: noRoof.body.place.lat, lng: noRoof.body.place.lng }, precision: noRoof.body.place.precision });
    const pin = load(v13dir, 'error-no-roof-data-pin.json');
    expect(errorFor(pin.status, pin.body).place).toEqual({ address: null, point: { lat: pin.body.place.lat, lng: pin.body.place.lng }, precision: 'PIN' });
    // As the app's route sends it to the phone (lib/offline/roofLookup reads it back).
    expect(asFoundPlace(JSON.parse(JSON.stringify({ error: e.message, code: e.code, place: e.place })).place)).toEqual(e.place);
    expect(asFoundPlace({ address: null, point: { lat: 'x', lng: 1 }, precision: 'PIN' })).toBeNull();
    expect(asFoundPlace(undefined)).toBeNull();
    const missing = load(v13dir, 'error-address-not-found.json');
    const m = errorFor(missing.status, missing.body);
    expect([m.status, m.code, m.message, m.place]).toEqual([404, 'not_found', missing.body.error, null]);
  });
});
