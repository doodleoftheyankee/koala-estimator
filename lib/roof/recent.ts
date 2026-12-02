// The Roof lookup page's "Recent lookups": finished lookups from roof_lookups (the caller's own; the
// owner's RLS shows everyone's) turned into short rows with the headline numbers. The numbers are
// the ones the lookup opens on (the dock's): the attic floor and roof deck at the usual overhang,
// with a lower roof nobody has answered left out and said as "+520 sq ft lower roof?" (never Roof
// Takeoff's own attic floor, which counts the garage), and with the choices saved with the lookup (a
// traced outline, other buildings, the overhang, the answers) once there are any. They are worked
// out as the lookup finishes and again as its choices are saved (recentSummary, saved by lib/roof/log
// and PATCH /api/roof/[id]), so the list reads summary columns only, never
// the stored results with their faces, outlines and edges (P1-G); a lookup saved before that has
// its result read alone. app/api/roof reads the rows with the person's own client (readRecentRows)
// and maps them here.
import type { SupabaseClient } from '@supabase/supabase-js';
import { addressKey, DEFAULT_OVERHANG_IN, isRoofResult, mainPitch, metersBetween, RESULT_FORMAT, roofFigures, roundSqft, SQFT_PER_M2, type LatLng, type RoofResult, type RoofSegment } from './lookup';
import { tappedTitle } from './roofing';
import { openQuestions, partFloorSqft, roofStructures, startFaces, structureRoles } from './structures';
import { withTrace } from './trace';
import { withBuildings } from './buildings';
import { readChoices, type LookupChoices } from './choices';

/** How many recent lookups the page lists. */
export const RECENT_LIMIT = 10;

/**
 * A roof tapped on the photo has no address of its own. It is titled by the nearest house looked
 * up by its address (the one the estimator was checking, or its neighbour) when that house is
 * this close: a lot or two away.
 */
export const NEAR_M = 60;

/**
 * The columns the list reads: the row's own, three small values of the stored result, and the
 * numbers saved as the lookup finished. Never the result itself (its faces, outline and edges).
 */
export const RECENT_COLUMNS = 'id, created_at, created_by, address, pin_lat, pin_lng, matched:result->address, point:result->point, roof:result->roofM2, summary';
/** The same before migration 20261201000042 (no summary column yet): every listed lookup's numbers come from its result. */
const BEFORE_SUMMARY = RECENT_COLUMNS.replace(', summary', '');

/**
 * What the recent list shows of a lookup, worked out as it finishes and again as its choices are
 * saved (PATCH /api/roof/[id]). Raise SUMMARY_VERSION when openingNumbers changes what it gives: an
 * older summary is then worked out again from its result and its choices (2: with the choices).
 */
export const SUMMARY_VERSION = 2;
export interface RecentSummary {
  v: number;
  atticFloorSqft: number | null;
  deckSqft: number | null;
  lowerRoofSqft: number | null;
  mainPitch: number | null;
}

/** The person's client, or a stand-in (the tests). */
export type RecentDb = Pick<SupabaseClient, 'from'>;

/** One roof_lookups row as GET /api/roof?recent=1 reads it (parts of the stored result only). */
export interface RecentRow {
  id: string;
  created_at: string;
  created_by: string;
  /** The address as typed (null for a spot tapped on the photo). */
  address: string | null;
  pin_lat: number | null;
  pin_lng: number | null;
  /** result.address: the address Google matched. */
  matched: unknown;
  /** result.roofM2 */
  roof: unknown;
  /** The numbers saved as the lookup finished (RecentSummary); missing for one saved before that. */
  summary?: unknown;
  /** The stored result, read only for a listed lookup without a summary: its numbers are worked out from it. */
  result?: unknown;
  /** The choices saved with it, read with the result: the numbers follow them. */
  choices?: unknown;
  /** result.segments (for the pitch when the result isn't one this app reads). */
  segments?: unknown;
  /** result.point: where Google placed the address (or the spot looked up). */
  point?: unknown;
}

