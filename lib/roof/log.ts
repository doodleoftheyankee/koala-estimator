// The roof_lookups rows the satellite lookup route (app/api/roof) reads and writes with the service
// role: finding a finished lookup of the same house to use again, marking a paid lookup done, the
// house check and the choices saved with a lookup, and a New lookup of the same house keeping the
// check. Google's own photo of the house (contract 1.3, up to a few hundred KB) is kept in its own
// column, not in the result, so the recent list and the reuse checks, which read many results, stay
// light; it is put back on the one result sent to the phone. No server-only import, so the tests can
// hand it a stand-in client.
import type { SupabaseClient } from '@supabase/supabase-js';
import { matchedKey } from './address';
import { readCheck, readChoices, type LookupCheck, type LookupChoices } from './choices';
import { sameHouse } from './geometry';
import { addressKey, isOrthoPhoto, isRoofResult, pickSaved, pinBox, REUSE_HOURS, type LatLng, type OrthoPhoto, type RoofResult, type SavedLookup } from './lookup';
import { recentSummary } from './recent';

export type LookupDb = Pick<SupabaseClient, 'from'>;

/**
 * The keys a typed address can be found by: as typed, and the way an estimate made from it would
 * send it (a Google-style address with ", USA", a ZIP+4 or "DE, 19711" comes to the same key).
 */
export function reuseKeys(address: string): string[] {
  const key = addressKey(address);
  const norm = matchedKey({ address });
  return norm && norm !== key ? [key, norm] : [key];
}

/**
 * The newest finished lookup of this address or pin from the last day, or null. An address is
 * matched as typed first, then against the address Google matched. A check that fails is logged
 * and the next one tried (the matched-address column may not be there yet).
 */
export async function savedLookup(db: LookupDb, address: string | null, pin: LatLng | null) {
  const since = new Date(Date.now() - REUSE_HOURS * 60 * 60 * 1000).toISOString();
  const recent = () => db.from('roof_lookups').select('id, created_at, result, pin_lat, pin_lng').eq('status', 'done').gte('created_at', since);
  const queries = [];
  if (address !== null) {
    const keys = reuseKeys(address);
    queries.push(recent().in('address_key', keys), recent().in('matched_key', keys));
  } else if (pin) {
    const { dLat, dLng } = pinBox(pin);
    queries.push(recent().gte('pin_lat', pin.lat - dLat).lte('pin_lat', pin.lat + dLat).gte('pin_lng', pin.lng - dLng).lte('pin_lng', pin.lng + dLng));
  }
  for (const q of queries) {
    const { data, error } = await q.order('created_at', { ascending: false }).limit(5);
    if (error) {
      console.error('[roof] could not check for a saved lookup', error.message);
      continue;
    }
    const saved = pickSaved((data ?? []) as SavedLookup[], pin);
    if (saved) return { ...saved, result: await withPhoto(db, saved.id, saved.result) };
  }
  return null;
}

/**
 * The photo kept with a finished lookup, or null: none (a v1.2 answer, or a lookup from before),
 * one this app can't show, or the column isn't there yet. `db` decides who may read it: the service
 * role for a lookup used again (its result is sent too), the person's own client for a saved one.
 */
export async function lookupPhoto(db: LookupDb, lookupId: string): Promise<OrthoPhoto | null> {
  const { data, error } = await db.from('roof_lookups').select('photo').eq('id', lookupId).limit(1);
  if (error) {
    console.error('[roof] could not read the photo of a saved lookup', error.message);
    return null;
  }
  const photo = (data as Array<{ photo?: unknown }> | null)?.[0]?.photo;
  return isOrthoPhoto(photo) ? photo : null;
}

/** A saved result with its photo put back, when it has one. */
export async function withPhoto(db: LookupDb, lookupId: string, result: RoofResult): Promise<RoofResult> {
  const photo = await lookupPhoto(db, lookupId);
  return photo ? { ...result, photo } : result;
}

/**
 * Marks a paid lookup done with its result, then adds Google's own photo, the key of the address
 * Google matched and the numbers the recent list shows (lib/roof/recent recentSummary) on their own,
 * so the lookup is still saved (and used again) if those columns aren't there yet; when that fails,
 * each is tried alone, so one missing column doesn't lose the other. False when the result itself
 * could not be saved.
 */
