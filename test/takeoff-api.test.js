// GET /api/takeoff (and /api/satellite, /api/geotiff) through the full mock Google path: GeoTIFFs are written by the
// mock and read back by the server, exactly as with Google.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fromArrayBuffer } from 'geotiff';
import jpeg from 'jpeg-js';
import * as takeoffApi from '../api/takeoff.js';
import geotiff from '../api/geotiff.js';
import satellite from '../api/satellite.js';
import { createMockGoogle } from '../dev/mock-google.js';
import { HOUSES, FT, EMPTY_FIELD, colorAtLatLng } from '../dev/houses.js';
import { EDGE_TYPES } from '../lib/takeoff.js';

const { default: takeoff, TAKEOFF_DEADLINE_MS } = takeoffApi;
const KEY = 'TEST-KEY-must-never-leak-3f9a';
const F2 = FT * FT;
const [GABLE, HIP, CROSS, , TWIN, FLAT, CAPE] = HOUSES;
const ATTIC_KEYS = ['overhangM', 'footprintM2', 'perimeterM', 'perimeterSource', 'sharedWallM', 'unmatchedM2', 'perimeterByFaceM',
  'excluded', 'excludedM2', 'floorM2', 'wallRunM', 'deckM2'];
const SEGMENT_KEYS = ['n', 'pitchDeg', 'azimuthDeg', 'areaM2', 'groundM2', 'center', 'box', 'heightM', 'rise', 'lowSlope', 'lower'];
// The answer's keys: v1.2's, in v1.2's order, then the v1.3 additions (CONTRACT.md "v1.3").
const V12_KEYS = ['version', 'place', 'building', 'segments', 'photo', 'outline', 'faces', 'edges', 'edgeTotalsM', 'attic', 'warnings'];
const V13_KEYS = ['contract', 'warningCodes', 'otherBuildings', 'heights'];
const PLACE_V12 = ['address', 'lat', 'lng', 'precision'];
const pick = (o, keys) => Object.fromEntries(keys.filter(k => k in o).map(k => [k, o[k]]));

// CONTRACT.md "Attic floor" from the numbers on the wire, with the server's default face choices.
function contractAttic(j) {
  const a = j.attic, A = a.footprintM2, P = a.perimeterM, S = a.sharedWallM, d = a.overhangM;
  const out = j.segments.filter(s => a.excluded.includes(s.n)), kept = j.segments.filter(s => !a.excluded.includes(s.n));
  const ex = out.reduce((t, s) => t + s.groundM2, 0), exPerim = out.reduce((t, s) => t + (a.perimeterByFaceM[s.n] || 0), 0);
  const floor = Math.max(0, A - (P - S) * d + 4 * d * d) * Math.max(0, 1 - ex / A);
  const g = kept.reduce((t, s) => t + s.groundM2, 0), ar = kept.reduce((t, s) => t + s.areaM2, 0);
  return {
    floor, wallRun: Math.max(0, P - S - exPerim - 8 * d), deck: kept.length ? floor * ar / g : null, excludedM2: ex,
    unmatched: Math.max(0, A - j.segments.reduce((t, s) => t + s.groundM2, 0)),
  };
}
let logs = [], bodies = [], origError, origWarn, mock;

function useMock(opts) {
  mock = createMockGoogle(opts);
  globalThis.ROOF_FETCH = mock.fetch;
  return mock;
}

beforeEach(() => {
  process.env.GOOGLE_MAPS_API_KEY = KEY;
  delete process.env.ACCESS_CODE;
  delete process.env.PARTNER_KEY;
  useMock();
  logs = [];
  origError = console.error; origWarn = console.warn;
  console.error = (...a) => logs.push(a.map(x => (x && x.stack) || String(x)).join(' '));
  console.warn = console.error;
});

afterEach(() => {
  console.error = origError; console.warn = origWarn;
  for (const l of logs) assert.ok(!l.includes(KEY), `the API key leaked into a log line: ${l}`);
  for (const b of bodies) assert.ok(!b.includes(KEY), 'the API key leaked into a response');
  bodies = [];
  delete globalThis.ROOF_FETCH;
});

// Runs a Vercel-style handler with a fake request and response.
function call(handler, url, headers = {}) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200, headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      end(body) {
        const buf = Buffer.isBuffer(body) ? body : Buffer.from(body || '');
        const text = buf.toString('utf8');
        bodies.push(text);
        resolve({ status: this.statusCode, headers: this.headers, buf, text, json: () => JSON.parse(text) });
      },
    };
    Promise.resolve(handler({ method: 'GET', url, headers }, res)).catch(reject);
  });
}
const get = (url, headers) => call(takeoff, url, headers);
const q = o => '/api/takeoff?' + new URLSearchParams(o);

function near(got, want, frac, label) {
  assert.ok(Math.abs(got - want) <= frac * Math.abs(want), `${label}: got ${got.toFixed(3)}, want ${want.toFixed(3)} (within ${frac * 100}%)`);
}

const decimals = v => { const s = String(v), i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };

test('takeoff by address: gable, every number where the contract says', async () => {
  const r = await get(q({ address: '1 Gable Ln' }));
  assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.match(r.headers['content-type'], /application\/json/);
  const j = r.json();
  // The numbers stay small; the photo (v1.3) is the bulk, and stays well under Vercel's 4.5 MB.
  const imageBytes = j.photo.image ? j.photo.image.data.length : 0;
  assert.ok(r.buf.length - imageBytes < 50000, `response without the photo is ${r.buf.length - imageBytes} bytes`);
  assert.ok(imageBytes > 0 && imageBytes < 400000, `photo is ${imageBytes} bytes`);
  assert.equal(j.version, 1);
  assert.deepEqual(Object.keys(j), [...V12_KEYS, ...V13_KEYS]);
  assert.equal(j.place.address, GABLE.address);
  assert.equal(j.place.precision, 'ROOFTOP');
  assert.equal(j.building.quality, 'HIGH');
  assert.equal(j.segments.length, 2);
  for (const s of j.segments) {
    assert.deepEqual(Object.keys(s), SEGMENT_KEYS);
    assert.equal(s.rise, 6);
    assert.equal(s.lowSlope, false);
    assert.equal(s.lower, false);
    assert.ok(s.center && s.box && Number.isFinite(s.heightM));
  }
  assert.equal(typeof j.photo.rgb, 'string');
  assert.equal(j.photo.pixel, 0.1);
  assert.equal(j.photo.quality, 'HIGH');
  near(j.outline.areaM2 / F2, 1200, 0.02, 'outline');
  near(j.outline.perimeterM / FT, 140, 0.02, 'perimeter');
  assert.equal(j.faces.length, 2);
  assert.deepEqual(Object.keys(j.edgeTotalsM), EDGE_TYPES);
  near(j.edgeTotalsM.ridge / FT, 40, 0.05, 'ridge');
  near(j.edgeTotalsM.eave / FT, 80, 0.05, 'eaves');
  near(j.edgeTotalsM.rake / FT, 67.08, 0.05, 'rakes');
  for (const e of j.edges) {
    assert.ok(EDGE_TYPES.includes(e.type));
    assert.equal(e.path.length, 2);
    for (const p of e.path) assert.ok(decimals(p.lat) <= 7 && decimals(p.lng) <= 7);
    assert.ok(decimals(e.lengthM) <= 3);
  }
  assert.equal(j.attic.overhangM, 0.3048);
  assert.deepEqual(Object.keys(j.attic), ATTIC_KEYS);
  assert.equal(j.attic.perimeterSource, 'outline');
  assert.deepEqual(j.attic.excluded, []);
  assert.equal(j.attic.sharedWallM, 0);
  assert.ok(j.attic.unmatchedM2 < 1);
  near(j.attic.floorM2 / F2, 1064, 0.02, 'attic floor');
  near(j.attic.deckM2 / F2, 1064 * Math.sqrt(1.25), 0.02, 'roof deck over the attic floor');
  for (const s of j.segments) near(j.attic.perimeterByFaceM[s.n] / FT, 70, 0.02, `face ${s.n} outline length`);
  assert.deepEqual(j.warnings, []);
});

