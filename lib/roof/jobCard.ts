// The Roof card on the field tech sheet (app/crew/RoofCard.tsx): what a crew reads of the satellite
// lookup of a job's house. Read only, sized for a phone, and never a price. The server builds it from
// the lookup and the choices saved with it (buildRoofCard: the numbers the lookup opens on, as the
// Roof lookup page's recent list says them), and sends the phone the card and, once, what its small
// picture is painted from (the photo and the outline: RoofDrawing, never kept on the phone). The
// phone keeps the card and the painted picture with the job (lib/offline/crewRoof.ts), so the sheet
// shows the roof with no signal. Pure (no network, no DOM).
import { z } from 'zod';
import { roofConfidence, type ConfidenceLevel } from './confidence';
import type { LookupCheck, LookupChoices } from './choices';
import { structureHeights } from './extras';
import { DEFAULT_OVERHANG_IN, EDGE_TYPES, imageryText, pitchText, roundFt, roundSqft, type RoofResult } from './lookup';
import { openingNumbers } from './recent';
import { edgeFeet, edgesMeasured, roofSurfaceSqft } from './roofing';
import { roofStructures, startFaces, structureRoles } from './structures';
import { withTrace } from './trace';

/** Raised when the card's shape changes: a phone's saved copy from another version is fetched again. */
export const ROOF_CARD_VERSION = 1;

/** "Try again" taps a job may have a day (the database's job_roof_retries_a_day()). */
export const ROOF_RETRIES_A_DAY = 2;

/**
 * Where a job's roof stands, as the phone hears it:
 *  - done: a lookup is saved for the job (card);
 *  - looking: a lookup is running now (this phone's, or another's);
 *  - failed: the last try failed (failure: why, and whether Try again is left today);
 *  - none: no lookup, and none will run by itself (a job finished or cancelled, or the one automatic
 *    lookup is used);
 *  - no_address: the job has no full address to look up;
 *  - not_configured: the roof lookup is switched off (no key);
 *  - busy: too many lookups in the last hour by this person; nothing was spent or counted.
 */
export const JOB_ROOF_STATES = ['done', 'looking', 'failed', 'none', 'no_address', 'not_configured', 'busy'] as const;
export type JobRoofState = (typeof JOB_ROOF_STATES)[number];

const month = z.object({ year: z.number().int(), month: z.number().int().min(1).max(12) });
const sqft = z.number().finite().min(0).nullable();
const feet = z.number().finite().min(0).nullable();

/** The card as the phone keeps it. Words and numbers only: the picture is kept beside it. */
export const roofCardSchema = z.object({
  v: z.number().int(),
  lookupId: z.string().max(64),
  /** Changes when the lookup shown, its house check or its saved choices change. */
  stamp: z.string().max(200),
  /** The address Google matched, else the job's own; null for a roof tapped on the photo with neither. */
  address: z.string().max(300).nullable(),
  /** "Jun 2023": when the photo was taken; null when not known. */
  photoMonth: z.string().max(40).nullable(),
  /** The picture has a photo behind the outline (some lookups have only the outline). */
  photo: z.boolean(),
  /** Parts of the roof are striped in the picture: not counted in the attic floor. */
  leftOut: z.boolean(),
  figures: z.object({
    atticFloorSqft: sqft,
    /** Every roof face along the slope, overhangs included. */
    roofSqft: sqft,
    /** "6/12": the main pitch first, then others that cover a tenth of the roof or more. */
    pitches: z.array(z.string().max(12)).max(4),
    faces: z.number().int().min(0),
    eaveFt: feet,
    ridgeFt: feet,
    rakeFt: feet,
    stories: z.number().int().min(1).max(30).nullable(),
  }),
  confidence: z.object({
    level: z.enum(['high', 'check', 'low']),
    /** "High", "Check" or "Low" (lib/roof/confidence). */
    label: z.string().max(20),
    /** About how far off the sizes may be, percent either way. */
    bandPct: z.number().finite(),
    /** Why, in the lookup's own words (at most two). */
    reasons: z.array(z.string().max(300)).max(3),
  }),
  house: z.object({
    /** Someone said the outline is on the right house. */
    checked: z.boolean(),
    /** Their first name; null when not known. */
    by: z.string().max(80).nullable(),
    /** Google matched the address to the house itself, so nobody had to say. */
    found: z.boolean(),
  }),
});
export type RoofCard = z.infer<typeof roofCardSchema>;

const latLng = z.object({ lat: z.number().finite(), lng: z.number().finite() });
const box = z.object({ sw: latLng, ne: latLng });

