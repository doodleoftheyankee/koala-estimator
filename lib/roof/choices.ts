// What a finished lookup remembers besides its result (roof_lookups confirmed_at, confirmed_by and
// choices; migration 20261202000001): the house check (who said the outline is on the right house,
// and when) and the estimator's choices (the overhang, what is under each part of the roof, the
// faces left out per group, the roofing waste). The phone saves them (PATCH /api/roof/[id]) and puts
// them back when the same lookup comes back (a reload, a saved lookup, Start an estimate here), so
// the house is not checked again and the answers are not asked again. Information only: nothing is
// priced from them. Pure.
import { z } from 'zod';
import { whenText } from './lookup';
import { STRUCTURE_ROLES } from './structures';
import { insulationChecksSchema, NO_CHECKS, type InsulationChecks } from './insulation';
import { tracedOutlineSchema, type TracedOutline } from './trace';
import { addedBuildingSchema, MAX_BUILDINGS, readBuildings, type AddedBuilding } from './buildings';

/** The most overhang (inches) and roofing waste (percent) a saved choice may hold. */
const MAX_OVERHANG_IN = 48;
const MAX_WASTE_PCT = 50;
const MAX_ROLES = 100;
const MAX_FACES = 400;

const faceChoicesSchema = z.object({
  excluded: z.array(z.number().int().min(1).max(9999)).max(MAX_FACES),
  unmatchedOut: z.boolean(),
});

/** The faces chosen per group: the house areas, the garage, the wall run (lib/roof/lookup FaceGroup). */
const facesSchema = z.object({ house: faceChoicesSchema.optional(), garage: faceChoicesSchema.optional(), walls: faceChoicesSchema.optional() });

/**
 * The choices saved with a lookup. null for the overhang or the waste means the default. `roles`
 * holds only the estimator's answers, by structure id (lib/roof/structures: "f3-4", "unmatched");
 * a part not in it has its default role.
 */
export const lookupChoicesSchema = z.object({
  overhangIn: z.number().finite().min(0).max(MAX_OVERHANG_IN).nullable(),
  roles: z
    // By structure id, which lists its faces ("f1-2-3"): a big roof's main part has a long one.
    .record(z.string().min(1).max(1000), z.enum(STRUCTURE_ROLES))
    .refine((r) => Object.keys(r).length <= MAX_ROLES, { message: 'Too many roof parts.' }),
  faces: facesSchema,
  wastePct: z.number().finite().min(0).max(MAX_WASTE_PCT).nullable(),
  // Each of these is left out when not set, so a save with none of them is as before.
  /** The rakes' own overhang (P1-F); missing or null: as far as the eaves. */
  rakeIn: z.number().finite().min(0).max(MAX_OVERHANG_IN).nullable().optional(),
  /** The on-site checklist with the floors and rafter spacing (P1-F). */
  checks: insulationChecksSchema.optional(),
  /** The outline traced or corrected on the photo (P2-B). */
  trace: tracedOutlineSchema.nullable().optional(),
  /** Other buildings kept with the house (P2-B). */
  buildings: z.array(addedBuildingSchema).max(MAX_BUILDINGS).optional(),
});
export type LookupChoices = z.infer<typeof lookupChoicesSchema>;

/** Reading a row: what an older save left out is the default (a newer save's extra keys are dropped). */
const storedChoicesSchema = z.object({
  overhangIn: lookupChoicesSchema.shape.overhangIn.optional().default(null),
  roles: lookupChoicesSchema.shape.roles.optional().default({}),
  faces: facesSchema.optional().default({}),
  wastePct: lookupChoicesSchema.shape.wastePct.optional().default(null),
  // A broken one of these is dropped, not the whole save.
  rakeIn: lookupChoicesSchema.shape.rakeIn.catch(undefined),
  checks: lookupChoicesSchema.shape.checks.catch(undefined),
  trace: lookupChoicesSchema.shape.trace.catch(undefined),
  buildings: z
    .unknown()
    .optional()
    .transform((v) => (v === undefined ? undefined : readBuildings(v))),
});

/** The choices saved with a lookup, or null when it has none (or none this app can read). */
export function readChoices(v: unknown): LookupChoices | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const r = storedChoicesSchema.safeParse(v);
  return r.success ? r.data : null;
}

/** The earliest and latest time a save may say it was sent (ms; 13 digits, so they also compare as text). */
export const SENT_AT = { min: 1_000_000_000_000, max: 9_999_999_999_999 } as const;

/**
 * PATCH /api/roof/[id]: the house check (true: "Right house"; false: not the house, Tap the right
 * roof), the choices, or both. Who checked is the person signed in, never a name sent here.
 * `sentAt`: when its choices were made on the phone (ms), so the choices made last are the ones kept,
 * whoever made them and whatever order the saves arrive in (missing from an older copy of the app:
 * taken as it comes). `sentNow`: the phone's own clock when it sent the save (ms): the server moves
 * `sentAt` by how far that clock is from its own, so a phone whose clock is fast or slow can't put
 * its choices after (or before) someone else's that were really made later.
 */
