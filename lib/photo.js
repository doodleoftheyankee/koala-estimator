// v1.3 photo.image: Google's own color photo (the Solar RGB GeoTIFF, the same imagery as the rooftop mask and the
// surface heights the roof lines come from) cropped to the house and drawn as a north-up JPEG on a latitude/longitude
// grid, so a client places it by its bounds alone and the lines sit on the roof. Pure: no I/O.
//
// The GeoTIFF is a north-up UTM grid, turned a fraction of a degree from true north (grid convergence: about 0.5
// degrees around Newark, DE), so the picture is resampled (bilinear) rather than cut out: each output pixel's center
// is a latitude and longitude, linear across the picture, looked up in the file. Over the 100 m or so a picture
// covers, Web Mercator is linear in latitude to well under a millimeter, so a Web Mercator map can place it by its
// bounds too.
import jpeg from 'jpeg-js';
import { utm } from './takeoff.js';

export const PHOTO = {
  MARGIN_M: 5,          // room around the house (and the buildings near it), each side
  NEAR_M: 10,           // other buildings this close to the house are in the picture too
  MIN_MPP: 0.1,         // meters per pixel: the file's own pixel, but no finer than this...
  MAX_MPP: 0.25,        // ...and no coarser (lower-detail 50 cm files are drawn at 25 cm)
  MAX_SIDE_PX: 1000,    // longest side; a bigger area gets bigger pixels
  QUALITY: [80, 65, 50],// JPEG quality, stepped down while the picture is over AIM_BYTES
  AIM_BYTES: 400000,    // base64 bytes to stay under (it is usually far less)
  MAX_BYTES: 1500000,   // never send more than this: no picture instead
};

const D2R = Math.PI / 180;
const WGS_A = 6378137, WGS_F = 1 / 298.257223563, E2 = WGS_F * (2 - WGS_F);

// Meters per degree of latitude (north) and of longitude (east) at a latitude.
function metersPerDegree(lat) {
  const phi = lat * D2R, w = 1 - E2 * Math.sin(phi) ** 2;
  return { kN: WGS_A * (1 - E2) / (w * Math.sqrt(w)) * D2R, kE: WGS_A / Math.sqrt(w) * Math.cos(phi) * D2R };
}

/**
 * What the picture should cover: the house's outline and Google's box for it, and the other buildings within
 * PHOTO.NEAR_M of it, with PHOTO.MARGIN_M around, made square. outline: { polys } or null; box: { sw, ne } or null;
 * others: v1.3 otherBuildings. Returns { sw, ne } or null when there is nothing to frame.
 */
export function photoArea({ outline, box, others }) {
  const pts = [];
  if (outline && outline.polys) for (const r of outline.polys) pts.push(...r);
  if (box && box.sw && box.ne) pts.push(box.sw, box.ne);
  if (!pts.length) return null;
  for (const b of others || []) if (b.distanceM != null && b.distanceM <= PHOTO.NEAR_M) for (const r of b.polys) pts.push(...r);
  let s = Infinity, n = -Infinity, w = Infinity, e = -Infinity;
  for (const p of pts) { s = Math.min(s, p.lat); n = Math.max(n, p.lat); w = Math.min(w, p.lng); e = Math.max(e, p.lng); }
  const { kN, kE } = metersPerDegree((s + n) / 2);
  const half = Math.max((n - s) * kN, (e - w) * kE) / 2 + PHOTO.MARGIN_M;
  const cLat = (s + n) / 2, cLng = (w + e) / 2;
  return { sw: { lat: cLat - half / kN, lng: cLng - half / kE }, ne: { lat: cLat + half / kN, lng: cLng + half / kE } };
}

// UTM of a latitude/longitude for the file, and the file's corners.
const utmOf = (rgb, lat, lng) => utm(lat, lng, rgb.zone);
function fileBox(rgb) {
  return { x0: rgb.minX, x1: rgb.minX + rgb.w * rgb.res, y0: rgb.maxY - rgb.h * rgb.resY, y1: rgb.maxY };
}

/**
 * The wished-for area cut to what the file covers, to 7 decimal places (about 1 cm). The file's edges are not quite
 * north-south in latitude and longitude, so each side settles where its tighter corner is just inside the file
 * (never past the wish), and a side that moved is rounded inward.
 */
