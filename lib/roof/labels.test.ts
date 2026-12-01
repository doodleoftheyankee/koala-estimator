import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/takeoff.json';
import { mapShapes, type Pt } from './draw';
import { frameScale, midway, pillFaces, pillText, placeEdgeLabels, placePills, PILL_DEFAULTS, segmentHitsRect, type Pill, type PillFace, type PillLayout } from './labels';
import { compactTakeoff, floorPerGround, roofFigures, roundSqft, SQFT_PER_M2, takeoffSchema, type RoofResult } from './lookup';
import { roofStructures, sharedSide } from './structures';

const clone = <T>(v: T): T => structuredClone(v);
const read = (b: unknown): RoofResult => compactTakeoff(takeoffSchema.parse(b));
const elkton = () => read(clone(fixture));
const crossGable = () => read(JSON.parse(readFileSync(join(import.meta.dirname, '__fixtures__', 'roof-takeoff', '3-cross-gable.json'), 'utf8')));
/** The e2e stand-in's "24 Many Faces Ln": the made-up house's faces repeated to 24. */
function manyFaces(): RoofResult {
  const t = clone(fixture) as unknown as { segments: Array<{ n: number }>; faces: Array<{ n: number }> };
  const { segments, faces } = t;
  t.segments = Array.from({ length: 24 }, (_, i) => ({ ...segments[i % segments.length]!, n: i + 1 }));
  t.faces = Array.from({ length: 24 }, (_, i) => ({ ...faces[i % faces.length]!, n: i + 1 }));
  return read(t);
}

/** The photo on a 390 px phone (16 px either side) and a 375 px one. */
const PHONES = [358, 343];

interface Case {
  faces: PillFace[];
  edges: Pt[][];
  outline: Pt[][];
  magnify: number;
}
/** The faces of a result as the Insulation view shows them: grouped by structure and by whether they count. */
function layoutCase(r: RoofResult, grouped = true): Case {
  const shapes = mapShapes(r, r.defaultExcluded);
  const ss = roofStructures(r);
  const out = new Set(r.defaultExcluded);
  const group = (n: number) => `${ss.find((s) => s.faces.includes(n))!.id}:${out.has(n) ? 'out' : 'in'}`;
  return { faces: pillFaces(r, shapes, grouped ? group : undefined), edges: shapes.edges.map((e) => e.pts), outline: shapes.outline, magnify: shapes.magnify };
}
const lay = (c: Case, width: number, zoom = 1): PillLayout => placePills(c.faces, { scale: frameScale(width, c.magnify, zoom), edges: c.edges, outline: c.outline });

/** A pill's box on screen. */
const box = (p: Pill, scale: number) => ({ x0: p.at.x * scale - p.w / 2, x1: p.at.x * scale + p.w / 2, y0: p.at.y * scale - p.h / 2, y1: p.at.y * scale + p.h / 2 });
const lines = (pts: readonly Pt[], closed: boolean): Array<[Pt, Pt]> => {
  const out: Array<[Pt, Pt]> = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push([pts[i]!, pts[i + 1]!]);
  if (closed) out.push([pts.at(-1)!, pts[0]!]);
  return out;
};

/** The promises every layout keeps (`format`: the pill's words, by default its square feet). */
function checkLayout(c: Case, L: PillLayout, scale: number, format: (value: number, faces: readonly number[]) => string = (v) => pillText(v)) {
  const boxes = L.pills.map((p) => box(p, scale));
  // No two pills overlap.
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      expect(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1, `${L.pills[i]!.key} on ${L.pills[j]!.key}`).toBe(false);
    }
  // No pill covers a roof edge or the outline.
  const segs = [...c.edges.flatMap((e) => lines(e, false)), ...c.outline.flatMap((ring) => lines(ring, true))].map(([a, b]): [Pt, Pt] => [
    { x: a.x * scale, y: a.y * scale },
    { x: b.x * scale, y: b.y * scale },
  ]);
  for (const [i, b] of boxes.entries()) for (const [p, q] of segs) expect(segmentHitsRect(p, q, b), `${L.pills[i]!.key} covers a line`).toBe(false);
  // Every face is counted once: in one pill, or hidden.
  const counted = [...L.pills.flatMap((p) => p.faces), ...L.hidden].sort((a, b) => a - b);
  expect(counted).toEqual(c.faces.map((f) => f.n).sort((a, b) => a - b));
  // A pill's number is the sum of its faces, and it sits inside one of them.
  const value = new Map(c.faces.map((f) => [f.n, f.value]));
  for (const p of L.pills) {
    expect(p.value).toBeCloseTo(p.faces.reduce((sum, n) => sum + value.get(n)!, 0), 9);
    expect(p.text).toBe(format(p.value, p.faces));
  }
  // Merged pills only take faces of their own group...
  const groupOf = new Map(c.faces.map((f) => [f.n, f.group ?? `f${f.n}`]));
  for (const p of L.pills) expect(new Set(p.faces.map((n) => groupOf.get(n))).size).toBe(1);
  // ...that touch each other: a pill never puts one part's square feet on another part (review: the
  // cross gable's wing added to a main face's pill). Unless the group is drawn whole (one pill for a part).
  const shape = new Map(c.faces.map((f) => [f.n, f]));
  for (const p of L.pills) {
    if (p.faces.length < 2 || shape.get(p.faces[0]!)!.whole) continue;
    const reached = new Set([p.faces[0]!]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const n of p.faces) {
        if (reached.has(n)) continue;
        if ([...reached].some((m) => sharedSide(shape.get(m)!.pts, shape.get(n)!.pts, 0.5) >= 1)) {
          reached.add(n);
          grew = true;
        }
      }
    }
    expect(reached.size, `pill ${p.key} counts faces ${p.faces.join(', ')}, not all touching`).toBe(p.faces.length);
  }
}

