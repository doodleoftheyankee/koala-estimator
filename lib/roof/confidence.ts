// One confidence signal for a lookup: a level (High, Check or Low), at most three reasons, each
// with the one thing that fixes it, and a band (about ±5, ±10 or ±15%) to show around the numbers
// when the level is Low. It replaces the scattered signals (photo chip, green line, the photo's
// quality words, the always-on list to check on site) and catches the most dangerous error, a
// wrong house: a typed house number, street or ZIP that isn't the one Google matched.
//
// Also the one mapping of Roof Takeoff's English warnings to codes (readWarning), so the app
// decides by code instead of matching their wording in several places: the codes Roof Takeoff sends
// with them (contract 1.3), else read from the words. Pure.
import { addressMismatch, type AddressMismatch } from './address';
import { checkOnSite, DEFAULT_OVERHANG_IN, imageryText, LEFT_OUT_TOO_BIG, MEDIUM_PHOTO, NO_ROOF_MESSAGE, resultWarnings, roofFigures, roundSqft, showUnmatched, SQFT_PER_M2, type RoofChoices, type RoofResult } from './lookup';
import { defaultRoles, insideWalls, lowerRoofQuestion, openQuestions, partFloorSqft, roofStructures, type RoofStructure, type StructureRoles } from './structures';
import { koalaWording, warningCode, type WarningCode } from './warnings';

// ---------------------------------------------------------------------------------------------
// Roof Takeoff's warnings, as codes (lib/roof/warnings.ts), with the words to show
// ---------------------------------------------------------------------------------------------

export { WARNING_CODES, warningCode, type WarningCode } from './warnings';

export interface PartnerWarning {
  code: WarningCode;
  /** What the estimator reads: this app's sentence for the code, or Roof Takeoff's reworded for this app. */
  text: string;
}

/** One of Roof Takeoff's warnings: its code (the one it sent, contract 1.3, else read from the words) and the words to show. */
export function readWarning(text: string, code: WarningCode = warningCode(text.replace(/\s+/g, ' ').trim())): PartnerWarning {
  const clean = text.replace(/\s+/g, ' ').trim();
  return { code, text: code === 'NO_ROOF_DATA' ? NO_ROOF_MESSAGE : koalaWording(clean) };
}

export const readWarnings = (texts: readonly string[]): PartnerWarning[] => texts.filter((t) => t.trim()).map((t) => readWarning(t));

/** A result's warnings, each by the code it came with (contract 1.3) or its words (a v1.2 answer, a lookup saved before). */
export const resultPartnerWarnings = (r: Pick<RoofResult, 'warnings' | 'warningCodes'>): PartnerWarning[] =>
  resultWarnings(r)
    .filter((w) => w.text.trim())
    .map((w) => readWarning(w.text, w.code));

// ---------------------------------------------------------------------------------------------
// The level and its reasons
// ---------------------------------------------------------------------------------------------

export type ConfidenceLevel = 'high' | 'check' | 'low';
export const CONFIDENCE_LABELS: Record<ConfidenceLevel, string> = { high: 'High', check: 'Check', low: 'Low' };
/** About how far off the numbers may be at each level (percent either way), for the range shown at Low. */
export const CONFIDENCE_BAND_PCT: Record<ConfidenceLevel, number> = { high: 5, check: 10, low: 15 };
/** A photo older than this many months may miss additions and new garages. */
export const OLD_PHOTO_MONTHS = 36;
/** Outline with no roof data over this share of the footprint makes the numbers rough. */
export const ROUGH_UNMATCHED_SHARE = 0.15;
/** Reasons shown at most. */
export const MAX_REASONS = 3;

export type ReasonCode =
  | 'address_mismatch'
  | 'rough_placement'
  | 'pin_unconfirmed'
  | 'lower_unanswered'
  | 'no_faces'
  | 'no_outline'
  | 'box_outline'
  | 'blurry_photo'
  | 'unmatched'
  | 'scaled_outline'
  | 'medium_photo'
  | 'old_photo'
  | 'no_shapes'
  | 'shared_wall'
  | 'mostly_flat'
  | 'partner'
  | 'same_height_garage'
  | 'traced';

/** What the reason's fix does: the screen turns it into a button or a link to the right place. */
export type FixAction = 'confirm_house' | 'answer_lower' | 'open_structures' | 'check_photo' | 'check_on_site';

