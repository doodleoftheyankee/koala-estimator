import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, MAP_GROUNDS, parseHex } from '@/lib/design/contrast';
import { compactTakeoff, EDGE_TYPES, MAP_SIZE, mapFrame, metersBetween, takeoffSchema } from './lookup';
import { cased, EDGE_STYLE, edgeColor, edgeLine, faceAt, insideShape, labelPoint, MAP_COLORS, MAP_LINES, mapShapes, paintRoofMap, satelliteUrl, shapeArea, svgPoints } from './draw';

const house = (name: string) => compactTakeoff(takeoffSchema.parse(JSON.parse(readFileSync(join(import.meta.dirname, '__fixtures__', 'roof-takeoff', `${name}.json`), 'utf8'))));
const r = house('3-cross-gable');

describe('mapShapes', () => {
  it('puts the outline, faces, edges and face numbers on the 640 x 640 photo', () => {
    const s = mapShapes(r, [5]);
    expect(s.zoom).toBe(20);
    expect(s.faces.map((f) => [f.n, f.out])).toEqual([[1, false], [2, false], [3, false], [4, false], [5, true]]);
    expect(s.edges).toHaveLength(r.edges.length);
    expect(s.edges.map((e) => e.type)).toContain('headwall');
    expect(s.labels.map((l) => l.n).sort()).toEqual([1, 2, 3, 4, 5]);
    const inside = (p: { x: number; y: number }) => p.x > 0 && p.x < MAP_SIZE && p.y > 0 && p.y < MAP_SIZE;
    for (const ring of s.outline) expect(ring.every(inside)).toBe(true);
    for (const e of s.edges) expect(e.pts.every(inside)).toBe(true);
    // The building's center is the middle of the photo.
    const middle = s.outline[0]!.reduce((a, p) => ({ x: a.x + p.x / s.outline[0]!.length, y: a.y + p.y / s.outline[0]!.length }), { x: 0, y: 0 });
    expect(Math.abs(middle.x - 320)).toBeLessThan(60);
    expect(Math.abs(middle.y - 320)).toBeLessThan(60);
  });

  it('enlarges a small roof, up to twice, keeping all of it on the photo', () => {
    const s = mapShapes(r, []);
    expect(s.magnify).toBeGreaterThan(1);
    expect(s.magnify).toBeLessThanOrEqual(2);
    const on = (p: { x: number; y: number }) => Math.abs((p.x - 320) * s.magnify) < 320 && Math.abs((p.y - 320) * s.magnify) < 320;
    for (const ring of s.outline) expect(ring.every(on)).toBe(true);
    // A roof that already fills the photo is not enlarged; nothing to draw, nothing enlarged.
    const big = mapShapes({ ...r, outline: [[{ lat: r.center.lat + 0.0004, lng: r.center.lng }, { lat: r.center.lat, lng: r.center.lng + 0.0005 }, { lat: r.center.lat - 0.0004, lng: r.center.lng }]] }, []);
    expect(big.magnify).toBe(1);
    expect(mapShapes({ ...r, outline: [], faces: [], edges: [], segments: [] }, []).magnify).toBe(1);
  });

  it("puts every face's number inside its own face, a notched one too", () => {
    for (const name of ['1-gable', '2-hip', '3-cross-gable', '4-low-detail', '5-twin', '6-flat', '7-cape', '7-cape-pin', '8-main-row']) {
      const s = mapShapes(house(name), []);
      for (const f of s.faces) {
        const at = s.labels.find((l) => l.n === f.n)!.at;
        expect(insideShape(f.pts, at), `${name} face ${f.n}`).toBe(true);
        // and not inside another face
        for (const other of s.faces) if (other.n !== f.n) expect(insideShape(other.pts, at), `${name} face ${f.n} on face ${other.n}`).toBe(false);
      }
    }
  });

  it('finds a point inside an L-shaped face, whose middle is outside it', () => {
    const L = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 100 }, { x: 0, y: 100 }];
    expect(insideShape(L, { x: 34, y: 34 })).toBe(false);
    expect(insideShape(L, labelPoint(L))).toBe(true);
    const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    expect(labelPoint(square)).toEqual({ x: 5, y: 5 });
  });

  it('numbers a face with no shape at Google’s middle of it', () => {
    const s = mapShapes({ ...r, faces: [] }, []);
    expect(s.faces).toEqual([]);
    expect(s.labels.map((l) => l.n)).toEqual([1, 2, 3, 4, 5]);
  });

  it('keeps each edge’s length (feet along the slope) and a box around everything drawn', () => {
    const s = mapShapes(r, []);
    expect(s.edges.every((e) => e.ft > 0)).toBe(true);
    const total = s.edges.reduce((sum, e) => sum + e.ft, 0);
    expect(total).toBeCloseTo(r.edges.reduce((sum, e) => sum + e.lengthM, 0) * 3.28084, 6);
    const b = s.box!;
    for (const p of [...s.outline.flat(), ...s.faces.flatMap((f) => f.pts)]) {
      expect(p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1).toBe(true);
    }
    expect(mapShapes({ ...r, outline: [], faces: [], edges: [], segments: [] }, []).box).toBeNull();
  });

  it('writes SVG points and the photo address', () => {
    expect(svgPoints([{ x: 1, y: 2.25 }, { x: 3.333, y: 4 }])).toBe('1.0,2.3 3.3,4.0');
    expect(satelliteUrl(r)).toBe(`/api/roof/satellite?lat=${r.center.lat}&lng=${r.center.lng}&zoom=20`);
  });
});

