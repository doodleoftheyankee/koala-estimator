// "Add to estimate" (P1-D): one lookup fills every area it can, in one pass, instead of one sheet
// per area that each re-identifies the garage. The checklist is built from the roof's parts
// (lib/roof/structures): the attic floor (or the roof deck) for the Attic, the garage ceiling for
// the Garage when a part of the roof is answered Garage, the wall run for the Exterior walls (with
// the wall height and stories when chosen), the band length (the wall run × floors) for the Rim
// joist, and the house's floor for the Crawlspace. Each row fills the estimate's area of that kind
// (the first one; a commercial area for the attic), or makes one: no duplicate areas. Rows are
// ticked from the areas the estimate has; a new estimate with none starts on the Attic, and the
// Garage when one is answered (as "Start an estimate here"). A size the estimator typed or measured
// is never replaced without asking: its row starts unticked and says what it would replace. The
// pass goes through lib/roof/apply (the one path: never into a quote that is out or signed; each
// area keeps where its number came from) and Undo takes it back. Pure.
import { num } from '@/lib/format';
import type { Measurement } from '@/lib/measure/measure';
import type { JobType, Tier, TierTemplate } from '@/lib/pricing';
import { newArea, type AreaDraft, type EstimateDraft } from '@/lib/sync/draft';
import { applyLookup, areaParts, estimateLocked, lookupNumber, replacesSqft, undoApply, type Applied, type ApplyChoices, type ApplyResult, type ApplyTarget, type LookupNumber } from './apply';
import { startPick, type RoofPick, type RoofResult } from './lookup';
import type { RoofStructure, StructureRoles } from './structures';
import { buildingCounts } from './buildings';
import type { SourceInfo } from './sources';
import { sourceCurrent } from './sources';

/** The rows, in order. */
export const ADD_JOBS = ['attic', 'garage', 'walls', 'rim_joist', 'crawlspace'] as const;
export type AddJob = (typeof ADD_JOBS)[number];

/** Why the Garage row has no number: no part of the roof is answered Garage (or a lower roof waits for its answer). */
export const NO_GARAGE = 'No part of the roof is answered Garage.';
export const GARAGE_WAITS = 'Say what is under the lower roof first.';

/** The estimate's option picked and the option recipes (the pricing bundle): what will be installed. */
export interface MaterialInfo {
  selectedTier: Tier | null;
  templates: ReadonlyArray<Pick<TierTemplate, 'jobType' | 'tier' | 'primaryProduct'>>;
}

const SPRAY_FOAM: ReadonlySet<string> = new Set(['ocsf', 'ccsf']);

/**
 * Whether an area is spray foam under the roof: measured on the roofline, spray foam already on the
 * roof deck, or the option picked for the estimate puts spray foam in this kind of area.
 */
export function sprayFoamArea(area: Pick<AreaDraft, 'jobType' | 'existingMaterial'> | null, measurement: Pick<Measurement, 'mode'> | undefined, material?: MaterialInfo | null): boolean {
  if (measurement?.mode === 'roofline') return true;
  if (!area) return false;
  if (area.existingMaterial?.trim().toLowerCase() === 'spray foam') return true;
  const tier = material?.selectedTier;
  if (!tier) return false;
  const recipe = material.templates.find((t) => t.jobType === area.jobType && t.tier === tier);
  return Boolean(recipe && SPRAY_FOAM.has(recipe.primaryProduct));
}

/** The number an attic or commercial area starts on: the roof deck for spray foam, else the attic floor. */
export function defaultPick(area: Pick<AreaDraft, 'jobType' | 'existingMaterial'> | null, measurement: Pick<Measurement, 'mode'> | undefined, material?: MaterialInfo | null): RoofPick {
  return sprayFoamArea(area, measurement, material) ? 'deck' : startPick(measurement);
}

/** The area job type a row makes, and the ones it fills (the first the estimate has). */
const FILLS: Record<AddJob, { make: JobType; fills: readonly JobType[] }> = {
  attic: { make: 'attic', fills: ['attic', 'commercial'] },
  garage: { make: 'garage', fills: ['garage'] },
  walls: { make: 'walls', fills: ['walls'] },
  rim_joist: { make: 'rim_joist', fills: ['rim_joist'] },
  crawlspace: { make: 'crawlspace', fills: ['crawlspace'] },
};

/** The estimate's area a row fills (the first of its kind), or undefined: it makes one. */
function matched(draft: EstimateDraft, job: AddJob): AreaDraft | undefined {
  for (const t of FILLS[job].fills) {
    const a = draft.areas.find((x) => x.jobType === t);
    if (a) return a;
  }
  return undefined;
}

