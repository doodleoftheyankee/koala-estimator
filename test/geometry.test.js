// Geometry of lib/takeoff.js on in-memory synthetic rasters (dev/houses.js holds the analytic truth).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOUSES, HOUSE_SPECS, makeHouse, insightsFor, renderLayers, planeZ, FT, GROUND_ELEV } from '../dev/houses.js';
import { encodeGeoTiff } from '../dev/tiff.js';
import { trimInsights } from '../lib/google.js';
import * as raster from '../lib/raster.js';
import * as lib from '../lib/takeoff.js';
import * as photoLib from '../lib/photo.js';
import jpeg from 'jpeg-js';

const {
  measureRoof, atticFloor, outlineScale, faceDefaults, planeHeightOf, layerSize, riseOf, utm, utmInverse, zoneOfLatLng, latLngFrame,
  offsetPoly, roofOutline, untracedFaces, EDGE_TYPES,
} = lib;
const { readGeoTiff } = raster;

const F2 = FT * FT;
const [GABLE, HIP, CROSS, , TWIN, FLAT, CAPE] = HOUSES;

// The surface heights round off every ridge, hip and valley as Google's do (dev/houses.js SMOOTH); pass
// { smooth: false } for sharp, ideal planes.
function setup(house, opts = {}) {
  const t = trimInsights(insightsFor(house));
  const segments = t.segments.map(s => ({ ...s, rise: riseOf(s.pitchDeg), lowSlope: riseOf(s.pitchDeg) < 2 }));
  const rasters = renderLayers(house.lat, house.lng, { radius: 25, pixel: 0.1, layers: ['mask', 'dsm'], house, noise: 0.03, ...opts });
  return { building: t.building, segments, ...rasters };
}

// The server's whole path (api/takeoff.js minus the I/O): cut at Google's box, default face choices, attic floor.
function measure(house, opts) {
  const s = setup(house, opts);
  const m = measureRoof({ segments: s.segments, center: s.building.center, box: s.building.box, mask: s.mask, dsm: s.dsm });
  const choice = faceDefaults(s.segments, planeHeightOf(s.segments, m.planeHeights));
  const attic = atticFloor({
    building: s.building, segments: s.segments, outline: m.outline, overhangM: FT,
    sharedWallM: m.sharedWallM, excluded: choice.excluded, perimeterByFaceM: m.perimeterByFaceM,
  });
  return { ...s, ...m, attic, choice };
}