describe("Google's own photo on the map (contract 1.3, P2-C)", () => {
  const house13 = (name: string) => compactTakeoff(takeoffSchema.parse(JSON.parse(readFileSync(join(import.meta.dirname, '__fixtures__', 'roof-takeoff', 'v1.3', `${name}.json`), 'utf8'))));

  it('is placed on the 640 frame by its outer edges, and the roof drawn from the same files sits on it', () => {
    for (const name of ['1-gable', '3-cross-gable', '4-low-detail', '7-cape', '9-garage', '10-long-ranch']) {
      const h = house13(name);
      const s = mapShapes(h, []);
      const box = s.photo!;
      const p = h.photo!;
      expect(box.x1).toBeGreaterThan(box.x0);
      expect(box.y1).toBeGreaterThan(box.y0);
      // Every outline point and face corner is on the photo.
      for (const pt of [...s.outline.flat(), ...s.faces.flatMap((f) => f.pts)]) {
        expect(pt.x, name).toBeGreaterThanOrEqual(box.x0);
        expect(pt.x, name).toBeLessThanOrEqual(box.x1);
        expect(pt.y, name).toBeGreaterThanOrEqual(box.y0);
        expect(pt.y, name).toBeLessThanOrEqual(box.y1);
      }
      // Its size on the frame is its pixels times their meters, in the frame's own meters.
      const view = mapFrame(h.center, s.zoom);
      const metersPerUnit = metersBetween(view.toLatLng(0, 320), view.toLatLng(640, 320)) / 640;
      expect(((box.x1 - box.x0) * metersPerUnit) / (p.width * p.metersPerPixel), name).toBeCloseTo(1, 1);
      expect(((box.y1 - box.y0) * metersPerUnit) / (p.height * p.metersPerPixel), name).toBeCloseTo(1, 1);
      // Pixel (i, j)'s centre, by the contract's formula, lands at the same share of the box (Web
      // Mercator is linear in latitude to well under a millimeter over a house lot).
      for (const [i, j] of [[0, 0], [p.width - 1, p.height - 1], [Math.floor(p.width / 3), Math.floor((2 * p.height) / 3)]] as const) {
        const at = view.toPx({
          lng: p.bounds.sw.lng + ((i + 0.5) * (p.bounds.ne.lng - p.bounds.sw.lng)) / p.width,
          lat: p.bounds.ne.lat - ((j + 0.5) * (p.bounds.ne.lat - p.bounds.sw.lat)) / p.height,
        });
        expect(at.x).toBeCloseTo(box.x0 + ((i + 0.5) / p.width) * (box.x1 - box.x0), 3);
        expect(at.y).toBeCloseTo(box.y0 + ((j + 0.5) / p.height) * (box.y1 - box.y0), 3);
      }
    }
  });

  it('is not there for a v1.2 answer (the map photo is the base)', () => {
    expect(mapShapes(r, []).photo).toBeNull();
  });
});