test('takeoff by map pin: cross gable with a 6 in overhang; clients can redo the attic math', async () => {
  const pin = CROSS.frame.toLatLng(3, -1);
  const j = (await get(q({ lat: pin.lat.toFixed(7), lng: pin.lng.toFixed(7), overhangIn: '6' }))).json();
  assert.deepEqual(pick(j.place, PLACE_V12), { address: null, lat: Number(pin.lat.toFixed(7)), lng: Number(pin.lng.toFixed(7)), precision: 'PIN' });
  assert.deepEqual([j.place.partialMatch, j.place.types], [false, []], 'a pin is no geocode');
  const porch = j.segments.find(s => s.lowSlope);
  assert.equal(porch.rise, 1);
  assert.deepEqual(j.attic.excluded, [porch.n]);
  assert.equal(j.attic.excludedM2, porch.groundM2);
  assert.equal(j.attic.overhangM, 0.1524);
  assert.equal(porch.lower, true, 'the porch is a lower roof');
  // The CONTRACT formula from the numbers on the wire gives the same floor, wall run and roof deck.
  const c = contractAttic(j);
  assert.ok(Math.abs(c.floor - j.attic.floorM2) < 0.01);
  assert.ok(Math.abs(c.wallRun - j.attic.wallRunM) <= 0.002, 'wall run');
  assert.ok(Math.abs(c.deck - j.attic.deckM2) < 0.02, 'roof deck');
  near(j.attic.wallRunM / FT, 212 - 32 - 8 * 0.5, 0.02, 'wall run without the porch\'s 32 ft of outline');
  near(j.edgeTotalsM.valley / FT, CROSS.truth.ft.valley, 0.05, 'valleys');
  near(j.edgeTotalsM.headwall / FT, 16, 0.05, 'porch wall');
  assert.ok(j.edgeTotalsM.step < 0.3);
  assert.ok(j.edges.some(e => e.type === 'headwall' && e.faces.includes(porch.n)));
});

test('an address that is only "lat,lng" (an old pin link forwarded by the notice) is looked up as a map pin', async () => {
  const pin = CROSS.frame.toLatLng(3, -1), lat = pin.lat.toFixed(6), lng = pin.lng.toFixed(6);
  const asPin = (await get(q({ lat, lng }))).json();
  for (const text of [`${lat},${lng}`, ` ${lat} , ${lng} `]) {
    const before = mock.calls.length;
    const j = (await get(q({ address: text }))).json();
    assert.deepEqual(pick(j.place, PLACE_V12), { address: null, lat: Number(lat), lng: Number(lng), precision: 'PIN' }, text);
    assert.ok(!mock.calls.slice(before).some(c => c.route === 'geocode'), 'no geocode for a pin');
    assert.equal(j.attic.floorM2, asPin.attic.floorM2);
  }
  // Out of range, whole numbers or anything else stays an address.
  for (const text of ['91.5,-75.75', '39,-75', '39.68, -75.75 Newark', '12.5 Main St, Newark']) {
    const before = mock.calls.length;
    const j = (await get(q({ address: text }))).json();
    assert.notEqual(j.place.precision, 'PIN', text);
    assert.ok(mock.calls.slice(before).some(c => c.route === 'geocode'), `geocoded: ${text}`);
  }
});

test('every mock house: v1.1 fields, the CONTRACT formulas, and accuracy against the drawings', async () => {
  for (const h of HOUSES) {
    const j = (await get(q({ address: h.address.split(',')[0] }))).json();
    assert.equal(j.version, 1, h.id);
    assert.deepEqual(Object.keys(j.attic), ATTIC_KEYS, h.id);
    assert.deepEqual(Object.keys(j.edgeTotalsM), EDGE_TYPES, h.id);
    for (const s of j.segments) assert.deepEqual(Object.keys(s), SEGMENT_KEYS, h.id);
    const c = contractAttic(j);
    assert.ok(Math.abs(c.floor - j.attic.floorM2) < 0.01, `${h.id} floor`);
    assert.ok(Math.abs(c.wallRun - j.attic.wallRunM) <= 0.002, `${h.id} wall run`);
    assert.ok(c.deck == null ? j.attic.deckM2 == null : Math.abs(c.deck - j.attic.deckM2) < 0.02, `${h.id} deck`);
    assert.ok(Math.abs(c.excludedM2 - j.attic.excludedM2) < 0.01, `${h.id} excluded area`);
    assert.ok(Math.abs(c.unmatched - j.attic.unmatchedM2) < 0.01, `${h.id} unmatched`);
    // The outline (for drawing) is what was traced, cut 0.5 m past Google's box; the attic floor's area is always
    // Google's building.
    const outlineTruth = h.truth.cutOutlineFt2 || h.truth.outlineFt2;
    if (outlineTruth) near(j.outline.areaM2 / F2, outlineTruth, 0.02, `${h.id} outline`);
    assert.equal(j.attic.footprintM2, j.building.whole.groundM2, `${h.id} footprint`);
    if (h.truth.attic12Ft2) near(j.attic.floorM2 / F2, h.truth.attic12Ft2, 0.02, `${h.id} attic floor`);
    for (const [k, ft] of Object.entries(h.truth.ft || {})) {
      if (h.id === 'twin' && (k === 'ridge' || k === 'eave')) continue; // these run 0.5 m into the neighbour (see houses.js)
      if (ft > 0) near(j.edgeTotalsM[k] / FT, ft, 0.05, `${h.id} ${k}`);
    }
  }
});

const SCALED = "The traced roof edge doesn't match Google's building size, so the edge length is scaled. Check the attic floor on site.";
const JOINS = "This roof joins a neighbour's. Only this building is measured; check the shared wall on site.";

test('twin: the neighbour\'s roof is cut off at the box, with a warning; a box that takes in both halves is scaled', async () => {
  let j = (await get(q({ address: '5 Twin Ave' }))).json();
  near(j.attic.sharedWallM / FT, 36, 0.03, 'shared wall');
  assert.equal(j.attic.perimeterSource, 'outline');
  near(j.outline.areaM2 / F2, TWIN.truth.cutOutlineFt2, 0.02, 'outline: this half and the 0.5 m allowance');
  // The attic floor: Google's area for this half, the outline's lengths as traced (within 10% of it).
  near(j.attic.footprintM2 / F2, 792, 1e-3, 'footprint: this half');
  assert.equal(j.attic.perimeterM, j.outline.perimeterM);
  near(j.attic.floorM2 / F2, TWIN.truth.attic12Ft2, 0.01, 'attic floor against the true half');
  assert.deepEqual(j.warnings, [JOINS]);
  assert.ok(!j.edges.some(e => e.type === 'rake' && e.planM > 8 && Math.abs(e.path[0].lng - e.path[1].lng) < 2e-6 && e.path[0].lng > j.building.center.lng), 'no rake along the party wall');
  // Google's box takes in both halves: the outline is 2x Google's building. The attic floor keeps Google's size and
  // scales the traced edge length by sqrt(1/2); the outline is still drawn as traced.
  useMock({
    tweakInsights: ins => {
      const b = ins.boundingBox, w = b.ne.longitude - b.sw.longitude;
      return { ...ins, boundingBox: { sw: b.sw, ne: { ...b.ne, longitude: b.ne.longitude + w } } };
    },
  });
  j = (await get(q({ address: '5 Twin Ave' }))).json();
  near(j.outline.areaM2 / F2, 2 * 792, 0.03, 'the outline (still drawn) is both halves');
  assert.equal(j.attic.perimeterSource, 'outline');
  assert.equal(j.attic.footprintM2, j.building.whole.groundM2);
  const k = Math.sqrt(j.building.whole.groundM2 / j.outline.areaM2);
  near(j.attic.perimeterM, j.outline.perimeterM * k, 1e-3, 'edge length scaled');
  assert.equal(j.attic.sharedWallM, 0);
  near(j.attic.floorM2 / F2, TWIN.truth.attic12Ft2, 0.05, 'attic floor still near the true half');
  assert.deepEqual(j.warnings, [SCALED]);
  const c = contractAttic(j);
  assert.ok(Math.abs(c.floor - j.attic.floorM2) < 0.01, 'clients redo it from the wire');
});

