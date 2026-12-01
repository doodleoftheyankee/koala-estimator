// A stand-in for Google's Geocoding, Solar and Maps Static APIs, built from the synthetic houses in
// dev/houses.js. Dev and tests only: the dev server installs it as globalThis.ROOF_FETCH when MOCK=1.
// It never touches the network.
//
// Addresses: "1 Gable Ln", "2 Hip Rd", "3 Cross Gable Ct", "4 Low Detail Dr" (LOW quality, its surface-heights
// file fails), "5 Twin Ave" (one half of a twin), "6 Flat Roof Plaza" (commercial, low slope everywhere),
// "7 Cape Dormer Way" (Cape with a shed dormer, an attached garage and a porch), "8 Main Row" (the middle of an
// attached commercial row, with a loose building box), "9 Garage Ct" (a house with a detached garage, which is its
// own building at Google: a pin on it finds the garage), "10 Long Ranch Rd" (a 192 ft ranch: data layers over 40 m
// around it). Any other address finds 3 Cross Gable Ct as a partial match. An address containing "404" finds
// nothing (ZERO_RESULTS); one containing "no roof" lands on an empty field, where the Solar API answers 404. An
// address in Canada ("Toronto" or "Ontario") is found there, unless the request is limited to the US
// (components=country:US), as the server's is.
// Like fetch, every route honours init.signal: a request aborted before or while it waits rejects with the
// signal's reason and counts in stats.aborted.

import { HOUSES, EMPTY_FIELD, houseFor, nearestHouse, partAt, insightsFor, renderLayers, colorAtLatLng } from './houses.js';
import { encodeGeoTiff } from './tiff.js';
import { encodePng } from './png.js';
import jpeg from 'jpeg-js';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
const googleError = (status, message, s) => json(status, { error: { code: status, message, status: s } });
const NATIVE_PIXEL = { HIGH: 0.1, MEDIUM: 0.25, LOW: 0.5 };

// Somewhere in Ontario, for the Canadian address the US-only geocode no longer finds.
const ABROAD = { lat: 43.65, lng: -79.38 };

const abortError = signal => signal.reason ?? new DOMException('This operation was aborted', 'AbortError');
// Waits ms, or rejects at once when the signal aborts.
function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(abortError(signal)); return; }
    const t = setTimeout(() => { if (signal) signal.removeEventListener('abort', stop); resolve(); }, ms);
    const stop = () => { clearTimeout(t); reject(abortError(signal)); };
    if (signal) signal.addEventListener('abort', stop, { once: true });
  });
}

// Drawn files and pictures, shared by every mock (the same request always draws the same bytes), the newest 48.
const cache = new Map();
function remember(k, make) {
  if (cache.has(k)) { const v = cache.get(k); cache.delete(k); cache.set(k, v); return v; }
  const v = make();
  cache.set(k, v);
  if (cache.size > 48) cache.delete(cache.keys().next().value);
  return v;
}

const encodeId = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const decodeId = id => { try { return JSON.parse(Buffer.from(id, 'base64url').toString('utf8')); } catch (_) { return null; } };

/**
 * Returns { fetch, calls, stats }. fetch(url, init) answers like Google.
 * opts.fail: { geocode, insights, dataLayers, mask, dsm, rgb, staticmap } -> HTTP status to answer with.
 * opts.throwOn: same names -> throw a network error instead (its message includes the request URL).
 * opts.epsg: projection code written into every GeoTIFF (default: the UTM zone, 32618 here).
 * opts.tiffDelayMs: delay before each GeoTIFF answer (to check that downloads run in parallel).
 * opts.delayMs: { geocode, insights, dataLayers, geoTiff, staticmap } -> delay before that route answers.
 * opts.tweakInsights(insights, house): changes the buildingInsights answer (tests: a wrong box, an extra face).
 * calls: { route, url, aborted } for every request (aborted: the caller's signal stopped it).
 * stats.aborted: how many requests the caller's signal stopped.
 */