export async function finishLookup(db: LookupDb, lookupId: string, result: RoofResult): Promise<boolean> {
  const { photo, ...kept } = result;
  const { error } = await db.from('roof_lookups').update({ status: 'done', result: kept }).eq('id', lookupId);
  if (error) {
    console.error('[roof] could not log the lookup', error.message);
    return false;
  }
  // On its own, so the lookup is still saved (without its photo) if that column isn't there yet.
  if (photo) {
    const { error: photoError } = await db.from('roof_lookups').update({ photo }).eq('id', lookupId);
    if (photoError) console.error('[roof] could not save the photo (is migration 20261201000005 applied?)', photoError.message);
  }
  const key = matchedKey(result);
  const summary = recentSummary(result);
  const { error: bothError } = await db
    .from('roof_lookups')
    .update({ summary, ...(key === null ? {} : { matched_key: key }) })
    .eq('id', lookupId);
  if (!bothError) return true;
  if (key !== null) {
    const { error: keyError } = await db.from('roof_lookups').update({ matched_key: key }).eq('id', lookupId);
    if (keyError) console.error('[roof] could not save the matched address (is migration 20261118000001 applied?)', keyError.message);
  }
  const { error: summaryError } = await db.from('roof_lookups').update({ summary }).eq('id', lookupId);
  if (summaryError) console.error('[roof] could not save the recent-list summary (is migration 20261201000042 applied?)', summaryError.message);
  return true;
}

/** A person's full name by user id (profiles, read by the server), or null. */
export type NameOf = (userId: string) => Promise<string | null>;

/** profiles.full_name through this client. */
export function profileNames(db: LookupDb): NameOf {
  return async (id) => {
    const { data } = await db.from('profiles').select('full_name').eq('id', id).limit(1);
    const row = (data ?? [])[0] as { full_name?: unknown } | undefined;
    return typeof row?.full_name === 'string' ? row.full_name : null;
  };
}

/** The columns of a lookup's house check and choices (migration 20261202000001). */
const CHECK_COLUMNS = 'confirmed_at, confirmed_by, choices';
const NONE = { check: null, choices: null };
type CheckRow = { confirmed_at?: unknown; confirmed_by?: unknown; choices?: unknown; result?: unknown };

/** The check on a row with the checker's name. */
async function checkOf(row: CheckRow, nameOf: NameOf): Promise<LookupCheck | null> {
  const by = typeof row.confirmed_by === 'string' ? row.confirmed_by : null;
  return readCheck(row, by && typeof row.confirmed_at === 'string' ? await nameOf(by) : null);
}

/**
 * The house check and the choices saved with a lookup (none and none when it has none). A read that
 * fails (the columns may not be there yet) is logged and reads as none: the lookup itself still
 * works, it is only checked again.
 */
export async function lookupExtras(db: LookupDb, id: string, nameOf: NameOf): Promise<{ check: LookupCheck | null; choices: LookupChoices | null }> {
  const { data, error } = await db.from('roof_lookups').select(CHECK_COLUMNS).eq('id', id).limit(1);
  if (error) {
    console.error('[roof] could not read the house check (is migration 20261202000001 applied?)', error.message);
    return NONE;
  }
  const row = (data ?? [])[0] as CheckRow | undefined;
  return row ? { check: await checkOf(row, nameOf), choices: readChoices(row.choices) } : NONE;
}

/**
 * A New lookup that replaces the lookup on screen keeps its house check (who and when) when both
 * found the same house: their outlines overlap by 90% or more (lib/roof/geometry sameHouse), so the
 * estimator is not asked again. `reader` reads the replaced lookup as the person asking (RLS: only
 * one they may see); `db` copies the check as the server. The check kept, or null.
 */
export async function inheritCheck(reader: LookupDb, db: LookupDb, replaces: string, lookupId: string, result: RoofResult, nameOf: NameOf): Promise<LookupCheck | null> {
  if (replaces === lookupId) return null;
  const { data, error } = await reader.from('roof_lookups').select(`result, ${CHECK_COLUMNS}`).eq('id', replaces).eq('status', 'done').limit(1);
  if (error) {
    console.error('[roof] could not read the lookup this one replaces', error.message);
    return null;
  }
  const old = (data ?? [])[0] as CheckRow | undefined;
  if (!old || typeof old.confirmed_at !== 'string' || !isRoofResult(old.result) || !sameHouse(old.result, result)) return null;
  const { error: saveError } = await db
    .from('roof_lookups')
    .update({ confirmed_at: old.confirmed_at, confirmed_by: typeof old.confirmed_by === 'string' ? old.confirmed_by : null })
    .eq('id', lookupId);
  if (saveError) {
    console.error('[roof] could not keep the house check', saveError.message);
    return null;
  }
  return checkOf(old, nameOf);
}
