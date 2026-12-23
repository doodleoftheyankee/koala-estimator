// The Roof card on the field tech sheet (app/crew/RoofCard.tsx): what a crew reads of the satellite
// lookup of a job's house. Read only, sized for a phone, and never a price. The server builds it from
// the lookup and the choices saved with it (buildRoofCard: the numbers the lookup opens on, as the
// Roof lookup page's recent list says them), and sends the phone the card and, once, what its small
// picture is painted from (the photo and the outline: RoofDrawing, never kept on the phone). The
// phone keeps the card and the painted picture with the job (lib/offline/crewRoof.ts), so the sheet
// shows the roof with no signal. Pure (no network, no DOM).
import { z } from 'zod';
import { roofConfidence, type ConfidenceLevel, type ConfidenceReason } from './confidence';
import { parseUsAddress } from './address';
import type { LookupCheck, LookupChoices } from './choices';
import { structureHeights } from './extras';
import { DEFAULT_OVERHANG_IN, EDGE_TYPES, imageryText, pitchText, roundFt, roundSqft, type RoofResult } from './lookup';
import { openingNumbers } from './recent';
import { edgeFeet, edgesMeasured, roofSurfaceSqft } from './roofing';
import { openQuestions, roofStructures, startFaces, structureRoles } from './structures';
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
  /** The address Google matched; null when it gave none (a roof picked on the photo). */
  address: z.string().max(300).nullable(),
  /** The job's own address, for the Roof lookup tool (roofToolHref); null when it is not a full one. */
  jobAddress: z.string().max(300).nullable().default(null),
  /** The roof was picked on the photo, not looked up by an address. */
  picked: z.boolean().default(false),
  /** "Jun 2023": when the photo was taken; null when not known. */
  photoMonth: z.string().max(40).nullable(),
  /** The picture has a photo behind the outline (some lookups have only the outline). */
  photo: z.boolean(),
  /** Parts of the roof are striped in the picture: not counted in the attic floor. */
  leftOut: z.boolean(),
  /** Parts are not counted in the attic floor and Google gave no shape for them: the picture does not show which. */
  leftOutUnseen: z.boolean().default(false),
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
    /** Why, in the lookup's own words or a crew's (two, and a third when they leave out why it is Low). */
    reasons: z.array(z.string().max(300)).max(3),
  }),
  house: z.object({
    /** Someone said the outline is on the right house. */
    checked: z.boolean(),
    /** Their first name; null when not known. */
    by: z.string().max(80).nullable(),
    /** Google matched the address to the house itself; nobody has looked, so it is still to confirm. */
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

/** A sentence that tells the reader to use a control of the Roof lookup tool. */
const TOOL_WORDS = /\btap\b|\bby hand\b|list of roof parts/i;

/**
 * A reason as the crew reads it on the card, or null to leave it out. The card has none of the tool's
 * controls (no question to answer, no faces to pick, no list of roof parts), so what is said about
 * those there is said here as what it means on site. The house check has its own line on the card.
 */
function crewReason(x: ConfidenceReason, lowerRoofs: number): string | null {
  switch (x.code) {
    case 'pin_unconfirmed':
    case 'rough_placement':
      return null;
    case 'lower_unanswered':
      return lowerRoofs > 1
        ? `${lowerRoofs} lower roofs (a garage or porch?) are not counted in the attic floor. Check them on site.`
        : 'A lower roof (a garage or porch?) is not counted in the attic floor. Check it on site.';
    case 'no_faces':
      return 'Google has no roof faces for this house. Measure the pitch on site.';
  }
  if (x.severity === 'info') return null;
  if (x.code === 'no_shapes' && (x.warning === undefined || x.warning === 'ODD_LAYOUT')) return 'Not every part of this roof could be measured from the photo. Check it on site.';
  const said = (x.text.match(/[^.?!]+[.?!]*\s*/g) ?? [x.text]).filter((t) => !TOOL_WORDS.test(t)).join('').trim();
  return said || null;
}

/** Why the card says Check when only whose house it is does: where Google placed the address, or a tapped roof nobody checked. */
const PLACED_ROUGHLY = "Google placed this address roughly. The outline may be on a neighbour's house.";
const PICKED_UNCHECKED = 'This roof was picked on the photo, and nobody has checked that it is the right house.';

export interface RoofCardInput {
  lookupId: string;
  stamp: string;
  /** The choices saved with the lookup (a traced outline, the overhang, the answers), or null. */
  choices: LookupChoices | null;
  /** Who said it is the right house, or null. */
  check: LookupCheck | null;
  /** The job's own address, as the server has it. */
  jobAddress: string | null;
  /** The address the lookup was typed for, when that and Google's are both of another house than the job's now. */
  lookedUpFor?: string | null;
  /** It is the same building, but only one of the two addresses names a unit. */
  unitOpen?: boolean;
  /** The roof was picked on the photo. */
  picked?: boolean;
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
  // Another house than the job's address comes first: Google's match, else the address looked up.
  const typed = input.lookedUpFor && !confidence.mismatch ? input.lookedUpFor.trim() : null;
  const lowerRoofs = openQuestions(structures, roles).length;
  const said = confidence.all.flatMap((x) => {
    const text = crewReason(x, lowerRoofs);
    return text === null ? [] : [{ text, low: x.severity === 'low' }];
  });
  if (typed) said.unshift({ text: `This roof was looked up for ${typed}${input.unitOpen ? '. Check on site that it is the right unit.' : ', not for the address of this job.'}`, low: false });
  // Never a Check or a Low without its reason.
  if (!said.length && confidence.level !== 'high') said.push({ text: r.precision === 'PIN' || input.picked ? PICKED_UNCHECKED : PLACED_ROUGHLY, low: false });
  const why = said.slice(0, 2);
  const low = said.find((x) => x.low);
  if (low && !why.some((x) => x.low)) why.push(low);
  const reasons = distinct(why.map((x) => x.text));
  // The picture stripes only a face Google gave a shape for (lib/roof/draw paintRoofMap).
  const shaped = new Set(r.faces.filter((f) => f.poly.length >= 3).map((f) => f.n));
  const card: RoofCard = {
    v: ROOF_CARD_VERSION,
    lookupId: input.lookupId,
    stamp: input.stamp,
    address: r.address,
    jobAddress: parseUsAddress(input.jobAddress) ? input.jobAddress : null,
    picked: input.picked === true,
    photoMonth: imageryText({ imagery: r.photo?.imagery ?? r.imagery }),
    photo: !!r.photo,
    leftOut: faces.excluded.some((n) => shaped.has(n)),
    leftOutUnseen: faces.excluded.some((n) => !shaped.has(n)),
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
    confidence: { level: confidence.level, label: confidence.label, bandPct: confidence.bandPct, reasons },
    house: { checked: check !== null, by: check?.byName ?? null, found: check === null && !confidence.needsConfirm && !typed },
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

/**
 * The Roof lookup tool on a lookup (app/field/roof), for the job's own address: what Google matched may
 * be the road or the house next door, and a roof looked up again there must be the job's.
 */
export function roofToolHref(card: Pick<RoofCard, 'lookupId' | 'address' | 'jobAddress'>): string {
  const address = card.jobAddress ?? card.address;
  return `/field/roof?${new URLSearchParams({ lookup: card.lookupId, ...(address ? { address } : {}) })}`;
}

// ---------------------------------------------------------------------------------------------
// The card's words
// ---------------------------------------------------------------------------------------------

export const ROOF_ESTIMATES_LINE = 'These are satellite estimates. Check sizes on site.';

/** The house check: who looked, or that nobody has (Google matching the address is not someone looking). */
export function houseLine(house: RoofCard['house']): string {
  if (house.checked) return house.by ? `Right house: checked by ${house.by}.` : 'Right house: checked.';
  const open = 'Not checked on site: confirm this is the right house.';
  return house.found ? `${open} Google matched the address to it, but nobody has looked.` : open;
}

export const CONFIDENCE_WORDS: Record<ConfidenceLevel, string> = {
  high: 'Confidence: High',
  check: 'Confidence: Check',
  low: 'Confidence: Low',
};

/** Which parts of the roof the attic floor leaves out, as the picture shows them; null when none. */
export function leftOutLine(card: Pick<RoofCard, 'leftOut' | 'leftOutUnseen'>): string | null {
  const striped = 'The striped parts are not counted in the attic floor.';
  if (card.leftOut) return card.leftOutUnseen ? `${striped} Some other parts are not counted either, and the picture does not show which.` : striped;
  return card.leftOutUnseen ? 'Some parts of the roof are not counted in the attic floor. The picture does not show which.' : null;
}

/** "Sizes may be about 10% off either way." */
export const bandLine = (bandPct: number) => `Sizes may be about ${Math.round(bandPct)}% off either way.`;

/**
 * Why a lookup failed, in plain words (the code is lib/roof/takeoff's, the database's "timeout", or
 * lib/roof/jobRoof's own). `office`: the reader is the owner or the office, who fix it themselves; a
 * crew and an estimator are told to ask them.
 */
export function failureLine(code: string, office = false): string {
  const fixAddress = office ? "Check the job's address." : 'Ask the office to check the address.';
  switch (code) {
    case 'not_found':
      return `Google could not find this house from the address. ${fixAddress}`;
    case 'no_roof_data':
      return 'Google has no roof data for this house.';
    case 'invalid':
      return `The address could not be used for a roof lookup. ${fixAddress}`;
    case 'refused':
    case 'not_configured':
      return notSetUp(office);
    case 'gone':
      return 'The roof lookup saved for this job is no longer there.';
    case 'address_changed':
      return 'The address of this job changed after its roof was looked up. Look it up again for the new address.';
    case 'not_saved':
      return 'The roof was looked up but could not be saved.';
    default:
      return 'The roof lookup did not answer.';
  }
}

const notSetUp = (office: boolean) => (office ? 'The roof lookup is not set up yet, so no roof can be looked up.' : 'The roof lookup is not set up. Ask the office.');

/**
 * What the card says when there is no lookup to show. `unreachable`: the server did not answer when
 * this sheet asked, so what the phone last heard may be old. `heard`: "none" is the server's own answer,
 * not a phone that has nothing yet.
 */
export function stateLine(state: Exclude<JobRoofState, 'done'>, opts: { online: boolean; closed: boolean; office?: boolean; unreachable?: boolean; heard?: boolean }): string {
  if (opts.unreachable && opts.online && state !== 'looking' && state !== 'failed') return 'The roof could not be loaded. Open this job again to try once more.';
  switch (state) {
    case 'looking':
      return 'Looking up the roof from the satellite photo. This can take a minute.';
    case 'no_address':
      return `The address is missing, so the roof cannot be looked up. ${opts.office ? "Add the street, town, state and ZIP to the job's address." : 'Ask the office to add the street, town, state and ZIP.'}`;
    case 'not_configured':
      return notSetUp(opts.office === true);
    case 'busy':
      return 'Too many roof lookups in the last hour. Open this job again later.';
    case 'failed':
      return 'The roof lookup did not answer.';
    case 'none':
      if (opts.closed && !opts.online && !opts.heard) return 'No roof on this phone. If one was saved for this job, it shows the next time you open it with signal.';
      if (opts.closed) return 'No roof lookup was saved for this job.';
      return opts.online ? 'No roof lookup for this job yet.' : 'No roof on this phone yet. It is looked up the next time this job is opened with signal.';
  }
}

/** A full address to look up from a job's parts, or null (lib/roof/lookup lookupAddress rules). */
export function jobAddressLine(a: { street: string | null; city: string | null; state: string | null; zip: string | null }): string {
  return [a.street, a.city, [a.state, a.zip].filter(Boolean).join(' ')].map((s) => (s ?? '').trim()).filter(Boolean).join(', ');
}
