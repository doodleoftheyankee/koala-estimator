import { describe, expect, it } from 'vitest';
import type { CustomShape, Point } from './geometry';
import { addCorner, moveCorner, outlineCrosses, removeCorner, sketchHit, snapPoint, SKETCH_FT, SKETCH_SQUARES } from './sketch';

const square: Point[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
const closed = (points: Point[], sides: string[] = points.map(() => '')): CustomShape => ({ points, closed: true, sides });

describe('outlineCrosses: the warning while a custom outline is drawn', () => {
  it('an open outline whose sides cross', () => {
    // A bow tie drawn corner by corner: the third side crosses the first.
    expect(outlineCrosses([[0, 0], [10, 10], [10, 0], [0, 10]], false)).toBe(true);
    // The newest side reaching back across the first one.
    expect(outlineCrosses([[0, 0], [10, 0], [10, 10], [5, -5]], false)).toBe(true);
  });

  it('an open outline that does not cross, however it will close', () => {
    expect(outlineCrosses(square, false)).toBe(false);
    expect(outlineCrosses([[0, 0], [10, 0], [10, 10]], false)).toBe(false);
    expect(outlineCrosses([[0, 0], [10, 0]], false)).toBe(false);
    expect(outlineCrosses([], false)).toBe(false);
    // An L drawn so far: the side back to the start is not a side yet.
    expect(outlineCrosses([[0, 0], [20, 0], [20, 10], [10, 10], [10, 20]], false)).toBe(false);
  });

  it('a closed outline crosses through its closing side too', () => {
    expect(outlineCrosses([[0, 0], [10, 10], [10, 0], [0, 10]], true)).toBe(true);
    expect(outlineCrosses(square, true)).toBe(false);
    // Open, the last corner is fine; closing it makes the closing side cross the second side.
    const hook: Point[] = [[0, 0], [10, 5], [10, 10], [20, 15]];
    expect(outlineCrosses(hook, false)).toBe(false);
    expect(outlineCrosses(hook, true)).toBe(true);
  });
});

describe('sketchHit: what a finger on the grid is on', () => {
  it('a corner wins over the sides that meet at it', () => {
    expect(sketchHit(square, true, [9.5, 0.5], 1.5)).toEqual({ kind: 'corner', index: 1 });
    expect(sketchHit(square, true, [0.4, 9.2], 1.5)).toEqual({ kind: 'corner', index: 3 });
  });

  it('a side, with the spot on it nearest the finger', () => {
    expect(sketchHit(square, true, [10.8, 4], 1.5)).toEqual({ kind: 'edge', index: 1, at: [10, 4] });
    // The closing side (corner 3 back to corner 0) is a side once the outline is closed ...
    expect(sketchHit(square, true, [-0.5, 6], 1.5)).toEqual({ kind: 'edge', index: 3, at: [0, 6] });
    // ... and not before.
    expect(sketchHit(square, false, [-0.5, 6], 1.5)).toBeNull();
  });

  it('nothing near: null', () => {
    expect(sketchHit(square, true, [5, 5], 1.5)).toBeNull();
    expect(sketchHit([], false, [5, 5], 1.5)).toBeNull();
  });
});

describe('editing a custom outline', () => {
  it('a corner moves and keeps the typed side lengths', () => {
    const c = closed(square, ['10', '', '', '']);
    const m = moveCorner(c, 2, [12, 10]);
    expect(m.points).toEqual([[0, 0], [10, 0], [12, 10], [0, 10]]);
    expect(m.points).toHaveLength(4);
    expect(m.sides).toEqual(['10', '', '', '']);
    expect(m.closed).toBe(true);
  });

  it('a corner is not moved onto the corner next to it (a side with no length)', () => {
    const c = closed(square);
    expect(moveCorner(c, 2, [10, 0])).toBe(c);
    expect(moveCorner(c, 0, [0, 10])).toBe(c);
  });

  it('a tap on a side adds a corner there; the side it split is blank again', () => {
    const c = closed(square, ['10', '9', '8', '7']);
    const a = addCorner(c, 1, [10, 4]);
    expect(a.points).toEqual([[0, 0], [10, 0], [10, 4], [10, 10], [0, 10]]);
    expect(a.sides).toEqual(['10', '', '', '8', '7']);
    // The closing side splits at the end.
    const b = addCorner(c, 3, [0, 6]);
    expect(b.points).toEqual([[0, 0], [10, 0], [10, 10], [0, 10], [0, 6]]);
    expect(b.sides).toEqual(['10', '9', '8', '', '']);
    // On a corner already there: nothing added.
    expect(addCorner(c, 1, [10, 10])).toBe(c);
  });

  it('a long press deletes a corner; the two sides it joined become one blank side', () => {
    const c = closed([[0, 0], [10, 0], [10, 4], [10, 10], [0, 10]], ['10', '4', '6', '10', '10']);
    const d = removeCorner(c, 2);
    expect(d.points).toEqual(square);
    expect(d.sides).toEqual(['10', '', '10', '10']);
    expect(d.closed).toBe(true);
    // The first corner: the closing side and the first side join.
    const e = removeCorner(closed(square, ['1', '2', '3', '4']), 0);
    expect(e.points).toEqual([[10, 0], [10, 10], [0, 10]]);
    expect(e.sides).toEqual(['2', '3', '']);
  });

  it('a closed outline left with two corners opens again', () => {
    const d = removeCorner(closed([[0, 0], [10, 0], [10, 10]]), 1);
    expect(d.points).toEqual([[0, 0], [10, 10]]);
    expect(d.closed).toBe(false);
  });

  it('an open outline: deleting a corner keeps drawing', () => {
    const d = removeCorner({ points: [[0, 0], [10, 0], [10, 10]], closed: false, sides: [] }, 1);
    expect(d.points).toEqual([[0, 0], [10, 10]]);
    expect(d.closed).toBe(false);
    expect(d.sides).toEqual([]);
  });
});

describe('snapPoint: the grid', () => {
  it('snaps to the nearest square corner, inside the grid', () => {
    expect(snapPoint([3.1, 4.9])).toEqual([4, 4]);
    expect(snapPoint([-3, 60])).toEqual([0, SKETCH_FT * SKETCH_SQUARES]);
  });
});