describe('a tap on the photo', () => {
  const s = mapShapes(r, []);
  const face = (n: number) => s.faces.find((f) => f.n === n)!;

  it('hits the face it is inside', () => {
    for (const f of s.faces) expect(faceAt(s.faces, labelPoint(f.pts)), `face ${f.n}`).toBe(f.n);
  });

  it('hits a face just outside it when the finger is within the padding, the nearest one', () => {
    const f = face(1);
    const xs = f.pts.map((p) => p.x);
    const ys = f.pts.map((p) => p.y);
    // A point a little outside the face's box, beside its left side.
    const outside = { x: Math.min(...xs) - 3, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
    if (s.faces.some((g) => insideShape(g.pts, outside))) return; // another face is there (it would win)
    expect(faceAt(s.faces, outside, 0)).toBeNull();
    expect(faceAt(s.faces, outside, 6)).not.toBeNull();
    expect(faceAt(s.faces, { x: -500, y: -500 }, 12)).toBeNull();
  });

  it('picks the smaller face where two shapes overlap, and skips faces with no shape', () => {
    const big = { n: 1, pts: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }] };
    const small = { n: 2, pts: [{ x: 40, y: 40 }, { x: 60, y: 40 }, { x: 60, y: 60 }, { x: 40, y: 60 }] };
    expect(faceAt([big, small], { x: 50, y: 50 })).toBe(2);
    expect(faceAt([big, small], { x: 10, y: 10 })).toBe(1);
    expect(faceAt([{ n: 3, pts: [] }], { x: 0, y: 0 }, 50)).toBeNull();
    expect(shapeArea(big.pts)).toBe(10000);
  });
});

describe('map colours', () => {
  const css = readFileSync(join(import.meta.dirname, '../../app/globals.css'), 'utf8');
  const token = (name: string) => new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(css)?.[1]?.toUpperCase();
  const rgb = (hex: string) => parseHex(hex)!;

  it('are the Daymark roof map tokens in app/globals.css', () => {
    expect(MAP_COLORS.casing).toBe(token('e-casing'));
    for (const k of ['ridge', 'hip', 'valley', 'eave', 'rake', 'break', 'step', 'headwall'] as const) expect(edgeColor(k), k).toBe(token(`e-${k}`));
    expect(MAP_COLORS.casing).toBe(token('face-badge'));
    expect(MAP_COLORS.light).toBe(token('on-face-badge'));
  });

  it('give the eave its own colour, not the white of the outline it runs along, standing out from the casing in every theme', () => {
    expect(edgeColor('eave')).not.toBe(MAP_COLORS.light);
    // Told apart from the outline at a glance (not just a different hex): at least 2:1 between them.
    expect(contrastRatio(rgb(edgeColor('eave')), rgb(MAP_COLORS.light))).toBeGreaterThanOrEqual(2);
    expect(contrastRatio(rgb(edgeColor('eave')), rgb(MAP_COLORS.casing))).toBeGreaterThanOrEqual(4.5);
    // The photo's colours are the same in dark mode: no theme block sets a roof map token again.
    const themed = css.slice(0, css.indexOf('Theme-independent tokens'));
    expect(themed).not.toMatch(/--e-(casing|eave|ridge|hip|valley|rake|break|step|headwall)\s*:/);
    // And it is far enough round the colour wheel from the valley's cyan and the rake's violet.
    const hue = (hex: string) => {
      const [r0, g0, b0] = rgb(hex).map((c) => c / 255) as [number, number, number];
      const max = Math.max(r0, g0, b0);
      const min = Math.min(r0, g0, b0);
      const d = max - min;
      const h = max === r0 ? ((g0 - b0) / d) % 6 : max === g0 ? (b0 - r0) / d + 2 : (r0 - g0) / d + 4;
      return (h * 60 + 360) % 360;
    };
    for (const k of ['valley', 'rake'] as const) expect(Math.abs(hue(edgeColor('eave')) - hue(edgeColor(k))), k).toBeGreaterThanOrEqual(25);
  });

  it('draw every line on the screen and on paper the same way: the casing wider on each side, then the colour', () => {
    expect(cased({ width: 2, casing: 1.5 })).toEqual({ casing: 5, line: 2 });
    // On paper the widths are today's report: edges 5.6 on 10.4, the outline 4 on 8.
    expect(cased(MAP_LINES.print.edge).casing).toBeCloseTo(10.4, 9);
    expect(cased(MAP_LINES.print.edge).line).toBe(5.6);
    expect(cased(MAP_LINES.print.outline)).toEqual({ casing: 8, line: 4 });
    // On screen the Insulation view is calmer than the Edges view: a thinner outline than an edge.
    expect(MAP_LINES.screen.outline.width).toBeLessThan(MAP_LINES.screen.edge.width);
    expect(MAP_LINES.screen.outline.width).toBe(1.5);
    expect(MAP_LINES.screen.edge).toEqual({ width: 2.5, casing: 1.5 });
  });

  it('give every edge type its own colour that stands out from the ink casing', () => {
    expect(new Set(EDGE_TYPES.map(edgeColor)).size).toBe(EDGE_TYPES.length);
    for (const k of EDGE_TYPES) expect(contrastRatio(rgb(edgeColor(k)), rgb(MAP_COLORS.casing)), k).toBeGreaterThanOrEqual(4.5);
    // The casing itself stands out from lawn and shingles (a UI boundary: 3:1).
    for (const ground of Object.values(MAP_GROUNDS)) expect(contrastRatio(rgb(MAP_COLORS.casing), rgb(ground))).toBeGreaterThanOrEqual(3);
    // Face numbers: white on ink.
    expect(contrastRatio(rgb(MAP_COLORS.light), rgb(MAP_COLORS.casing))).toBeGreaterThan(19);
  });

});