export interface ConfidenceReason {
  code: ReasonCode;
  /** low: the numbers are rough. check: something to check or answer. info: worth knowing; doesn't change the level. */
  severity: 'low' | 'check' | 'info';
  /** Blocks Use and Start until it is done (the house check, a lower roof's question). */
  blocking: boolean;
  text: string;
  fix: { action: FixAction; label: string };
  /** Roof Takeoff's warning code behind it, if any. */
  warning?: WarningCode;
}

export interface Confidence {
  level: ConfidenceLevel;
  /** "High", "Check" or "Low". */
  label: string;
  /** At most MAX_REASONS, the ones to act on first; always including one at the level's severity. */
  reasons: ConfidenceReason[];
  /** Every reason, for the printed report. */
  all: ConfidenceReason[];
  /** About ±5, ±10 or ±15 (percent). */
  bandPct: number;
  /** Google matched another house number, street or ZIP than the one typed (null when they agree). */
  mismatch: AddressMismatch | null;
  /** "Right house" is needed before Use and Start: Google placed the address roughly, a tapped roof, or a mismatch. */
  needsConfirm: boolean;
}

export interface ConfidenceInput {
  /** The estimator said this is the right house (Right house, or the tapped roof). */
  confirmed: boolean;
  /** The address as typed (the page) or as the estimate has it (an area); null for a pin. */
  typed?: string | null;
  /** For the photo's age. */
  now?: Date;
  /** The structures and their roles (default: worked out from the result, with the starting roles). */
  structures?: readonly RoofStructure[];
  roles?: StructureRoles;
  /** The overhang chosen, for a lower roof's floor inside the walls (default 12"). */
  overhangIn?: number;
}

const FIX = {
  house: { action: 'confirm_house', label: 'Check the house' },
  lower: { action: 'answer_lower', label: 'Answer it' },
  structures: { action: 'open_structures', label: 'Check the roof parts' },
  photo: { action: 'check_photo', label: 'Check the photo' },
  site: { action: 'check_on_site', label: 'Check on site' },
} as const satisfies Record<string, ConfidenceReason['fix']>;

const comma = (n: number) => n.toLocaleString('en-US');

/** Whole months from a photo's month to now ("Jun 2023" to Dec 2026 is 42). */
export function photoAgeMonths(imagery: RoofResult['imagery'], now: Date): number | null {
  return imagery ? (now.getFullYear() - imagery.year) * 12 + (now.getMonth() + 1 - imagery.month) : null;
}

/** Google matched only part of the address it was asked (contract 1.3 place.partialMatch); never for a pin. */
const partialMatch = (r: Pick<RoofResult, 'precision' | 'match'>) => r.precision !== 'PIN' && r.match?.partial === true;

/** Partner warnings that a reason of this app already covers (shown once, in this app's words). */
const COVERED: ReadonlySet<WarningCode> = new Set<WarningCode>(['LOW_IMAGERY', 'NO_FACES', 'PARTIAL_FACES', 'NO_ROOF_DATA', 'ADDRESS_NOT_FOUND']);

/**
 * The confidence in a lookup. Its inputs: where Google placed the address (ROOFTOP,
 * RANGE_INTERPOLATED, GEOMETRIC_CENTER, APPROXIMATE, or PIN for a tapped roof), whether the house
 * was confirmed, the typed vs matched house number, street and ZIP, the photo's detail and age,
 * an outline from the box or none, the outline with no roof data, missing faces or face shapes,
 * lower roofs not answered yet, and Roof Takeoff's own warnings.
 */
