// The house drawing (components/house/HouseDrawing.tsx: the crew's tech sheet and the customer's
// proposal): every marker is read against a numbered list, so no marker may cover another's number or
// run off the drawing, however many lines sit on one spot. Read from the drawing as it renders (the circles' centres), made-up jobs only.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WORK_SPOTS, type WorkSpot } from '@/lib/jobs/workSpots';
import { HouseDrawing } from './HouseDrawing';

type Marker = { n: number; spot: WorkSpot; slot: number };

/** The markers as drawn: each one's number, centre, and the leader line it has (if any). */
function drawn(markers: Marker[]) {
  const html = renderToStaticMarkup(createElement(HouseDrawing, { markers }));
  return [...html.matchAll(/<g data-marker="(\d+)"[^>]*>(.*?)<\/g>/g)].map((m) => {
    const c = /<circle cx="([\d.]+)" cy="([\d.]+)" r="22"/.exec(m[2]!)!;
    const leader = /<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/.exec(m[2]!);
    return { n: Number(m[1]), x: Number(c[1]), y: Number(c[2]), leader: leader ? leader.slice(1).map(Number) : null };
  });
}

/** n lines on each of these spots, numbered down the work order. */
function lines(spots: readonly WorkSpot[], n: number): Marker[] {
  let k = 0;
  return spots.flatMap((spot) => Array.from({ length: n }, (_, slot) => ({ n: ++k, spot, slot })));
}

const RADIUS = 22;
// The drawing's viewBox is 90 50 620 430: a marker must sit whole inside it.
const inside = (p: { x: number; y: number }) => p.x - RADIUS >= 90 && p.x + RADIUS <= 710 && p.y - RADIUS >= 50 && p.y + RADIUS <= 480;

function closest(ps: ReadonlyArray<{ n: number; x: number; y: number }>) {
  let best = { d: Infinity, pair: '' };
  for (let i = 0; i < ps.length; i++)
    for (let j = i + 1; j < ps.length; j++) {
      const d = Math.hypot(ps[i]!.x - ps[j]!.x, ps[i]!.y - ps[j]!.y);
      if (d < best.d) best = { d, pair: `${ps[i]!.n}&${ps[j]!.n}` };
    }
  return best;
}

describe('the markers on the house', () => {
  it.each(WORK_SPOTS)('up to 6 lines on the %s: no marker over another, none past the edge', (spot) => {
    const ps = drawn(lines([spot], 6));
    expect(ps).toHaveLength(6);
    const c = closest(ps);
    expect(c.d, `markers ${c.pair} are ${c.d.toFixed(1)} apart`).toBeGreaterThanOrEqual(2 * RADIUS + 4);
    for (const p of ps) expect(inside(p), `marker ${p.n} at ${p.x},${p.y}`).toBe(true);
  });

  it('4 lines on every spot at once (44 markers): still none over another, none past the edge', () => {
    const ps = drawn(lines(WORK_SPOTS, 4));
    expect(ps).toHaveLength(WORK_SPOTS.length * 4);
    const c = closest(ps);
    expect(c.d, `markers ${c.pair} are ${c.d.toFixed(1)} apart`).toBeGreaterThanOrEqual(2 * RADIUS + 4);
    for (const p of ps) expect(inside(p), `marker ${p.n} at ${p.x},${p.y}`).toBe(true);
  });

  it("the reviewers' jobs: 3 on the garage, the air sealing and the rim joists, 4 in the attic", () => {
    const ps = drawn([...lines(['attic'], 4), ...lines(['air_sealing'], 3), ...lines(['rim_joist'], 3), ...lines(['garage'], 3)].map((m, i) => ({ ...m, n: i + 1 })));
    const c = closest(ps);
    expect(c.d, `markers ${c.pair} are ${c.d.toFixed(1)} apart`).toBeGreaterThanOrEqual(2 * RADIUS + 4);
    for (const p of ps) expect(inside(p), `marker ${p.n} at ${p.x},${p.y}`).toBe(true);
  });

  it('the first lines keep their places on the drawing; a marker off the house keeps a leader to its spot', () => {
    const ps = drawn(lines(['rim_joist'], 3));
    expect(ps.slice(0, 2).map((p) => [p.x, p.y])).toEqual([
      [124, 398],
      [520, 397],
    ]);
    expect(ps[0]!.leader).not.toBeNull();
    // Further lines on a spot off the house (the rim joists outside the wall, the eaves): each marker
    // sits on its spot, or has a leader that ends there.
    const spots: Array<[WorkSpot, Array<[number, number]>]> = [
      ['rim_joist', [[178, 397]]],
      [
        'baffles',
        [
          [210, 232],
          [590, 232],
        ],
      ],
    ];
    for (const [spot, ends] of spots) {
      for (const p of drawn(lines([spot], 5)).slice(2)) {
        const near = Math.min(...ends.map(([x, y]) => Math.hypot(p.x - x, p.y - y)));
        if (near <= RADIUS + 6) continue;
        expect(p.leader, `${spot} marker ${p.n} at ${p.x},${p.y}`).not.toBeNull();
        expect(ends.some(([x, y]) => p.leader![2] === x && p.leader![3] === y), `${spot} marker ${p.n}'s leader ends on the spot`).toBe(true);
      }
    }
  });
});

describe('the marker whose line is pointed at (hot)', () => {
  const markers: Marker[] = [
    { n: 1, spot: 'attic', slot: 0 },
    { n: 2, spot: 'rim_joist', slot: 0 },
  ];
  const marker = (html: string, n: number) => new RegExp(`<g data-marker="${n}"[^>]*>(.*?)</g>`).exec(html)![0];

  it("on the crew's tech sheet: hi-vis", () => {
    const html = renderToStaticMarkup(createElement(HouseDrawing, { markers, hot: 2 }));
    expect(marker(html, 2)).toContain('data-hot="true"');
    expect(marker(html, 2)).toContain('fill:var(--hivis)');
    expect(marker(html, 1)).toContain('fill:var(--band)');
  });

  it("on the customer's pages (one hi-vis element, the sign button): the band's colours turned over, never hi-vis", () => {
    const html = renderToStaticMarkup(createElement(HouseDrawing, { markers, hot: 2, hotLook: 'band' }));
    const hot = marker(html, 2);
    expect(hot).toContain('data-hot="true"');
    expect(hot).not.toContain('hivis');
    expect(hot).toMatch(/<circle[^>]*style="fill:var\(--on-band\);stroke:var\(--band\)/);
    expect(hot).toMatch(/<text[^>]*style="fill:var\(--band\)/);
    expect(marker(html, 1)).toMatch(/<circle[^>]*style="fill:var\(--band\);stroke:var\(--on-band\)/);
  });
});