describe('square-feet pills on the photo', () => {
  const fixtures: Array<[string, () => RoofResult]> = [
    ['takeoff.json', elkton],
    ['3-cross-gable', crossGable],
    ['many faces', manyFaces],
  ];
  for (const [name, get] of fixtures) {
    for (const width of PHONES) {
      it(`${name} at 1x on a ${width} px photo: no two pills overlap and none covers an edge`, () => {
        for (const grouped of [true, false]) {
          const c = layoutCase(get(), grouped);
          const L = lay(c, width);
          checkLayout(c, L, frameScale(width, c.magnify));
          expect(L.pills.length).toBeGreaterThan(0);
        }
      });
    }
    it(`${name}: zooming in only shows more pills, keeping the promises`, () => {
      const c = layoutCase(get());
      let before = -1;
      for (const zoom of [1, 1.5, 2, 3]) {
        const L = lay(c, 358, zoom);
        checkLayout(c, L, frameScale(358, c.magnify, zoom));
        const shown = L.pills.length;
        expect(shown).toBeGreaterThanOrEqual(before);
        before = shown;
      }
    });
    it(`${name}: the same layout whatever order the faces come in`, () => {
      const c = layoutCase(get());
      const L = lay(c, 358);
      expect(lay({ ...c, faces: [...c.faces].reverse() }, 358)).toEqual(L);
      expect(lay({ ...c, faces: [...c.faces.slice(2), ...c.faces.slice(0, 2)] }, 358)).toEqual(L);
    });
  }

  it('the made-up house at 1x: a pill per main face, the garage as one pill, the small porch hidden; at 2x every face has its own', () => {
    const c = layoutCase(elkton());
    const one = lay(c, 358);
    expect(one.pills.map((p) => [p.faces, p.text])).toEqual([
      [[1], '800'],
      [[2], '800'],
      [[3, 4], '580'],
    ]);
    expect(one.hidden).toEqual([5]);
    const two = lay(c, 358, 2);
    expect(two.pills.map((p) => [p.faces, p.text])).toEqual([
      [[1], '800'],
      [[2], '800'],
      [[3], '290'],
      [[4], '290'],
      [[5], '160'],
    ]);
    expect(two.hidden).toEqual([]);
    // Ground square feet, so with every face shown the pills add up to the faces seen from above.
    const r = elkton();
    expect(two.pills.reduce((sum, p) => sum + p.value, 0)).toBeCloseTo(r.segments.reduce((sum, s) => sum + s.groundM2 * SQFT_PER_M2, 0), 6);
  });

  // Open issue 3 (wave 1): the photo said a face's size seen from above ("290", the lower roof "580")
  // while the dock and the Garage area used the floor inside the walls (+520). On the photo a face's
  // pill is its share of the floor inside the walls now, so the pills of the faces counted add up to
  // the attic floor in the dock, and tapping a face takes off what its pill says.
  it("on the photo a face's pill is its floor inside the walls: the faces counted add up to the attic floor", () => {
    const r = elkton();
    const shapes = mapShapes(r, [5]);
    for (const overhangIn of [12, 18]) {
      const faces = pillFaces(r, shapes, undefined, floorPerGround(r, overhangIn));
      const f = roofFigures(r, { overhangIn, excluded: [5], unmatchedOut: false });
      const kept = faces.filter((x) => x.n !== 5).reduce((sum, x) => sum + x.value, 0);
      expect(Math.abs(kept - f.floorSqft)).toBeLessThan(2);
      expect(roundSqft(kept)).toBe(roundSqft(f.floorSqft));
    }
    const at12 = pillFaces(r, shapes, undefined, floorPerGround(r, 12));
    expect(roundSqft(at12.filter((x) => x.n === 3 || x.n === 4).reduce((sum, x) => sum + x.value, 0))).toBe(520);
  });

  it('3 Cross Gable at 1x: each main face has its own pill, the wing one of its own (never added to a main face); at 2x each face has its own', () => {
    const c = layoutCase(crossGable());
    for (const width of PHONES) {
      const one = lay(c, width);
      // Face 2's pill is face 2 (was 700 and "1,100" on the two equal halves of the main gable).
      expect(one.pills.find((p) => p.faces.includes(2))!.faces).toEqual([2]);
      for (const p of one.pills) expect(p.faces.some((n) => n <= 2) && p.faces.some((n) => n === 3 || n === 4), `${p.key}: ${p.faces}`).toBe(false);
    }
    expect(lay(c, 358, 2).pills.map((p) => p.faces)).toEqual([[1], [2], [3], [4], [5]]);
  });

  it('a part drawn whole (a lower roof waiting for its answer, a garage) gets one pill for all its faces', () => {
    const c = layoutCase(elkton());
    const whole = { ...c, faces: c.faces.map((f) => (f.n === 3 || f.n === 4 ? { ...f, group: 'f3-4:ask', whole: true } : f)) };
    for (const zoom of [1, 2]) {
      const L = lay(whole, 358, zoom);
      expect(L.pills.filter((p) => p.faces.includes(3) || p.faces.includes(4)).map((p) => [p.key, p.faces, p.text])).toEqual([['g:f3-4:ask', [3, 4], '580']]);
      checkLayout(whole, L, frameScale(358, whole.magnify, zoom));
    }
  });
});