export function roofConfidence(r: RoofResult, input: ConfidenceInput): Confidence {
  const { confirmed } = input;
  const now = input.now ?? new Date();
  const structures = input.structures ?? roofStructures(r);
  const roles = input.roles ?? defaultRoles(r, structures);
  const mismatch = r.precision === 'PIN' ? null : addressMismatch(input.typed, r.address);
  const out: ConfidenceReason[] = [];
  const add = (code: ReasonCode, severity: ConfidenceReason['severity'], text: string, fix: ConfidenceReason['fix'], extra: Partial<ConfidenceReason> = {}) =>
    out.push({ code, severity, blocking: false, text, fix, ...extra });

  // The house.
  if (!confirmed && mismatch) add('address_mismatch', 'check', mismatch.text, FIX.house, { blocking: true });
  else if (!confirmed && r.precision === 'PIN') add('pin_unconfirmed', 'check', 'Is the white outline on the roof you tapped?', FIX.house, { blocking: true });
  else if (!confirmed && r.precision !== 'ROOFTOP') add('rough_placement', 'check', "Google placed this address roughly, so the white outline may be on a neighbour's house.", FIX.house, { blocking: true });
  // Contract 1.3: Google matched only part of the address (a street, not the house number), even
  // when it then placed it on a roof.
  else if (!confirmed && partialMatch(r)) add('rough_placement', 'check', 'Google matched only part of the address, so the white outline may be on another house.', FIX.house, { blocking: true });

  // Lower roofs nobody has answered.
  const open = openQuestions(structures, roles);
  if (open.length === 1) add('lower_unanswered', 'check', lowerRoofQuestion(open[0]!, partFloorSqft(r, open[0]!, input.overhangIn ?? DEFAULT_OVERHANG_IN)), FIX.lower, { blocking: true });
  else if (open.length > 1) add('lower_unanswered', 'check', `${open.length} lower roofs: what is under them?`, FIX.lower, { blocking: true });

  // The measurements.
  if (!r.segments.length) add('no_faces', 'low', 'Google has no roof faces for this house, so no faces can be left out.', FIX.site);
  if (r.perimeterSource === 'none') add('no_outline', 'low', "No outline was found, so the overhang can't be taken off. Check the size on site.", FIX.site);
  else if (r.perimeterSource === 'box') add('box_outline', 'low', "No outline was traced, so the overhang taken off is rough: from the building's size.", FIX.site);
  if (r.quality === 'LOW') add('blurry_photo', 'low', 'Blurry photo: check the sizes and the pitch on site.', FIX.site);
  // An outline traced or corrected on the photo (P2-B): its size is the estimator's, until checked on site.
  if (r.traced && !r.traced.checked) add('traced', 'check', `Outline traced on the photo${r.traced.by ? ` by ${r.traced.by}` : ''}: check its size on site.`, FIX.site);
  if (showUnmatched(r)) {
    const share = r.footprintM2 > 0 ? r.unmatchedM2 / r.footprintM2 : 0;
    add(
      'unmatched',
      share >= ROUGH_UNMATCHED_SHARE ? 'low' : 'check',
      `${comma(roundSqft(r.unmatchedM2 * SQFT_PER_M2))} sq ft of the outline has no roof data (a carport or flat part?).`,
      FIX.structures,
    );
  }
  if (r.quality === 'MEDIUM') add('medium_photo', 'check', MEDIUM_PHOTO, FIX.site);
  const age = photoAgeMonths(r.imagery, now);
  if (age !== null && age > OLD_PHOTO_MONTHS) add('old_photo', 'check', `Old aerial photo: additions possible since ${imageryText(r)}.`, FIX.photo);

  // Roof Takeoff's warnings not said above, once each.
  const seen = new Set<WarningCode>();
  for (const w of resultPartnerWarnings(r)) {
    if (COVERED.has(w.code) || (w.code !== 'OTHER' && seen.has(w.code))) continue;
    seen.add(w.code);
    // An outline from the box or none is said above.
    if ((w.code === 'NO_LAYERS' || w.code === 'NO_OUTLINE') && r.perimeterSource !== 'outline') continue;
    const code: ReasonCode =
      w.code === 'OUTLINE_SCALED'
        ? 'scaled_outline'
        : w.code === 'SHARED_WALL'
          ? 'shared_wall'
          : w.code === 'MOSTLY_FLAT'
            ? 'mostly_flat'
            : w.code === 'NO_HEIGHTS' || w.code === 'NO_FACE_SHAPES' || w.code === 'UNTRACED_FACES' || w.code === 'ODD_LAYOUT'
              ? 'no_shapes'
              : 'partner';
    add(code, 'check', w.text, code === 'no_shapes' ? FIX.photo : FIX.site, { warning: w.code });
  }
  if (r.segments.length && !r.faces.length && !out.some((x) => x.code === 'no_shapes')) {
    add('no_shapes', 'check', "Google's face shapes weren't measured, so faces can't be picked on the photo. Use the list of roof parts.", FIX.structures);
  }

  // Roof Takeoff marks a roof lower only when it is well below the main one.
  if (r.segments.length && !structures.some((s) => s.lower && !s.flat)) {
    add('same_height_garage', 'info', "A garage at the same height as the house can't be told apart: check the photo.", FIX.photo);
  }

  const order: ReasonCode[] = [
    'address_mismatch',
    'pin_unconfirmed',
    'rough_placement',
    'lower_unanswered',
    'no_faces',
    'no_outline',
    'box_outline',
    'traced',
    'blurry_photo',
    'unmatched',
    'scaled_outline',
    'medium_photo',
    'old_photo',
    'no_shapes',
    'shared_wall',
    'mostly_flat',
    'partner',
    'same_height_garage',
  ];
  const rank = { low: 0, check: 1, info: 2 } as const;
  // Blocking first (they stop Use and Start), then the roughest, then in the order above.
  const all = out
    .map((x, i) => ({ x, i }))
    .sort((a, b) => Number(b.x.blocking) - Number(a.x.blocking) || rank[a.x.severity] - rank[b.x.severity] || order.indexOf(a.x.code) - order.indexOf(b.x.code) || a.i - b.i)
    .map(({ x }) => x);
  const level: ConfidenceLevel = all.some((x) => x.severity === 'low') ? 'low' : all.some((x) => x.severity === 'check') ? 'check' : 'high';
  const reasons = all.slice(0, MAX_REASONS);
  // The level is always explained: a Low reason cut off by two blocking ones takes the last place.
  if (level === 'low' && !reasons.some((x) => x.severity === 'low')) reasons[MAX_REASONS - 1] = all.find((x) => x.severity === 'low')!;
  return {
    level,
    label: CONFIDENCE_LABELS[level],
    reasons,
    all,
    bandPct: CONFIDENCE_BAND_PCT[level],
    mismatch,
    needsConfirm: !confirmed && (r.precision !== 'ROOFTOP' || mismatch !== null || partialMatch(r)),
  };
}