export interface AddRow {
  job: AddJob;
  /** The estimate's area this fills, or null: it makes a new one. */
  areaId: string | null;
  /** That area's name, or the new one's ("Basement rim joist"). */
  areaName: string;
  /** The attic floor or the roof deck (the attic row; the rest use the floor). */
  pick: RoofPick;
  /** What it puts in, or why it can't (apply's lookupNumber). */
  number: LookupNumber;
  /** The area's square feet once it is in (null: a wall run waiting in Measure for its height; or no number). */
  sqft: number | null;
  /** The square feet the area has that this would replace: asked before it is. Null when nothing is replaced. */
  replaces: number | null;
  /** Ticked to start with. */
  checked: boolean;
}

/** A stand-in id for working out a new area's number (nothing is stored with it). */
const PREVIEW_ID = '00000000-0000-4000-8000-000000000000';

/**
 * The checklist for this estimate and lookup. `material`: the option picked, so a spray-foam attic
 * starts on the roof deck; `atticPick`: the estimator's own choice for the attic row.
 */
export function addRows(
  draft: EstimateDraft,
  r: RoofResult,
  choices: ApplyChoices,
  parts: { structures: readonly RoofStructure[]; roles: StructureRoles },
  opts: { material?: MaterialInfo | null; atticPick?: RoofPick | null } = {},
): AddRow[] {
  const garages = parts.structures.filter((s) => parts.roles[s.id] === 'garage');
  // A building kept with the house answered Garage (a detached garage, P2-B) is a garage too.
  const garage = garages.length > 0 || (choices.buildings ?? []).some((b) => buildingCounts(b, 'garage'));
  const waiting = parts.structures.some((s) => parts.roles[s.id] === 'unanswered');
  const empty = draft.areas.length === 0;
  const rows: AddRow[] = [];
  for (const job of ADD_JOBS) {
    const area = matched(draft, job);
    // The garage is offered when a part of the roof or a building is answered Garage, or the estimate has a Garage to fill.
    if (job === 'garage' && !garage && !area) continue;
    const measurement = area ? draft.measurements[area.id] : undefined;
    const pick: RoofPick = job === 'attic' ? (opts.atticPick ?? defaultPick(area ?? null, measurement, opts.material)) : 'floor';
    const number: LookupNumber = job === 'garage' && !garage ? { ok: false, reason: waiting ? GARAGE_WAITS : NO_GARAGE } : lookupNumber(r, choices, job, pick);
    let sqft: number | null = null;
    let replaces: number | null = null;
    if (number.ok) {
      // Worked out the way the pass puts it in, so the row and the area agree.
      const target: ApplyTarget = area ? { areaId: area.id, pick } : { create: FILLS[job].make, pick };
      const sim = applyLookup(draft, r, choices, [target], { uuid: () => PREVIEW_ID });
      sqft = sim.applied[0]?.sqft ?? null;
      replaces = area ? replacesSqft(number, area, measurement) : null;
    }
    // Ticked: the kinds of area the estimate has (a new one: the Attic, and the Garage when answered);
    // never a row with no number, nor one that would replace a size the lookup didn't put in.
    const source = area ? draft.roofSources?.[area.id] : undefined;
    const ours = Boolean(area && source && sourceCurrent(source, area, measurement));
    const wanted = empty ? job === 'attic' || (job === 'garage' && garage) : Boolean(area);
    rows.push({
      job,
      areaId: area?.id ?? null,
      areaName: area ? area.name.trim() || 'This area' : newArea(FILLS[job].make, () => PREVIEW_ID).name,
      pick,
      number,
      sqft,
      replaces,
      checked: number.ok && wanted && (replaces === null || ours),
    });
  }
  return rows;
}

/** The targets for apply: each ticked row with a number, in order (an area of the estimate, or one to make). */
export function addTargets(rows: readonly AddRow[], ticked: ReadonlySet<AddJob>): ApplyTarget[] {
  return rows.filter((x) => ticked.has(x.job) && x.number.ok).map((x) => (x.areaId ? { areaId: x.areaId, pick: x.pick } : { create: FILLS[x.job].make, pick: x.pick }));
}

/**
 * The one pass: the ticked rows into the estimate through lib/roof/apply. `open`: the first area
 * filled (the Areas step opens it), or null when nothing was.
 */