// The deferred review finding (wave 1): eave blue and rake violet are nearly the same to someone who
// is red-blind, valley cyan and rake violet to someone green-blind, and ridge red and hip orange to
// both. The palette stays (the printed report and the e2e pin it); each of these edges also differs
// by its line: solid, heavy, long dashes, short dashes or dots, on screen, in the map key and on paper.
describe('edges told apart without colour', () => {
  const READ: ReadonlyArray<(typeof EDGE_TYPES)[number]> = ['eave', 'rake', 'valley', 'ridge', 'hip', 'break'];
  const sig = (k: (typeof EDGE_TYPES)[number]) => `${EDGE_STYLE[k].dash?.join(' ') ?? 'solid'}|${EDGE_STYLE[k].weight}`;

  it('eave, rake, valley, ridge and hip (and a pitch break) each have their own line', () => {
    expect(new Set(READ.map(sig)).size).toBe(READ.length);
    expect(sig('eave')).toBe('solid|1');
    expect(EDGE_STYLE.ridge.dash).toBeNull();
    expect(EDGE_STYLE.ridge.weight).toBeGreaterThanOrEqual(1.5);
    // The pairs that look alike without full colour vision differ most: solid and dashed, dots and dashes.
    for (const [a, b] of [['eave', 'rake'], ['valley', 'rake'], ['ridge', 'hip'], ['eave', 'valley']] as const) expect(sig(a), `${a} / ${b}`).not.toBe(sig(b));
  });

  it('a gap is a gap: square-cut dashes leave at least a line width, dots a line width between them', () => {
    for (const k of EDGE_TYPES) {
      const st = EDGE_STYLE[k];
      if (!st.dash) continue;
      const gaps = st.dash.filter((_, i) => i % 2 === 1);
      const room = st.cap === 'round' ? 2 : 1; // round ends reach half a width into each gap
      for (const g of gaps) expect(g, k).toBeGreaterThanOrEqual(room);
    }
  });

  it('on screen and on paper alike, in the units of each: the width and dashes follow the line', () => {
    const screen = edgeLine('valley', MAP_LINES.screen.edge);
    expect(screen.line).toBe(MAP_LINES.screen.edge.width);
    expect(screen.dash).toEqual(EDGE_STYLE.valley.dash!.map((d) => d * MAP_LINES.screen.edge.width));
    const ridge = edgeLine('ridge', MAP_LINES.print.edge);
    expect(ridge.line).toBeCloseTo(MAP_LINES.print.edge.width * EDGE_STYLE.ridge.weight, 9);
    expect(ridge.casing).toBeCloseTo(ridge.line + 2 * MAP_LINES.print.edge.casing, 9);
    expect(ridge.dash).toBeNull();
    // An eave is drawn as before.
    expect(edgeLine('eave', MAP_LINES.screen.edge)).toEqual({ ...cased(MAP_LINES.screen.edge), dash: null, cap: 'round' });
  });

  it('paint the printed photo with the same lines: the dots of a valley, the heavy ridge', () => {
    const calls: string[] = [];
    const g = new Proxy(
      {},
      {
        get: (_, key) => (typeof key !== 'string' ? () => undefined : (...args: unknown[]) => calls.push(`${key}(${args.map((a) => (Array.isArray(a) ? `[${a.join(' ')}]` : a)).join(',')})`)),
        set: (_, key, value) => (calls.push(`${String(key)}=${value}`), true),
      },
    ) as unknown as CanvasRenderingContext2D;
    const shapes = mapShapes(r, []);
    paintRoofMap(g, 960, shapes, null, {});
    const m = shapes.magnify;
    const valley = edgeLine('valley', MAP_LINES.print.edge);
    expect(calls).toContain(`setLineDash([${valley.dash!.map((d) => d / m).join(' ')}])`);
    expect(calls).toContain(`lineWidth=${edgeLine('ridge', MAP_LINES.print.edge).line / m}`);
  });
});

