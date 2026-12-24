// The roof a phone keeps for each job of the crew app (the tech sheet's Roof card, app/crew/RoofCard.tsx):
// the card's words and numbers, and one small picture of the house with the roof outline painted on it.
// Kept in the crew app's own store beside the job (crewDb meta, one row a person and job, as the work
// order's ticks are), so the sheet shows the roof with no signal; it goes when the job leaves the phone
// and when another person signs in (a customer's house never stays for the next person).
//
// The size bound: the picture is a JPEG painted on the phone at 640 px or smaller and kept only when
// its text is at most MAX_PICTURE_CHARS (150,000 characters, about 110 KB of picture). A crew's phone
// holds about 30 jobs (two weeks), so the pictures take 4.5 MB at the very most and about 2 MB as they
// usually come (60 to 70 KB each): small beside what a browser gives a site. The lookup's own photo
// (a few hundred KB, up to 2 MB) is never kept. A picture that fits no step is left out: the figures stay.
//
// Reads are tolerant both ways: a copy kept by another version of the app (an older phone build, or a
// newer one) that does not read is nothing saved, fetched again with signal, never a crash; an older
// build ignores these rows (it reads only the keys it knows). Pure.
import { z } from 'zod';
import { roofCardSchema, roofFailureSchema, ROOF_CARD_VERSION, type JobRoofAnswer, type RoofCard, type RoofFailure } from '@/lib/roof/jobCard';

/** The most text a kept picture may take (a data: URL; about 110 KB of JPEG). */
export const MAX_PICTURE_CHARS = 150_000;
/** The sizes and qualities tried, in order, until one fits. */
export const PICTURE_STEPS = [
  { size: 640, quality: 0.72 },
  { size: 640, quality: 0.5 },
  { size: 480, quality: 0.5 },
  { size: 360, quality: 0.4 },
] as const;

const PICTURE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

/** The first step whose picture fits the bound; null when none does or the browser cannot paint it. */
export function pictureWithin(encode: (size: number, quality: number) => string | null, max = MAX_PICTURE_CHARS): string | null {
  for (const step of PICTURE_STEPS) {
    const out = encode(step.size, step.quality);
    if (out === null) return null;
    if (!PICTURE.test(out)) return null;
    if (out.length <= max) return out;
  }
  return null;
}

export const SAVED_ROOF_STATES = ['done', 'failed', 'none', 'no_address', 'not_configured', 'busy'] as const;
export type SavedRoofState = (typeof SAVED_ROOF_STATES)[number];

/** What the phone keeps of a job's roof. */
export interface SavedRoof {
  state: SavedRoofState;
  /** The server's stamp this copy is about; with no card, of a saved lookup that is not the job's (its address changed). */
  stamp: string | null;
  /** With state done. */
  card?: RoofCard;
  /** The painted picture (a JPEG data: URL within the bound), or none. */
  picture: string | null;
  /** With state failed. */
  failure?: RoofFailure;
  savedAt: string;
}

const savedSchema = z.object({
  state: z.enum(SAVED_ROOF_STATES),
  stamp: z.string().nullable().catch(null),
  card: roofCardSchema.optional().catch(undefined),
  picture: z
    .string()
    .max(MAX_PICTURE_CHARS)
    .regex(PICTURE)
    .nullable()
    .catch(null),
  failure: roofFailureSchema.optional().catch(undefined),
  savedAt: z.string(),
});

/** A kept copy as this app reads it, or null: none, or one this version cannot show. */
export function readSavedRoof(v: unknown): SavedRoof | null {
  const r = savedSchema.safeParse(v);
  if (!r.success) return null;
  const s = r.data;
  if (s.state === 'done' && s.card?.v !== ROOF_CARD_VERSION) return null;
  return { state: s.state, stamp: s.stamp, ...(s.card ? { card: s.card } : {}), picture: s.picture, ...(s.failure ? { failure: s.failure } : {}), savedAt: s.savedAt };
}

const PREFIX = 'roof:';
/** crewDb meta key of a person's kept roof of a job. */
export const roofKey = (ownerId: string, jobId: string): string => `${PREFIX}${ownerId}:${jobId}`;

/** The person's kept roofs of jobs no longer on the phone. */
export function staleRoofKeys(keys: readonly string[], ownerId: string, jobIds: readonly string[]): string[] {
  const keep = new Set(jobIds.map((id) => roofKey(ownerId, id)));
  return keys.filter((k) => k.startsWith(`${PREFIX}${ownerId}:`) && !keep.has(k));
}

/** Every kept roof that is not this person's (dropped when they sign in on a shared phone). */
export function roofKeysOfOthers(keys: readonly string[], ownerId: string): string[] {
  return keys.filter((k) => k.startsWith(PREFIX) && !k.startsWith(`${PREFIX}${ownerId}:`));
}

/** The stamp of the card the phone can show, to tell the server what it has; null with none. */
export function haveStamp(saved: SavedRoof | null): string | null {
  return saved?.state === 'done' && saved.card ? saved.stamp : null;
}

/** What to keep after an answer (`picture`: painted from its drawing), or null to keep what the phone has. */
export function roofToKeep(answer: JobRoofAnswer, saved: SavedRoof | null, picture: string | null, now: string): SavedRoof | null {
  if (answer.state === 'looking') return null;
  if (answer.state === 'done') {
    if (answer.unchanged && saved?.state === 'done') return null;
    if (!answer.card) return null;
    return { state: 'done', stamp: answer.card.stamp, card: answer.card, picture, savedAt: now };
  }
  return { state: answer.state, stamp: answer.stamp ?? null, picture: null, ...(answer.failure ? { failure: answer.failure } : {}), savedAt: now };
}

/**
 * What the server has for the job is not what the phone keeps (the sync then reads it): another
 * saved lookup, or none any more while the phone still keeps a card. Asked once for each: the answer
 * is kept with the server's stamp, card or no card.
 */
export function wantsRoof(job: { roof?: { state: string; stamp: string | null } }, saved: SavedRoof | null): boolean {
  const stamp = job.roof?.stamp ?? null;
  if (stamp !== null) return (saved?.stamp ?? null) !== stamp;
  return saved?.state === 'done' && (job.roof?.state === 'none' || job.roof?.state === 'failed');
}
