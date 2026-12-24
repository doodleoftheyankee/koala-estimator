// The roof a phone keeps for a job (lib/offline/crewRoofCore.ts): what is saved, how big the picture
// may be, and that a copy from another version of the app never crashes this one.
import { describe, expect, it } from 'vitest';
import { ROOF_CARD_VERSION, type JobRoofAnswer, type RoofCard } from '@/lib/roof/jobCard';
import { haveStamp, MAX_PICTURE_CHARS, PICTURE_STEPS, pictureWithin, readSavedRoof, roofKey, roofKeysOfOthers, roofToKeep, staleRoofKeys, wantsRoof, type SavedRoof } from './crewRoofCore';

const CARD: RoofCard = {
  v: ROOF_CARD_VERSION,
  lookupId: 'l-1',
  stamp: 'l-1:abc',
  address: '4 Gable Test Ln, Newark, DE 19711, USA',
  jobAddress: '4 Gable Test Ln, Newark, DE 19711',
  picked: false,
  photo: true, leftOut: false, leftOutUnseen: false, photoMonth: 'Jun 2023',
  figures: { atticFloorSqft: 1450, roofSqft: 2480, pitches: ['6/12'], faces: 5, eaveFt: 120, ridgeFt: 45, rakeFt: null, stories: 2 },
  confidence: { level: 'check', label: 'Check', bandPct: 10, reasons: ['Medium-detail photo: check the pitch on site.'] },
  house: { checked: false, by: null, found: false },
};
const jpeg = (chars: number) => `data:image/jpeg;base64,${'A'.repeat(chars)}`;
const NOW = '2026-12-23T15:00:00.000Z';
const done = (extra: Partial<SavedRoof> = {}): SavedRoof => ({ state: 'done', stamp: CARD.stamp, card: CARD, picture: jpeg(4000), savedAt: NOW, ...extra });

describe('the picture kept with a job', () => {
  it('is the first size and quality that fits the bound, so 30 jobs stay small', () => {
    const tried: string[] = [];
    const sizes: Record<string, number> = { '640@0.72': 400_000, '640@0.5': 210_000, '480@0.5': 90_000, '360@0.4': 40_000 };
    const got = pictureWithin((size, quality) => (tried.push(`${size}@${quality}`), jpeg(sizes[`${size}@${quality}`]!)));
    expect(tried).toEqual(['640@0.72', '640@0.5', '480@0.5']);
    expect(got!.length).toBeLessThanOrEqual(MAX_PICTURE_CHARS);
    // The bound: under 150 KB of text a job, so 30 jobs keep under 4.5 MB of pictures at the very most.
    expect(MAX_PICTURE_CHARS * 30).toBeLessThanOrEqual(4_500_000);
    expect(PICTURE_STEPS[0]).toEqual({ size: 640, quality: 0.72 });
  });
  it('is none when nothing fits or the browser cannot paint it: the figures are kept without it', () => {
    expect(pictureWithin(() => jpeg(MAX_PICTURE_CHARS + 1))).toBeNull();
    expect(pictureWithin(() => null)).toBeNull();
    expect(pictureWithin(() => 'data:image/png;base64,AAAA')).toBeNull();
  });
});

describe('the saved copy', () => {
  it('reads back as it was kept', () => {
    expect(readSavedRoof(JSON.parse(JSON.stringify(done())))).toEqual(done());
    const failed: SavedRoof = { state: 'failed', stamp: null, picture: null, failure: { code: 'not_found', canRetry: true }, savedAt: NOW };
    expect(readSavedRoof(failed)).toEqual(failed);
  });
  it('from another version of the app reads as nothing saved, never a crash (it is fetched again)', () => {
    expect(readSavedRoof({ ...done(), card: { ...CARD, v: ROOF_CARD_VERSION + 1, figures: 'new shape' } })).toBeNull();
    expect(readSavedRoof({ ...done(), card: { ...CARD, v: ROOF_CARD_VERSION + 1 } })).toBeNull();
    expect(readSavedRoof({ state: 'a state from the future', stamp: null, savedAt: NOW })).toBeNull();
    for (const v of [undefined, null, 'x', 3, [], {}]) expect(readSavedRoof(v)).toBeNull();
    // A newer app's extra keys are ignored; a picture that does not read is dropped, the figures kept.
    expect(readSavedRoof({ ...done(), picture: 'https://example.test/x.jpg', extra: { a: 1 } })).toEqual(done({ picture: null }));
  });
  it('says which stamp the phone has, only for a card it can show', () => {
    expect(haveStamp(done())).toBe('l-1:abc');
    expect(haveStamp(null)).toBeNull();
    expect(haveStamp({ state: 'failed', stamp: null, picture: null, savedAt: NOW })).toBeNull();
  });
});