describe('map colours on paper', () => {
  it('paint the printed photo: ink casing under each line, then its colour', () => {
    const calls: string[] = [];
    const g = new Proxy(
      {},
      {
        get: (_, key) => (key === 'setLineDash' || typeof key !== 'string' ? () => undefined : (...args: unknown[]) => calls.push(`${key}(${args.join(',')})`)),
        set: (_, key, value) => (calls.push(`${String(key)}=${value}`), true),
      },
    ) as unknown as CanvasRenderingContext2D;
    const shapes = mapShapes(r, [5]);
    paintRoofMap(g, 960, shapes, null, { font: 'Archivo' });
    const strokes = calls.filter((c) => c.startsWith('strokeStyle='));
    // The report keeps its edges (the Insulation view is the screen's), with the shared widths.
    expect(strokes.filter((c) => c === `strokeStyle=${edgeColor(shapes.edges[0]!.type)}`).length).toBeGreaterThan(0);
    const m = shapes.magnify;
    expect(calls).toContain(`lineWidth=${cased(MAP_LINES.print.edge).casing / m}`);
    expect(calls).toContain(`lineWidth=${cased(MAP_LINES.print.outline).line / m}`);
    // The first edge: casing, then the edge's colour.
    const at = strokes.indexOf(`strokeStyle=${edgeColor(shapes.edges[0]!.type)}`);
    expect(at).toBeGreaterThan(0);
    expect(strokes[at - 1]).toBe(`strokeStyle=${MAP_COLORS.casing}`);
    expect(calls).toContain(`fillStyle=${MAP_COLORS.casing}`);
    expect(calls.find((c) => c.startsWith('font='))).toMatch(/^font=800 .*px Archivo$/);
  });

  it("print Google's own photo where it sits, over the map photo and under the lines (P2-C)", () => {
    const calls: string[] = [];
    const g = new Proxy(
      {},
      {
        get: (_, key) => (key === 'setLineDash' || typeof key !== 'string' ? () => undefined : (...args: unknown[]) => calls.push(`${key}(${args.map((a) => (typeof a === 'object' ? String((a as { id?: string }).id) : a)).join(',')})`)),
        set: (_, key, value) => (calls.push(`${String(key)}=${value}`), true),
      },
    ) as unknown as CanvasRenderingContext2D;
    const h = compactTakeoff(takeoffSchema.parse(JSON.parse(readFileSync(join(import.meta.dirname, '__fixtures__', 'roof-takeoff', 'v1.3', '9-garage.json'), 'utf8'))));
    const shapes = mapShapes(h, []);
    const b = shapes.photo!;
    paintRoofMap(g, 960, shapes, { id: 'map' } as unknown as CanvasImageSource, { photo: { id: 'ortho' } as unknown as CanvasImageSource });
    const map = calls.indexOf('drawImage(map,0,0,640,640)');
    const ortho = calls.indexOf(`drawImage(ortho,${b.x0},${b.y0},${b.x1 - b.x0},${b.y1 - b.y0})`);
    expect(map).toBeGreaterThan(0);
    expect(ortho).toBeGreaterThan(map);
    expect(calls.findIndex((c) => c.startsWith('stroke('))).toBeGreaterThan(ortho);
    // No photo of its own (a v1.2 answer): only the map photo.
    calls.length = 0;
    paintRoofMap(g, 960, mapShapes(r, []), { id: 'map' } as unknown as CanvasImageSource, { photo: { id: 'ortho' } as unknown as CanvasImageSource });
    expect(calls.filter((c) => c.startsWith('drawImage('))).toEqual(['drawImage(map,0,0,640,640)']);
  });
});
