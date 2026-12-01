// GET /api/takeoff?address=...   or   /api/takeoff?lat=..&lng=..     optional &overhangIn=12  (v1.3) &image=0 &aroundM=30
// One call does the whole job (see CONTRACT.md): finds the building, reads Google's rooftop mask, surface heights and
// color photo on the server, and returns the roof outline, each face's plan shape, the roof edges, the attic floor,
// and (v1.3) the other buildings on the lot, the roof heights and a small JPEG of the photo.
import {
  HttpError, query, apiKey, requireAccess, sendJson, sendError, readLatLng, redact,
  geocode, buildingInsights, trimInsights, dataLayers, geoTiff,
} from '../lib/google.js';
import {
  measureRoof, atticFloor, outlineScale, faceDefaults, planeHeightOf, untracedFaces, layerSize, riseOf, structureHeights, distanceToOutline,
} from '../lib/takeoff.js';
import { readGeoTiff, readGeoTiffRgb } from '../lib/raster.js';
import { photoArea, renderPhoto } from '../lib/photo.js';

const INCH = 0.0254;
const r7 = v => Math.round(v * 1e7) / 1e7;
const r3 = v => Math.round(v * 1e3) / 1e3;
const r2 = v => Math.round(v * 1e2) / 1e2;
const r1 = v => Math.round(v * 10) / 10;
const ll = p => (p ? { lat: r7(p.lat), lng: r7(p.lng) } : null);
const box = b => (b ? { sw: ll(b.sw), ne: ll(b.ne) } : null);
const stats = s => (s ? { areaM2: r2(s.areaM2), groundM2: r2(s.groundM2) } : null);

export const CONTRACT = '1.3';

// The partner's own deadline for its Google calls, from the start of the request. Koala gives up after 55 s
// (LOOKUP_TIMEOUT_MS) and Vercel stops this function at 60 s (vercel.json), so Google gets 45 s: a slow building lookup
// comes back as this server's 504 "took too long" with time to spare, and slow files are measured without (the
// v1.2 answer for files that didn't load), instead of Koala throwing away a paid lookup.
// Tests shorten it with globalThis.ROOF_DEADLINE_MS.
export const TAKEOFF_DEADLINE_MS = 45000;
const deadlineMs = () => (Number(globalThis.ROOF_DEADLINE_MS) > 0 ? Number(globalThis.ROOF_DEADLINE_MS) : TAKEOFF_DEADLINE_MS);

// An "address" that is only decimal degrees, "39.68347,-75.75039": a map pin. Old Roof Takeoff pin links reach
// Koala's address box this way. Geocoding it as text would measure whatever house Google puts nearest.
const PIN_TEXT = /^(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)$/;

function readInput(q) {
  let address = null, pin = null;
  const raw = q.get('address');
  if (raw != null && raw.trim()) {
    address = raw.trim();
    if (address.length > 200) throw new HttpError(400, 'That address is too long. Use 200 characters or fewer.');
    const m = address.match(PIN_TEXT);
    pin = m && readLatLng(new URLSearchParams({ lat: m[1], lng: m[2] }));
    if (pin) address = null;
  } else if (q.has('lat') || q.has('lng')) {
    pin = readLatLng(q);
    if (!pin) throw new HttpError(400, "That map pin isn't a real spot. Send lat and lng in degrees.");
  } else {
    throw new HttpError(400, 'Enter an address.');
  }
  let overhangIn = 12;
  const o = q.get('overhangIn');
  if (o != null && o.trim() !== '') {
    overhangIn = Number(o);
    if (!Number.isFinite(overhangIn) || overhangIn < 0 || overhangIn > 36) throw new HttpError(400, 'Overhang must be a number of inches from 0 to 36.');
  }
  // v1.3: image=0 (or false) leaves photo.image out and doesn't download the color photo.
  const image = !/^(0|false|no)$/i.test((q.get('image') || '').trim());
  // v1.3: aroundM asks for Google's files at least this far around the building (the rest of the lot).
  let aroundM = null;
  const a = q.get('aroundM');
  if (a != null && a.trim() !== '') {
    aroundM = Number(a);
    if (!Number.isFinite(aroundM) || aroundM < 12 || aroundM > 60) throw new HttpError(400, 'aroundM must be a number of meters from 12 to 60.');
  }
  return { address, pin, overhangIn, image, aroundM };
}

const why = e => redact((e && e.message) || e);
const GONE = 'CLIENT_GONE';
const isGone = e => e && e.code === GONE;