/**
 * What the phone paints the card's small picture from (lib/roof/draw mapShapes and paintRoofMap, the
 * printed report's own painter): where the house is, its outline, its faces and Google's own photo
 * when the lookup has one. Sent once with the card and never kept: the phone keeps the painted
 * picture only.
 */
export const roofDrawingSchema = z.object({
  center: latLng,
  box: box.nullable(),
  point: latLng,
  outline: z.array(z.array(latLng)).max(40),
  faces: z.array(z.object({ n: z.number().int(), poly: z.array(latLng) })).max(400),
  segments: z.array(z.object({ n: z.number().int(), center: latLng.nullable() })).max(400),
  edges: z.array(z.object({ type: z.enum(EDGE_TYPES), path: z.array(latLng).min(2), lengthM: z.number().finite() })).max(600),
  excluded: z.array(z.number().int()).max(400),
  photo: z
    .object({ src: z.string().regex(/^data:image\/(?:jpeg|png|webp);base64,/), width: z.number(), height: z.number(), bounds: box, metersPerPixel: z.number(), imagery: month.nullable() })
    .nullable(),
});
export type RoofDrawing = z.infer<typeof roofDrawingSchema>;

/** Why the last try failed, and whether "Try again" is left today. */
export const roofFailureSchema = z.object({ code: z.string().max(40), canRetry: z.boolean() });
export type RoofFailure = z.infer<typeof roofFailureSchema>;

/** GET and POST /api/crew/jobs/[id]/roof. A part that does not read is left out, never the answer. */
export const jobRoofAnswerSchema = z.object({
  state: z.enum(JOB_ROOF_STATES),
  stamp: z.string().nullable().optional(),
  /** The phone's copy (the stamp it sent) is the one the job shows: no card is sent again. */
  unchanged: z.boolean().optional(),
  card: roofCardSchema.optional().catch(undefined),
  drawing: roofDrawingSchema.optional().catch(undefined),
  failure: roofFailureSchema.optional().catch(undefined),
});
export type JobRoofAnswer = z.infer<typeof jobRoofAnswerSchema>;

const distinct = <T,>(xs: T[]) => [...new Set(xs)];

/** The roof's pitches as the crew says them: the main one, then any other on a tenth of the roof or more (at most three). */
export function cardPitches(r: Pick<RoofResult, 'segments'>, main: number | null): string[] {
  const ground = new Map<string, number>();
  let all = 0;
  for (const s of r.segments) {
    const p = pitchText(s.rise);
    ground.set(p, (ground.get(p) ?? 0) + s.groundM2);
    all += s.groundM2;
  }
  const first = main === null ? [] : [pitchText(main)];
  const others = [...ground.entries()]
    .filter(([p, g]) => !first.includes(p) && all > 0 && g / all >= 0.1)
    .sort((a, b) => b[1] - a[1])
    .map(([p]) => p);
  return distinct([...first, ...others]).slice(0, 3);
}

export interface RoofCardInput {
  lookupId: string;
  stamp: string;
  /** The choices saved with the lookup (a traced outline, the overhang, the answers), or null. */
  choices: LookupChoices | null;
  /** Who said it is the right house, or null. */
  check: LookupCheck | null;
  /** The job's own address, as the server has it. */
  jobAddress: string | null;
  now?: Date;
}

/**
 * The card and its drawing for a finished lookup. The attic floor and the main pitch are the numbers
 * the lookup opens on (lib/roof/recent openingNumbers: with the saved choices, a lower roof nobody
 * answered left out), rounded as the app rounds satellite figures. The roof surface is every face
 * along the slope. Eaves, ridges and rakes only when the lookup measured the roof edges; stories only
 * when it has heights (the biggest part of the roof).
 */
