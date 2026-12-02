// Which part of the aerial photo the frame on screen shows, and how pinch-zoom, pan and a double tap
// change it. The photo is Google's 640 x 640 frame; the frame on screen is `aspect` (height / width)
// as tall as it is wide (square, or shorter on a short phone). A view is the photo point at the
// middle of the frame and the scale `s`: how many times the photo's whole width the frame is wide
// (s = 1 shows the whole width). The fit fills the frame with the roof; the estimator zooms from
// there up to MAX_ZOOM times, and the frame never shows past the photo's edges. Pure.
import { MAP_SIZE } from './lookup';
import { FILL, type FrameBox, type Pt } from './draw';

export interface MapView {
  /** The photo point (640 frame) at the middle of the frame. */
  cx: number;
  cy: number;
  /** The frame is this many times the photo's width wide (1 = the whole width). */
  s: number;
}

/** Zooming in goes this far past the fit. */
export const MAX_ZOOM = 3;
/**
 * The fit enlarges the photo at most this much, so a small house still fills most of the frame on
 * a phone (Google's closest photo shows a small house a fifth of its width). Past about twice the
 * photo is a little soft; the printed report stays at MAX_MAGNIFY.
 */
export const FIT_MAX = 2.5;

const HALF = MAP_SIZE / 2;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** How much of the photo the frame shows (640 frame units). */
export function windowSize(v: Pick<MapView, 's'>, aspect: number): { w: number; h: number } {
  return { w: MAP_SIZE / v.s, h: (MAP_SIZE * aspect) / v.s };
}

/** The view kept on the photo: never smaller than `minS` or bigger than `maxS`, never past the photo's edges. */
export function clampView(v: MapView, aspect: number, minS = 1, maxS = Infinity): MapView {
  const s = clamp(v.s, Math.max(1, minS), Math.max(1, minS, maxS));
  const { w, h } = windowSize({ s }, aspect);
  return {
    s,
    cx: w >= MAP_SIZE ? HALF : clamp(v.cx, w / 2, MAP_SIZE - w / 2),
    cy: h >= MAP_SIZE ? HALF : clamp(v.cy, h / 2, MAP_SIZE - h / 2),
  };
}

/**
 * The view that fills the frame with the roof: its box about FILL of the frame across and down (at
 * most FIT_MAX times the photo, never less than the photo's width), centred on the roof.
 */
export function fitView(box: FrameBox | null, aspect: number, bottom = 0, top = 0): MapView {
  if (!box) return clampView({ cx: HALF, cy: HALF, s: 1 }, aspect);
  const hx = Math.max(1, (box.x1 - box.x0) / 2);
  const hy = Math.max(1, (box.y1 - box.y0) / 2);
  // `bottom`: a share of the frame's height kept clear at its foot (the controls' strip on a short
  // frame); `top`, at its head (the outline editor's size label): the roof fills the rest and is
  // centred in it.
  const b = Math.max(0, bottom);
  const t = Math.max(0, top);
  const clear = Math.min(0.5, b + t);
  const band = 1 - clear;
  const s = clamp(Math.min((FILL * HALF) / hx, (FILL * HALF * aspect * band) / hy), 1, FIT_MAX);
  const { h } = windowSize({ s }, aspect);
  const shift = b + t > 0 ? ((b - t) / (b + t)) * (clear / 2) : 0;
  return clampView({ cx: (box.x0 + box.x1) / 2, cy: (box.y0 + box.y1) / 2 + shift * h, s }, aspect);
}

/** The part of the photo shown, as an SVG viewBox: left, top, width, height (640 frame units). */
export function viewBox(v: MapView, aspect: number): { x: number; y: number; w: number; h: number } {
  const { w, h } = windowSize(v, aspect);
  return { x: v.cx - w / 2, y: v.cy - h / 2, w, h };
}

/** The photo point under a spot of the frame (fx, fy: 0 to 1 across and down the frame). */
export function frameToPhoto(v: MapView, aspect: number, fx: number, fy: number): Pt {
  const b = viewBox(v, aspect);
  return { x: b.x + fx * b.w, y: b.y + fy * b.h };
}

/** Where a photo point is on the frame (0 to 1 across and down; outside that range when off the frame). */
export function photoToFrame(v: MapView, aspect: number, p: Pt): Pt {
  const b = viewBox(v, aspect);
  return { x: (p.x - b.x) / b.w, y: (p.y - b.y) / b.h };
}

/** Zooms by `factor`, keeping the photo point under (fx, fy) where it is (a pinch's middle, a double tap). */
export function zoomAt(v: MapView, aspect: number, factor: number, fx: number, fy: number, minS: number, maxS: number): MapView {
  const p = frameToPhoto(v, aspect, fx, fy);
  const s = clamp(v.s * factor, Math.max(1, minS), Math.max(1, minS, maxS));
  const { w, h } = windowSize({ s }, aspect);
  return clampView({ s, cx: p.x - (fx - 0.5) * w, cy: p.y - (fy - 0.5) * h }, aspect, minS, maxS);
}

/** Moves the photo with a finger: (dfx, dfy) is how far it moved, as a share of the frame's width and height. */
export function panView(v: MapView, aspect: number, dfx: number, dfy: number, minS: number, maxS: number): MapView {
  const { w, h } = windowSize(v, aspect);
  return clampView({ s: v.s, cx: v.cx - dfx * w, cy: v.cy - dfy * h }, aspect, minS, maxS);
}

/** Whether a view is (about) the fit, so a double tap zooms in rather than back out. */
export const atFit = (v: MapView, fit: MapView) => Math.abs(v.s - fit.s) < 0.02 && Math.abs(v.cx - fit.cx) < 1 && Math.abs(v.cy - fit.cy) < 1;
