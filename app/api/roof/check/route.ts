import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { serverEnv } from '@/lib/env';
import { fetchTakeoff, RoofLookupError } from '@/lib/roof/takeoff';

// Self-check for the satellite lookup: GET /api/roof/check?key=<CRON_SECRET> runs one real lookup
// of a fixed spot (downtown Newark, by lat/lng so no address is sent) through Roof Takeoff with the
// partner key, and reports whether it worked and the main numbers. For the owner or support, not
// the field app; each call is a paid Google lookup (about 10 cents). Nothing is logged to roof_lookups.
// It also says which contract answered (1.3 sends Google's own photo and the other buildings).

export const runtime = 'nodejs';
// Longer than the wait on Roof Takeoff (lib/roof/lookup LOOKUP_TIMEOUT_MS, 75 s), itself longer than
// Roof Takeoff's own 60 s, so a slow lookup is reported as Roof Takeoff answered it.
export const maxDuration = 90;

const SPOT = { lat: 39.6831656, lng: -75.7543045 };

function keyMatches(given: string | null, secret: string | null): boolean {
  if (!given || !secret) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: NextRequest) {
  if (!keyMatches(request.nextUrl.searchParams.get('key'), serverEnv.cronSecret())) {
    return NextResponse.json({ error: 'Not allowed' }, { status: 401 });
  }
  const key = serverEnv.roofTakeoffKey();
  const baseUrl = serverEnv.roofTakeoffUrl();
  if (!key) return NextResponse.json({ ok: false, url: baseUrl, error: 'ROOF_TAKEOFF_KEY is not set.' });

  const started = Date.now();
  const seconds = () => Math.round((Date.now() - started) / 100) / 10;
  try {
    const r = await fetchTakeoff(SPOT, { baseUrl, key }, request.signal);
    return NextResponse.json({
      ok: true,
      url: baseUrl,
      seconds: seconds(),
      quality: r.quality,
      imagery: r.imagery,
      faces: r.segments.length,
      footprintSqft: Math.round(r.footprintM2 * 10.7639),
      atticFloorSqft: Math.round(r.takeoff.floorM2 * 10.7639),
      roofSqft: Math.round(r.roofM2 * 10.7639),
      perimeterSource: r.perimeterSource,
      warnings: r.warnings,
      // Contract 1.3 (null from a v1.2 server): which contract answered, Google's own photo, the other buildings.
      contract: r.contract ?? null,
      photo: r.photo ? { width: r.photo.width, height: r.photo.height, metersPerPixel: r.photo.metersPerPixel, kb: Math.round(r.photo.src.length / 1024) } : null,
      otherBuildings: r.otherBuildings ? r.otherBuildings.length : null,
    });
  } catch (e) {
    const err = e instanceof RoofLookupError ? e : null;
    console.error('[roof check] failed', e);
    return NextResponse.json({ ok: false, url: baseUrl, code: err?.code ?? 'failed', error: err?.message ?? String(e), seconds: seconds() });
  }
}
