// Where an area's number came from, kept with the estimate (client_doc roofSources, by area id):
// the lookup, which number (attic floor, roof deck, wall run), the number itself, the overhang,
// the faces left out, the roof's parts with what the estimator said is under each, the photo's
// month, how far to trust it, who checked the house, and when it was put in. It replaces the
// machine line Use used to write into the prep notes (prep notes are the estimator's own words).
// The area shows it as a small tag ("Satellite · High · Jun 2023") and one line, and the office's
// job page shows the same. Information only: nothing is priced from it, and lib/roof/apply never
// writes it into an estimate whose quote is out or signed. Pure.
import { z } from 'zod';
import type { JobType } from '@/lib/pricing';
import type { Measurement } from '@/lib/measure/measure';
import { CONFIDENCE_LABELS, type ConfidenceLevel } from './confidence';
import { imageryText, JOB_WORDS, offersUnmatched, roofJob, roundFt, roundSqft, usesWallRun, type RoofChoices, type RoofFigures, type RoofJob, type RoofPick, type RoofResult } from './lookup';
import { STRUCTURE_ROLES, type RoofStructure, type StructureRoles } from './structures';
import { checkedWords, insulationChecksSchema, NO_CHECKS, outlineSplit, rakeDiffers, type InsulationChecks } from './insulation';
import { RIM_HEIGHT_FT, wallSetup, type WallSetup } from './walls';

/**
 * Which number an area took: the floor (attic, crawlspace, garage ceiling), the roof deck, the wall
 * run, or a rim joist's band length (the wall run × floors, P1-D).
 */
export const SOURCE_PICKS = ['floor', 'deck', 'wall_run', 'band'] as const;
export type SourcePick = (typeof SOURCE_PICKS)[number];

const faceNumbers = z.array(z.number().int().min(1).max(9999)).max(400);

/** One area's source (draft roofSources). Fields a newer build adds are dropped by this one. */
export const roofSourceSchema = z.object({
  /** roof_lookups.id of the lookup the number came from ('' when the server sent none). */
  lookupId: z.string().trim().max(64),
  pick: z.enum(SOURCE_PICKS),
  /** The number put in: square feet, or feet of wall run or band. */
  value: z.number().finite().min(0).max(200_000),
  /** The wall run came from the building's size, not a traced outline. */
  rough: z.boolean(),
  /**
   * The height that went into Measure with the length (P1-D): a wall's per story, a rim joist's
   * band. Missing: none (the wall run waits for its height in Measure).
   */
  heightFt: z.number().finite().positive().max(100).optional(),
  /** Stories of wall, or floors with a rim joist, with that height. */
  floors: z.number().int().min(1).max(10).optional(),
  overhangIn: z.number().finite().min(0).max(48),
  /**
   * The rakes' own overhang (P1-F), when it differs from the eaves' and changed the number. Missing:
   * the rakes overhang as far as the eaves (one overhang all round).
   */
  rakeIn: z.number().finite().min(0).max(48).optional(),
  /** The faces left out of this number (for a garage: every face but its own). */
  excluded: faceNumbers,
  /** The outline with no roof data (a carport), when it mattered: its size and whether it was counted. */
  noRoofData: z.object({ sqft: z.number().finite().min(0).max(200_000), counted: z.boolean() }).nullable(),
  /** The roof's parts and what the estimator said is under each (lib/roof/structures). */
  structures: z
    // A part's id lists its faces ("f1-2-3"), so a big roof's main part has a long one.
    .array(z.object({ id: z.string().max(1000), name: z.string().max(60), faces: faceNumbers, role: z.enum(STRUCTURE_ROLES) }))
    .max(250),
  /** The aerial photo's month, or null when Google gave none. */
  imagery: z.object({ year: z.number().int().min(1990).max(2100), month: z.number().int().min(1).max(12) }).nullable(),
  /** How far to trust the number when it was put in (lib/roof/confidence). */
  confidence: z.enum(['high', 'check', 'low']),
  /** Who said it is the right house (first name); null when nobody needed to (Google matched the house itself). */
  confirmedBy: z.string().trim().max(80).nullable(),
  /** When the number was put in (ISO). */
  at: z.iso.datetime(),
  /**
   * The outline was traced or corrected on the photo (P2-B), by whom, and whether it was checked on
   * site since. Missing: Google's own outline.
   */
  traced: z.object({ by: z.string().trim().max(80).nullable(), checked: z.boolean() }).optional().catch(undefined),
  /** The house's on-site checklist (P1-F: knee walls, finished rooms, attic access, floors, rafters) when anything on it was set. */
  checks: insulationChecksSchema.optional().catch(undefined),
});
export type RoofSource = z.infer<typeof roofSourceSchema>;