// The house's own name for a Solar face (matched by ground area, pitch and direction).
function nameOf(house, seg) {
  const f = house.faces.filter(x => x.solar).find(x => {
    const g = Math.abs(x.poly.reduce((t, a, i) => { const b = x.poly[(i + 1) % x.poly.length]; return t + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
    const da = Math.abs(((x.azDeg - seg.azimuthDeg) % 360 + 540) % 360 - 180);
    return Math.abs(g - seg.groundM2) < 0.5 && Math.abs(x.rise - riseOf(seg.pitchDeg)) < 0.2 && da < 5;
  });
  return f ? f.name : null;
}
const byName = (house, m) => Object.fromEntries(m.segments.map(s => [nameOf(house, s), s]));

function near(got, want, frac, label) {
  assert.ok(Math.abs(got - want) <= frac * Math.abs(want), `${label}: got ${got.toFixed(3)}, want ${want.toFixed(3)} (within ${frac * 100}%)`);
}

const totalsFt = m => Object.fromEntries(EDGE_TYPES.map(k => [k, m.edgeTotalsM[k] / FT]));

test('UTM inverse is the exact inverse of the forward series across a zone and in the south', () => {
  let worst = 0;
  for (let lat = -60; lat <= 70; lat += 10) {
    for (const lng of [-80.9, -78.3, -75.75, -73.1, -72.05, 151.2]) {
      const z = zoneOfLatLng(lat, lng), p = utm(lat, lng, z), q = utmInverse(p.x, p.y, z), p2 = utm(q.lat, q.lng, z);
      worst = Math.max(worst, Math.hypot(p2.x - p.x, p2.y - p.y));
      assert.ok(Math.abs(q.lat - lat) < 1e-9 && Math.abs(q.lng - lng) < 1e-9, `lat/lng back for ${lat},${lng}`);
    }
  }
  assert.ok(worst < 1e-6, `round trip error ${worst} m`);
  // Newark, DE is in zone 18 north (EPSG 32618).
  assert.deepEqual(zoneOfLatLng(39.68, -75.75), { zone: 18, south: false });
});

test('pixel <-> lat/lng frame round trip on a raster', () => {
  const { mask } = setup(GABLE);
  const f = latLngFrame(mask);
  for (const [u, v] of [[0, 0], [123.4, 56.7], [mask.w, mask.h]]) {
    const p = f.toLatLng(u, v), [u2, v2] = f.toPx(p.lat, p.lng);
    assert.ok(Math.abs(u2 - u) < 1e-6 && Math.abs(v2 - v) < 1e-6);
  }
});

test('offsetPoly pushes the outline outward', () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const area = p => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
  assert.equal(Math.round(area(offsetPoly(sq, 0.5))), 121);
  assert.equal(Math.round(area(offsetPoly(sq.slice().reverse(), 0.5))), 121);
});

test('attic floor formula is exact on a 40 x 30 ft rectangle with a 1 ft overhang', () => {
  const outline = { areaM2: 1200 * F2, perimeterM: 140 * FT };
  const a = atticFloor({ building: {}, segments: [], outline, overhangM: FT });
  near(a.floorM2, 38 * 28 * F2, 1e-4, 'floor');
  assert.equal(a.perimeterSource, 'outline');
  near(a.wallRunM, (140 - 8) * FT, 1e-4, 'wall run');
  assert.deepEqual(Object.keys(a), ['overhangM', 'footprintM2', 'perimeterM', 'perimeterSource', 'sharedWallM', 'unmatchedM2',
    'perimeterByFaceM', 'excluded', 'excludedM2', 'floorM2', 'wallRunM', 'deckM2']);
  assert.equal(a.deckM2, null, 'no faces: no roof deck');
  // Low-slope faces come out by their ground area.
  const segs = [{ n: 1, groundM2: 1000 * F2, lowSlope: false }, { n: 2, groundM2: 200 * F2, lowSlope: true }];
  const b = atticFloor({ building: {}, segments: segs, outline, overhangM: FT });
  assert.deepEqual(b.excluded, [2]);
  near(b.floorM2, 1064 * F2 * (1 - 200 / 1200), 1e-3, 'floor without the porch');
  // No outline: the box's aspect ratio scaled to Google's footprint gives the same perimeter for a rectangle.
  const box = { sw: GABLE.frame.toLatLng(-20 * FT, -15 * FT), ne: GABLE.frame.toLatLng(20 * FT, 15 * FT) };
  const c = atticFloor({ building: { box, whole: { groundM2: 1200 * F2 } }, segments: [], outline: null, overhangM: FT });
  assert.equal(c.perimeterSource, 'box');
  near(c.perimeterM, 140 * FT, 0.002, 'box perimeter');
  near(c.floorM2, 1064 * F2, 0.002, 'box floor');
  const d = atticFloor({ building: { faces: { groundM2: 100 } }, segments: [], outline: null, overhangM: 0.3 });
  assert.equal(d.perimeterSource, 'none');
  assert.equal(d.footprintM2, 100);
});

test('gable: outline, faces, ridge, eaves and rakes match the drawing', () => {
  const m = measure(GABLE);
  assert.equal(m.outline.polys.length, 1, 'the shed next door is not part of the building');
  near(m.outline.areaM2 / F2, 1200, 0.02, 'outline area');
  near(m.outline.perimeterM / FT, 140, 0.02, 'outline perimeter');
  assert.equal(m.faces.length, 2);
  for (const f of m.faces) near(f.planM2 / F2, 600, 0.03, `face ${f.n} plan area`);
  const t = totalsFt(m);
  near(t.ridge, 40, 0.05, 'ridge');
  near(t.eave, 80, 0.05, 'eaves');
  near(t.rake, 4 * 15 * Math.sqrt(1.25), 0.05, 'rakes');
  for (const k of ['hip', 'valley', 'step', 'break']) assert.ok(t[k] < 1.5, `${k} should be about 0, got ${t[k]}`);
  assert.equal(m.edges.filter(e => e.type === 'ridge').length, 1);
  assert.equal(m.edges.filter(e => e.type === 'rake').length, 4);
  near(m.attic.floorM2 / F2, 1064, 0.02, 'attic floor');
  assert.deepEqual(Object.keys(m.edgeTotalsM).sort(), [...EDGE_TYPES].sort());
  for (const e of m.edges) assert.ok(e.path.length === 2 && e.lengthM >= e.planM - 1e-9);
});

// Modelled on a real lookup (Hale-Byrnes House, Newark DE): a plain gable 48.5 ft (14.8 m) long, 10/12 and 9.5/12.
// Google's surface heights rounded its apex off, the pixels along the ridge fit neither plane, and the old code
// gave each face a one-sided "ridge" along its top: 28.9 m of ridge for a 14.8 m roof, in jagged pieces.
const SMOOTH_GABLE = {
  id: 'smoothed-gable', lat: 39.6835, lng: -75.7487, rotDeg: 33, quality: 'HIGH',
  faces: [
    { name: 'south', poly: [[-24.25, -15], [24.25, -15], [24.25, 0], [-24.25, 0]], rise: 10, az: 180, ref: [0, 0], zRef: 7.6 },
    { name: 'north', poly: [[-24.25, 0], [24.25, 0], [24.25, 15], [-24.25, 15]], rise: 9.5, az: 0, ref: [0, 0], zRef: 7.6 },
  ],
};

test('smoothed apex (a real 10/12 gable): the ridge is measured once, with no one-sided ridges', () => {
  const house = makeHouse(SMOOTH_GABLE);
  const s = setup(house);
  // The mock really does what Google did: across the middle of the ridge, a band wider than the 3 pixels the
  // inside edges bridge fits neither face within the labelling tolerance (0.3 m + half a pixel of slope).
  const [south, north] = house.faces, a = 33 * Math.PI / 180, fits = (f, z, x, y) => Math.abs(z - planeZ(f, x, y)) <= 0.3 + 0.05 * f.m;
  let band = 0;
  for (let d = -1; d <= 1; d += 0.01) { // across the ridge at its middle (the house is turned 33 degrees)
    const [X, Y] = house.affine.toUtm(d * Math.sin(a), d * Math.cos(a));
    const u = Math.floor((X - s.dsm.minX) / s.dsm.res), v = Math.floor((s.dsm.maxY - Y) / s.dsm.resY);
    const [x, y] = house.affine.toLocal(s.dsm.minX + (u + 0.5) * s.dsm.res, s.dsm.maxY - (v + 0.5) * s.dsm.resY);
    const z = s.dsm.data[v * s.dsm.w + u] - GROUND_ELEV;
    if (!fits(south, z, x, y) && !fits(north, z, x, y)) band += 0.01;
  }
  assert.ok(band > 0.35, `band that fits neither face: ${band.toFixed(2)} m`);

  const m = measure(house), t = totalsFt(m);
  const ridges = m.edges.filter(e => e.type === 'ridge');
  assert.deepEqual(ridges.filter(e => e.faces.length !== 2), [], 'no one-sided ridge along either face\'s top');
  assert.equal(ridges.length, 1, 'one ridge');
  near(t.ridge, 48.5, 0.05, 'ridge');
  near(t.eave, 2 * 48.5, 0.05, 'eaves');
  near(t.rake, 2 * 15 * Math.sqrt(1 + (10 / 12) ** 2) + 2 * 15 * Math.sqrt(1 + (9.5 / 12) ** 2), 0.05, 'rakes');
  assert.equal(m.edges.filter(e => e.type === 'rake').length, 4, 'four whole rakes, not pieces');
  assert.equal(m.edges.filter(e => e.type === 'eave').length, 2);
  for (const k of ['hip', 'valley', 'step', 'headwall', 'break']) assert.ok(t[k] < 1, `${k}: ${t[k]}`);
  for (const f of m.faces) {
    assert.ok(f.poly.length <= 6, `face ${f.n} outline has ${f.poly.length} corners`);
    near(f.planM2 / F2, 48.5 * 15, 0.03, `face ${f.n} plan area`);
  }
  near(m.attic.floorM2 / F2, 46.5 * 28, 0.02, 'attic floor');
  // The same house on sharp, ideal heights measures the same.
  const sharp = totalsFt(measure(house, { smooth: false }));
  for (const k of ['ridge', 'eave', 'rake']) near(sharp[k], t[k], 0.03, `${k}, sharp against smoothed`);
});

test('shed roofs: a free high edge is a one-sided ridge, a high edge against a taller wall is a headwall', () => {
  const shed = extra => makeHouse({
    id: 'shed', lat: 39.6845, lng: -75.7487, rotDeg: -17, quality: 'HIGH',
    faces: [{ name: 'shed', poly: [[-15, -8], [15, -8], [15, 8], [-15, 8]], rise: 4, az: 180, ref: [0, -8], zRef: 2.6 }],
    ...extra,
  });
  const slope = Math.sqrt(1 + (4 / 12) ** 2);
  let m = measure(shed()), t = totalsFt(m);
  const ridges = m.edges.filter(e => e.type === 'ridge');
  assert.equal(ridges.length, 1);
  assert.equal(ridges[0].faces.length, 1, 'the high edge of a shed roof, with nothing above it');
  near(t.ridge, 30, 0.04, 'high edge');
  near(t.eave, 30, 0.04, 'eave');
  near(t.rake, 2 * 16 * slope, 0.04, 'rakes');
  for (const k of ['hip', 'valley', 'step', 'headwall', 'break']) assert.ok(t[k] < 1, `${k}: ${t[k]}`);
  // A lean-to against a two-story block with no face of its own: its top is a headwall, the block stays out.
  m = measure(shed({ flats: [{ poly: [[-20, 8], [20, 8], [20, 30], [-20, 30]], z: 6.5 }] }));
  t = totalsFt(m);
  near(t.headwall, 30, 0.04, 'headwall along the wall');
  assert.ok(t.ridge < 1, `no ridge: ${t.ridge}`);
  near(t.rake, 2 * 16 * slope, 0.04, 'rakes');
  near(t.eave, 30, 0.04, 'eave');
  near(m.faces[0].planM2 / F2, 30 * 16, 0.03, 'the lean-to does not take in the block');
  near(m.attic.unmatchedM2 / F2, 40 * 22, 0.04, 'the block is the part with no roof data');
});

test('hip: ridge, four hips and eaves match the drawing (house turned 25 degrees)', () => {
  const m = measure(HIP);
  near(m.outline.areaM2 / F2, 1500, 0.02, 'outline area');
  assert.equal(m.faces.length, 4);
  const t = totalsFt(m);
  near(t.ridge, 20, 0.05, 'ridge');
  near(t.hip, 4 * Math.hypot(15, 15) * Math.sqrt(1.125), 0.05, 'hips (true length)');
  near(t.eave, 160, 0.05, 'eaves');
  for (const k of ['rake', 'valley', 'step', 'break']) assert.ok(t[k] < 1.5, `${k} should be about 0, got ${t[k]}`);
  const hips = m.edges.filter(e => e.type === 'hip');
  assert.equal(hips.length, 4);
  for (const h of hips) {
    near(h.planM / FT, Math.hypot(15, 15), 0.06, 'hip plan');
    near(h.lengthM / h.planM, Math.sqrt(1.125), 0.01, 'hip slope factor');
  }
  near(m.attic.floorM2 / F2, 1344, 0.02, 'attic floor');
});

test('cross gable: valleys, porch wall headwall, porch left out of the attic, chimney ignored', () => {
  const m = measure(CROSS);
  near(m.outline.areaM2 / F2, 1928, 0.02, 'outline area');
  near(m.outline.perimeterM / FT, 212, 0.02, 'outline perimeter');
  const t = totalsFt(m), truth = CROSS.truth.ft;
  near(t.valley, truth.valley, 0.05, 'valleys');
  assert.equal(m.edges.filter(e => e.type === 'valley').length, 2);
  near(t.ridge, truth.ridge, 0.05, 'ridges');
  near(t.rake, truth.rake, 0.05, 'rakes');
  near(t.eave, truth.eave, 0.05, 'eaves, the main eave over the porch included');
  assert.ok(t.hip < 1.5 && t.break < 1.5 && t.step < 1.5, `no hips, breaks or steps: ${t.hip}, ${t.break}, ${t.step}`);
  const porch = m.segments.find(s => s.lowSlope), front = byName(CROSS, m).front;
  assert.ok(porch, 'the porch is low slope');
  assert.equal(porch.rise, 1);
  // The porch's level top edge meets the house wall: a headwall (apron flashing), the length of the porch.
  const heads = m.edges.filter(e => e.type === 'headwall');
  assert.equal(heads.length, 1);
  assert.deepEqual(heads[0].faces, [front.n, porch.n].sort((a, b) => a - b));
  near(heads[0].planM / FT, 16, 0.05, 'porch wall');
  near(heads[0].lengthM / heads[0].planM, 1, 0.01, 'a headwall is level');
  // The higher face keeps its eave along the porch: the front face's eave is its whole 27 + 3 ft.
  const frontEave = m.edges.filter(e => e.type === 'eave' && e.faces.length === 1 && e.faces[0] === front.n).reduce((a, e) => a + e.planM, 0);
  near(frontEave / FT, 30, 0.05, 'front eave over the porch still counts');
  assert.equal(m.segments.find(s => s.n === porch.n) && m.choice.lower.has(porch.n), true, 'the porch is a lower roof');
  // The chimney sits on the back face: the face still comes out whole and adds no edges.
  const back = m.faces.find(f => f.n === m.segments.find(s => s.groundM2 > 60 && s.azimuthDeg > 300).n);
  near(back.planM2 / F2, 700 - 6, 0.03, 'back face minus the chimney');
  assert.deepEqual(m.attic.excluded, [porch.n]);
  near(m.attic.excludedM2 / F2, 128, 0.01, 'excluded area');
  near(m.attic.floorM2 / F2, CROSS.truth.attic12Ft2, 0.02, 'attic floor');
});

test('twin: the outline is cut 0.5 m past Google\'s box, the cut is the shared wall, no edges along it', () => {
  const m = measure(TWIN), tr = TWIN.truth;
  assert.equal(m.outline.polys.length, 1);
  near(m.outline.areaM2 / F2, tr.cutOutlineFt2, 0.02, 'outline: this half plus the 0.5 m allowance');
  assert.ok(m.outline.areaM2 / F2 < 1.1 * tr.outlineFt2, 'nowhere near the whole twin (1584 sq ft)');
  near(m.sharedWallM / FT, tr.sharedWallFt, 0.03, 'shared wall');
  near(m.outline.perimeterM / FT, 2 * (22 + 0.5 / FT) + 36 + 36, 0.02, 'perimeter, the cut included');
  // Without the box it would take the whole twin.
  const s = setup(TWIN), whole = measureRoof({ segments: s.segments, center: s.building.center, mask: s.mask, dsm: null });
  near(whole.outline.areaM2 / F2, 2 * 792, 0.02, 'uncut: both halves');
  assert.equal(whole.sharedWallM, 0);
  // Edges: rakes only at the free west end; nothing along the party wall; eaves and ridge stop at the cut.
  const t = totalsFt(m);
  near(t.rake, tr.ft.rake, 0.04, 'rakes (west gable only)');
  near(t.eave, 2 * (22 + 0.5 / FT), 0.04, 'eaves to the cut');
  near(t.ridge, 22 + 0.5 / FT, 0.05, 'ridge to the cut');
  for (const k of ['hip', 'valley', 'step', 'headwall', 'break']) assert.ok(t[k] < 1, `${k}: ${t[k]}`);
  assert.equal(m.edges.filter(e => e.type === 'rake').length, 2);
  // The cut doesn't count as each face's outline length either (eave + west rake only).
  for (const n of [1, 2]) near(m.perimeterByFaceM[n] / FT, 18 + 22 + 0.5 / FT, 0.04, `face ${n} outline length`);
  // Attic: the CONTRACT formula with Google's building area (this half alone) and the outline's edge length and
  // shared wall (the outline is within 10% of Google's area, so they are not scaled); no overhang along the party wall.
  const A = m.building.whole.groundM2, P = m.outline.perimeterM, S = m.sharedWallM, d = FT;
  near(A / F2, tr.outlineFt2, 1e-3, "Google's building is this half");
  assert.equal(m.attic.footprintM2, A);
  assert.equal(m.attic.perimeterM, P);
  near(m.attic.floorM2, A - (P - S) * d + 4 * d * d, 1e-4, 'floor formula with the shared wall');
  near(m.attic.floorM2 / F2, tr.cutAttic12Ft2, 0.01, 'attic floor');
  near(m.attic.floorM2 / F2, tr.attic12Ft2, 0.01, 'attic floor against the true half (21 x 34 ft)');
  near(m.attic.wallRunM, P - S - 8 * d, 1e-4, 'wall run leaves out the party wall');
  assert.equal(m.attic.sharedWallM, Math.round(S * 1000) / 1000);
  assert.equal(m.attic.unmatchedM2, 0, 'Google\'s building is all roof faces');
});

test('attic floor: A is Google\'s building area; an outline more than 10% off it has its lengths scaled', () => {
  const building = { whole: { groundM2: 2400 * F2 }, faces: { groundM2: 2400 * F2 } };
  const segments = [{ n: 1, groundM2: 2400 * F2, areaM2: 2400 * F2, lowSlope: true }];
  // An attached row's outline taking in 1.28 x the building (Google's box is loose), with both party walls cut.
  const outline = { areaM2: 3077 * F2, perimeterM: 222.6 * FT };
  const a = atticFloor({ building, segments, outline, overhangM: FT, sharedWallM: 120 * FT, excluded: [] });
  const k = Math.sqrt(2400 / 3077);
  assert.equal(outlineScale(building, outline), k);
  near(a.footprintM2 / F2, 2400, 1e-9, 'A');
  near(a.perimeterM / FT, 222.6 * k, 1e-4, 'P scaled');
  near(a.sharedWallM / FT, 120 * k, 1e-4, 'S scaled');
  near(a.floorM2 / F2, 2400 - (222.6 - 120) * k + 4, 1e-4, 'floor');
  near(a.floorM2 / F2, 40 * 58, 0.005, 'floor against the true middle unit (40 x 58 ft)');
  assert.equal(a.unmatchedM2, 0);
  assert.equal(a.perimeterSource, 'outline');
  // Within 10%: nothing is scaled. Without Google's building area: the outline's area, unscaled.
  assert.equal(outlineScale(building, { areaM2: 2600 * F2, perimeterM: 1 }), 1);
  assert.equal(outlineScale({}, outline), 1);
  const b = atticFloor({ building: { faces: { groundM2: 100 } }, segments, outline, overhangM: FT, sharedWallM: 120 * FT });
  near(b.footprintM2 / F2, 3077, 1e-6, 'no building area: the outline');
  near(b.perimeterM / FT, 222.6, 1e-4, 'unscaled');
  // unmatched = A - sum of the faces' ground areas, with Google's A.
  const c = atticFloor({ building, segments: [{ n: 1, groundM2: 2000 * F2, lowSlope: false }], outline, overhangM: FT });
  near(c.unmatchedM2 / F2, 400, 1e-3, 'unmatched');
});

test('roofOutline: a cut at the box, scraps of the neighbour dropped, small holes filled, courtyards outlined', () => {
  // 20 x 10 px roof joined to a neighbour (x 20..39) by a full-height seam, with a 1 px speck hole.
  const w = 50, h = 20, m = new Uint8Array(w * h);
  for (let y = 5; y < 15; y++) for (let x = 0; x < 40; x++) m[y * w + x] = 1;
  m[8 * w + 5] = 0;
  const o = roofOutline(m, w, h, [{ x: 5, y: 10 }], { x: 5, y: 10 }, 10, 1.2, { clip: { u0: 0, u1: 19, v0: 0, v1: 19 }, minHole: 4 });
  assert.equal(o.count, 200, 'the speck hole is filled');
  assert.equal(o.cutX, 10, 'ten pixel sides along the cut');
  assert.equal(o.cutY, 0);
  assert.ok(o.isCut(10 * w + 25) && !o.isSel(10 * w + 25) && o.isSel(10 * w + 19));
  assert.equal(o.polys.length, 1);
  // A ring with a 6 x 6 px courtyard: the courtyard is a second ring and stays out of the area.
  const r = new Uint8Array(w * h);
  for (let y = 2; y < 18; y++) for (let x = 2; x < 18; x++) r[y * w + x] = (x >= 7 && x < 13 && y >= 7 && y < 13) ? 0 : 1;
  const o2 = roofOutline(r, w, h, [{ x: 3, y: 3 }], { x: 3, y: 3 }, 10, 1.2, { minHole: 4 });
  assert.equal(o2.count, 16 * 16 - 36);
  assert.equal(o2.polys.length, 2);
  assert.equal(o2.holes, 1);
  const len = p => p.reduce((t, a, i) => { const b = p[(i + 1) % p.length]; return t + Math.hypot(b[0] - a[0], b[1] - a[1]); }, 0);
  near(len(o2.polys[0]), 64, 0.02, 'outer ring');
  near(len(o2.polys[1]), 24, 0.02, 'courtyard ring');
  // A box that misses the roof altogether doesn't lose the roof.
  const o3 = roofOutline(m, w, h, [{ x: 5, y: 10 }], { x: 5, y: 10 }, 10, 1.2, { clip: { u0: 45, u1: 49, v0: 0, v1: 3 } });
  assert.equal(o3.count, 399);
  assert.equal(o3.cutX + o3.cutY, 0);
});

test('courtyard building: the courtyard edge counts in the perimeter and the attic floor', () => {
  // 60 x 60 ft around a 24 x 24 ft courtyard, four 6/12 faces draining outward.
  const court = makeHouse({
    id: 'court', lat: 39.69, lng: -75.77, rotDeg: 0, quality: 'HIGH', faces: [
      { name: 's', poly: [[-30, -30], [30, -30], [12, -12], [-12, -12]], rise: 6, az: 180, ref: [0, -30], zRef: 3 },
      { name: 'n', poly: [[-30, 30], [-12, 12], [12, 12], [30, 30]], rise: 6, az: 0, ref: [0, 30], zRef: 3 },
      { name: 'e', poly: [[30, -30], [30, 30], [12, 12], [12, -12]], rise: 6, az: 90, ref: [30, 0], zRef: 3 },
      { name: 'w', poly: [[-30, -30], [-12, -12], [-12, 12], [-30, 30]], rise: 6, az: 270, ref: [-30, 0], zRef: 3 },
    ],
  });
  const m = measure(court);
  assert.equal(m.outline.polys.length, 2, 'outer ring and courtyard ring');
  near(m.outline.areaM2 / F2, 3600 - 576, 0.02, 'area without the courtyard');
  near(m.outline.perimeterM / FT, 240 + 96, 0.02, 'perimeter with the courtyard');
  near(m.attic.floorM2 / F2, 3024 - 336 + 4, 0.02, 'attic floor (CONTRACT formula)');
  near(m.attic.floorM2 / F2, 58 * 58 - 26 * 26, 0.02, 'attic floor (true)');
  near(m.attic.wallRunM / FT, 336 - 8, 0.02, 'wall run includes the courtyard walls');
});

test('Cape: dormer stays in, porch out, garage marked lower but in; step, headwall and eaves at each junction', () => {
  const m = measure(CAPE), tr = CAPE.truth, f = byName(CAPE, m);
  // Default face choices (CONTRACT.md "Default face choices (v1.1)").
  assert.equal(m.choice.mostlyFlat, false);
  assert.deepEqual(m.attic.excluded, [f.porch.n], 'only the porch is left out');
  assert.ok(f.dormer.lowSlope && !m.attic.excluded.includes(f.dormer.n), 'the shed dormer (1.5/12) sits over the attic');
  assert.deepEqual([...m.choice.lower].sort(), [f['garage south'].n, f['garage north'].n, f.porch.n].sort(), 'lower roofs');
  assert.ok(!m.attic.excluded.includes(f['garage south'].n), 'the garage stays in');
  // Heights came from the surface heights, for every face.
  assert.equal(Object.keys(m.planeHeights).length, 6);
  // Outline, attic floor, outline length per face, wall run, roof deck.
  near(m.outline.areaM2 / F2, tr.outlineFt2, 0.01, 'outline');
  near(m.outline.perimeterM / FT, tr.perimeterFt, 0.015, 'perimeter');
  assert.equal(m.sharedWallM, 0, 'nothing is cut from a house on its own, even turned 12 degrees in its box');
  near(m.attic.floorM2 / F2, tr.attic12Ft2, 0.01, 'attic floor');
  near(m.attic.floorM2 / F2, 1280, 0.01, 'attic floor against the true main house plus garage');
  for (const [name, ft] of Object.entries(tr.perimeterByFaceFt)) {
    const got = (m.perimeterByFaceM[f[name].n] || 0) / FT;
    assert.ok(Math.abs(got - ft) <= Math.max(0.5, 0.03 * ft), `${name} outline length: got ${got.toFixed(1)}, want ${ft}`);
  }
  near(m.attic.wallRunM / FT, tr.wallRun12Ft, 0.02, 'wall run without the porch');
  const A = m.attic.footprintM2, P = m.attic.perimeterM, d = FT;
  near(m.attic.wallRunM, P - m.perimeterByFaceM[f.porch.n] - 8 * d, 1e-3, 'wall run formula');
  const kept = m.segments.filter(s => s.n !== f.porch.n);
  near(m.attic.deckM2, m.attic.floorM2 * kept.reduce((t, s) => t + s.areaM2, 0) / kept.reduce((t, s) => t + s.groundM2, 0), 1e-3, 'roof deck formula');
  near(m.attic.floorM2, (A - P * d + 4 * d * d) * (1 - f.porch.groundM2 / A), 1e-3, 'floor formula');
  assert.ok(m.attic.unmatchedM2 < 0.01 * A, `no parts without roof data: ${m.attic.unmatchedM2}`);
  // Edges.
  const t = totalsFt(m);
  for (const k of EDGE_TYPES) {
    if (tr.ft[k]) near(t[k], tr.ft[k], 0.04, k);
    else assert.ok(t[k] < 1, `${k}: ${t[k]}`);
  }
  const edgesOf = (type, faces) => m.edges.filter(e => e.type === type && String(e.faces) === String(faces.map(x => x.n).sort((a, b) => a - b)));
  const sum = es => es.reduce((a, e) => a + e.planM, 0) / FT;
  // Dormer cheeks: the back roof's sloped sides against the dormer walls are step flashing, full length.
  near(sum(edgesOf('step', [f.back, f.dormer])), 24, 0.04, 'cheek steps (plan)');
  for (const e of edgesOf('step', [f.back, f.dormer])) near(e.lengthM / e.planM, Math.SQRT2, 0.01, 'step along the 12/12 slope');
  // The back roof's level top under the dormer front is a headwall; the dormer keeps its eave and rakes.
  near(sum(edgesOf('headwall', [f.back, f.dormer])), 24, 0.04, 'dormer front headwall');
  near(sum(edgesOf('eave', [f.dormer])), 24, 0.04, 'dormer eave over the back roof');
  near(sum(edgesOf('rake', [f.dormer])), 24, 0.04, 'dormer rakes');
  // Garage against the house's gable wall: step for the garage, and the house keeps its rakes above it.
  near(sum([...edgesOf('step', [f['garage south'], f.front]), ...edgesOf('step', [f['garage north'], f.back])]), 20, 0.05, 'garage steps');
  near(sum(edgesOf('rake', [f.front])), 28, 0.04, 'front rakes, both gables, above the garage too');
  // Porch: headwall, and the front keeps its whole eave.
  near(sum(edgesOf('headwall', [f.front, f.porch])), 16, 0.04, 'porch headwall');
  near(sum(edgesOf('eave', [f.front])), 36, 0.03, 'front eave, over the porch too');
  // The main ridge is two pieces either side of the dormer; the dormer meets the front at the ridge. The rounded
  // apex leaves no pixel to say exactly where one stops and the other starts, so each of those two points may move
  // 0.25 m (the ridge as a whole is within 4% above, and on sharp heights the split holds to 6%: next test).
  assert.equal(edgesOf('ridge', [f.front, f.back]).length, 2);
  const slack = 2 * 0.25 / FT;
  assert.ok(Math.abs(sum(edgesOf('ridge', [f.front, f.back])) - 12) <= slack, `main ridge pieces: ${sum(edgesOf('ridge', [f.front, f.back])).toFixed(2)} ft`);
  assert.ok(Math.abs(sum(edgesOf('ridge', [f.front, f.dormer])) - 24) <= slack, `dormer at the ridge: ${sum(edgesOf('ridge', [f.front, f.dormer])).toFixed(2)} ft`);
  near(sum(edgesOf('ridge', [f.front, f.back])) + sum(edgesOf('ridge', [f.front, f.dormer])), 36, 0.03, 'main ridge and dormer together');
});

test('Cape on sharp surface heights: the ridge splits where the dormer is, and every edge type holds', () => {
  const m = measure(CAPE, { smooth: false }), f = byName(CAPE, m), t = totalsFt(m);
  for (const k of EDGE_TYPES) {
    if (CAPE.truth.ft[k]) near(t[k], CAPE.truth.ft[k], 0.04, k);
    else assert.ok(t[k] < 1, `${k}: ${t[k]}`);
  }
  const ridge = faces => m.edges.filter(e => e.type === 'ridge' && String(e.faces) === String(faces.map(x => x.n).sort((a, b) => a - b)));
  const sum = es => es.reduce((a, e) => a + e.planM, 0) / FT;
  assert.equal(ridge([f.front, f.back]).length, 2);
  near(sum(ridge([f.front, f.back])), 12, 0.06, 'main ridge pieces');
  near(sum(ridge([f.front, f.dormer])), 24, 0.04, 'dormer at the ridge');
});

test('flat building: nothing left out by default, mostly-flat flag, bay headwall', () => {
  const m = measure(FLAT), tr = FLAT.truth;
  assert.ok(m.segments.every(s => s.lowSlope));
  assert.equal(m.choice.mostlyFlat, true);
  assert.deepEqual(m.attic.excluded, []);
  assert.equal(m.choice.lower.size, 0, 'no steep faces: no main height to be lower than');
  near(m.outline.areaM2 / F2, tr.outlineFt2, 0.01, 'outline');
  near(m.attic.floorM2 / F2, tr.attic12Ft2, 0.01, 'attic floor: the whole building');
  const t = totalsFt(m);
  near(t.headwall, 30, 0.04, 'loading bay against the main wall');
  near(t.ridge, 80, 0.04, 'crown');
  near(t.eave + t.rake, 300 + 30, 0.03, 'drip edge all round, plus the main roof above the bay');
  // Default rule on the same faces with one steep face holding most of the ground: low faces under it go.
  const segs = [{ n: 1, groundM2: 100, lowSlope: false }, { n: 2, groundM2: 30, lowSlope: true }, { n: 3, groundM2: 20, lowSlope: true }];
  const h = { 1: 10, 2: 8.3, 3: 9.6 };
  const c = faceDefaults(segs, n => h[n]);
  assert.deepEqual(c.excluded, [2], 'more than 1 m under the main roof: out; within 1 m (a dormer): in');
  assert.deepEqual([...c.lower], [2]);
  assert.deepEqual(faceDefaults(segs, () => NaN).excluded, [2, 3], 'no heights: every low-slope face out, as in v1');
  assert.deepEqual(faceDefaults([{ n: 1, groundM2: 40, lowSlope: false }, { n: 2, groundM2: 60, lowSlope: true }], n => h[n]).excluded, []);
});

test('plane heights: a tree over a face center or a dormer on it no longer loses the face', () => {
  const hip = HOUSE_SPECS.find(h => h.id === 'hip');
  const treeAt = (over, inMask) => makeHouse({ ...hip, id: 'hip-tree', trees: [{ at: [0, -8.3], r: 4, h: 9, over, inMask }] });
  for (const inMask of [true, false]) {
    const m = measure(treeAt(true, inMask)), t = totalsFt(m);
    near(t.ridge, 20, 0.06, `ridge, tree ${inMask ? 'in' : 'not in'} the mask`);
    near(t.hip, 90, 0.05, 'hips');
    near(t.eave, 160, 0.05, 'eaves');
    const south = m.segments.find(s => s.groundM2 > 40 && Math.abs(s.azimuthDeg - 205) < 5);
    const face = m.faces.find(x => x.n === south.n);
    assert.ok(face.planM2 > 0.8 * south.groundM2, `south face found: ${(face.planM2 / F2).toFixed(0)} of ${(south.groundM2 / F2).toFixed(0)} sq ft`);
    assert.deepEqual(untracedFaces(m.segments, m.faces), []);
  }
  // A big tree over most of a small face: that face is reported as not traced (the server then warns).
  const big = measure(makeHouse({ ...hip, id: 'hip-bigtree', trees: [{ at: [20, 0], r: 10, h: 10, over: true }] }));
  const east = big.segments.find(s => Math.abs(s.azimuthDeg - 115) < 5);
  assert.deepEqual(untracedFaces(big.segments, big.faces), [east.n]);
});

test('outer sides check the outside height first: a gable end against a taller block with no face is a step', () => {
  const g = (extra) => makeHouse({
    id: 'wing', lat: 39.69, lng: -75.765, rotDeg: 8, quality: 'HIGH',
    faces: [
      { name: 'south', poly: [[-20, -15], [20, -15], [20, 0], [-20, 0]], rise: 6, az: 180, ref: [0, -15], zRef: 2.8 },
      { name: 'north', poly: [[-20, 0], [20, 0], [20, 15], [-20, 15]], rise: 6, az: 0, ref: [0, 15], zRef: 2.8 },
    ],
    ...extra,
  });
  // Two-story flat block against the west gable end, no Solar face; a tree beside the east rake.
  const m = measure(g({ flats: [{ poly: [[-40, -18], [-20, -18], [-20, 18], [-40, 18]], z: 7 }], trees: [{ at: [26, 4], r: 7, h: 9 }] }));
  const t = totalsFt(m);
  near(t.rake, 2 * 15 * Math.sqrt(1.25), 0.05, 'rakes: the free east end only');
  near(t.step, 2 * 15 * Math.sqrt(1.25), 0.05, 'step flashing along the tall wall');
  near(t.eave, 80, 0.05, 'eaves');
  near(t.ridge, 40, 0.05, 'ridge');
  // The block has no roof data: it is the unmatched part of the outline.
  near(m.attic.unmatchedM2 / F2, 20 * 36, 0.05, 'unmatched (the block)');
  // Its sides along the block are not on the outline.
  for (const s of m.segments) near(m.perimeterByFaceM[s.n] / FT, 40 + 15, 0.04, `face ${s.n} outline length`);
  // A lower flat carport with no face against the east gable end: the faces don't grow over it; the gable keeps
  // its rakes there (drip edge over the carport) and the carport is the part with no roof data.
  const c = measure(g({ flats: [{ poly: [[20, -8], [32, -8], [32, 8], [20, 8]], z: 2.2 }] })), ct = totalsFt(c);
  near(ct.ridge, 40, 0.05, 'ridge, carport');
  near(ct.eave, 80, 0.05, 'eaves, carport');
  near(ct.rake, 4 * 15 * Math.sqrt(1.25), 0.05, 'rakes, carport');
  assert.ok(ct.step + ct.headwall < 1, `no wall: ${ct.step}, ${ct.headwall}`);
  for (const f of c.faces) near(f.planM2 / F2, 600, 0.03, `face ${f.n} plan area, carport`);
  near(c.attic.unmatchedM2 / F2, 12 * 16, 0.05, 'unmatched (the carport)');
});

test("surface heights and Solar plane heights don't share a datum, and that's fine", () => {
  const s = setup(GABLE);
  const mid = s.dsm.data[(s.dsm.h >> 1) * s.dsm.w + (s.dsm.w >> 1)];
  assert.ok(mid - s.segments[0].heightM > GROUND_ELEV - 3, 'the DSM is meters above the Solar heights');
  const m = measureRoof({ segments: s.segments, center: s.building.center, mask: s.mask, dsm: s.dsm });
  assert.equal(m.faces.length, 2);
});

test('mask and surface heights on different grids (coarser, shifted, bigger)', () => {
  const m = measure(HIP, { dsmPixel: 0.2, dsmShift: 0.05, dsmPad: 7 });
  near(m.outline.areaM2 / F2, 1500, 0.02, 'outline area');
  const t = totalsFt(m);
  near(t.ridge, 20, 0.08, 'ridge');
  near(t.hip, 90, 0.05, 'hips');
  near(t.eave, 160, 0.05, 'eaves');
});

test('hip and gable at 25 cm pixels (medium-detail imagery) stay within 5%', () => {
  let m = measure(HIP, { pixel: 0.25 }), t = totalsFt(m);
  near(t.ridge, 20, 0.05, 'ridge');
  near(t.hip, 90, 0.05, 'hips');
  near(t.eave, 160, 0.05, 'eaves');
  near(m.outline.areaM2 / F2, 1500, 0.02, 'outline area');
  m = measure(GABLE, { pixel: 0.25 }); t = totalsFt(m);
  for (const [k, ft] of Object.entries(GABLE.truth.ft)) if (ft) near(t[k], ft, 0.05, `gable ${k}`);
  assert.deepEqual(m.edges.filter(e => e.type === 'ridge').map(e => e.faces.length), [2]);
});

test('degrades without surface heights or mask, and falls back to the blob nearest the center', () => {
  const s = setup(GABLE);
  const noDsm = measureRoof({ segments: s.segments, center: s.building.center, mask: s.mask, dsm: null });
  assert.ok(noDsm.outline);
  assert.deepEqual([noDsm.faces, noDsm.edges], [[], []]);
  assert.deepEqual(noDsm.edgeTotalsM, Object.fromEntries(EDGE_TYPES.map(k => [k, 0])));
  const none = measureRoof({ segments: s.segments, center: s.building.center, mask: null, dsm: s.dsm });
  assert.equal(none.outline, null);
  const noSeeds = measureRoof({ segments: s.segments.map(x => ({ ...x, center: null })), center: s.building.center, mask: s.mask, dsm: null });
  near(noSeeds.outline.areaM2 / F2, 1200, 0.02, 'nearest blob');
});

test('photo size (v1.3): 10 cm for high-detail imagery all the way to 60 m; never over 1200 x 1200 pixels', () => {
  // v1.2 dropped to 25 cm past 40 m so a browser could download the color photo under Vercel's 4.5 MB limit. The
  // server reads the files now (and sends a small JPEG of the photo), so only its own time and memory count.
  const c = { lat: 39.68, lng: -75.75 };
  const boxOf = m => ({ sw: { lat: c.lat - m / 2 / 111320, lng: c.lng - m / 2 / 85700 }, ne: { lat: c.lat + m / 2 / 111320, lng: c.lng + m / 2 / 85700 } });
  assert.deepEqual(layerSize({ quality: 'HIGH', box: boxOf(12) }, c), { radius: 12, pixel: 0.1 });
  assert.deepEqual(layerSize({ quality: 'MEDIUM', box: boxOf(29) }, c), { radius: 22, pixel: 0.25 });
  assert.deepEqual(layerSize({ quality: 'HIGH', box: boxOf(60) }, c), { radius: 42, pixel: 0.1 }, 'v1.2: 0.25');
  assert.deepEqual(layerSize({ quality: 'HIGH', box: boxOf(120) }, c), { radius: 60, pixel: 0.1 }, 'v1.2: 0.25');
  assert.deepEqual(layerSize({ quality: 'LOW', box: null }, c), { radius: 19, pixel: 0.5 });
  assert.equal(lib.MAX_LAYER_PX, 1200 * 1200);
  for (const q of ['HIGH', 'MEDIUM', 'LOW', null]) {
    for (const m of [5, 20, 40, 60, 80, 120, 300]) {
      const { radius, pixel } = layerSize({ quality: q, box: boxOf(m) }, c);
      assert.ok(radius >= 12 && radius <= 60);
      assert.ok((2 * radius / pixel) ** 2 <= lib.MAX_LAYER_PX, `${q} ${m} m`);
      assert.equal(pixel, q === 'HIGH' ? 0.1 : q === 'MEDIUM' ? 0.25 : 0.5, `${q} ${m} m`);
    }
  }
});

test('other buildings: the shed by the gable with its size, gap and height; one cut by the file\'s edge is partial', () => {
  const m = measure(GABLE);
  assert.equal(m.otherBuildings.length, 1);
  const [shed] = m.otherBuildings;
  near(shed.areaM2 / F2, 80, 0.05, 'shed area');
  near(shed.distanceM / FT, 18, 0.05, 'gap to the house');
  assert.equal(shed.partial, false);
  near(shed.heightM, 2.4, 0.03, 'its flat roof, above the lawn');
  const c = GABLE.frame.toLocal(shed.center.lat, shed.center.lng);
  near(c[0] / FT, -43, 0.02, 'center x'); assert.ok(Math.abs(c[1] / FT + 5) < 0.3, 'center y');
  // A file that ends across the shed: the part inside, marked partial.
  const cut = measure(GABLE, { radius: 14 });
  assert.equal(cut.otherBuildings.length, 1);
  assert.equal(cut.otherBuildings[0].partial, true);
  assert.ok(cut.otherBuildings[0].areaM2 < 0.9 * shed.areaM2);
  // Less than 5 m2 of it in the file: not a building (nor are specks).
  assert.deepEqual(measure(GABLE, { radius: 13 }).otherBuildings, []);
  // The house itself is never one, a joined neighbour neither; no mask, none.
  assert.deepEqual(measure(TWIN).otherBuildings, []);
  const s = setup(GABLE);
  assert.deepEqual(measureRoof({ segments: s.segments, center: s.building.center, box: s.building.box, mask: null, dsm: s.dsm }).otherBuildings, []);
  // Without surface heights the height is unknown.
  assert.equal(measureRoof({ segments: s.segments, center: s.building.center, box: s.building.box, mask: s.mask, dsm: null }).otherBuildings[0].heightM, null);
});

test('heights: each face\'s eave and ridge over the ground, grouped into structures with stories and headroom', () => {
  const m = measure(CAPE), f = byName(CAPE, m);
  const segs = m.segments.map(x => ({ ...x, lower: m.choice.lower.has(x.n) }));
  near(m.faceHeights[f.front.n].eaveM, 2.9, 0.03, 'front eave');
  near(m.faceHeights[f.front.n].ridgeM, 2.9 + 14 * FT, 0.03, 'front ridge');
  near(m.faceHeights[f.dormer.n].ridgeM, 2.9 + 14 * FT, 0.03, 'dormer top at the ridge');
  near(m.faceHeights[f.dormer.n].eaveM, 2.9 + 14 * FT - 12 * FT * 1.5 / 12, 0.03, 'dormer eave');
  near(m.faceHeights[f['garage south'].n].eaveM, 2.4, 0.04, 'garage eave');
  near(m.faceHeights[f.porch.n].eaveM, 2.3 - 8 * FT / 12, 0.05, 'porch eave');
  const st = lib.structureHeights(segs, m.edges, m.faceHeights);
  const ids = x => x.map(n => n.n).sort((a, b) => a - b);
  assert.deepEqual(st.map(x => x.faces), [ids([f.front, f.back, f.dormer]), ids([f['garage south'], f['garage north']]), [f.porch.n]]);
  assert.deepEqual(st.map(x => x.stories), [1, 1, 1]);
  near(st[0].headroomM, 14 * FT, 0.03, 'Cape headroom');
  // A lower roof joined by a valley stays its own structure (Koala's rule): mark the garage not lower and it joins
  // nothing anyway (it meets the house by a step), so take the porch: no join edge either. Faces with no heights
  // are left out.
  const noBack = { ...m.faceHeights };
  delete noBack[f.back.n];
  assert.ok(!lib.structureHeights(segs, m.edges, noBack).some(x => x.faces.includes(f.back.n)));
  // Without surface heights: none.
  const s = setup(CAPE);
  assert.deepEqual(measureRoof({ segments: s.segments, center: s.building.center, box: s.building.box, mask: s.mask, dsm: null }).faceHeights, {});
  // Twin, eaves 5.6 m up: two stories.
  const t = measure(TWIN);
  assert.deepEqual(lib.structureHeights(t.segments.map(x => ({ ...x, lower: false })), t.edges, t.faceHeights).map(x => x.stories), [2]);
  assert.equal(lib.storiesOf(2.4), 1); assert.equal(lib.storiesOf(5.4), 2); assert.equal(lib.storiesOf(8.5), 3); assert.equal(lib.storiesOf(0.5), 1);
});

test('edges carry onOutline and outlineM: the cape\'s outer edges on the outline add up to each face\'s outline length', () => {
  const m = measure(CAPE), f = byName(CAPE, m);
  for (const [name, ft] of Object.entries(CAPE.truth.perimeterByFaceFt)) {
    const on = m.edges.filter(e => e.faces.length === 1 && e.faces[0] === f[name].n).reduce((t, e) => t + e.outlineM, 0) / FT;
    assert.ok(Math.abs(on - ft) <= Math.max(0.6, 0.03 * ft), `${name}: ${on.toFixed(1)} of ${ft} ft`);
  }
  // The dormer's eave sits over the back roof: none of it is the outline; the porch's three outer sides all are.
  assert.ok(m.edges.filter(e => e.faces.includes(f.dormer.n)).every(e => e.outlineM === 0 && e.onOutline === false));
  const porchEave = m.edges.find(e => e.type === 'eave' && e.faces[0] === f.porch.n);
  assert.equal(porchEave.onOutline, true);
  near(porchEave.outlineM, porchEave.planM, 1e-6, 'all of it');
});

test('photo: the color file resampled onto a north-up lat/lng grid, exact to the bounds it reports', async () => {
  // A color file whose red and green are its own column and row (one per 10 cm pixel): any shift shows.
  const base = renderLayers(GABLE.lat, GABLE.lng, { radius: 12, pixel: 0.1, layers: ['rgb'], house: GABLE }).rgb;
  const data = new Uint8Array(base.w * base.h * 3);
  for (let v = 0; v < base.h; v++) for (let u = 0; u < base.w; u++) { const k = (v * base.w + u) * 3; data[k] = u; data[k + 1] = v; data[k + 2] = 99; }
  const tif = encodeGeoTiff({ ...base, data });
  const rgb = await raster.readGeoTiffRgb(tif);
  assert.deepEqual([rgb.w, rgb.h, rgb.bands], [240, 240, 3]);
  assert.deepEqual(rgb.data, data, 'GeoTIFF round trip');
  const want = { sw: GABLE.frame.toLatLng(-9, -7), ne: GABLE.frame.toLatLng(9, 8) };
  const area = photoLib.clipToFile(rgb, want);
  assert.deepEqual(area, { sw: { lat: +want.sw.lat.toFixed(7), lng: +want.sw.lng.toFixed(7) }, ne: { lat: +want.ne.lat.toFixed(7), lng: +want.ne.lng.toFixed(7) } }, 'inside the file: as asked, to 7 places');
  const W = 180, H = 150, px = photoLib.sampleRgb(rgb, area, W, H);
  let worst = 0;
  for (const [i, j] of [[0, 0], [W - 1, 0], [0, H - 1], [W - 1, H - 1], [90, 75], [17, 133], [161, 40]]) {
    const lat = area.ne.lat - (j + 0.5) * (area.ne.lat - area.sw.lat) / H, lng = area.sw.lng + (i + 0.5) * (area.ne.lng - area.sw.lng) / W;
    const p = utm(lat, lng, rgb.zone), u = (p.x - rgb.minX) / rgb.res - 0.5, v = (rgb.maxY - p.y) / rgb.resY - 0.5;
    const k = (j * W + i) * 3;
    worst = Math.max(worst, Math.abs(px[k] - u), Math.abs(px[k + 1] - v));
    assert.equal(px[k + 2], 99);
  }
  assert.ok(worst <= 0.51, `off by ${worst} pixels`);
  // A wish bigger than the file is cut to what the file covers (the UTM file is turned half a degree from north).
  const big = photoLib.clipToFile(rgb, { sw: GABLE.frame.toLatLng(-40, -40), ne: GABLE.frame.toLatLng(40, 40) });
  const corners = [[big.sw.lat, big.sw.lng], [big.sw.lat, big.ne.lng], [big.ne.lat, big.sw.lng], [big.ne.lat, big.ne.lng]];
  for (const [la, ln] of corners) {
    const p = utm(la, ln, rgb.zone);
    assert.ok(p.x >= rgb.minX && p.x <= rgb.minX + rgb.w * rgb.res && p.y <= rgb.maxY && p.y >= rgb.maxY - rgb.h * rgb.resY, 'corner inside the file');
  }
  const side = GABLE.frame.toLocal(big.ne.lat, big.ne.lng)[0] - GABLE.frame.toLocal(big.sw.lat, big.sw.lng)[0];
  assert.ok(side > 23.5 && side <= 24, `${side} m of the file's 24`);
  // The JPEG: size and meters per pixel from the wish and the file's pixel (10 to 25 cm).
  const img = photoLib.renderPhoto(rgb, area);
  assert.equal(img.mime, 'image/jpeg');
  assert.deepEqual(img.bounds, area);
  assert.deepEqual([img.width, img.height], [180, 150]);
  near(img.metersPerPixel, 0.1, 0.005, 'meters per pixel');
  const pic = jpeg.decode(Buffer.from(img.data, 'base64'));
  assert.deepEqual([pic.width, pic.height], [180, 150]);
  assert.equal(photoLib.renderPhoto({ ...rgb, res: 0.5, resY: 0.5 }, area).metersPerPixel, 0.25, 'coarser files are drawn at 25 cm');
  assert.equal(photoLib.renderPhoto({ ...rgb, zone: null }, area), null, 'no UTM: no photo');
});

test('photo area: the house and the buildings near it, with room around, square', () => {
  const m = measure(GABLE);
  const area = photoLib.photoArea({ outline: m.outline, box: m.building.box, others: m.otherBuildings });
  const [x0, y0] = GABLE.frame.toLocal(area.sw.lat, area.sw.lng), [x1, y1] = GABLE.frame.toLocal(area.ne.lat, area.ne.lng);
  near(x1 - x0, y1 - y0, 0.01, 'square');
  // The shed (18 ft west of the house, 10 ft wide) is within 10 m, so it is in, with the 5 m margin.
  near(x0, -48 * FT - photoLib.PHOTO.MARGIN_M, 0.02, 'west edge past the shed');
  near(x1, 20 * FT + photoLib.PHOTO.MARGIN_M, 0.25, 'east edge');
});

test('speed: 800 x 800 grid with 30 faces, decode included, in under 1.5 s', async () => {
  // 15 small gables (30 faces) on one lot, 80 m across at 10 cm pixels.
  const faces = [];
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 3; j++) {
      const x = -100 + i * 50, y = -40 + j * 40;
      faces.push({ name: `s${i}${j}`, poly: [[x - 16, y - 12], [x + 16, y - 12], [x + 16, y], [x - 16, y]], rise: 6, az: 180, ref: [x, y - 12], zRef: 2.8 });
      faces.push({ name: `n${i}${j}`, poly: [[x - 16, y], [x + 16, y], [x + 16, y + 12], [x - 16, y + 12]], rise: 6, az: 0, ref: [x, y + 12], zRef: 2.8 });
    }
  }
  const village = makeHouse({ id: 'village', lat: 39.69, lng: -75.76, rotDeg: 7, quality: 'HIGH', faces });
  const t = trimInsights(insightsFor(village));
  const segments = t.segments.map(s => ({ ...s, rise: riseOf(s.pitchDeg), lowSlope: false }));
  const r = renderLayers(village.lat, village.lng, { radius: 40, pixel: 0.1, layers: ['mask', 'dsm'], house: village });
  assert.equal(r.dsm.w, 800);
  assert.equal(r.dsm.h, 800);
  const maskTif = encodeGeoTiff(r.mask), dsmTif = encodeGeoTiff(r.dsm);
  const t0 = performance.now();
  const [mask, dsm] = await Promise.all([readGeoTiff(maskTif), readGeoTiff(dsmTif)]);
  const m = measureRoof({ segments, center: t.building.center, mask, dsm });
  atticFloor({ building: t.building, segments, outline: m.outline, overhangM: FT });
  const ms = performance.now() - t0;
  assert.equal(m.faces.length, 30);
  assert.equal(m.edges.filter(e => e.type === 'ridge').length, 15);
  assert.ok(ms < 1500, `took ${ms.toFixed(0)} ms`);
  console.log(`# 800x800, 30 faces: ${ms.toFixed(0)} ms`);
});