test('attached row with a loose box: the attic floor is the building\'s own, not 1.28 x it', async () => {
  const ROW = HOUSES.find(h => h.id === 'row'), tr = ROW.truth;
  const j = (await get(q({ address: '8 Main Row' }))).json();
  near(j.building.whole.groundM2 / F2, 2400, 1e-3, "Google's building");
  near(j.outline.areaM2 / F2, tr.cutOutlineFt2, 0.02, 'the outline as traced (drawn): 1.28 x the building');
  near(j.outline.perimeterM / FT, tr.cutPerimeterFt, 0.02, 'its edge, the cuts included');
  near(j.attic.footprintM2 / F2, 2400, 1e-3, 'footprint: Google\'s building');
  const k = Math.sqrt(j.building.whole.groundM2 / j.outline.areaM2);
  near(j.attic.perimeterM, j.outline.perimeterM * k, 1e-3, 'edge length scaled');
  near(j.attic.sharedWallM / FT, tr.sharedWallFt * k, 0.03, 'both party walls, scaled');
  assert.equal(j.attic.unmatchedM2, 0, 'all of Google\'s building has roof faces');
  near(j.attic.floorM2 / F2, tr.attic12Ft2, 0.01, 'attic floor');
  near(j.attic.floorM2 / F2, 40 * 58, 0.01, 'attic floor against the true middle unit');
  assert.deepEqual(j.warnings, [JOINS, SCALED, 'Mostly flat or low-slope roof. Check whether there is an attic at all.']);
  const c = contractAttic(j);
  assert.ok(Math.abs(c.floor - j.attic.floorM2) < 0.01 && Math.abs(c.wallRun - j.attic.wallRunM) <= 0.002, 'clients redo it from the wire');
});

test('defaults: flat building keeps every face, Cape keeps its dormer and garage, porch out; lower faces marked', async () => {
  let j = (await get(q({ address: '6 Flat Roof Plaza' }))).json();
  assert.deepEqual(j.attic.excluded, []);
  assert.ok(j.segments.every(s => s.lowSlope && !s.lower));
  assert.deepEqual(j.warnings, ['Mostly flat or low-slope roof. Check whether there is an attic at all.']);
  near(j.attic.floorM2 / F2, FLAT.truth.attic12Ft2, 0.01, 'flat attic floor');
  j = (await get(q({ address: '7 Cape Dormer Way' }))).json();
  const by = r => j.segments.filter(s => Math.abs(s.rise - r) < 0.05);
  const [porch] = by(1), [dormer] = by(1.5), garage = by(3);
  assert.deepEqual(j.attic.excluded, [porch.n]);
  assert.equal(dormer.lowSlope, true);
  assert.equal(dormer.lower, false);
  assert.deepEqual(garage.map(s => s.lower), [true, true]);
  assert.equal(porch.lower, true);
  assert.deepEqual(j.segments.filter(s => s.lower).map(s => s.n).sort(), [porch.n, ...garage.map(s => s.n)].sort());
  assert.deepEqual(j.warnings, []);
  near(j.attic.floorM2 / F2, CAPE.truth.attic12Ft2, 0.01, 'Cape attic floor');
  near(j.attic.wallRunM / FT, CAPE.truth.wallRun12Ft, 0.02, 'Cape wall run');
  // Without surface heights the rule falls back to Google's own plane heights, with the same answer.
  useMock({ fail: { dsm: 404 } });
  j = (await get(q({ address: '7 Cape Dormer Way' }))).json();
  assert.deepEqual(j.attic.excluded, [porch.n]);
  assert.deepEqual(j.segments.filter(s => s.lower).map(s => s.n).sort(), [porch.n, ...garage.map(s => s.n)].sort());
  assert.deepEqual(j.attic.perimeterByFaceM, {});
  near(j.attic.wallRunM / FT, CAPE.truth.perimeterFt - 8, 0.02, 'no breakdown: wall run is the whole outline');
});

test('a Solar face that matches nothing in the surface heights gives a warning about short edges', async () => {
  useMock({
    tweakInsights: ins => {
      const s = ins.solarPotential.roofSegmentStats[0];
      const ghost = { ...s, pitchDegrees: 40, azimuthDegrees: 90, planeHeightAtCenterMeters: 20, stats: { ...s.stats, areaMeters2: 30, groundAreaMeters2: 23 } };
      return { ...ins, solarPotential: { ...ins.solarPotential, roofSegmentStats: [...ins.solarPotential.roofSegmentStats, ghost] } };
    },
  });
  const j = (await get(q({ address: '1 Gable Ln' }))).json();
  assert.equal(j.faces.length, 2);
  assert.deepEqual(j.warnings, ['Some roof faces could not be traced (trees or dormers). Edge lengths may be short.']);
});

test('the mask, surface heights and color photo download in parallel; image=0 leaves the photo out', async () => {
  let m = useMock({ tiffDelayMs: 60 });
  const r = await get(q({ address: '2 Hip Rd' }));
  assert.equal(r.status, 200);
  assert.equal(m.stats.maxTiffInFlight, 3);
  assert.equal(m.calls.filter(c => c.route === 'geoTiff').length, 3, 'v1.3: the server reads the color photo for photo.image');
  const j = r.json();
  near(j.edgeTotalsM.hip / FT, 90, 0.05, 'hips');
  near(j.edgeTotalsM.ridge / FT, 20, 0.05, 'ridge');
  assert.ok(j.photo.image);
  // A client that doesn't want the picture: no color photo download, the same numbers.
  m = useMock({ tiffDelayMs: 60 });
  const k = (await get(q({ address: '2 Hip Rd', image: '0' }))).json();
  assert.equal(m.calls.filter(c => c.route === 'geoTiff').length, 2, 'the color photo is not downloaded');
  assert.equal(m.stats.maxTiffInFlight, 2);
  assert.equal(k.photo.image, null);
  assert.deepEqual({ ...k, photo: { ...k.photo, image: undefined } }, { ...j, photo: { ...j.photo, image: undefined } });
});