export function createMockGoogle(opts = {}) {
  const fail = opts.fail || {}, throwOn = opts.throwOn || {}, delayMs = opts.delayMs || {};
  const calls = [];
  const stats = { tiffInFlight: 0, maxTiffInFlight: 0, aborted: 0 };

  async function mockFetch(input, init = {}) {
    const url = new URL(String(input)), signal = init.signal || null;
    const route = url.pathname.endsWith('/geocode/json') ? 'geocode'
      : url.pathname.endsWith('buildingInsights:findClosest') ? 'insights'
      : url.pathname.endsWith('dataLayers:get') ? 'dataLayers'
      : url.pathname.endsWith('geoTiff:get') ? 'geoTiff'
      : url.pathname.endsWith('/staticmap') ? 'staticmap' : 'unknown';
    const call = { route, url: url.toString(), aborted: false };
    calls.push(call);
    try {
      if (signal && signal.aborted) throw abortError(signal);
      if (delayMs[route]) await wait(delayMs[route], signal);
      return await answer(url, route, signal);
    } catch (e) {
      if (signal && signal.aborted) { call.aborted = true; stats.aborted++; }
      throw e;
    }
  }

  async function answer(url, route, signal) {
    const q = url.searchParams, key = q.get('key');
    let layer = null;
    if (route === 'geoTiff') layer = (decodeId(q.get('id') || '') || {}).l || null;
    const name = layer || route;
    if (throwOn[name]) throw new TypeError(`fetch failed for ${url.toString()}`);
    if (fail[name]) return googleError(fail[name], `Mock failure for ${name}.`, 'MOCK');
    if (route === 'unknown') return googleError(404, 'Not found.', 'NOT_FOUND');
    if (!key) {
      return route === 'geocode' ? json(200, { status: 'REQUEST_DENIED', error_message: 'You must use an API key.', results: [] })
        : googleError(403, 'The request is missing a valid API key.', 'PERMISSION_DENIED');
    }

    if (route === 'geocode') {
      const address = (q.get('address') || '').trim(), usOnly = /(^|\|)country:us(\||$)/i.test(q.get('components') || '');
      if (/404/.test(address)) return json(200, { status: 'ZERO_RESULTS', results: [] });
      const abroad = /\b(toronto|ontario)\b/i.test(address);
      if (abroad && usOnly) return json(200, { status: 'ZERO_RESULTS', results: [] });
      let loc, formatted, type = 'ROOFTOP', types = ['street_address'], partial = false;
      if (abroad) { loc = ABROAD; formatted = `${address.split(',')[0]}, Toronto, ON, Canada`; }
      else if (/no roof/i.test(address)) { loc = EMPTY_FIELD; formatted = `${address}, Newark, DE 19711, USA`; type = 'GEOMETRIC_CENTER'; types = ['route']; }
      else {
        const h = houseFor(address);
        loc = h.frame.toLatLng(0.5, -2); // the address point sits near the front of the house
        formatted = h.address;
        partial = !h.match.test(address); // not one of the mock's houses: Google matched only part of it
      }
      return json(200, {
        status: 'OK',
        results: [{
          formatted_address: formatted, geometry: { location: { lat: loc.lat, lng: loc.lng }, location_type: type }, place_id: 'mock', types,
          ...(partial ? { partial_match: true } : {}),
        }],
      });
    }

    const lat = Number(q.get('location.latitude')), lng = Number(q.get('location.longitude'));
    if (route === 'insights') {
      const h = nearestHouse(lat, lng, 50);
      if (!h) return googleError(404, 'Requested entity was not found.', 'NOT_FOUND');
      const ins = insightsFor(h, partAt(h, lat, lng));
      return json(200, opts.tweakInsights ? opts.tweakInsights(ins, h) : ins);
    }

    if (route === 'dataLayers') {
      const radius = Number(q.get('radiusMeters')), pixel = Number(q.get('pixelSizeMeters') || 0.1);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !(radius > 0)) return googleError(400, 'Invalid request.', 'INVALID_ARGUMENT');
      const h = nearestHouse(lat, lng, 150);
      const quality = h ? h.quality : 'HIGH';
      const p = Math.max(pixel, NATIVE_PIXEL[quality]);
      const base = { lat, lng, r: radius, p };
      const link = l => `https://solar.googleapis.com/v1/geoTiff:get?id=${encodeId({ ...base, l, ...(l === 'dsm' && h && h.dsmFails ? { gone: 1 } : {}) })}`;
      return json(200, {
        imageryDate: h ? h.imageryDate : { year: 2024, month: 5, day: 14 },
        imageryProcessedDate: { year: 2025, month: 1, day: 10 },
        dsmUrl: link('dsm'), rgbUrl: link('rgb'), maskUrl: link('mask'),
        annualFluxUrl: link('flux'), monthlyFluxUrl: link('flux'),
        imageryQuality: quality,
      });
    }

    if (route === 'geoTiff') {
      const id = decodeId(q.get('id') || '');
      if (!id || !['rgb', 'mask', 'dsm'].includes(id.l)) return googleError(404, 'Requested entity was not found.', 'NOT_FOUND');
      if (id.gone) return googleError(404, 'Requested entity was not found.', 'NOT_FOUND');
      stats.tiffInFlight++; stats.maxTiffInFlight = Math.max(stats.maxTiffInFlight, stats.tiffInFlight);
      try {
        if (opts.tiffDelayMs) await wait(opts.tiffDelayMs, signal);
        const body = remember(`${q.get('id')}|${opts.epsg || ''}`, () => {
          // The surface heights come on a slightly bigger grid than the photo and mask, as a check that
          // nothing assumes the files share one grid.
          const r = renderLayers(id.lat, id.lng, { radius: id.r, pixel: id.p, layers: [id.l], dsmPad: 4 })[id.l];
          return encodeGeoTiff(r, { epsg: opts.epsg, noData: id.l === 'dsm' ? -9999 : undefined });
        });
        return new Response(body, { status: 200, headers: { 'content-type': 'image/tiff' } });
      } finally {
        stats.tiffInFlight--;
      }
    }

    if (route === 'staticmap') {
      const [clat, clng] = (q.get('center') || '').split(',').map(Number), zoom = Number(q.get('zoom'));
      const [sw, sh] = (q.get('size') || '640x640').split('x').map(Number), scale = Number(q.get('scale') || 1);
      if (!Number.isFinite(clat) || !Number.isFinite(clng) || !Number.isInteger(zoom)) return new Response('Bad request', { status: 400, headers: { 'content-type': 'text/plain' } });
      const jpg = /^jpg/.test(q.get('format') || '');
      const body = remember(`map|${clat}|${clng}|${zoom}|${sw}|${sh}|${scale}|${jpg}`, () => staticMap(clat, clng, zoom, sw, sh, scale, jpg));
      return new Response(body, { status: 200, headers: { 'content-type': jpg ? 'image/jpeg' : 'image/png' } });
    }
    return googleError(404, 'Not found.', 'NOT_FOUND');
  }

  return { fetch: mockFetch, calls, stats };
}