test('speed: the biggest file (60 m at 10 cm, 1200 x 1200) with 30 faces and its photo, in under 5 s', async () => {
  const faces = [];
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 3; j++) {
      const x = -140 + i * 70, y = -60 + j * 60;
      faces.push({ name: `s${i}${j}`, poly: [[x - 16, y - 12], [x + 16, y - 12], [x + 16, y], [x - 16, y]], rise: 6, az: 180, ref: [x, y - 12], zRef: 2.8 });
      faces.push({ name: `n${i}${j}`, poly: [[x - 16, y], [x + 16, y], [x + 16, y + 12], [x - 16, y + 12]], rise: 6, az: 0, ref: [x, y + 12], zRef: 2.8 });
    }
  }
  const village = makeHouse({ id: 'village', lat: 39.69, lng: -75.76, rotDeg: 7, quality: 'HIGH', faces, color: [80, 80, 90] });
  const t = trimInsights(insightsFor(village));
  const segments = t.segments.map(s => ({ ...s, rise: riseOf(s.pitchDeg), lowSlope: false }));
  const r = renderLayers(village.lat, village.lng, { radius: 60, pixel: 0.1, house: village });
  assert.equal(r.dsm.w, 1200);
  const tifs = [encodeGeoTiff(r.mask), encodeGeoTiff(r.dsm), encodeGeoTiff(r.rgb)];
  const t0 = performance.now();
  const [mask, dsm, rgb] = await Promise.all([readGeoTiff(tifs[0]), readGeoTiff(tifs[1]), raster.readGeoTiffRgb(tifs[2])]);
  const t1 = performance.now();
  const m = measureRoof({ segments, center: t.building.center, box: t.building.box, mask, dsm });
  const t2 = performance.now();
  const img = photoLib.renderPhoto(rgb, photoLib.photoArea({ outline: m.outline, box: t.building.box, others: m.otherBuildings }));
  const t3 = performance.now();
  assert.equal(m.faces.length, 30);
  assert.ok(img.width <= photoLib.PHOTO.MAX_SIDE_PX && img.data.length < 400000, `${img.width} px, ${img.data.length} bytes`);
  const ms = t3 - t0;
  assert.ok(ms < 5000, `took ${ms.toFixed(0)} ms`);
  console.log(`# 1200x1200, 30 faces: read ${(t1 - t0).toFixed(0)} ms, measure ${(t2 - t1).toFixed(0)} ms, photo ${(t3 - t2).toFixed(0)} ms (${img.width}x${img.height}, ${img.data.length} bytes)`);
});