export function addToEstimate(
  draft: EstimateDraft,
  r: RoofResult,
  choices: ApplyChoices,
  rows: readonly AddRow[],
  ticked: ReadonlySet<AddJob>,
  opts: Parameters<typeof applyLookup>[4] & { source?: SourceInfo | null } = {},
): ApplyResult & { open: string | null } {
  const targets = addTargets(rows, ticked);
  if (!targets.length) {
    const res = applyLookup(draft, r, choices, [], opts);
    return { ...res, open: null, message: res.refused ?? 'Tick an area to fill.' };
  }
  const res = applyLookup(draft, r, choices, targets, opts);
  return { ...res, open: res.applied[0]?.areaId ?? null };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Undo of one pass: each area made is taken out again (with its measurement and source) while it is
 * as the pass left it, and each area filled gets back its square feet, measurement and source
 * (apply's undoApply: a part changed since is kept). A signed or locked estimate is left as it is.
 */
export function undoAdd(
  draft: EstimateDraft,
  before: EstimateDraft,
  after: EstimateDraft,
  applied: readonly Applied[],
  opts: Parameters<typeof undoApply>[3] = {},
): EstimateDraft {
  if (estimateLocked(opts.stored ?? draft, opts.syncState)) return draft;
  let next = draft;
  for (const a of applied) {
    const was = areaParts(after, a.areaId);
    if (!was) continue;
    if (!a.created) {
      const old = areaParts(before, a.areaId);
      if (old) next = undoApply(next, old, was, opts);
      continue;
    }
    const now = next.areas.find((x) => x.id === a.areaId);
    const made = after.areas.find((x) => x.id === a.areaId);
    if (!now || !same(now, made) || !same(next.measurements[a.areaId], was.measurement) || !same(next.roofSources?.[a.areaId], was.roofSource)) continue;
    const drop = <T>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).filter(([k]) => k !== a.areaId));
    next = { ...next, areas: next.areas.filter((x) => x.id !== a.areaId), measurements: drop(next.measurements), roofSources: drop(next.roofSources ?? {}) };
  }
  return next;
}

/**
 * The toast after the pass: "Attic 1,450 sq ft from satellite"; "Attic 1,450, Garage 520 and
 * Basement rim joist 112 sq ft from satellite"; a wall run waiting for its height: "Exterior
 * walls: wall run 112 ft from satellite".
 */
export function addedToast(applied: readonly Applied[], draft: EstimateDraft): string {
  const name = (id: string) => draft.areas.find((a) => a.id === id)?.name.trim() || 'This area';
  const sized = applied.filter((a) => a.sqft !== null);
  const runs = applied.filter((a) => a.sqft === null);
  const parts: string[] = [];
  if (sized.length) {
    const each = sized.map((a, i) => `${name(a.areaId)} ${num(a.sqft!)}${i === sized.length - 1 ? ' sq ft' : ''}`);
    parts.push(each.length > 1 ? `${each.slice(0, -1).join(', ')} and ${each.at(-1)}` : each[0]!);
  }
  for (const a of runs) parts.push(`${name(a.areaId)}: wall run ${num(a.wallRunFt ?? 0)} ft`);
  return `${parts.join('; ')} from satellite`;
}

const list = (xs: readonly string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : (xs[0] ?? ''));

/** What the pass will do, for the dock: "Fills Attic and Basement rim joist; adds Garage." */
export function addNote(rows: readonly AddRow[], ticked: ReadonlySet<AddJob>): string | null {
  const on = rows.filter((x) => ticked.has(x.job) && x.number.ok);
  if (!on.length) return null;
  const fills = on.filter((x) => x.areaId).map((x) => x.areaName);
  const adds = on.filter((x) => !x.areaId).map((x) => x.areaName);
  const parts = [fills.length ? `Fills ${list(fills)}` : '', adds.length ? `${fills.length ? 'adds' : 'Adds'} ${list(adds)}` : ''].filter(Boolean);
  return `${parts.join('; ')}.`;
}

/** The question before the pass replaces sizes the estimator put in: "Attic has 1,200 sq ft. Replace it with 1,450?" */
export function replaceRowsQuestion(rows: readonly AddRow[], ticked: ReadonlySet<AddJob>): string | null {
  const replacing = rows.filter((x) => ticked.has(x.job) && x.number.ok && x.replaces !== null);
  if (!replacing.length) return null;
  if (replacing.length === 1) {
    const x = replacing[0]!;
    return `${x.areaName} has ${num(x.replaces!)} sq ft. Replace it${x.sqft ? ` with ${num(x.sqft)}` : ''}?`;
  }
  return `${list(replacing.map((x) => `${x.areaName} (${num(x.replaces!)} sq ft)`))} have sizes already. Replace them?`;
}