/** What the number is, worked out with it (lib/roof/apply lookupNumber). */
export interface SourceNumber {
  pick: SourcePick;
  value: number;
  rough: boolean;
  heightFt?: number;
  floors?: number;
  overhangIn: number;
  rakeIn?: number;
  excluded: number[];
  noRoofData: RoofSource['noRoofData'];
}

/** What the screen knows about the lookup when Use (or Start an estimate here) is tapped. */
export interface SourceInfo {
  lookupId: string;
  confidence: ConfidenceLevel;
  confirmedBy: string | null;
  structures: readonly RoofStructure[];
  roles: StructureRoles;
  /** The house's on-site checklist (P1-F), kept with the number when anything on it was set. */
  checks?: InsulationChecks | null;
}

/**
 * The number an area takes and how it was worked out (the faces and choices it was worked out
 * with). `setup`: the wall height and stories, and a rim joist's floors (lib/roof/walls).
 */
export function sourceNumber(
  r: RoofResult,
  f: RoofFigures,
  faces: Pick<RoofChoices, 'excluded' | 'unmatchedOut' | 'rakeIn'>,
  job: RoofJob,
  pick: RoofPick,
  setup?: Partial<WallSetup> | null,
): SourceNumber {
  const along = usesWallRun(job);
  const deck = job === 'attic' && pick === 'deck';
  const known = new Set(r.segments.map((s) => s.n));
  const s = wallSetup(setup);
  const run = roundFt(f.wallRunFt ?? 0);
  // A rim joist: the band, round each floor with one, at its height; walls: their height when chosen.
  const height = job === 'rim_joist' ? { heightFt: RIM_HEIGHT_FT, floors: s.rimFloors } : job === 'walls' && s.heightFt !== null ? { heightFt: s.heightFt, floors: s.stories } : {};
  return {
    pick: job === 'rim_joist' ? 'band' : along ? 'wall_run' : deck ? 'deck' : 'floor',
    value: job === 'rim_joist' ? run * s.rimFloors : along ? run : roundSqft((deck ? f.deckSqft : f.floorSqft) ?? 0),
    rough: along && f.wallRunRough,
    ...height,
    overhangIn: f.overhangIn,
    // The rakes' own overhang, only when it changed the number (a roof with rakes measured).
    ...(rakeDiffers(outlineSplit(r), { overhangIn: f.overhangIn, rakeIn: faces.rakeIn }) ? { rakeIn: faces.rakeIn! } : {}),
    excluded: [...new Set(faces.excluded)].filter((n) => known.has(n)).sort((a, b) => a - b),
    noRoofData: offersUnmatched(r, job) ? { sqft: roundSqft(f.unmatchedSqft), counted: !faces.unmatchedOut } : null,
  };
}

/** The source an area keeps for a number put in at `at`. */
export function roofSource(r: RoofResult, n: SourceNumber, info: SourceInfo, at: Date): RoofSource {
  return {
    lookupId: info.lookupId,
    ...n,
    structures: info.structures.map((s) => ({ id: s.id, name: s.name, faces: [...s.faces], role: info.roles[s.id] ?? 'attic' })),
    imagery: r.imagery ? { year: r.imagery.year, month: r.imagery.month } : null,
    confidence: info.confidence,
    confirmedBy: info.confirmedBy,
    at: at.toISOString(),
    ...(r.traced ? { traced: { by: r.traced.by, checked: r.traced.checked } } : {}),
    ...(info.checks && (Object.keys(NO_CHECKS) as Array<keyof InsulationChecks>).some((k) => info.checks![k] !== NO_CHECKS[k]) ? { checks: { ...info.checks } } : {}),
  };
}

/** "Satellite · High · Jun 2023" (no month when Google gave none). */
export function sourceTag(s: Pick<RoofSource, 'confidence' | 'imagery'>): string {
  const when = imageryText(s);
  return ['Satellite', CONFIDENCE_LABELS[s.confidence], when].filter(Boolean).join(' · ');
}

const comma = (n: number) => n.toLocaleString('en-US');