describe('what an answer changes on the phone', () => {
  const answer = (a: Partial<JobRoofAnswer>): JobRoofAnswer => ({ state: 'done', ...a });
  it('keeps the card and the painted picture', () => {
    expect(roofToKeep(answer({ stamp: CARD.stamp, card: CARD }), null, jpeg(500), NOW)).toEqual(done({ picture: jpeg(500) }));
  });
  it('keeps what it has while a lookup runs, when the server says nothing changed, or when the card does not read', () => {
    expect(roofToKeep({ state: 'looking' }, done(), null, NOW)).toBeNull();
    expect(roofToKeep(answer({ stamp: CARD.stamp, unchanged: true }), done(), null, NOW)).toBeNull();
    expect(roofToKeep(answer({ stamp: 'x' }), done(), null, NOW)).toBeNull();
  });
  it('remembers a failure and why, so the sheet says it with no signal too', () => {
    expect(roofToKeep({ state: 'failed', failure: { code: 'not_found', canRetry: true } }, null, null, NOW)).toEqual({ state: 'failed', stamp: null, picture: null, failure: { code: 'not_found', canRetry: true }, savedAt: NOW });
    expect(roofToKeep({ state: 'no_address' }, null, null, NOW)).toMatchObject({ state: 'no_address' });
  });
  it('asks for a roof again only when the server’s stamp is not the one kept', () => {
    expect(wantsRoof({ roof: { state: 'done', stamp: 'l-1:abc' } }, done())).toBe(false);
    expect(wantsRoof({ roof: { state: 'done', stamp: 'l-2:def' } }, done())).toBe(true);
    expect(wantsRoof({ roof: { state: 'done', stamp: 'l-1:abc' } }, null)).toBe(true);
    expect(wantsRoof({ roof: { state: 'none', stamp: null } }, null)).toBe(false);
    expect(wantsRoof({}, null)).toBe(false);
  });
  it('asks once about a saved lookup that is the job’s no longer, and lets the old house’s card go', () => {
    // The address was corrected: the server answers "none" (or why) about that stamp, and the phone keeps the stamp with it.
    const moved = roofToKeep({ state: 'failed', stamp: 'l-1:new', failure: { code: 'address_changed', canRetry: true } }, done(), null, NOW)!;
    expect(moved).toMatchObject({ state: 'failed', stamp: 'l-1:new' });
    expect(moved.card).toBeUndefined();
    expect(wantsRoof({ roof: { state: 'done', stamp: 'l-1:new' } }, moved)).toBe(false);
    expect(haveStamp(moved)).toBeNull();
    // The server shows none for the job any more: a phone that still keeps a card asks.
    expect(wantsRoof({ roof: { state: 'failed', stamp: null } }, done())).toBe(true);
    expect(wantsRoof({ roof: { state: 'pending', stamp: null } }, done())).toBe(false);
  });
});

describe('the keys', () => {
  const A = '00000000-0000-4000-8000-00000000000a';
  const B = '00000000-0000-4000-8000-00000000000b';
  const keys = [roofKey(A, 'j1'), roofKey(A, 'j2'), roofKey(B, 'j1'), 'profile', `work:${A}:j1`];
  it('drop the roofs of jobs no longer on the phone, and every roof of another person', () => {
    expect(staleRoofKeys(keys, A, ['j1'])).toEqual([roofKey(A, 'j2')]);
    expect(roofKeysOfOthers(keys, A)).toEqual([roofKey(B, 'j1')]);
  });
});