/** The range to show around a number at this band, rounded to 10 sq ft: 1,610 at ±15% is 1,370 to 1,850. */
export function bandRange(sqft: number, bandPct: number): { low: number; high: number } {
  return { low: roundSqft(sqft * (1 - bandPct / 100)), high: roundSqft(sqft * (1 + bandPct / 100)) };
}

// ---------------------------------------------------------------------------------------------
// On paper
// ---------------------------------------------------------------------------------------------

/** "face 3", "faces 3 and 4", "faces 3, 4 and 5". */
function facesWords(ns: readonly number[]): string {
  if (ns.length === 1) return `face ${ns[0]}`;
  return `faces ${ns.slice(0, -1).join(', ')} and ${ns.at(-1)}`;
}

/**
 * "Check on site" on paper (the printed report and Copy summary), which go out without the screen's
 * house check and question, so what isn't settled yet comes first: another house than the one
 * typed, not confirmed ("Not confirmed: Google found 12 Elkton Rd, not 878."), and each lower roof
 * nobody has answered ("Not answered: Lower roof (faces 3 and 4, 520 sq ft inside the walls) is left
 * out of these numbers.", its one number). Then checkOnSite's list in words for paper. Parts left
 * out that add up to more than the whole roof (so no attic floor) are said first.
 */
export function paperChecks(
  r: RoofResult,
  choices: RoofChoices,
  input: { confirmed: boolean; mismatch: AddressMismatch | null; structures: readonly RoofStructure[]; open: readonly RoofStructure[] },
): string[] {
  const f = roofFigures(r, choices);
  const out: string[] = [];
  // No attic floor to go by (never a bare 0 without why).
  if (f.overLeftOut) out.push(LEFT_OUT_TOO_BIG);
  if (!input.confirmed && input.mismatch) out.push(`Not confirmed: ${input.mismatch.text}`);
  // Each lower roof by the one number the screen says it by (its floor inside the walls).
  for (const s of input.open) out.push(`Not answered: ${s.name} (${facesWords(s.faces)}, ${insideWalls(partFloorSqft(r, s, choices.overhangIn))}) is left out of these numbers.`);
  // Another house than typed is said above (in place of the rough placement).
  return [...out, ...checkOnSite(r, f, 'attic', input.confirmed || Boolean(input.mismatch), true)];
}