/** "face 5", "faces 3 and 4", "faces 3, 4 and 5". */
function facesWords(ns: readonly number[]): string {
  if (ns.length === 1) return `face ${ns[0]}`;
  return `faces ${ns.slice(0, -1).join(', ')} and ${ns.at(-1)}`;
}

/** What the number is called for an area of this job type. */
function numberName(s: Pick<RoofSource, 'pick'>, jobType: JobType | string): string {
  if (s.pick === 'wall_run') return 'Wall run';
  if (s.pick === 'band') return 'Band length';
  if (s.pick === 'deck') return 'Roof deck';
  const job = roofJob(jobType as JobType);
  return JOB_WORDS[job && !usesWallRun(job) ? job : 'attic'].number;
}

const floorsWords = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * One line for the area and the office's job page: the number, the eaves taken off, what was left
 * out (or, for a garage, the faces it came from) and who checked the house. "Garage ceiling 490 sq
 * ft, 18" eaves off, from faces 3 and 4. House checked by Pat."
 */
export function sourceDetail(s: RoofSource, jobType: JobType | string): string {
  const rough = s.rough ? ' (rough)' : '';
  const number =
    s.pick === 'band'
      ? `Band length ${comma(s.value)} ft${rough} (wall run × ${floorsWords(s.floors ?? 1, 'floor', 'floors')})`
      : s.pick === 'wall_run'
        ? `Wall run ${comma(s.value)} ft${rough}`
        : `${numberName(s, jobType)} ${comma(s.value)} sq ft`;
  const parts = [number];
  // The height that went into Measure with it: "1 ft high", "8 ft walls", "2 stories of 9 ft walls".
  if (s.heightFt !== undefined) {
    if (s.pick === 'band') parts.push(`${comma(s.heightFt)} ft high`);
    else parts.push(`${(s.floors ?? 1) > 1 ? `${floorsWords(s.floors!, 'story', 'stories')} of ` : ''}${comma(s.heightFt)} ft walls`);
  }
  parts.push(s.overhangIn > 0 ? `${s.overhangIn}" eaves off` : 'no eaves taken off');
  if (s.rakeIn !== undefined) parts.push(s.rakeIn > 0 ? `${s.rakeIn}" rakes off` : 'no rakes taken off');
  const noData = s.noRoofData ? `${comma(s.noRoofData.sqft)} sq ft with no roof data` : '';
  if (roofJob(jobType as JobType) === 'garage' && s.pick === 'floor') {
    const out = new Set(s.excluded);
    const kept = [...new Set(s.structures.flatMap((x) => x.faces))].filter((n) => !out.has(n)).sort((a, b) => a - b);
    parts.push(`from ${[kept.length ? facesWords(kept) : 'no faces', s.noRoofData?.counted ? noData : ''].filter(Boolean).join(' and ')}`);
  } else {
    const leftOut = [s.excluded.length ? facesWords(s.excluded) : '', s.noRoofData && !s.noRoofData.counted ? noData : ''].filter(Boolean);
    if (leftOut.length) parts.push(`${leftOut.join(' and ')} left out`);
  }
  const traced = s.traced ? ` Outline traced on the photo${s.traced.by ? ` by ${s.traced.by}` : ''}${s.traced.checked ? ', checked on site' : ''}.` : '';
  const checked = s.checks ? checkedWords(s.checks) : null;
  return `${parts.join(', ')}.${traced}${s.confirmedBy ? ` House checked by ${s.confirmedBy}.` : ''}${checked ? ` ${checked}` : ''}`;
}

/**
 * Whether the area's number is still the one the lookup put in: its square feet, or for the wall
 * run, the wall length in its measurement. Once the estimator changes it, the source no longer
 * describes the number and is not shown (it is kept with the estimate).
 */
export function sourceCurrent(s: Pick<RoofSource, 'pick' | 'value'>, area: { sqft: number }, measurement: Pick<Measurement, 'mode' | 'perimeter'> | undefined): boolean {
  if (s.pick === 'wall_run' || s.pick === 'band') return measurement?.mode === 'walls' && Number(measurement.perimeter.trim()) === s.value;
  return area.sqft === s.value;
}

/** The sources kept in a stored estimate (client_doc roofSources), by area id; one this app can't read is left out. */
export function readSources(v: unknown): Record<string, RoofSource> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, RoofSource> = {};
  for (const [id, raw] of Object.entries(v)) {
    const r = roofSourceSchema.safeParse(raw);
    if (r.success) out[id] = r.data;
  }
  return out;
}