export function buildRoofCard(google: RoofResult, input: RoofCardInput): { card: RoofCard; drawing: RoofDrawing } {
  const { choices, check } = input;
  const r = withTrace(google, choices?.trace ?? null, choices?.buildings ?? []);
  const structures = roofStructures(r);
  const roles = structureRoles(r, structures, choices?.roles ?? {});
  const overhangIn = choices?.overhangIn ?? DEFAULT_OVERHANG_IN;
  const faces = choices?.faces.house ?? startFaces(r, structures, roles, 'house');
  const opens = openingNumbers(google, choices);
  const roof = roofSurfaceSqft(r);
  const ft = edgesMeasured(r) ? edgeFeet(r) : null;
  const length = (v: number | undefined) => (v && v > 0 ? roundFt(v) : null);
  const confidence = roofConfidence(r, { confirmed: check !== null, typed: input.jobAddress, now: input.now, structures, roles, overhangIn });
  // The house check and a lower roof's question are the estimator's to answer; the card says the
  // house check in its own line, so the reasons here are the ones about the photo and the sizes. One
  // thing a crew must hear all the same: Google matched another house than the job's address.
  const reasons = confidence.all.filter((x) => x.code === 'address_mismatch' || (!x.blocking && x.severity !== 'info')).map((x) => x.text);
  const card: RoofCard = {
    v: ROOF_CARD_VERSION,
    lookupId: input.lookupId,
    stamp: input.stamp,
    address: r.address ?? input.jobAddress,
    photoMonth: imageryText({ imagery: r.photo?.imagery ?? r.imagery }),
    photo: !!r.photo,
    leftOut: faces.excluded.length > 0,
    figures: {
      atticFloorSqft: opens.atticFloorSqft === null ? null : roundSqft(opens.atticFloorSqft),
      roofSqft: roof === null ? null : roundSqft(roof),
      pitches: cardPitches(r, opens.mainPitch),
      faces: r.segments.length,
      eaveFt: length(ft?.eave),
      ridgeFt: length(ft?.ridge),
      rakeFt: length(ft?.rake),
      stories: structureHeights(r)[0]?.stories ?? null,
    },
    confidence: { level: confidence.level, label: confidence.label, bandPct: confidence.bandPct, reasons: distinct(reasons).slice(0, 2) },
    house: { checked: check !== null, by: check?.byName ?? null, found: check === null && !confidence.needsConfirm },
  };
  const drawing: RoofDrawing = {
    center: r.center,
    box: r.box,
    point: r.point,
    outline: r.outline,
    faces: r.faces,
    segments: r.segments.map((s) => ({ n: s.n, center: s.center })),
    edges: r.edges.map((e) => ({ type: e.type, path: e.path, lengthM: e.lengthM })),
    excluded: [...faces.excluded],
    photo: r.photo ?? null,
  };
  return { card, drawing };
}

// ---------------------------------------------------------------------------------------------
// The card's words
// ---------------------------------------------------------------------------------------------

export const ROOF_ESTIMATES_LINE = 'These are satellite estimates. Check sizes on site.';

/** The house check, in one line. */
export function houseLine(house: RoofCard['house']): string {
  if (house.checked) return house.by ? `Right house: checked by ${house.by}.` : 'Right house: checked.';
  if (house.found) return 'Google matched this address to the house.';
  return 'Not checked on site: confirm this is the right house.';
}

export const CONFIDENCE_WORDS: Record<ConfidenceLevel, string> = {
  high: 'Confidence: High',
  check: 'Confidence: Check',
  low: 'Confidence: Low',
};

/** "Sizes may be about 10% off either way." */
export const bandLine = (bandPct: number) => `Sizes may be about ${Math.round(bandPct)}% off either way.`;

/** Why a lookup failed, in plain words (the code is lib/roof/takeoff's, or the database's "timeout"). */
export function failureLine(code: string): string {
  switch (code) {
    case 'not_found':
      return 'Google could not find this house from the address. Ask the office to check the address.';
    case 'no_roof_data':
      return 'Google has no roof data for this house.';
    case 'invalid':
      return 'The address could not be used for a roof lookup. Ask the office to check the address.';
    case 'refused':
    case 'not_configured':
      return 'The roof lookup is not set up. Ask the office.';
    case 'gone':
      return 'The roof lookup saved for this job is no longer there.';
    default:
      return 'The roof lookup did not answer.';
  }
}

/** What the card says when there is no lookup to show. `saved`: the phone has nothing kept for the job. */
export function stateLine(state: Exclude<JobRoofState, 'done'>, opts: { online: boolean; closed: boolean }): string {
  switch (state) {
    case 'looking':
      return 'Looking up the roof from the satellite photo. This can take a minute.';
    case 'no_address':
      return 'The address is missing, so the roof cannot be looked up. Ask the office to add the street, town, state and ZIP.';
    case 'not_configured':
      return 'The roof lookup is not set up. Ask the office.';
    case 'busy':
      return 'Too many roof lookups in the last hour. Open this job again later.';
    case 'failed':
      return 'The roof lookup did not answer.';
    case 'none':
      if (opts.closed) return 'No roof lookup was saved for this job.';
      return opts.online ? 'No roof lookup for this job yet.' : 'No roof on this phone yet. It is looked up the next time this job is opened with signal.';
  }
}

/** A full address to look up from a job's parts, or null (lib/roof/lookup lookupAddress rules). */
export function jobAddressLine(a: { street: string | null; city: string | null; state: string | null; zip: string | null }): string {
  return [a.street, a.city, [a.state, a.zip].filter(Boolean).join(' ')].map((s) => (s ?? '').trim()).filter(Boolean).join(', ');
}
