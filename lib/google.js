// Server-side calls to Google. The API key stays here and never reaches the browser.
import { timingSafeEqual } from 'node:crypto';

// code (v1.3): a machine-readable reason sent next to the message (CONTRACT.md "Errors").
export class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; if (code) this.code = code; }
}

// The code an error answer carries when the error didn't set one.
const CODE_OF_STATUS = { 400: 'BAD_INPUT', 401: 'NO_ACCESS', 404: 'NOT_FOUND', 429: 'BUSY', 502: 'GOOGLE_ERROR', 504: 'TIMEOUT' };

// The local dev server swaps in mock Google responses through this hook.
const getFetch = () => globalThis.ROOF_FETCH || fetch;

export function query(req) {
  return new URL(req.url, 'http://localhost').searchParams;
}

export function apiKey() {
  const k = process.env.GOOGLE_MAPS_API_KEY;
  if (!k) throw new HttpError(500, 'The server has no GOOGLE_MAPS_API_KEY set. Add it in the hosting settings, then redeploy.', 'NOT_CONFIGURED');
  return k;
}

// Constant-time string compare. A different length is a mismatch.
function sameSecret(got, want) {
  if (typeof got !== 'string' || typeof want !== 'string') return false;
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

// A header or setting, trimmed; empty or missing is null. (A key pasted with a trailing newline still matches.)
const trimmed = v => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s || null;
};
const header = (req, name) => {
  const v = req.headers && req.headers[name];
  return trimmed(Array.isArray(v) ? v[0] : v);
};

// See CONTRACT.md "Auth". The Koala server is the only client and each lookup costs money, so with PARTNER_KEY
// set only a matching x-partner-key gets through: not the old crew access code, not a call with no key.
// A partner key sent to a server without PARTNER_KEY is refused too, so a missing or wrong key shows up at once.
// Only without PARTNER_KEY (local work, the mock) does ACCESS_CODE apply; with neither set the API is open.
export function requireAccess(req) {
  const partner = trimmed(process.env.PARTNER_KEY), code = trimmed(process.env.ACCESS_CODE);
  const sentKey = header(req, 'x-partner-key');
  if (partner || sentKey != null) {
    if (partner && sameSecret(sentKey, partner)) return;
    throw new HttpError(401, sentKey == null ? 'Only the Koala app can use this.' : "The partner key doesn't match.", 'NO_ACCESS');
  }
  if (code && !sameSecret(header(req, 'x-access-code'), code)) throw new HttpError(401, 'This tool needs an access code.', 'NO_ACCESS');
}

