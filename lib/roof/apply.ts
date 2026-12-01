// Putting a lookup's numbers into an estimate: the one path both the area sheet's Use and the Roof
// lookup page's "Start an estimate here" take. An attic or commercial area takes the attic floor or
// the roof deck, a crawlspace the floor, a garage the garage ceiling (from the garage's faces), and
// an exterior walls area the wall run in its measurement; each gets a line in its prep notes. An
// estimate that is signed or locked, or whose quote went out (sent, viewed, expired, lost), is
// never changed: the draft comes back as it was. Nothing here touches prices, the pricing snapshot
// or the quote. Pure.
import { num } from '@/lib/format';
import { withMeasurement } from '@/lib/field/measuring';
import { newMeasurement, measuredSqft, type Measurement } from '@/lib/measure/measure';
import { newArea, type AreaDraft, type EstimateDraft } from '@/lib/sync/draft';
import { JOB_WORDS, LEFT_OUT_TOO_BIG, mergeNotes, noteLine, offersUnmatched, PICK_WORDS, roofFigures, roofJob, roundFt, roundSqft, type RoofChoices, type RoofJob, type RoofPick, type RoofResult } from './lookup';
import type { RoofStructure, StructureRoles } from './structures';

type FaceChoices = Pick<RoofChoices, 'excluded' | 'unmatchedOut'>;

export interface ApplyChoices {
  overhangIn: number;
  /** The house's faces: attic floor, roof deck, crawlspace floor and wall run. */
  house: FaceChoices;
  /** The garage's faces (the Garage ceiling). Without them a garage area is skipped. */
  garage?: FaceChoices | null;
}

/** An existing area, or one to create (StartBar). `pick` is for attic and commercial areas: the attic floor (default) or the roof deck. */
export type ApplyTarget = { areaId: string; pick?: RoofPick } | { create: AreaDraft['jobType']; name?: string; pick?: RoofPick };

export interface Applied {
  areaId: string;
  /** "attic floor", "roof deck", "garage ceiling", "crawlspace floor", "wall run". */
  what: string;
  sqft: number | null;
  wallRunFt: number | null;
  /** The area was made for this lookup. */
  created: boolean;
  /** What the estimator is told about this area ("Square feet set to 1,970 (attic floor) from the satellite lookup, …"). */
  text: string;
}

export interface ApplyResult {
  /** The estimate with the numbers in it; the very same object when nothing was applied. */
  draft: EstimateDraft;
  /** One line for the estimator: what was filled, or why not. */
  message: string;
  applied: Applied[];
  /** Targets that got nothing, and why (no faces on, too big, a job the lookup has no number for). */
  skipped: Array<{ areaId: string | null; reason: string }>;
  /** Why the estimate can't take numbers at all (signed, locked or sent), or null. */
  refused: string | null;
}

/** The phone's sync state, as lib/offline/db.ts has it ('locked': signed on the server, read-only). */
type SyncState = 'local' | 'pending' | 'synced' | 'conflict' | 'locked' | 'invalid' | 'error';

/** The largest area the estimate accepts (draft areaSchema). */
const MAX_SQFT = 200_000;

export const SIGNED_MESSAGE = 'This estimate is signed, so it is read-only. Nothing was changed.';
export const SENT_MESSAGE = 'This quote was sent, so nothing was changed. Edit the area by hand to start a new version of the quote.';

/**
 * Whether the estimate is read-only: the estimate editor's check (synced as signed and locked on
 * this phone, or signed), so a lookup never changes what the customer signed.
 */
export const estimateLocked = (draft: Pick<EstimateDraft, 'status'>, syncState?: SyncState | null): boolean => syncState === 'locked' || draft.status === 'signed';

/**
 * The statuses of an estimate whose quote went out to the customer: an edit starts a new revision
 * (lib/offline/syncCore touch and afterSend treat the same four).
 */
const QUOTE_OUT: ReadonlySet<EstimateDraft['status']> = new Set<EstimateDraft['status']>(['sent', 'viewed', 'expired', 'lost']);

