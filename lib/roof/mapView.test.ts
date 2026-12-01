import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/takeoff.json';
import { compactTakeoff, takeoffSchema } from './lookup';
import { FILL, mapShapes } from './draw';
import { atFit, clampView, fitView, FIT_MAX, frameToPhoto, MAX_ZOOM, panView, photoToFrame, viewBox, windowSize, zoomAt } from './mapView';

const elkton = () => compactTakeoff(takeoffSchema.parse(structuredClone(fixture)));

describe('the photo view', () => {
  it('fits the roof to about 85% of the frame, centred on it, at most FIT_MAX times the photo', () => {
    const s = mapShapes(elkton(), []);
    const box = s.box!;
    for (const aspect of [1, 0.6]) {
      const v = fitView(box, aspect);
      const b = viewBox(v, aspect);
      // The roof's box is inside the frame, and fills about FILL of it across or down.
      expect(box.x0).toBeGreaterThanOrEqual(b.x - 1e-6);
      expect(box.x1).toBeLessThanOrEqual(b.x + b.w + 1e-6);
      expect(box.y0).toBeGreaterThanOrEqual(b.y - 1e-6);
      expect(box.y1).toBeLessThanOrEqual(b.y + b.h + 1e-6);
      const share = Math.max((box.x1 - box.x0) / b.w, (box.y1 - box.y0) / b.h);
      expect(v.s === FIT_MAX || Math.abs(share - FILL) < 0.01).toBe(true);
      expect(v.s).toBeGreaterThanOrEqual(1);
      expect(v.s).toBeLessThanOrEqual(FIT_MAX);
    }
    // A shorter frame (a short phone) never enlarges more than a square one.
    expect(fitView(box, 0.6).s).toBeLessThanOrEqual(fitView(box, 1).s);
    // Nothing to draw: the whole photo.
    expect(fitView(null, 1)).toEqual({ cx: 320, cy: 320, s: 1 });
  });

  it('never shows past the photo’s edges, and keeps the scale in its range', () => {
    expect(clampView({ cx: 0, cy: 0, s: 2 }, 1)).toEqual({ cx: 160, cy: 160, s: 2 });
    expect(clampView({ cx: 999, cy: 999, s: 2 }, 0.5)).toEqual({ cx: 480, cy: 560, s: 2 });
    expect(clampView({ cx: 100, cy: 100, s: 0.5 }, 1).s).toBe(1);
    expect(clampView({ cx: 320, cy: 320, s: 9 }, 1, 1.5, 4.5).s).toBe(4.5);
    expect(windowSize({ s: 2 }, 0.5)).toEqual({ w: 320, h: 160 });
  });

  it('turns a spot on the frame into a point on the photo and back', () => {
    const v = { cx: 300, cy: 340, s: 1.6 };
    for (const aspect of [1, 0.62]) {
      for (const [fx, fy] of [[0, 0], [0.5, 0.5], [0.72, 0.3], [1, 1]] as const) {
        const p = frameToPhoto(v, aspect, fx, fy);
        const back = photoToFrame(v, aspect, p);
        expect(back.x).toBeCloseTo(fx, 9);
        expect(back.y).toBeCloseTo(fy, 9);
      }
    }
    expect(frameToPhoto(v, 1, 0.5, 0.5)).toEqual({ x: 300, y: 340 });
  });

  it('zooms about the pinch (the point under the fingers stays put), up to MAX_ZOOM past the fit', () => {
    const fit = fitView(mapShapes(elkton(), []).box, 0.7);
    const max = fit.s * MAX_ZOOM;
    const before = frameToPhoto(fit, 0.7, 0.3, 0.6);
    const z = zoomAt(fit, 0.7, 1.8, 0.3, 0.6, fit.s, max);
    expect(z.s).toBeCloseTo(fit.s * 1.8, 9);
    const after = frameToPhoto(z, 0.7, 0.3, 0.6);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    expect(zoomAt(fit, 0.7, 10, 0.5, 0.5, fit.s, max).s).toBeCloseTo(max, 9);
    // Pinching out stops at the fit (picking the right roof may go to the whole photo: minS 1).
    expect(zoomAt(z, 0.7, 0.1, 0.5, 0.5, fit.s, max).s).toBeCloseTo(fit.s, 9);
    expect(zoomAt(z, 0.7, 0.1, 0.5, 0.5, 1, max).s).toBe(1);
    expect(atFit(fit, fit)).toBe(true);
    expect(atFit(z, fit)).toBe(false);
  });

  it('pans with the finger, the photo moving the way the finger does, and stops at its edges', () => {
    const v = { cx: 320, cy: 320, s: 2 };
    const moved = panView(v, 1, 0.25, -0.1, 1, 6);
    // Finger right: the photo moves right, so the middle of the frame shows a point further left.
    expect(moved.cx).toBeCloseTo(320 - 0.25 * 320, 9);
    expect(moved.cy).toBeCloseTo(320 + 0.1 * 320, 9);
    expect(panView(v, 1, 5, 5, 1, 6)).toEqual({ cx: 160, cy: 160, s: 2 });
  });
});

describe('the fit on a short frame (review: the corner chips covered the lower roof and the porch at 375x667)', () => {
  it('keeps a strip at the foot of the frame clear, the roof centred above it', async () => {
    const { fitView: fit, viewBox: vb } = await import('./mapView');
    const box = { x0: 200, y0: 220, x1: 440, y1: 420 };
    const aspect = 187 / 339;
    const plain = fit(box, aspect);
    const strip = 56 / 187;
    const v = fit(box, aspect, strip);
    const b = vb(v, aspect);
    // The roof's foot is above the strip, its top inside the frame, and it is still as big as fits.
    expect((box.y1 - b.y) / b.h).toBeLessThanOrEqual(1 - strip + 1e-9);
    expect((box.y0 - b.y) / b.h).toBeGreaterThanOrEqual(0);
    expect(v.s).toBeLessThan(plain.s);
    expect(v.s).toBeGreaterThan(plain.s * 0.6);
    // No strip: the fit as before.
    expect(fit(box, aspect, 0)).toEqual(plain);
  });
});

// Review (wave 2): the outline editor's size label sits over the top of the photo, so the view
// starts with that much room above the outline: no corner or side label under it.
describe('a view with room kept clear at the top', () => {
  it('fits the box below the share kept clear, and as before with none', () => {
    // A tall outline: it fills the frame from top to bottom unless room is kept.
    const box = { x0: 300, y0: 200, x1: 340, y1: 440 };
    for (const aspect of [1, 0.55]) {
      expect(photoToFrame(fitView(box, aspect), aspect, { x: box.x0, y: box.y0 }).y).toBeLessThan(0.2);
      const v = fitView(box, aspect, 0, 0.2);
      const top = photoToFrame(v, aspect, { x: box.x0, y: box.y0 });
      const bottom = photoToFrame(v, aspect, { x: box.x1, y: box.y1 });
      expect(top.y).toBeGreaterThanOrEqual(0.2);
      expect(bottom.y).toBeLessThanOrEqual(1);
      expect(fitView(box, aspect, 0, 0)).toEqual(fitView(box, aspect));
    }
  });
});