test('bad input is a 400 with a plain message', async () => {
  const cases = [
    [{}, /Enter an address/],
    [{ address: '   ' }, /Enter an address/],
    [{ address: 'x'.repeat(201) }, /too long/],
    [{ lat: 'abc', lng: '-75.75' }, /map pin/],
    [{ lat: '91', lng: '0' }, /map pin/],
    [{ lat: '39.68' }, /map pin/],
    [{ address: '1 Gable Ln', overhangIn: '-1' }, /Overhang/],
    [{ address: '1 Gable Ln', overhangIn: '37' }, /Overhang/],
    [{ address: '1 Gable Ln', overhangIn: 'abc' }, /Overhang/],
    [{ address: '1 Gable Ln', overhangIn: 'Infinity' }, /Overhang/],
  ];
  for (const [params, msg] of cases) {
    const r = await get(q(params));
    assert.equal(r.status, 400, JSON.stringify(params));
    assert.match(r.json().error, msg);
  }
  assert.equal(mock.calls.length, 0, 'nothing reaches Google');
  // Edges of the allowed ranges work.
  assert.equal((await get(q({ address: '  1 Gable Ln  ', overhangIn: '0' }))).json().attic.overhangM, 0);
  assert.equal((await get(q({ address: '1 Gable Ln', overhangIn: '36' }))).json().attic.overhangM, 0.9144);
  assert.equal((await get(q({ address: '1 Gable Ln', overhangIn: '' }))).json().attic.overhangM, 0.3048);
  assert.equal((await get(q({ address: '3 Cross ' + 'x'.repeat(192) }))).status, 200);
});