/** Why a lookup may not change this estimate: signed or locked, or its quote is out (sent, viewed, expired, lost); null when it may. */
export function applyRefusal(draft: Pick<EstimateDraft, 'status'>, syncState?: SyncState | null): string | null {
  if (estimateLocked(draft, syncState)) return SIGNED_MESSAGE;
  if (QUOTE_OUT.has(draft.status)) return SENT_MESSAGE;
  return null;
}

/** applyRefusal's reasons as the sheet's dock says them before Use, when nothing has been tried yet. */
export const SIGNED_BLOCKED = 'This estimate is signed, so it is read-only.';
export const SENT_BLOCKED = 'This quote was sent. Edit the area by hand first to start a new version.';

/**
 * Why Use waits on this estimate, in words for before anything is tried (the sheet's dock): the
 * same cases as applyRefusal, whose "nothing was changed" is for after. Null when Use may change it.
 */
export function applyBlocked(draft: Pick<EstimateDraft, 'status'>, syncState?: SyncState | null): string | null {
  const refused = applyRefusal(draft, syncState);
  return refused === null ? null : refused === SIGNED_MESSAGE ? SIGNED_BLOCKED : SENT_BLOCKED;
}

export type LookupNumber =
  | { ok: true; job: RoofJob; what: string; sqft: number; note: string }
  | { ok: true; job: 'walls'; what: string; wallRunFt: number; note: string }
  | { ok: false; reason: string };

/**
 * What one area takes from the lookup, or why it can't yet. The area sheet's Use button shows this
 * ("Use 1,970 sq ft", or the reason) and applyLookup puts in the very same number.
 */
export function lookupNumber(r: RoofResult, c: ApplyChoices, job: RoofJob, pick: RoofPick): LookupNumber {
  if (job === 'walls') {
    const f = roofFigures(r, { overhangIn: c.overhangIn, ...c.house });
    if (f.wallRunFt === null) return { ok: false, reason: "No outline was found, so there's no wall run. Measure the walls on site." };
    const ft = roundFt(f.wallRunFt);
    if (ft <= 0) return { ok: false, reason: 'Nothing to use: turn on some roof faces.' };
    return { ok: true, job, what: 'wall run', wallRunFt: ft, note: noteLine(r, f, c.house, job) };
  }
  const faces = job === 'garage' ? c.garage : c.house;
  if (!faces) return { ok: false, reason: 'Mark the garage on the roof first.' };
  const f = roofFigures(r, { overhangIn: c.overhangIn, ...faces });
  // The parts left out add up to more than the whole roof: no number (never a bare 0), until fixed.
  if (f.overLeftOut) return { ok: false, reason: LEFT_OUT_TOO_BIG };
  if (job === 'garage' && f.facesKept === 0 && !(offersUnmatched(r, job) && !faces.unmatchedOut)) return { ok: false, reason: "Turn on the garage's roof faces." };
  const deck = job === 'attic' && pick === 'deck';
  if (deck && f.deckSqft === null) return { ok: false, reason: 'Turn on at least one roof face for the roof deck.' };
  const sqft = roundSqft(deck ? f.deckSqft! : f.floorSqft);
  if (sqft <= 0) return { ok: false, reason: 'Nothing to use: turn on some roof faces.' };
  if (sqft > MAX_SQFT) return { ok: false, reason: 'Too big for one area. Measure it by hand.' };
  const what = deck ? PICK_WORDS.deck.note : JOB_WORDS[job].number.toLowerCase();
  return { ok: true, job, what, sqft, note: noteLine(r, f, faces, job, pick) };
}

const wallsWith = (m: Measurement | undefined, runFt: number): Measurement => ({ ...(m ?? newMeasurement('walls')), mode: 'walls', perimeter: String(runFt) });

/**
 * Puts the lookup's numbers into the estimate's areas. Each target is an area of the estimate (by
 * id) or one to create (by job type, added at the end). The draft is not changed in place. When the
 * estimate may not change (signed, locked, or its quote is out), or nothing could be applied, the
 * same draft object comes back with the reason.
 */