describe('placing one pill', () => {
  // A 200 x 100 face in the frame, at scale 1.
  const square: PillFace = {
    n: 1,
    pts: [
      { x: 100, y: 100 },
      { x: 300, y: 100 },
      { x: 300, y: 200 },
      { x: 100, y: 200 },
    ],
    value: 1966.6,
  };

  it('sits at the face\'s label point when that is clear', () => {
    const L = placePills([square], { scale: 1 });
    expect(L.pills).toEqual([{ key: 'f1', faces: [1], value: 1966.6, text: '1,970', at: { x: 200, y: 150 }, w: 5 * PILL_DEFAULTS.charPx + 2 * PILL_DEFAULTS.padPx, h: PILL_DEFAULTS.heightPx }]);
  });

  it('is nudged off a roof edge running through that point, by as little as it takes', () => {
    const ridge = [
      { x: 100, y: 150 },
      { x: 300, y: 150 },
    ];
    const [p] = placePills([square], { scale: 1, edges: [ridge] }).pills;
    expect(p!.at.x).toBeCloseTo(200, 6);
    // Half the pill's height and the clearance above or below the line.
    expect(Math.abs(p!.at.y - 150)).toBeGreaterThanOrEqual(PILL_DEFAULTS.heightPx / 2 + PILL_DEFAULTS.clearPx);
    expect(Math.abs(p!.at.y - 150)).toBeLessThan(PILL_DEFAULTS.heightPx);
    expect(segmentHitsRect(ridge[0]!, ridge[1]!, box(p!, 1))).toBe(false);
  });

  it('a face too small for a pill is hidden (never added to another face\'s pill); two small touching ones of a group share one', () => {
    const tiny: PillFace = {
      n: 2,
      pts: [
        { x: 300, y: 100 },
        { x: 315, y: 100 },
        { x: 315, y: 115 },
        { x: 300, y: 115 },
      ],
      value: 24,
    };
    const alone = placePills([square, tiny], { scale: 1 });
    expect([alone.pills.map((p) => p.faces), alone.hidden]).toEqual([[[1]], [2]]);
    const grouped = placePills([{ ...square, group: 'main' }, { ...tiny, group: 'main' }], { scale: 1 });
    expect([grouped.pills.map((p) => [p.faces, p.text]), grouped.hidden]).toEqual([[[[1], '1,970']], [2]]);
    // Two small faces of a group that touch (and neither has a pill): one pill for both, inside them.
    const tiny2: PillFace = { ...tiny, n: 3, pts: tiny.pts.map((q) => ({ x: q.x + 15, y: q.y })), value: 26 };
    const pair = placePills([{ ...tiny, group: 'dormer', pts: tiny.pts.map((q) => ({ x: q.x * 2, y: q.y * 2 })) }, { ...tiny2, group: 'dormer', pts: tiny2.pts.map((q) => ({ x: q.x * 2, y: q.y * 2 })) }], { scale: 1, minFacePx: 2000 });
    expect([pair.pills.map((p) => [p.faces, p.text]), pair.hidden]).toEqual([[[[2, 3], '50']], []]);
    // At 4x the small face is big enough for its own pill again.
    expect(placePills([{ ...square, group: 'main' }, { ...tiny, group: 'main' }], { scale: 4 }).pills.map((p) => p.faces)).toEqual([[1], [2]]);
  });

  it('a face with no shape goes at Google\'s middle of the face; one with neither is hidden', () => {
    const L = placePills(
      [
        { n: 1, pts: [], at: { x: 50, y: 50 }, value: 100 },
        { n: 2, pts: [], value: 100 },
      ],
      { scale: 1 },
    );
    expect(L.pills.map((p) => [p.key, p.at])).toEqual([['f1', { x: 50, y: 50 }]]);
    expect(L.hidden).toEqual([2]);
  });

  it('two faces on one spot: the second pill moves beside the first, inside its own face', () => {
    const twin = { ...square, n: 2 };
    const L = placePills([square, twin], { scale: 1 });
    expect(L.pills.length).toBe(2);
    checkLayout({ faces: [square, twin], edges: [], outline: [], magnify: 1 }, L, 1);
  });

  it('a pill frame scale is the photo width over 640, times the magnification and the zoom', () => {
    expect(frameScale(640)).toBe(1);
    expect(frameScale(358, 2, 1.5)).toBeCloseTo((358 / 640) * 3, 12);
    expect(pillText(1966.75)).toBe('1,970');
  });

  it('tells whether a line touches a box', () => {
    const r = { x0: 0, y0: 0, x1: 10, y1: 10 };
    expect(segmentHitsRect({ x: -5, y: 5 }, { x: 15, y: 5 }, r)).toBe(true);
    expect(segmentHitsRect({ x: 2, y: 2 }, { x: 3, y: 3 }, r)).toBe(true);
    expect(segmentHitsRect({ x: -5, y: -5 }, { x: -1, y: 20 }, r)).toBe(false);
    expect(segmentHitsRect({ x: 11, y: -5 }, { x: 11, y: 20 }, r)).toBe(false);
    expect(segmentHitsRect({ x: -5, y: 5 }, { x: 5, y: -5 }, r)).toBe(true);
  });
});