export const lookupPatchSchema = z
  .strictObject({
    confirmed: z.boolean().optional(),
    choices: lookupChoicesSchema.optional(),
    sentAt: z.number().int().min(SENT_AT.min).max(SENT_AT.max).optional(),
    sentNow: z.number().int().min(SENT_AT.min).max(SENT_AT.max).optional(),
  })
  .refine((b) => b.confirmed !== undefined || b.choices !== undefined, { message: 'Nothing to save.' });
export type LookupPatch = z.infer<typeof lookupPatchSchema>;

/** When a save's choices were made, on the server's clock: the phone's time moved by how far its clock was off when it sent the save (`sentNow`), never later than now. */
export function onServerClock(sentAt: number, sentNow: number | undefined, now = Date.now()): number {
  const t = sentNow === undefined ? sentAt : sentAt + (now - sentNow);
  return Math.max(SENT_AT.min, Math.min(now, Math.round(t)));
}

/** A house's choices as the phone keeps them (lib/offline/roofLookup HouseLookup), as plain choices to save. */
export function choicesFrom(h: {
  overhangIn: number | null;
  roles: Readonly<Record<string, (typeof STRUCTURE_ROLES)[number]>>;
  faces: Partial<Record<'house' | 'garage' | 'walls', { excluded: readonly number[]; unmatchedOut: boolean }>>;
  wastePct: number | null;
  rakeIn?: number | null;
  checks?: InsulationChecks;
  trace?: TracedOutline | null;
  buildings?: readonly AddedBuilding[];
}): LookupChoices {
  const faces: LookupChoices['faces'] = {};
  for (const g of ['house', 'garage', 'walls'] as const) {
    const c = h.faces[g];
    if (c) faces[g] = { excluded: [...c.excluded], unmatchedOut: c.unmatchedOut };
  }
  return {
    overhangIn: h.overhangIn,
    roles: { ...h.roles },
    faces,
    wastePct: h.wastePct,
    ...(h.rakeIn !== null && h.rakeIn !== undefined ? { rakeIn: h.rakeIn } : {}),
    ...(h.checks && !sameChecks(h.checks, NO_CHECKS) ? { checks: { ...h.checks } } : {}),
    ...(h.trace ? { trace: h.trace } : {}),
    ...(h.buildings?.length ? { buildings: [...h.buildings] } : {}),
  };
}

const sameChecks = (a: InsulationChecks, b: InsulationChecks) => (Object.keys(b) as Array<keyof InsulationChecks>).every((k) => a[k] === b[k]);

/** Whether there is anything to save (a choice other than every default). */
export function hasChoices(c: LookupChoices): boolean {
  return (
    c.overhangIn !== null ||
    c.wastePct !== null ||
    Object.keys(c.roles).length > 0 ||
    Object.keys(c.faces).length > 0 ||
    (c.rakeIn !== null && c.rakeIn !== undefined) ||
    Boolean(c.checks) ||
    Boolean(c.trace) ||
    Boolean(c.buildings?.length)
  );
}

/** Who said the outline is on the right house, and when. */
export interface LookupCheck {
  /** When (ISO, UTC). */
  at: string;
  /** Their user id; null when not known (the person was removed). */
  by: string | null;
  /** Their first name, for "Confirmed today 7:30 AM by Pat"; null when not known. */
  byName: string | null;
}

/** "Pat" from "Pat Lee"; null for no name. */
export function firstName(full: string | null | undefined): string | null {
  const first = (full ?? '').trim().split(/\s+/)[0] ?? '';
  return first ? first.slice(0, 40) : null;
}

/** The check on a roof_lookups row (`name`: the checker's full name), or null when it was not checked. */
export function readCheck(row: { confirmed_at?: unknown; confirmed_by?: unknown }, name: string | null): LookupCheck | null {
  if (typeof row.confirmed_at !== 'string') return null;
  const at = new Date(row.confirmed_at);
  if (Number.isNaN(at.getTime())) return null;
  const by = typeof row.confirmed_by === 'string' ? row.confirmed_by : null;
  return { at: at.toISOString(), by, byName: by ? firstName(name) : null };
}

/** The check as a client gets it in an answer: a check, or null for anything else. */
export const lookupCheckSchema = z.object({ at: z.iso.datetime({ offset: true }), by: z.string().max(64).nullable(), byName: z.string().max(80).nullable() });
export function asCheck(v: unknown): LookupCheck | null {
  const r = lookupCheckSchema.safeParse(v);
  return r.success ? { ...r.data, at: new Date(r.data.at).toISOString() } : null;
}

/** "Confirmed today 7:30 AM by Pat" (no name when not known), in the phone's time zone. */
export function checkedText(check: LookupCheck, now: Date = new Date()): string {
  return `Confirmed ${whenText(new Date(check.at), now)}${check.byName ? ` by ${check.byName}` : ''}`;
}