export interface RecentLookup {
  id: string;
  lookedUpAt: string;
  /**
   * The address Google matched, the address as typed, or for a roof tapped on the photo "Roof
   * tapped near <the nearest house looked up>" (or "Roof tapped at <lat>, <lng>" with none near).
   */
  label: string;
  /** A roof tapped on the photo (no address). */
  tapped: boolean;
  /** Who looked it up when it wasn't the caller (the owner sees everyone's); null for the caller. */
  by: string | null;
  /** The attic floor the lookup opens on: the usual overhang, lower roofs nobody answered left out. Null when not known. */
  atticFloorSqft: number | null;
  /** The roof deck over that attic floor; null when not known (no faces). */
  deckSqft: number | null;
  /** What the lower roofs nobody has answered add to the attic floor as living space ("+520 sq ft lower roof?"); null when none. */
  lowerRoofSqft: number | null;
  /** The whole roof surface (kept for older copies of the app, which show it). */
  roofSqft: number | null;
  mainPitch: number | null;
}

const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

function pitchOf(segments: unknown): number | null {
  if (!Array.isArray(segments)) return null;
  const ok = segments.filter(
    (s): s is Pick<RoofSegment, 'rise' | 'groundM2'> => !!s && typeof s === 'object' && number((s as RoofSegment).rise) !== null && number((s as RoofSegment).groundM2) !== null,
  );
  return mainPitch(ok as RoofSegment[]);
}

/**
 * The numbers a lookup opens on, as the dock shows them: the attic floor and roof deck with the
 * choices saved with it (the outline traced on the photo, the overhang, the answers about its parts,
 * the faces, the other buildings counted as living space), else at the usual overhang with the
 * starting answers (a lower roof nobody answered is out), and the lower roofs still unanswered by
 * the number the screen says them by (their floor inside the walls). No attic floor or roof deck when
 * the parts left out add up to more than the whole roof (never a bare 0).
 */
export function openingNumbers(google: RoofResult, choices: LookupChoices | null = null): Pick<RecentLookup, 'atticFloorSqft' | 'deckSqft' | 'lowerRoofSqft' | 'mainPitch'> {
  const r = withTrace(google, choices?.trace ?? null, choices?.buildings ?? []);
  const structures = roofStructures(r);
  const roles = structureRoles(r, structures, choices?.roles ?? {});
  const overhangIn = choices?.overhangIn ?? DEFAULT_OVERHANG_IN;
  const house = { overhangIn, rakeIn: choices?.rakeIn ?? null, ...(choices?.faces.house ?? startFaces(r, structures, roles, 'house')) };
  const own = roofFigures(r, house);
  const f = withBuildings(own, choices?.buildings ?? [], 'attic', overhangIn, r);
  const lower = roundSqft(openQuestions(structures, roles).reduce((sum, s) => sum + partFloorSqft(r, s, overhangIn), 0));
  return { atticFloorSqft: own.overLeftOut ? null : f.floorSqft, deckSqft: own.overLeftOut ? null : f.deckSqft, lowerRoofSqft: lower > 0 ? lower : null, mainPitch: f.mainPitch };
}

/** The summary the recent list keeps of a lookup: saved with it as it finishes, and again as its choices are saved. */
export function recentSummary(r: RoofResult, choices: LookupChoices | null = null): RecentSummary {
  return { v: SUMMARY_VERSION, ...openingNumbers(r, choices) };
}

const numberOrNull = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v));
/** A saved summary's numbers, or null when there is none, it is from another version, or it is broken. */
function summaryNumbers(v: unknown): Pick<RecentLookup, 'atticFloorSqft' | 'deckSqft' | 'lowerRoofSqft' | 'mainPitch'> | null {
  if (!v || typeof v !== 'object') return null;
  const s = v as Partial<Record<keyof RecentSummary, unknown>>;
  if (s.v !== SUMMARY_VERSION || ![s.atticFloorSqft, s.deckSqft, s.lowerRoofSqft, s.mainPitch].every(numberOrNull)) return null;
  const r = s as RecentSummary;
  return { atticFloorSqft: r.atticFloorSqft, deckSqft: r.deckSqft, lowerRoofSqft: r.lowerRoofSqft, mainPitch: r.mainPitch };
}

/**
 * The rows the recent list needs, newest first: summary columns only. A listed lookup without a
 * (current) summary, saved before there was one, has its result read on its own; so do all of
 * them while the summary column isn't there yet. Throws the database's message when the rows
 * can't be read.
 */