export function clipToFile(rgb, want) {
  if (!rgb || !rgb.zone || !want) return null;
  const fb = fileBox(rgb), pad = 1e-4; // a tenth of a millimeter inside
  const W0 = want.sw.lng, E0 = want.ne.lng, S0 = want.sw.lat, N0 = want.ne.lat;
  let s = S0, n = N0, w = W0, e = E0;
  const { kN, kE } = metersPerDegree((s + n) / 2);
  // How far each corner is past each side of the file (meters; negative: inside by that much).
  const over = (lat, lng) => { const p = utmOf(rgb, lat, lng); return { w: fb.x0 - p.x, e: p.x - fb.x1, s: fb.y0 - p.y, n: p.y - fb.y1 }; };
  // The sides barely depend on each other (the file is turned half a degree), so this settles in a few passes.
  for (let pass = 0; pass < 30; pass++) {
    const sw = over(s, w), se = over(s, e), nw = over(n, w), ne = over(n, e);
    const w2 = Math.max(W0, w + (Math.max(sw.w, nw.w) + pad) / kE), e2 = Math.min(E0, e - (Math.max(se.e, ne.e) + pad) / kE);
    const s2 = Math.max(S0, s + (Math.max(sw.s, se.s) + pad) / kN), n2 = Math.min(N0, n - (Math.max(nw.n, ne.n) + pad) / kN);
    const still = Math.abs(w2 - w) + Math.abs(e2 - e) + Math.abs(s2 - s) + Math.abs(n2 - n) < 1e-10;
    w = w2; e = e2; s = s2; n = n2;
    if (still) break;
  }
  if (!(n > s && e > w)) return null;
  const up = v => Math.ceil(v * 1e7) / 1e7, down = v => Math.floor(v * 1e7) / 1e7, near = v => Math.round(v * 1e7) / 1e7;
  return {
    sw: { lat: (s > S0 ? up : near)(s), lng: (w > W0 ? up : near)(w) },
    ne: { lat: (n < N0 ? down : near)(n), lng: (e < E0 ? down : near)(e) },
  };
}

/**
 * The file's colors on a width x height grid that is linear in latitude and longitude across `bounds`
 * (pixel (i, j)'s center is at i + 0.5, j + 0.5 of it, row 0 at the north). Bilinear, edges held. Returns RGB bytes.
 */
export function sampleRgb(rgb, bounds, width, height) {
  const { sw, ne } = bounds;
  // UTM at the four corners; UTM is bilinear in latitude and longitude to well under a millimeter over a house lot.
  const c00 = utmOf(rgb, ne.lat, sw.lng), c10 = utmOf(rgb, ne.lat, ne.lng), c01 = utmOf(rgb, sw.lat, sw.lng), c11 = utmOf(rgb, sw.lat, ne.lng);
  const out = new Uint8Array(width * height * 3), src = rgb.data, W = rgb.w, H = rgb.h;
  for (let j = 0; j < height; j++) {
    const t = (j + 0.5) / height;
    const lx0 = c00.x + (c01.x - c00.x) * t, ly0 = c00.y + (c01.y - c00.y) * t;
    const lx1 = c10.x + (c11.x - c10.x) * t, ly1 = c10.y + (c11.y - c10.y) * t;
    for (let i = 0; i < width; i++) {
      const s = (i + 0.5) / width, x = lx0 + (lx1 - lx0) * s, y = ly0 + (ly1 - ly0) * s;
      // continuous pixel coordinates; pixel u's center is at u + 0.5
      const fu = Math.min(W - 1, Math.max(0, (x - rgb.minX) / rgb.res - 0.5)), fv = Math.min(H - 1, Math.max(0, (rgb.maxY - y) / rgb.resY - 0.5));
      const u0 = Math.floor(fu), v0 = Math.floor(fv), u1 = Math.min(W - 1, u0 + 1), v1 = Math.min(H - 1, v0 + 1), a = fu - u0, b = fv - v0;
      const k00 = (v0 * W + u0) * 3, k10 = (v0 * W + u1) * 3, k01 = (v1 * W + u0) * 3, k11 = (v1 * W + u1) * 3, o = (j * width + i) * 3;
      for (let c = 0; c < 3; c++) {
        out[o + c] = Math.round((src[k00 + c] * (1 - a) + src[k10 + c] * a) * (1 - b) + (src[k01 + c] * (1 - a) + src[k11 + c] * a) * b);
      }
    }
  }
  return out;
}

/**
 * The picture: { mime: 'image/jpeg', data (base64), width, height, bounds: { sw, ne }, metersPerPixel } or null (no
 * UTM file, nothing to frame, or too big). rgb: lib/raster.js readGeoTiffRgb; want: photoArea().
 */
export function renderPhoto(rgb, want) {
  if (!rgb || !rgb.zone || !want) return null;
  const bounds = clipToFile(rgb, want);
  if (!bounds) return null;
  const { kN, kE } = metersPerDegree((bounds.sw.lat + bounds.ne.lat) / 2);
  const wM = (bounds.ne.lng - bounds.sw.lng) * kE, hM = (bounds.ne.lat - bounds.sw.lat) * kN;
  let mpp = Math.min(PHOTO.MAX_MPP, Math.max(PHOTO.MIN_MPP, Math.min(rgb.res, rgb.resY)));
  mpp = Math.max(mpp, Math.max(wM, hM) / PHOTO.MAX_SIDE_PX);
  const width = Math.max(1, Math.round(wM / mpp)), height = Math.max(1, Math.round(hM / mpp));
  const px = sampleRgb(rgb, bounds, width, height);
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, k = 0; i < px.length; i += 3, k += 4) { rgba[k] = px[i]; rgba[k + 1] = px[i + 1]; rgba[k + 2] = px[i + 2]; rgba[k + 3] = 255; }
  let data = '';
  for (const q of PHOTO.QUALITY) {
    data = Buffer.from(jpeg.encode({ data: rgba, width, height }, q).data).toString('base64');
    if (data.length <= PHOTO.AIM_BYTES) break;
  }
  if (data.length > PHOTO.MAX_BYTES) return null;
  return { mime: 'image/jpeg', data, width, height, bounds, metersPerPixel: Math.round((wM / width + hM / height) / 2 * 1000) / 1000 };
}