describe('pill words', () => {
  it('can say which faces a pill counts (the numbers on the photo while a part is open)', () => {
    const c = layoutCase(elkton());
    const format = (v: number, faces: readonly number[]) => `${faces.join('+')} · ${pillText(v)}`;
    const L = placePills(c.faces, { scale: frameScale(358, c.magnify), edges: c.edges, outline: c.outline, format });
    for (const p of L.pills) expect(p.text).toBe(format(p.value, p.faces));
    // Longer words make wider pills, still clear of each other and of the lines.
    checkLayout(c, L, frameScale(358, c.magnify), format);
  });
});

describe('the lengths on the roof edges', () => {
  const cg = crossGable();
  const shapes = mapShapes(cg, cg.defaultExcluded);
  const input = shapes.edges.map((e, i) => ({ key: `e${String(i).padStart(3, '0')}`, pts: e.pts, text: `${Math.round(e.ft)} ft` }));

  it('puts a length halfway along its own edge, never two on each other', () => {
    for (const width of PHONES) {
      const scale = frameScale(width, shapes.magnify);
      const labels = placeEdgeLabels(input, { scale });
      expect(labels.length).toBeGreaterThan(0);
      for (const l of labels) {
        const e = input.find((x) => x.key === l.key)!;
        expect(l.at).toEqual(midway(e.pts));
        expect(l.text).toBe(e.text);
      }
      for (let i = 0; i < labels.length; i++)
        for (let j = i + 1; j < labels.length; j++) {
          const a = labels[i]!;
          const b = labels[j]!;
          const apart = Math.abs(a.at.x - b.at.x) * scale >= (a.w + b.w) / 2 || Math.abs(a.at.y - b.at.y) * scale >= (a.h + b.h) / 2;
          expect(apart, `${a.key} on ${b.key}`).toBe(true);
        }
    }
  });

  it('leaves the short edges unlabelled at 1x and labels more as the photo zooms in, whatever the order', () => {
    const scale = frameScale(343, shapes.magnify);
    const at1 = placeEdgeLabels(input, { scale });
    const at3 = placeEdgeLabels(input, { scale: scale * 3 });
    expect(at3.length).toBeGreaterThanOrEqual(at1.length);
    expect(at1.length).toBeLessThan(input.length);
    expect(placeEdgeLabels([...input].reverse(), { scale })).toEqual(at1);
  });

  it('finds the middle of a bent line by its length', () => {
    expect(midway([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 30 }])).toEqual({ x: 10, y: 10 });
    expect(midway([{ x: 5, y: 5 }, { x: 5, y: 5 }])).toBeNull();
  });
});