export async function readRecentRows(db: RecentDb, limit = RECENT_LIMIT): Promise<RecentRow[]> {
  const query = (columns: string) =>
    db.from('roof_lookups').select(columns).eq('status', 'done').eq('result->>format', String(RESULT_FORMAT)).order('created_at', { ascending: false }).limit(limit * 4);
  let { data, error } = await query(RECENT_COLUMNS);
  if (error) ({ data, error } = await query(BEFORE_SUMMARY));
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as RecentRow[];
  const missing = latestPerHouse(rows, limit)
    .filter((r) => !summaryNumbers(r.summary))
    .map((r) => r.id);
  if (!missing.length) return rows;
  const { data: full, error: fullError } = await db.from('roof_lookups').select('id, result, choices').in('id', missing);
  // Listed all the same, without the numbers.
  if (fullError) console.error('[roof] could not read the results of older recent lookups', fullError.message);
  const results = new Map(((full ?? []) as unknown as Array<{ id: string; result: unknown; choices: unknown }>).map((r) => [r.id, r]));
  return rows.map((r) => {
    const got = results.get(r.id);
    return got ? { ...r, result: got.result, choices: got.choices } : r;
  });
}

/** The key of the house a lookup is of: the address Google matched, the address typed, or the spot. */
function houseOf(row: RecentRow): string {
  const matched = matchedOf(row);
  const pin = row.pin_lat !== null && row.pin_lng !== null ? `${row.pin_lat.toFixed(5)},${row.pin_lng.toFixed(5)}` : null;
  return matched ? `a:${addressKey(matched)}` : row.address ? `a:${addressKey(row.address)}` : pin ? `p:${pin}` : `id:${row.id}`;
}

/** Newest first, one row per house (its newest lookup), at most `limit`. */
function latestPerHouse(rows: readonly RecentRow[], limit: number): RecentRow[] {
  const seen = new Set<string>();
  const out: RecentRow[] = [];
  for (const row of [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at))) {
    const house = houseOf(row);
    if (seen.has(house)) continue;
    seen.add(house);
    out.push(row);
    if (out.length >= limit) break;
  }
  return out;
}

function latLng(v: unknown): LatLng | null {
  if (!v || typeof v !== 'object') return null;
  const { lat, lng } = v as Record<string, unknown>;
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

const matchedOf = (row: RecentRow) => (typeof row.matched === 'string' && row.matched.trim() ? row.matched.trim() : null);

/** The address of the house looked up nearest a tapped spot, within NEAR_M; null when none is that close. */
export function nearestHouse(rows: readonly RecentRow[], at: LatLng): string | null {
  let best: { name: string; m: number } | null = null;
  for (const row of rows) {
    const name = matchedOf(row) ?? row.address?.trim() ?? null;
    const p = latLng(row.point);
    if (!name || !p) continue;
    const m = metersBetween(at, p);
    if (m <= NEAR_M && (!best || m < best.m)) best = { name, m };
  }
  return best?.name ?? null;
}

/**
 * Newest first, one row per house (the newest lookup of it), at most `limit`. `names` are the
 * people the caller may see (by profile id); someone else's lookup without a name says "Someone else".
 */
export function recentLookups(rows: readonly RecentRow[], me: string, names: Readonly<Record<string, string>> = {}, limit = RECENT_LIMIT): RecentLookup[] {
  return latestPerHouse(rows, limit).map((row) => {
    const matched = matchedOf(row);
    const roof = number(row.roof);
    const numbers =
      summaryNumbers(row.summary) ??
      (isRoofResult(row.result) ? openingNumbers(row.result, readChoices(row.choices)) : { atticFloorSqft: null, deckSqft: null, lowerRoofSqft: null, mainPitch: pitchOf(row.segments) });
    const spot = row.pin_lat !== null && row.pin_lng !== null ? { lat: row.pin_lat, lng: row.pin_lng } : null;
    const near = !matched && !row.address && spot ? nearestHouse(rows, spot) : null;
    return {
      id: row.id,
      lookedUpAt: row.created_at,
      label: matched ?? row.address ?? (near ? `Roof tapped near ${near}` : spot ? tappedTitle(spot, null) : 'Roof tapped on the photo'),
      tapped: !matched && !row.address,
      by: row.created_by === me ? null : (names[row.created_by] ?? 'Someone else'),
      ...numbers,
      roofSqft: roof === null ? null : roof * SQFT_PER_M2,
    };
  });
}