// A Web Mercator "satellite" picture of the synthetic town, the same layout as Google's static maps: a JPEG for
// format=jpg, else a PNG (Google's default).
function staticMap(lat, lng, zoom, w, h, scale, jpg) {
  const W = w * scale, H = h * scale, world = 256 * 2 ** zoom;
  const sin = Math.sin(lat * Math.PI / 180);
  const cx = (lng + 180) / 360 * world, cy = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world;
  const rgb = new Uint8Array(W * H * 3);
  const lngs = new Float64Array(W);
  for (let i = 0; i < W; i++) lngs[i] = (cx + (i + 0.5) / scale - w / 2) / world * 360 - 180;
  for (let j = 0; j < H; j++) {
    const n = Math.PI - 2 * Math.PI * (cy + (j + 0.5) / scale - h / 2) / world;
    const la = 180 / Math.PI * Math.atan(Math.sinh(n));
    for (let i = 0; i < W; i++) {
      const c = colorAtLatLng(la, lngs[i]), k = (j * W + i) * 3;
      rgb[k] = c[0]; rgb[k + 1] = c[1]; rgb[k + 2] = c[2];
    }
  }
  if (!jpg) return encodePng(W, H, rgb);
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) { rgba[j] = rgb[i]; rgba[j + 1] = rgb[i + 1]; rgba[j + 2] = rgb[i + 2]; rgba[j + 3] = 255; }
  return jpeg.encode({ data: rgba, width: W, height: H }, 85).data;
}

export const MOCK_ADDRESSES = HOUSES.map(h => h.address);