// Strips the API key out of anything that might be logged (URLs inside fetch errors, for example).
export function redact(text) {
  let s = String(text);
  const k = process.env.GOOGLE_MAPS_API_KEY;
  if (k) s = s.split(k).join('***');
  return s.replace(/([?&]key=)[^&\s"']+/g, '$1***');
}

export function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

// { error, code } (v1.3: code), plus the place for "no roof data" (e.place).
export function sendError(res, e) {
  if (!e.status) console.error(redact((e && e.stack) || e));
  const body = { error: e.status ? e.message : 'Something went wrong on the server.' };
  body.code = (e.status && e.code) || (e.status ? CODE_OF_STATUS[e.status] || 'GOOGLE_ERROR' : 'SERVER_ERROR');
  if (e.status && e.place) body.place = e.place;
  sendJson(res, e.status || 500, body);
}

export function readLatLng(q) {
  if (!q.has('lat') || !q.has('lng')) return null;
  const lat = Number(q.get('lat')), lng = Number(q.get('lng'));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

/* ---------- talking to Google ---------- */

// signal (v1.3): stops the call when the caller goes away or the deadline passes (api/takeoff.js). The abort's
// reason, an HttpError, is what the call then throws.
export function stopped(signal) {
  const r = signal && signal.reason;
  return r instanceof HttpError ? r : new HttpError(504, 'Google took too long to answer. Try again in a minute.', 'TIMEOUT');
}

async function call(url, what, signal) {
  if (signal && signal.aborted) throw stopped(signal);
  try {
    return await getFetch()(url, signal ? { cache: 'no-store', signal } : { cache: 'no-store' });
  } catch (e) {
    if (signal && signal.aborted) throw stopped(signal);
    console.error(`[google] ${what} unreachable: ${redact((e && e.message) || e)}${e && e.cause ? ` (${redact(e.cause.message || e.cause)})` : ''}`);
    throw new HttpError(502, `Couldn't reach Google for the ${what}. Try again in a minute.`, 'GOOGLE_UNREACHABLE');
  }
}

// Reads a body; an abort while reading is the abort's error.
async function readBody(r, how, signal) {
  try {
    return await r[how]();
  } catch (e) {
    if (signal && signal.aborted) throw stopped(signal);
    throw e;
  }
}

// Turns a Google error into a message a person can act on. The raw message goes to the server log.
async function failure(r, what) {
  const j = await r.json().catch(() => ({}));
  const msg = (j.error && j.error.message) || '';
  console.error(`[google] ${what} failed: HTTP ${r.status} ${redact(msg)}`);
  if (r.status === 404) return what === 'roof lookup'
    ? new HttpError(404, 'Google has no roof data for this spot. Tap the right roof on the image, or measure it from photos.', 'NO_ROOF_DATA')
    : new HttpError(404, "Google's photo for this spot isn't available. Look up the address again.", 'NOT_FOUND');
  if (r.status === 403 || r.status === 401) return new HttpError(502, `Google refused the ${what}. Make sure the Solar API, Geocoding API and Maps Static API are turned on for this key.`, 'GOOGLE_REFUSED');
  if (r.status === 429) return new HttpError(429, 'Google is busy or the daily limit was reached. Try again in a minute.', 'BUSY');
  if (r.status === 400) return new HttpError(400, `Google couldn't use that ${what} request.`, 'GOOGLE_ERROR');
  return new HttpError(502, `Google had a problem with the ${what} (HTTP ${r.status}). Try again in a minute.`, 'GOOGLE_ERROR');
}

async function getJson(url, what, signal) {
  const r = await call(url, what, signal);
  if (!r.ok) throw await failure(r, what);
  return readBody(r, 'json', signal);
}

// The geocode is limited to the US (v1.3), so a typo can't land on a house abroad. Returns the place, plus whether
// Google matched only part of the address (partialMatch) and its result types (["street_address"], ["route"], ...).
export async function geocode(address, key, signal) {
  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  url.searchParams.set('address', address);
  url.searchParams.set('components', 'country:US');
  url.searchParams.set('key', key);
  const j = await getJson(url, 'address lookup', signal);
  if (j.status === 'ZERO_RESULTS' || (j.status === 'OK' && !(j.results && j.results.length))) {
    throw new HttpError(404, "Google couldn't find that address. Check the spelling, or add the town and state.", 'ADDRESS_NOT_FOUND');
  }
  if (j.status !== 'OK') {
    console.error(`[google] geocode status ${j.status}: ${redact(j.error_message || '')}`);
    if (j.status === 'REQUEST_DENIED') throw new HttpError(502, 'Google refused the address lookup. Make sure the Geocoding API is turned on for this key.', 'GOOGLE_REFUSED');
    if (j.status === 'OVER_QUERY_LIMIT') throw new HttpError(429, 'Google is busy or the daily limit was reached. Try again in a minute.', 'BUSY');
    throw new HttpError(502, 'The address lookup failed. Try again in a minute.', 'GOOGLE_ERROR');
  }
  const top = j.results[0], loc = top.geometry.location;
  const types = Array.isArray(top.types) ? top.types.filter(t => typeof t === 'string' && t.length <= 40).slice(0, 10) : [];
  return { address: top.formatted_address, lat: loc.lat, lng: loc.lng, precision: top.geometry.location_type, partialMatch: top.partial_match === true, types };
}

export async function buildingInsights(lat, lng, key, signal) {
  const url = new URL('https://solar.googleapis.com/v1/buildingInsights:findClosest');
  url.searchParams.set('location.latitude', lat.toFixed(7));
  url.searchParams.set('location.longitude', lng.toFixed(7));
  url.searchParams.set('requiredQuality', 'LOW');
  url.searchParams.set('key', key);
  return getJson(url, 'roof lookup', signal);
}

const ll = p => (p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) ? { lat: p.latitude, lng: p.longitude } : null);
const box = b => (b && ll(b.sw) && ll(b.ne) ? { sw: ll(b.sw), ne: ll(b.ne) } : null);
const stats = s => (s ? { areaM2: s.areaMeters2 || 0, groundM2: s.groundAreaMeters2 || 0 } : null);

// Keeps only what the page needs: each roof face's pitch, direction and areas, biggest first.
export function trimInsights(ins) {
  const sp = ins.solarPotential || {};
  const segments = (sp.roofSegmentStats || [])
    .map(s => ({
      pitchDeg: s.pitchDegrees || 0,
      azimuthDeg: s.azimuthDegrees || 0,
      areaM2: (s.stats && s.stats.areaMeters2) || 0,
      groundM2: (s.stats && s.stats.groundAreaMeters2) || 0,
      center: ll(s.center),
      box: box(s.boundingBox),
      heightM: Number.isFinite(s.planeHeightAtCenterMeters) ? s.planeHeightAtCenterMeters : null,
    }))
    .filter(s => s.areaM2 > 0)
    .sort((a, b) => b.groundM2 - a.groundM2)
    .map((s, i) => ({ n: i + 1, ...s }));
  return {
    building: {
      center: ll(ins.center),
      box: box(ins.boundingBox),
      quality: ins.imageryQuality || null,
      imageryDate: ins.imageryDate || null,
      faces: stats(sp.wholeRoofStats),
      whole: stats(sp.buildingStats),
    },
    segments,
  };
}

const idOf = u => { try { return new URL(u).searchParams.get('id'); } catch (_) { return null; } };

// Google's own aerial photo, rooftop mask and surface heights around the building. Returns file ids.
export async function dataLayers(lat, lng, radius, pixel, key, signal) {
  const url = new URL('https://solar.googleapis.com/v1/dataLayers:get');
  url.searchParams.set('location.latitude', lat.toFixed(7));
  url.searchParams.set('location.longitude', lng.toFixed(7));
  url.searchParams.set('radiusMeters', String(radius));
  url.searchParams.set('view', 'IMAGERY_LAYERS');
  url.searchParams.set('requiredQuality', 'LOW');
  url.searchParams.set('pixelSizeMeters', String(pixel));
  url.searchParams.set('key', key);
  const j = await getJson(url, 'measuring photo', signal);
  const rgb = idOf(j.rgbUrl), mask = idOf(j.maskUrl);
  if (!rgb || !mask) throw new HttpError(404, "Google's measuring photo isn't available here.", 'NOT_FOUND');
  return { rgb, mask, dsm: idOf(j.dsmUrl), imageryDate: j.imageryDate || null, quality: j.imageryQuality || null, pixel };
}

export async function geoTiff(id, key, signal) {
  if (!/^[A-Za-z0-9_-]{8,1024}$/.test(id)) throw new HttpError(400, 'Bad photo file id.', 'BAD_INPUT');
  const url = new URL('https://solar.googleapis.com/v1/geoTiff:get');
  url.searchParams.set('id', id);
  url.searchParams.set('key', key);
  const r = await call(url, 'photo file', signal);
  if (!r.ok) throw await failure(r, 'photo file');
  return Buffer.from(await readBody(r, 'arrayBuffer', signal));
}

// A 640x640 satellite image at scale 2 (1280x1280 pixels), centered on the building. A JPEG (v1.3): 3 to 5 times
// smaller than Google's default PNG over a phone's connection.
export async function staticMap(lat, lng, zoom, key) {
  const url = new URL('https://maps.googleapis.com/maps/api/staticmap');
  url.searchParams.set('center', `${lat.toFixed(7)},${lng.toFixed(7)}`);
  url.searchParams.set('zoom', String(zoom));
  url.searchParams.set('size', '640x640');
  url.searchParams.set('scale', '2');
  url.searchParams.set('maptype', 'satellite');
  url.searchParams.set('format', 'jpg');
  url.searchParams.set('key', key);
  const r = await call(url, 'satellite image');
  const type = r.headers.get('content-type') || '';
  if (!r.ok || !type.startsWith('image/')) {
    const text = await r.text().catch(() => '');
    console.error(`[google] static map failed: HTTP ${r.status} ${redact(text.slice(0, 300))}`);
    if (r.status === 403) throw new HttpError(502, 'Google refused the satellite image. Make sure the Maps Static API is turned on for this key.', 'GOOGLE_REFUSED');
    throw new HttpError(502, 'The satellite image did not load.', 'GOOGLE_ERROR');
  }
  return { type, body: Buffer.from(await r.arrayBuffer()) };
}