test('Google errors keep their status and plain message, and never leak the key', async () => {
  delete process.env.GOOGLE_MAPS_API_KEY;
  let r = await get(q({ address: '1 Gable Ln' }));
  assert.equal(r.status, 500);
  assert.match(r.json().error, /GOOGLE_MAPS_API_KEY/);
  process.env.GOOGLE_MAPS_API_KEY = KEY;

  r = await get(q({ address: '404 Nowhere St' }));
  assert.equal(r.status, 404);
  assert.match(r.json().error, /couldn't find that address/);

  r = await get(q({ address: '12 No Roof Rd' }));
  assert.equal(r.status, 404);
  assert.match(r.json().error, /no roof data/);

  useMock({ fail: { geocode: 403 } });
  r = await get(q({ address: '1 Gable Ln' }));
  assert.equal(r.status, 502);
  assert.match(r.json().error, /Geocoding API/);

  useMock({ fail: { insights: 429 } });
  r = await get(q({ address: '1 Gable Ln' }));
  assert.equal(r.status, 429);

  // A network failure whose error message holds the full request URL, key included.
  useMock({ throwOn: { geocode: true } });
  r = await get(q({ address: '1 Gable Ln' }));
  assert.equal(r.status, 502);
  assert.match(r.json().error, /Couldn't reach Google/);
  assert.ok(logs.some(l => l.includes('key=***')), 'the failure is logged, with the key masked');
});

test('degraded: low-detail imagery with no surface heights still gives the outline and attic floor', async () => {
  const r = await get(q({ address: '4 Low Detail Dr' }));
  assert.equal(r.status, 200);
  const j = r.json();
  assert.equal(j.building.quality, 'LOW');
  assert.equal(j.photo.pixel, 0.5);
  assert.ok(j.outline);
  near(j.outline.areaM2 / F2, 1128, 0.03, 'outline');
  assert.deepEqual([j.faces, j.edges], [[], []]);
  assert.deepEqual(j.edgeTotalsM, Object.fromEntries(EDGE_TYPES.map(k => [k, 0])));
  assert.equal(j.attic.perimeterSource, 'outline');
  assert.equal(j.warnings.length, 3);
  assert.match(j.warnings[0], /Lower-detail imagery/);
  assert.match(j.warnings[1], /cover 83% of the building/);
  assert.match(j.warnings[2], /surface heights didn't load/);
  near(j.attic.unmatchedM2 / F2, 192, 0.05, 'the carport has no roof data');
  assert.deepEqual(j.attic.perimeterByFaceM, {});
});

test('degraded: no measuring photo (data layers 404 or 500)', async () => {
  for (const status of [404, 500]) {
    useMock({ fail: { dataLayers: status } });
    const r = await get(q({ address: '1 Gable Ln' }));
    assert.equal(r.status, 200);
    const j = r.json();
    assert.equal(j.photo, null);
    assert.equal(j.outline, null);
    assert.deepEqual([j.faces, j.edges], [[], []]);
    assert.equal(j.segments.length, 2);
    assert.equal(j.attic.perimeterSource, 'box');
    assert.equal(j.attic.footprintM2, j.building.whole.groundM2);
    near(j.attic.perimeterM / FT, 140, 0.01, 'perimeter from the box');
    near(j.attic.floorM2 / F2, 1064, 0.01, 'attic floor from the box');
    assert.equal(j.warnings.length, 1);
    assert.match(j.warnings[0], status === 404 ? /no measuring photo/ : /didn't load/);
  }
});

test('degraded: mask or surface heights fail, or come in an unexpected projection', async () => {
  useMock({ fail: { mask: 500 } });
  let j = (await get(q({ address: '1 Gable Ln' }))).json();
  assert.equal(j.outline, null);
  assert.deepEqual(j.faces, []);
  assert.equal(j.attic.perimeterSource, 'box');
  assert.match(j.warnings.join(' '), /rooftop outline didn't load/);

  useMock({ fail: { dsm: 404 } });
  j = (await get(q({ address: '1 Gable Ln' }))).json();
  assert.ok(j.outline);
  assert.deepEqual([j.faces, j.edges], [[], []]);
  assert.match(j.warnings.join(' '), /surface heights didn't load/);

  useMock({ throwOn: { dsm: true } });
  j = (await get(q({ address: '1 Gable Ln' }))).json();
  assert.ok(j.outline);
  assert.deepEqual(j.faces, []);

  useMock({ epsg: 4326 });
  j = (await get(q({ address: '1 Gable Ln' }))).json();
  assert.equal(j.outline, null);
  assert.deepEqual(j.faces, []);
  assert.match(j.warnings.join(' '), /map layout/);
  assert.ok(j.photo, 'the photo id still goes to the page');
});

// Koala's two endpoints. A satellite picture of the gable's spot is enough for the auth checks.
const SAT = (() => { const c = GABLE.frame.toLatLng(0, 0); return `/api/satellite?lat=${c.lat.toFixed(7)}&lng=${c.lng.toFixed(7)}&zoom=20`; })();
for (const [name, handler, url] of [['takeoff', takeoff, q({ address: '1 Gable Ln' })], ['satellite', satellite, SAT]]) {
  test(`auth on /api/${name}: with PARTNER_KEY set, only Koala's key gets through`, async () => {
    process.env.PARTNER_KEY = 'partner-secret-123';
    process.env.ACCESS_CODE = 'crew-code';
    assert.equal((await call(handler, url, { 'x-partner-key': 'partner-secret-123' })).status, 200);
    // No key, the old crew access code, or a wrong key: refused, and nothing reaches Google.
    const before = mock.calls.length;
    let r = await call(handler, url);
    assert.equal(r.status, 401);
    assert.equal(r.json().error, 'Only the Koala app can use this.');
    r = await call(handler, url, { 'x-access-code': 'crew-code' });
    assert.equal(r.status, 401, 'the old crew code no longer works');
    assert.equal(r.json().error, 'Only the Koala app can use this.');
    for (const wrong of ['wrong-typo', 'partner-secret-12', 'partner-secret-1234', 'x']) {
      r = await call(handler, url, { 'x-partner-key': wrong, 'x-access-code': 'crew-code' });
      assert.equal(r.status, 401, wrong);
      assert.equal(r.json().error, "The partner key doesn't match.");
    }
    // Without ACCESS_CODE it is just as closed.
    delete process.env.ACCESS_CODE;
    assert.equal((await call(handler, url)).status, 401, 'no key while ACCESS_CODE is unset');
    assert.equal(mock.calls.length, before, 'a refused call never reaches Google');
    // A key saved with a trailing newline (echo key | vercel env add) and a padded header both match.
    process.env.PARTNER_KEY = 'partner-secret-123\n';
    assert.equal((await call(handler, url, { 'x-partner-key': 'partner-secret-123' })).status, 200);
    assert.equal((await call(handler, url, { 'x-partner-key': '  partner-secret-123 ' })).status, 200);
  });

  test(`auth on /api/${name}: without PARTNER_KEY (local work), ACCESS_CODE or open; any partner key is refused`, async () => {
    // Neither set: open, for the mock and local work.
    assert.equal((await call(handler, url)).status, 200);
    // ACCESS_CODE set: the code is needed.
    process.env.ACCESS_CODE = 'crew-code';
    let r = await call(handler, url);
    assert.equal(r.status, 401);
    assert.match(r.json().error, /access code/);
    assert.equal((await call(handler, url, { 'x-access-code': 'wrong-cod' })).status, 401);
    assert.equal((await call(handler, url, { 'x-access-code': 'crew-code-longer' })).status, 401, 'different length');
    assert.equal((await call(handler, url, { 'x-access-code': 'crew-code' })).status, 200);
    process.env.ACCESS_CODE = ' crew-code\n';
    assert.equal((await call(handler, url, { 'x-access-code': 'crew-code' })).status, 200, 'trimmed');
    // A partner key sent to a server without PARTNER_KEY is a mismatch, even with the right code, so a
    // Koala key with nothing to match shows up at once.
    for (const headers of [{ 'x-partner-key': 'partner-secret-123' }, { 'x-partner-key': 'partner-secret-123', 'x-access-code': 'crew-code' }]) {
      r = await call(handler, url, headers);
      assert.equal(r.status, 401);
      assert.equal(r.json().error, "The partner key doesn't match.");
    }
    delete process.env.ACCESS_CODE;
    assert.equal((await call(handler, url, { 'x-partner-key': 'partner-secret-123' })).status, 401);
    // Blank settings count as unset.
    process.env.ACCESS_CODE = '   ';
    process.env.PARTNER_KEY = ' \n';
    assert.equal((await call(handler, url)).status, 200);
  });
}

test('the photo file and the satellite picture come through the mock', async () => {
  const j = (await get(q({ address: '2 Hip Rd' }))).json();
  assert.equal(j.segments.length, 4);
  assert.equal(j.place.address, HIP.address);
  const c = j.building.center;
  const ids = j.photo;
  const tif = await call(geotiff, `/api/geotiff?id=${ids.rgb}`);
  assert.equal(tif.status, 200);
  assert.equal(tif.headers['content-type'], 'image/tiff');
  const img = await (await fromArrayBuffer(tif.buf.buffer.slice(tif.buf.byteOffset, tif.buf.byteOffset + tif.buf.byteLength))).getImage();
  assert.equal(img.getSamplesPerPixel(), 3);
  assert.equal(img.getGeoKeys().ProjectedCSTypeGeoKey, 32618);
  const [minX, minY, maxX, maxY] = img.getBoundingBox();
  near(maxX - minX, img.getWidth() * ids.pixel, 1e-9, 'photo width');
  near(maxY - minY, img.getHeight() * ids.pixel, 1e-9, 'photo height');
  const before = mock.calls.length;
  const sat = await call(satellite, `/api/satellite?lat=${c.lat}&lng=${c.lng}&zoom=20`);
  assert.equal(sat.status, 200);
  // v1.3: Google's JPEG, 3-5 times smaller than its PNG on a phone's connection.
  assert.match(mock.calls[before].url, /[?&]format=jpg(&|$)/);
  assert.equal(sat.headers['content-type'], 'image/jpeg');
  assert.deepEqual([...sat.buf.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  const pic = jpeg.decode(sat.buf);
  assert.deepEqual([pic.width, pic.height], [1280, 1280]);
});

/* ---------------- contract v1.3 (CONTRACT.md "v1.3") ---------------- */

const GOLDEN = JSON.parse(readFileSync(new URL('./fixtures/v1.2-answers.json', import.meta.url), 'utf8'));
const GARAGE = HOUSES.find(h => h.id === 'garage'), RANCH = HOUSES.find(h => h.id === 'ranch');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// A v1.3 answer with exactly the v1.3 additions taken out. It must equal the v1.2 answer: every v1.2 field keeps its
// value, and nothing else was added or dropped.
function stripV13(body) {
  if (!body || typeof body !== 'object') return body;
  const out = { ...body };
  if ('error' in body) { delete out.code; delete out.place; return out; }
  for (const k of V13_KEYS) delete out[k];
  if (out.place) { out.place = { ...out.place }; for (const k of ['partialMatch', 'types', 'roofDistanceM']) delete out.place[k]; }
  if (out.photo) { out.photo = { ...out.photo }; delete out.photo.image; }
  if (Array.isArray(out.edges)) out.edges = out.edges.map(e => { const c = { ...e }; delete c.onOutline; delete c.outlineM; return c; });
  return out;
}

// Koala's reading of the v1.2 wording (lib/roof/warnings.ts), for checking the codes against the text.
const CODE_OF = [
  ['LOW_IMAGERY', /^lower-detail imagery\b/i], ['NO_FACES', /no roof faces on it/i], ['PARTIAL_FACES', /roof faces cover \d+% of the building/i],
  ['NO_LAYERS', /no measuring photo|measuring photo didn't load/i], ['NO_OUTLINE', /rooftop outline didn't load|couldn't find this roof's outline/i],
  ['NO_HEIGHTS', /surface heights didn't load/i], ['ODD_LAYOUT', /map layout/i], ['NO_FACE_SHAPES', /couldn't match google's roof faces/i],
  ['UNTRACED_FACES', /could not be traced/i], ['SHARED_WALL', /joins a neighbou?r's/i], ['OUTLINE_SCALED', /edge length is scaled/i],
  ['MOSTLY_FLAT', /mostly flat or low-slope/i],
];
const codeOf = text => (CODE_OF.find(([, re]) => re.test(text)) || ['OTHER'])[0];

test('v1.3 keeps every v1.2 answer: the mock houses, pins, overhangs, failures and errors read exactly as before', async () => {
  assert.ok(GOLDEN.cases.length >= 20);
  for (const c of GOLDEN.cases) {
    useMock(c.mock);
    const r = await get(c.url);
    assert.equal(r.status, c.status, c.name);
    const j = r.json();
    assert.deepEqual(stripV13(j), c.body, `${c.name}: a v1.2 client sees the same answer`);
    if (c.status === 200) {
      assert.deepEqual(Object.keys(j), [...V12_KEYS, ...V13_KEYS], `${c.name}: v1.2 keys first, in order`);
      assert.deepEqual(Object.keys(j.place).slice(0, 4), PLACE_V12);
      assert.equal(j.version, 1, 'version stays 1');
      assert.equal(j.contract, '1.3');
    }
  }
});

test('warning codes: one per warning, in the same order, matching the v1.2 wording', async () => {
  const seen = new Set();
  for (const c of GOLDEN.cases.filter(x => x.status === 200)) {
    useMock(c.mock);
    const j = (await get(c.url)).json();
    assert.equal(j.warningCodes.length, j.warnings.length, c.name);
    j.warnings.forEach((w, i) => { assert.equal(j.warningCodes[i], codeOf(w), `${c.name}: ${w}`); seen.add(j.warningCodes[i]); });
  }
  for (const code of ['LOW_IMAGERY', 'PARTIAL_FACES', 'NO_LAYERS', 'NO_OUTLINE', 'NO_HEIGHTS', 'ODD_LAYOUT', 'SHARED_WALL', 'OUTLINE_SCALED', 'MOSTLY_FLAT']) {
    assert.ok(seen.has(code), `the mock answers show ${code}`);
  }
  // The rest, from their own cases.
  useMock({ tweakInsights: ins => ({ ...ins, solarPotential: { ...ins.solarPotential, roofSegmentStats: [] } }) });
  let j = (await get(q({ address: '1 Gable Ln' }))).json();
  assert.ok(j.warningCodes.includes('NO_FACES'));
  useMock({
    tweakInsights: ins => {
      const s = ins.solarPotential.roofSegmentStats[0];
      const ghost = { ...s, pitchDegrees: 40, azimuthDegrees: 90, planeHeightAtCenterMeters: 20, stats: { ...s.stats, areaMeters2: 30, groundAreaMeters2: 23 } };
      return { ...ins, solarPotential: { ...ins.solarPotential, roofSegmentStats: [...ins.solarPotential.roofSegmentStats, ghost] } };
    },
  });
  j = (await get(q({ address: '1 Gable Ln' }))).json();
  assert.deepEqual(j.warningCodes, ['UNTRACED_FACES']);
});

test('geocode: the US only, with partial_match and the result types; how far the point is from the roof', async () => {
  let j = (await get(q({ address: '1 Gable Ln' }))).json();
  const geo = mock.calls.find(c => c.route === 'geocode');
  assert.equal(new URL(geo.url).searchParams.get('components'), 'country:US');
  assert.deepEqual([j.place.partialMatch, j.place.types], [false, ['street_address']]);
  assert.equal(j.place.roofDistanceM, 0, 'the address point is on the roof');
  // An address Google only partly matched (here: not one of the mock's houses, so it lands on the cross gable).
  j = (await get(q({ address: '12.5 Main St, Newark' }))).json();
  assert.equal(j.place.address, CROSS.address);
  assert.equal(j.place.partialMatch, true);
  // Abroad: not found, rather than measured somewhere else.
  const r = await get(q({ address: '1 Gable Ln, Toronto, ON' }));
  assert.equal(r.status, 404);
  assert.deepEqual([r.json().code, r.json().error], ['ADDRESS_NOT_FOUND', "Google couldn't find that address. Check the spelling, or add the town and state."]);
  // A pin 5 m south of the gable's front eave: 5 m from the roof.
  const pin = GABLE.frame.toLatLng(0, -15 * FT - 5);
  j = (await get(q({ lat: pin.lat.toFixed(7), lng: pin.lng.toFixed(7) }))).json();
  assert.equal(j.place.precision, 'PIN');
  near(j.place.roofDistanceM, 5, 0.04, 'pin to the roof edge');
  // No outline: no distance.
  useMock({ fail: { mask: 500 } });
  j = (await get(q({ address: '1 Gable Ln' }))).json();
  assert.equal(j.place.roofDistanceM, null);
});

test('no roof data: the 404 carries the geocoded point and address, so Koala can show the spot and offer tracing', async () => {
  let r = await get(q({ address: '12 No Roof Rd' }));
  assert.equal(r.status, 404);
  let j = r.json();
  assert.equal(j.code, 'NO_ROOF_DATA');
  assert.match(j.error, /no roof data/);
  assert.equal(j.place.address, '12 No Roof Rd, Newark, DE 19711, USA');
  assert.deepEqual([j.place.lat, j.place.lng], [EMPTY_FIELD.lat, EMPTY_FIELD.lng]);
  assert.deepEqual([j.place.precision, j.place.partialMatch, j.place.types], ['GEOMETRIC_CENTER', false, ['route']]);
  // A pin there: the pin.
  r = await get(q({ lat: String(EMPTY_FIELD.lat), lng: String(EMPTY_FIELD.lng) }));
  j = r.json();
  assert.equal(r.status, 404);
  assert.equal(j.code, 'NO_ROOF_DATA');
  assert.deepEqual(pick(j.place, PLACE_V12), { address: null, lat: EMPTY_FIELD.lat, lng: EMPTY_FIELD.lng, precision: 'PIN' });
  // Every error has a code next to its message.
  const cases = [
    [{ address: '404 Nowhere St' }, {}, 404, 'ADDRESS_NOT_FOUND'],
    [{ address: '1 Gable Ln' }, { fail: { insights: 429 } }, 429, 'BUSY'],
    [{ address: '1 Gable Ln' }, { fail: { geocode: 403 } }, 502, 'GOOGLE_REFUSED'],
    [{ address: '1 Gable Ln' }, { fail: { insights: 500 } }, 502, 'GOOGLE_ERROR'],
    [{ address: '1 Gable Ln' }, { throwOn: { geocode: true } }, 502, 'GOOGLE_UNREACHABLE'],
    [{ address: '1 Gable Ln', overhangIn: '37' }, {}, 400, 'BAD_INPUT'],
  ];
  for (const [params, opts, status, code] of cases) {
    useMock(opts);
    r = await get(q(params));
    assert.deepEqual([r.status, r.json().code], [status, code], JSON.stringify([params, opts]));
    assert.equal(r.json().place, undefined, 'only "no roof data" carries the place');
  }
  delete process.env.GOOGLE_MAPS_API_KEY;
  r = await get(q({ address: '1 Gable Ln' }));
  assert.deepEqual([r.status, r.json().code], [500, 'NOT_CONFIGURED']);
  process.env.GOOGLE_MAPS_API_KEY = KEY;
  process.env.PARTNER_KEY = 'partner-secret-123';
  r = await get(q({ address: '1 Gable Ln' }));
  assert.deepEqual([r.status, r.json().code], [401, 'NO_ACCESS']);
});

test('onOutline: each edge says how much of it is the roof\'s outline, so eaves and rakes split exactly', async () => {
  for (const h of HOUSES.filter(x => !x.dsmFails)) {
    const j = (await get(q({ address: h.address.split(',')[0] }))).json();
    for (const e of j.edges) {
      assert.equal(typeof e.onOutline, 'boolean');
      assert.ok(e.outlineM >= 0 && e.outlineM <= e.planM + 0.002, `${h.id} ${e.type} outlineM within its plan length`);
      assert.equal(e.onOutline, e.outlineM * 2 > e.planM);
      if (e.faces.length === 2) assert.equal(e.outlineM, 0, `${h.id}: an edge between two faces is never the outline`);
    }
    // Each face's outer edges on the outline add up to its share of the outline (less pieces under 0.5 m).
    for (const [n, m] of Object.entries(j.attic.perimeterByFaceM)) {
      const sum = j.edges.filter(e => e.faces.length === 1 && e.faces[0] === Number(n)).reduce((t, e) => t + e.outlineM, 0);
      assert.ok(sum <= m + 0.01 && sum >= m - 1.5, `${h.id} face ${n}: ${sum.toFixed(2)} of ${m}`);
    }
  }
  // The gable: eaves 2 x 40 ft and rakes 2 x 30 ft (plan) make the 140 ft outline; the ridge is no part of it.
  const j = (await get(q({ address: '1 Gable Ln' }))).json();
  const on = t => j.edges.filter(e => e.type === t).reduce((s, e) => s + e.outlineM, 0) / FT;
  near(on('eave'), 80, 0.03, 'eave on the outline');
  near(on('rake'), 60, 0.03, 'rake on the outline (plan)');
  assert.equal(on('ridge'), 0);
  // The cross gable: the main front eave over the porch is not the outline (the porch roof is outside it).
  const x = (await get(q({ address: '3 Cross Gable Ct' }))).json();
  const eaveOn = x.edges.filter(e => e.type === 'eave').reduce((s, e) => s + e.outlineM, 0) / FT;
  near(eaveOn, 136 - 16, 0.04, 'cross gable eaves on the outline');
});

test('detached garage: the house alone is measured, the garage comes back as another building, and a pin on it measures it', async () => {
  const tr = GARAGE.truth;
  let j = (await get(q({ address: '9 Garage Ct' }))).json();
  assert.equal(j.segments.length, 2);
  near(j.outline.areaM2 / F2, tr.outlineFt2, 0.02, 'house outline');
  near(j.attic.floorM2 / F2, tr.attic12Ft2, 0.02, 'house attic floor');
  assert.equal(j.otherBuildings.length, 2);
  const [garage, shed] = j.otherBuildings;
  assert.deepEqual(Object.keys(garage), ['center', 'areaM2', 'polys', 'distanceM', 'partial', 'heightM']);
  near(garage.areaM2 / F2, tr.garage.outlineFt2, 0.03, 'garage area');
  near(garage.distanceM / FT, tr.garage.gapFt, 0.05, 'garage gap');
  assert.equal(garage.partial, false);
  assert.ok(garage.heightM > tr.garage.heightsM.eave && garage.heightM < tr.garage.heightsM.ridge, `garage height ${garage.heightM}`);
  assert.equal(shed.partial, true, 'the shed runs off the edge of Google\'s file');
  near(shed.distanceM / FT, tr.shed.gapFt, 0.05, 'shed gap');
  assert.ok(shed.areaM2 < 120 * F2);
  for (const b of j.otherBuildings) assert.ok(b.polys.length >= 1 && b.polys[0].length >= 4);
  // Koala's "add another building": a pin on the garage finds the garage, with the house as the other building.
  const before = mock.calls.length;
  const g = (await get(q({ lat: String(garage.center.lat), lng: String(garage.center.lng) }))).json();
  assert.equal(mock.calls.slice(before).filter(c => c.route === 'insights').length, 1);
  assert.equal(g.segments.length, 2);
  assert.deepEqual(g.segments.map(s => s.rise), [6, 6]);
  near(g.outline.areaM2 / F2, tr.garage.outlineFt2, 0.02, 'garage outline');
  for (const [k, ft] of Object.entries(tr.garage.ft)) near(g.edgeTotalsM[k] / FT, ft, 0.05, `garage ${k}`);
  const house = g.otherBuildings.find(b => b.distanceM / FT < tr.garage.gapFt + 1);
  assert.ok(house && house.partial, 'the house, cut by the garage\'s smaller file');
  // The gable's shed (10 x 8 ft, 18 ft west) is past the 12 m Google's files cover for a house that size: none. With
  // aroundM=25 (still one data layers call) the files reach it, and the house's numbers are the same.
  j = (await get(q({ address: '1 Gable Ln' }))).json();
  assert.deepEqual(j.otherBuildings, []);
  const wide = (await get(q({ address: '1 Gable Ln', aroundM: '25' }))).json();
  assert.equal(new URL(mock.calls.filter(c => c.route === 'dataLayers').at(-1).url).searchParams.get('radiusMeters'), '25');
  assert.equal(wide.otherBuildings.length, 1);
  near(wide.otherBuildings[0].areaM2 / F2, 80, 0.05, 'gable shed');
  near(wide.otherBuildings[0].distanceM / FT, 18, 0.05, 'gable shed gap');
  assert.deepEqual([wide.attic, wide.edgeTotalsM, wide.outline], [j.attic, j.edgeTotalsM, j.outline]);
  for (const bad of ['11', '61', 'x']) assert.equal((await get(q({ address: '1 Gable Ln', aroundM: bad }))).status, 400);
  // Houses with nothing else on the lot: none.
  for (const addr of ['2 Hip Rd', '5 Twin Ave', '8 Main Row', '7 Cape Dormer Way']) {
    assert.deepEqual((await get(q({ address: addr }))).json().otherBuildings, [], `${addr}: a joined neighbour is not another building`);
  }
  useMock({ fail: { mask: 500 } });
  assert.deepEqual((await get(q({ address: '9 Garage Ct' }))).json().otherBuildings, []);
});

test('heights: eave and ridge above the ground for each face and structure, with stories and attic headroom', async () => {
  let j = (await get(q({ address: '1 Gable Ln' }))).json();
  assert.deepEqual(Object.keys(j.heights), ['faces', 'structures']);
  for (const s of j.segments) {
    near(j.heights.faces[s.n].eaveM, 2.8, 0.04, `gable face ${s.n} eave`);
    near(j.heights.faces[s.n].ridgeM, 2.8 + 15 * FT * 0.5, 0.04, `gable face ${s.n} ridge`);
  }
  assert.equal(j.heights.structures.length, 1);
  const [st] = j.heights.structures;
  assert.deepEqual(Object.keys(st), ['faces', 'eaveM', 'ridgeM', 'headroomM', 'stories']);
  assert.deepEqual(st.faces, [1, 2]);
  assert.equal(st.stories, 1);
  near(st.headroomM, 15 * FT * 0.5, 0.06, 'gable headroom');
  // Cape: the main roof with its dormer, the garage and the porch are three structures.
  j = (await get(q({ address: '7 Cape Dormer Way' }))).json();
  const rise = r => j.segments.filter(s => Math.abs(s.rise - r) < 0.05).map(s => s.n);
  const main = [...rise(12), ...rise(1.5)].sort((a, b) => a - b), garage = rise(3).sort((a, b) => a - b), porch = rise(1);
  assert.deepEqual(j.heights.structures.map(s => s.faces), [main, garage, porch]);
  const [m, g, p] = j.heights.structures;
  near(m.eaveM, 2.9, 0.04, 'Cape eave'); near(m.ridgeM, 2.9 + 14 * FT, 0.03, 'Cape ridge'); assert.equal(m.stories, 1);
  assert.ok(m.headroomM > 4, 'a 12/12 Cape has room for a floor in its roof');
  near(g.eaveM, 2.4, 0.05, 'garage eave'); near(g.ridgeM, 2.4 + 10 * FT * 0.25, 0.04, 'garage ridge');
  near(p.ridgeM, 2.3, 0.05, 'porch top');
  // The twin is two stories (eaves 5.6 m up); the house by the detached garage one.
  j = (await get(q({ address: '5 Twin Ave' }))).json();
  assert.deepEqual(j.heights.structures.map(s => s.stories), [2]);
  j = (await get(q({ address: '9 Garage Ct' }))).json();
  near(j.heights.structures[0].eaveM, GARAGE.truth.heightsM.eave, 0.04, 'garage-lot house eave');
  near(j.heights.structures[0].ridgeM, GARAGE.truth.heightsM.ridge, 0.03, 'garage-lot house ridge');
  // No surface heights: no heights.
  assert.equal((await get(q({ address: '4 Low Detail Dr' }))).json().heights, null);
});

// Color at a lat/lng of a decoded photo.image.
function photoAt(img, pic, lat, lng) {
  const { sw, ne } = img.bounds;
  const i = Math.floor((lng - sw.lng) / (ne.lng - sw.lng) * pic.width), j = Math.floor((ne.lat - lat) / (ne.lat - sw.lat) * pic.height);
  const k = (j * pic.width + i) * 4;
  return [pic.data[k], pic.data[k + 1], pic.data[k + 2]];
}
const green = c => c[1] > c[0] + 12 && c[1] > c[2] + 12;

test('photo.image: Google\'s own color photo of the house, cropped, as a JPEG with its exact bounds', async () => {
  const j = (await get(q({ address: '1 Gable Ln' }))).json();
  const img = j.photo.image;
  assert.deepEqual(Object.keys(img), ['mime', 'data', 'width', 'height', 'bounds', 'metersPerPixel']);
  assert.equal(img.mime, 'image/jpeg');
  const pic = jpeg.decode(Buffer.from(img.data, 'base64'));
  assert.deepEqual([pic.width, pic.height], [img.width, img.height]);
  near(img.metersPerPixel, 0.1, 0.02, 'meters per pixel');
  assert.ok(img.data.length < 400000, `${img.data.length} bytes`);
  // It covers the house with room around it (up to the edge of Google's 12 m file).
  for (const p of j.outline.polys.flat()) assert.ok(p.lat > img.bounds.sw.lat && p.lat < img.bounds.ne.lat && p.lng > img.bounds.sw.lng && p.lng < img.bounds.ne.lng);
  // With the wider files the shed 18 ft west of it is in the picture too.
  const wide = (await get(q({ address: '1 Gable Ln', aroundM: '25' }))).json();
  for (const p of wide.otherBuildings[0].polys.flat()) assert.ok(p.lng > wide.photo.image.bounds.sw.lng, 'the shed is in the picture');
  // Exact bounds: just inside the roof edge is roof, just outside it is lawn, all the way round (no 1-3 m shift).
  const ll = (x, y) => GABLE.frame.toLatLng(x, y);
  const E = 20 * FT, N = 15 * FT, d = 0.35;
  const inside = [[0, N - d], [0, -N + d], [E - d, 2], [-E + d, -2], [E - d, -N + d], [-E + d, N - d]];
  const outside = [[0, N + d], [0, -N - d], [E + d, 2], [-E - d, -2]];
  for (const [x, y] of inside) { const p = ll(x, y); assert.ok(!green(photoAt(img, pic, p.lat, p.lng)), `roof at ${x.toFixed(1)},${y.toFixed(1)}`); }
  for (const [x, y] of outside) { const p = ll(x, y); assert.ok(green(photoAt(img, pic, p.lat, p.lng)), `lawn at ${x.toFixed(1)},${y.toFixed(1)}`); }
  // And the colors are Google's (the mock's world), within JPEG's error.
  for (const [x, y] of [[3, 2], [-4, -2], [9, 9], [-10, -8]]) {
    const p = ll(x, y), got = photoAt(img, pic, p.lat, p.lng), want = colorAtLatLng(p.lat, p.lng);
    assert.ok(got.every((v, k) => Math.abs(v - want[k]) < 40), `color at ${x},${y}: ${got} vs ${want}`);
  }
  // Lower-detail imagery (0.5 m) is drawn at 0.25 m; no photo when the color file fails, with the numbers unchanged.
  const low = (await get(q({ address: '4 Low Detail Dr' }))).json();
  near(low.photo.image.metersPerPixel, 0.25, 0.02, 'low-detail photo');
  useMock({ fail: { rgb: 404 } });
  const none = (await get(q({ address: '1 Gable Ln' }))).json();
  assert.equal(none.photo.image, null);
  assert.equal(none.attic.floorM2, j.attic.floorM2);
  assert.deepEqual(none.warnings, []);
});

test('10 cm pixels past 40 m: a 192 ft ranch is measured at 10 cm, quickly, and the answer stays small', async () => {
  const t0 = performance.now();
  const r = await get(q({ address: '10 Long Ranch Rd' }));
  const ms = performance.now() - t0;
  const j = r.json();
  assert.equal(j.photo.pixel, 0.1, 'v1.2 dropped to 25 cm over 40 m');
  const geo = mock.calls.find(c => c.route === 'dataLayers');
  assert.equal(new URL(geo.url).searchParams.get('radiusMeters'), '42');
  near(j.outline.areaM2 / F2, RANCH.truth.outlineFt2, 0.01, 'outline');
  near(j.attic.floorM2 / F2, RANCH.truth.attic12Ft2, 0.01, 'attic floor');
  for (const [k, ft] of Object.entries(RANCH.truth.ft)) if (ft > 0) near(j.edgeTotalsM[k] / FT, ft, 0.03, k);
  assert.ok(r.buf.length < 600000, `answer is ${r.buf.length} bytes`);
  assert.ok(j.photo.image.data.length < 400000, `photo is ${j.photo.image.data.length} bytes`);
  assert.ok(ms < 8000, `took ${ms.toFixed(0)} ms`);
  console.log(`# 10 Long Ranch Rd (42 m at 10 cm, 840 x 840): ${ms.toFixed(0)} ms, ${r.buf.length} bytes (photo ${j.photo.image.data.length})`);
});

// The real Node server path, as on Vercel: a request the caller drops.
async function serve() {
  const server = http.createServer((req, res) => { takeoff(req, res); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(r => server.close(r)) };
}

test('the caller goes away: the Google calls in flight are aborted and no more are made', async () => {
  const s = await serve();
  try {
    // While Google looks up the building.
    let m = useMock({ delayMs: { insights: 500 } });
    let ac = new AbortController();
    let p = fetch(`${s.url}${q({ address: '1 Gable Ln' })}`, { signal: ac.signal }).catch(e => e);
    await sleep(200);
    ac.abort();
    await p;
    await sleep(600);
    assert.deepEqual(m.calls.map(c => c.route), ['geocode', 'insights'], 'nothing after the building lookup');
    assert.equal(m.calls[1].aborted, true, 'the building lookup itself was stopped');
    // While the files download.
    m = useMock({ tiffDelayMs: 500 });
    ac = new AbortController();
    p = fetch(`${s.url}${q({ address: '1 Gable Ln' })}`, { signal: ac.signal }).catch(e => e);
    await sleep(250);
    ac.abort();
    await p;
    await sleep(600);
    const tiffs = m.calls.filter(c => c.route === 'geoTiff');
    assert.equal(tiffs.length, 3);
    assert.ok(tiffs.every(c => c.aborted), 'every download stopped');
    assert.ok(logs.some(l => /went away/.test(l)), 'logged');
    // A caller that waits gets its answer as before.
    useMock();
    const r = await fetch(`${s.url}${q({ address: '1 Gable Ln' })}`);
    assert.equal(r.status, 200);
    assert.ok((await r.json()).attic.floorM2 > 0);
  } finally {
    await s.close();
  }
});

test('deadline under Koala\'s: Google too slow is a 504 with a code; slow files are measured without', async () => {
  assert.equal(TAKEOFF_DEADLINE_MS, 45000, 'documented in CONTRACT.md');
  assert.ok(TAKEOFF_DEADLINE_MS + 5000 < 55000, "well inside Koala's 55 s");
  globalThis.ROOF_DEADLINE_MS = 250;
  try {
    let m = useMock({ delayMs: { insights: 2000 } });
    let t0 = Date.now();
    let r = await get(q({ address: '1 Gable Ln' }));
    assert.ok(Date.now() - t0 < 1500, 'answered at the deadline');
    assert.equal(r.status, 504);
    assert.deepEqual(r.json(), { error: 'Google took too long to answer. Try again in a minute.', code: 'TIMEOUT' });
    assert.equal(m.calls[1].aborted, true);
    // The building came back in time but the files didn't: the answer is the v1.2 one for files that didn't load.
    m = useMock({ tiffDelayMs: 2000 });
    t0 = Date.now();
    r = await get(q({ address: '1 Gable Ln' }));
    assert.ok(Date.now() - t0 < 1500, 'answered at the deadline');
    assert.equal(r.status, 200);
    const j = r.json();
    assert.equal(j.outline, null);
    assert.equal(j.photo.image, null);
    assert.deepEqual(j.warningCodes, ['NO_OUTLINE', 'NO_HEIGHTS']);
    assert.equal(j.attic.perimeterSource, 'box');
    assert.ok(m.calls.filter(c => c.route === 'geoTiff').every(c => c.aborted));
  } finally {
    delete globalThis.ROOF_DEADLINE_MS;
  }
});