export function applyLookup(
  draft: EstimateDraft,
  lookup: RoofResult,
  choices: ApplyChoices,
  targets: readonly ApplyTarget[],
  opts: {
    syncState?: SyncState | null;
    /**
     * The estimate as stored on the phone, when the editor's copy may lag it: a sent quote edited by
     * hand is stored as a new draft (lib/offline/syncCore touch) while the editor still says sent.
     */
    stored?: Pick<EstimateDraft, 'status'> | null;
    uuid?: () => string;
  } = {},
): ApplyResult {
  const refused = applyRefusal(opts.stored ?? draft, opts.syncState);
  if (refused) return { draft, message: refused, applied: [], skipped: [], refused };
  let next = draft;
  const applied: Applied[] = [];
  const skipped: ApplyResult['skipped'] = [];
  for (const target of targets) {
    let area: AreaDraft | undefined;
    let created = false;
    if ('create' in target) {
      if (next.areas.length >= 30) {
        skipped.push({ areaId: null, reason: 'This estimate has the most areas it can hold.' });
        continue;
      }
      area = { ...newArea(target.create, opts.uuid), ...(target.name ? { name: target.name } : {}) };
      created = true;
    } else {
      area = next.areas.find((a) => a.id === target.areaId);
      if (!area) {
        skipped.push({ areaId: target.areaId, reason: 'That area is no longer in the estimate.' });
        continue;
      }
    }
    const job = roofJob(area.jobType);
    if (!job) {
      skipped.push({ areaId: created ? null : area.id, reason: 'The satellite lookup has no number for this kind of area.' });
      continue;
    }
    const got = lookupNumber(lookup, choices, job, target.pick ?? 'floor');
    if (!got.ok) {
      skipped.push({ areaId: created ? null : area.id, reason: got.reason });
      continue;
    }
    const id = area.id;
    const prepNotes = mergeNotes(area.prepNotes, got.note);
    if (created) next = { ...next, areas: [...next.areas, area] };
    if ('sqft' in got) {
      next = { ...next, areas: next.areas.map((a) => (a.id === id ? { ...a, sqft: got.sqft, prepNotes } : a)) };
      applied.push({ areaId: id, what: got.what, sqft: got.sqft, wallRunFt: null, created, text: `Square feet set to ${num(got.sqft)} (${got.what}) from the satellite lookup, with a line in the prep notes.` });
    } else {
      const m = wallsWith(next.measurements[id], got.wallRunFt);
      next = withMeasurement(next, id, m);
      next = { ...next, areas: next.areas.map((a) => (a.id === id ? { ...a, prepNotes } : a)) };
      const wallSqft = measuredSqft(m);
      applied.push({
        areaId: id,
        what: got.what,
        sqft: null,
        wallRunFt: got.wallRunFt,
        created,
        text: wallSqft === null ? `Wall run set to ${num(got.wallRunFt)} ft. Add the wall height in Measure to get the square feet.` : `Wall run set to ${num(got.wallRunFt)} ft: ${num(wallSqft)} sq ft of wall.`,
      });
    }
  }
  if (!applied.length) {
    return { draft, message: skipped[0]?.reason ?? 'Nothing to apply.', applied, skipped, refused: null };
  }
  const names = new Map(next.areas.map((a) => [a.id, a.name.trim() || 'This area']));
  const message =
    applied.length === 1 ? applied[0]!.text : applied.map((a) => `${names.get(a.areaId)}: ${a.text.charAt(0).toLowerCase()}${a.text.slice(1)}`).join(' ');
  return { draft: next, message, applied, skipped, refused: null };
}

/** The toast after Use: "Square feet 1,970 from satellite", "Wall run 184 ft from satellite". */
export function appliedToast(a: Pick<Applied, 'sqft' | 'wallRunFt'>): string {
  return a.sqft !== null ? `Square feet ${num(a.sqft)} from satellite` : `Wall run ${num(a.wallRunFt ?? 0)} ft from satellite`;
}

/** One area's parts a lookup changes: its square feet, prep notes and measurement (the wall run). */
export interface AreaParts {
  areaId: string;
  sqft: number;
  prepNotes: string | null;
  measurement: Measurement | undefined;
}