// The place on the wire: v1.2's four fields, then v1.3's.
const placeOut = (p, roofDistanceM) => ({
  address: p.address, lat: r7(p.lat), lng: r7(p.lng), precision: p.precision || null,
  partialMatch: !!p.partialMatch, types: p.types || [],
  ...(roofDistanceM === undefined ? {} : { roofDistanceM }),
});

export default async function handler(req, res) {
  // Google work stops when the caller goes away (Koala's Stop, a closed phone) or at the deadline (v1.3).
  const ac = new AbortController(), signal = ac.signal;
  const timer = setTimeout(() => ac.abort(new HttpError(504, 'Google took too long to answer. Try again in a minute.', 'TIMEOUT')), deadlineMs());
  const gone = () => { if (!res.writableEnded) ac.abort(new HttpError(499, 'The caller went away.', GONE)); };
  if (typeof res.on === 'function') res.on('close', gone);
  // After the deadline, files still downloading are dropped like files that didn't load; a caller that went away
  // stops everything.
  const checkGone = () => { if (signal.aborted && isGone(signal.reason)) throw signal.reason; };
  try {
    requireAccess(req);
    const input = readInput(query(req));
    const key = apiKey();
    const place = input.address ? await geocode(input.address, key, signal) : { address: null, ...input.pin, precision: 'PIN', partialMatch: false, types: [] };
    let insights;
    try {
      insights = await buildingInsights(place.lat, place.lng, key, signal);
    } catch (e) {
      // v1.3: no roof data here still says where "here" is, so Koala can show the spot and offer tracing it.
      if (e.code === 'NO_ROOF_DATA') e.place = placeOut(place);
      throw e;
    }
    const trimmed = trimInsights(insights);
    const b = trimmed.building;
    const building = {
      center: ll(b.center), box: box(b.box), quality: b.quality, imageryDate: b.imageryDate,
      faces: stats(b.faces), whole: stats(b.whole),
    };
    const segments = trimmed.segments.map(s => {
      const rise = riseOf(s.pitchDeg);
      return {
        n: s.n, pitchDeg: r2(s.pitchDeg), azimuthDeg: r2(s.azimuthDeg), areaM2: r2(s.areaM2), groundM2: r2(s.groundM2),
        center: ll(s.center), box: box(s.box), heightM: s.heightM == null ? null : r3(s.heightM),
        rise, lowSlope: rise < 2, lower: false,
      };
    });
    // Each warning has a code (v1.3), in the same order.
    const warnings = [], warningCodes = [];
    const warn = (code, text) => { warnings.push(text); warningCodes.push(code); };
    if (b.quality === 'LOW') warn('LOW_IMAGERY', 'Lower-detail imagery. Check the pitch on site.');
    if (!segments.length) warn('NO_FACES', 'Google found the building but no roof faces on it. Measure this one on site.');
    if (b.whole && b.whole.groundM2 > 0 && b.faces && b.faces.groundM2 / b.whole.groundM2 < 0.9) {
      warn('PARTIAL_FACES', `Google's roof faces cover ${Math.round(b.faces.groundM2 / b.whole.groundM2 * 100)}% of the building. The rest has no pitch data (often small or flat parts), so measure it on site.`);
    }

    // Google's measuring photo: the mask, the surface heights and (v1.3) the color photo are read here.
    const center = building.center || { lat: place.lat, lng: place.lng };
    const { radius, pixel } = layerSize(b, center, input.aroundM);
    let layers = null, mask = null, dsm = null, rgb = null;
    try {
      layers = await dataLayers(center.lat, center.lng, radius, pixel, key, signal);
    } catch (e) {
      if (isGone(e)) throw e;
      console.error(`[takeoff] measuring photo unavailable: ${why(e)}`);
      warn('NO_LAYERS', e.status === 404
        ? "Google has no measuring photo for this spot, so the roof outline and edges aren't measured. The attic floor uses Google's building size."
        : "Google's measuring photo didn't load, so the roof outline and edges aren't measured. The attic floor uses Google's building size. Try again in a minute.");
    }
    if (layers) {
      const load = async (id, read) => {
        if (!id) throw new HttpError(404, 'No file.');
        return read(await geoTiff(id, key, signal));
      };
      const [m, d, c] = await Promise.allSettled([
        load(layers.mask, readGeoTiff), load(layers.dsm, readGeoTiff),
        input.image ? load(layers.rgb, readGeoTiffRgb) : Promise.resolve(null),
      ]);
      checkGone();
      let oddLayout = false;
      if (m.status === 'fulfilled' && m.value.zone) mask = m.value;
      else if (m.status === 'fulfilled') oddLayout = true;
      else {
        console.error(`[takeoff] rooftop mask unavailable: ${why(m.reason)}`);
        warn('NO_OUTLINE', "Google's rooftop outline didn't load, so the roof outline isn't measured. The attic floor uses Google's building size.");
      }
      if (d.status === 'fulfilled' && d.value.zone) dsm = d.value;
      else if (d.status === 'fulfilled') oddLayout = true;
      else {
        console.error(`[takeoff] surface heights unavailable: ${why(d.reason)}`);
        warn('NO_HEIGHTS', "Google's surface heights didn't load, so the face shapes and roof edges (ridges, valleys, eaves) aren't measured.");
      }
      if (oddLayout) warn('ODD_LAYOUT', "Google's files for this spot use a map layout this tool can't read, so some measurements are missing.");
      // The color photo is only for the picture: without it, no picture and no warning.
      if (c.status === 'fulfilled' && c.value && c.value.zone) rgb = c.value;
      else if (c.status === 'rejected') console.error(`[takeoff] color photo unavailable: ${why(c.reason)}`);
    }

    checkGone();
    const measured = measureRoof({ segments, center, box: building.box, mask, dsm });
    if (mask && !measured.outline) warn('NO_OUTLINE', "Couldn't find this roof's outline on Google's photo. The attic floor uses Google's building size.");
    if (measured.outline && dsm && segments.length && !measured.faces.length) warn('NO_FACE_SHAPES', "Couldn't match Google's roof faces to the surface heights, so the edges aren't measured.");

    // Twins and rowhouses (CONTRACT.md): the outline was cut at Google's building box. The attic floor's area is
    // Google's building (its own roof pixels); the outline gives the edge length, scaled when the two disagree.
    if (measured.sharedWallM >= 1) {
      warn('SHARED_WALL', "This roof joins a neighbour's. Only this building is measured; check the shared wall on site.");
    }
    if (outlineScale(building, measured.outline) !== 1) {
      warn('OUTLINE_SCALED', "The traced roof edge doesn't match Google's building size, so the edge length is scaled. Check the attic floor on site.");
    }

    // Default face choices (CONTRACT.md): porches and flat additions out, shed dormers in, lower roofs marked.
    const choice = faceDefaults(segments, planeHeightOf(segments, measured.planeHeights));
    for (const s of segments) s.lower = choice.lower.has(s.n);
    if (choice.mostlyFlat) warn('MOSTLY_FLAT', 'Mostly flat or low-slope roof. Check whether there is an attic at all.');

    if (measured.faces.length && untracedFaces(segments, measured.faces).length) {
      warn('UNTRACED_FACES', 'Some roof faces could not be traced (trees or dormers). Edge lengths may be short.');
    }

    const attic = atticFloor({
      building, segments, outline: measured.outline, overhangM: Math.round(input.overhangIn * INCH * 1e6) / 1e6,
      sharedWallM: measured.sharedWallM, excluded: choice.excluded, perimeterByFaceM: measured.perimeterByFaceM,
    });

    // v1.3 additions.
    const roofDistance = distanceToOutline(measured.outline, place.lat, place.lng);
    const faceHeights = measured.faceHeights;
    const heights = Object.keys(faceHeights).length ? { faces: faceHeights, structures: structureHeights(segments, measured.edges, faceHeights) } : null;
    checkGone();
    let image = null;
    if (rgb) {
      try {
        image = renderPhoto(rgb, photoArea({ outline: measured.outline, box: building.box, others: measured.otherBuildings }));
      } catch (e) {
        console.error(`[takeoff] photo not drawn: ${why(e)}`);
      }
    }

    checkGone();
    sendJson(res, 200, {
      version: 1,
      place: placeOut(place, roofDistance == null ? null : r1(roofDistance)),
      building,
      segments,
      photo: layers ? { rgb: layers.rgb, imageryDate: layers.imageryDate, pixel: layers.pixel, quality: layers.quality, image } : null,
      outline: measured.outline,
      faces: measured.faces,
      edges: measured.edges,
      edgeTotalsM: measured.edgeTotalsM,
      attic,
      warnings,
      contract: CONTRACT,
      warningCodes,
      otherBuildings: measured.otherBuildings,
      heights,
    });
  } catch (e) {
    if (isGone(e) || (signal.aborted && isGone(signal.reason))) {
      // Nobody is listening: no answer, and nothing more is asked of Google.
      console.error('[takeoff] the caller went away; stopped.');
      if (!res.writableEnded && typeof res.destroy === 'function') res.destroy();
      return;
    }
    sendError(res, e);
  } finally {
    clearTimeout(timer);
    if (typeof res.off === 'function') res.off('close', gone);
  }
}