/** An area's parts as they are in this draft, or null when the area is gone. */
export function areaParts(draft: EstimateDraft, areaId: string): AreaParts | null {
  const a = draft.areas.find((x) => x.id === areaId);
  return a ? { areaId, sqft: a.sqft, prepNotes: a.prepNotes, measurement: draft.measurements[areaId] } : null;
}

/**
 * Undo of one Use: the area's square feet, prep notes and measurement as they were `before` the
 * lookup. A part the estimator changed since (it no longer is what the lookup put in, `after`) is
 * kept. A read-only estimate (signed, locked) comes back as it is, the same object.
 */
export function undoApply(
  draft: EstimateDraft,
  before: AreaParts,
  after: AreaParts,
  opts: { syncState?: SyncState | null; stored?: Pick<EstimateDraft, 'status'> | null } = {},
): EstimateDraft {
  if (estimateLocked(opts.stored ?? draft, opts.syncState)) return draft;
  const now = areaParts(draft, before.areaId);
  if (!now) return draft;
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const patch: Partial<AreaDraft> = {};
  if (now.sqft === after.sqft) patch.sqft = before.sqft;
  if (now.prepNotes === after.prepNotes) patch.prepNotes = before.prepNotes;
  let measurements = draft.measurements;
  if (same(now.measurement, after.measurement) && !same(before.measurement, after.measurement)) {
    measurements = Object.fromEntries(Object.entries(draft.measurements).filter(([k]) => k !== before.areaId));
    if (before.measurement) measurements = { ...measurements, [before.areaId]: before.measurement };
  }
  if (!Object.keys(patch).length && measurements === draft.measurements) return draft;
  return { ...draft, measurements, areas: draft.areas.map((a) => (a.id === before.areaId ? { ...a, ...patch } : a)) };
}

/**
 * "Start an estimate here" on the Roof lookup page: the new estimate's areas, filled from the
 * lookup through applyLookup. An Attic area with the attic floor (the page's dock has no choice of
 * number), and a Garage area with its ceiling when a part of the roof is answered Garage. The Attic
 * is there even when the lookup can't fill it (then it waits to be measured, as before). `open` is
 * the Attic's id (the field app opens it); `note` is the dock's sentence, from what was filled:
 * "A new estimate for 12 Elkton Rd with an Attic area of 1,610 sq ft."
 */
export function startEstimate(
  draft: EstimateDraft,
  lookup: RoofResult,
  choices: ApplyChoices,
  parts: { structures: readonly RoofStructure[]; roles: StructureRoles },
  opts: { uuid?: () => string } = {},
): { draft: EstimateDraft; open: string; note: string; applied: Applied[] } {
  const garage = parts.structures.some((s) => parts.roles[s.id] === 'garage');
  const targets: ApplyTarget[] = [{ create: 'attic', pick: 'floor' }, ...(garage ? [{ create: 'garage' as const }] : [])];
  const res = applyLookup(draft, lookup, choices, targets, opts);
  let next = res.draft;
  const made = new Set(res.applied.map((a) => a.areaId));
  let attic = next.areas.find((a) => made.has(a.id) && a.jobType === 'attic');
  if (!attic) {
    attic = newArea('attic', opts.uuid);
    const at = draft.areas.length;
    next = { ...next, areas: [...next.areas.slice(0, at), attic, ...next.areas.slice(at)] };
  }
  const size = (jobType: AreaDraft['jobType']) => {
    const a = res.applied.find((x) => next.areas.find((y) => y.id === x.areaId)?.jobType === jobType);
    return a?.sqft ? `of ${num(a.sqft)} sq ft` : null;
  };
  const atticSize = size('attic');
  const garageSize = garage ? size('garage') : null;
  const street = draft.property.street.trim();
  const note = `A new estimate for ${street || 'this house'} with an Attic area ${atticSize ?? 'to measure'}${garageSize ? ` and a Garage area ${garageSize}` : ''}.`;
  return { draft: next, open: attic.id, note, applied: res.applied };
}
