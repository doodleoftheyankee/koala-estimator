import { describe, expect, it } from 'vitest';
import { checkedText, choicesFrom, firstName, hasChoices, lookupPatchSchema, readCheck, readChoices, type LookupChoices } from './choices';

const saved: LookupChoices = {
  overhangIn: 18,
  roles: { 'f3-4': 'garage', unmatched: 'out' },
  faces: { house: { excluded: [3, 4, 5], unmatchedOut: true }, garage: { excluded: [1, 2, 5], unmatchedOut: true } },
  wastePct: null,
};

describe('readChoices: the choices saved with a lookup (roof_lookups.choices)', () => {
  it('reads what the app saved', () => {
    expect(readChoices(saved)).toEqual(saved);
  });
  it('reads nothing from a lookup with none, or from something else', () => {
    expect(readChoices(null)).toBeNull();
    expect(readChoices('18')).toBeNull();
    expect(readChoices({ overhangIn: 'wide' })).toBeNull();
    expect(readChoices({ ...saved, roles: { 'f3-4': 'basement' } })).toBeNull();
  });
  it('fills in what an older save left out, and drops what this app does not know', () => {
    expect(readChoices({ overhangIn: 6 })).toEqual({ overhangIn: 6, roles: {}, faces: {}, wastePct: null });
    expect(readChoices({ ...saved, traced: true, faces: { ...saved.faces, porch: { excluded: [], unmatchedOut: false } } })).toEqual(saved);
  });
});

describe('lookupPatchSchema: PATCH /api/roof/[id]', () => {
  it('takes the house check, the choices, or both', () => {
    expect(lookupPatchSchema.safeParse({ confirmed: true }).success).toBe(true);
    expect(lookupPatchSchema.safeParse({ confirmed: false }).success).toBe(true);
    expect(lookupPatchSchema.safeParse({ choices: saved }).success).toBe(true);
    expect(lookupPatchSchema.safeParse({ confirmed: true, choices: saved }).success).toBe(true);
  });
  it('refuses nothing to save, other fields, and choices out of range', () => {
    expect(lookupPatchSchema.safeParse({}).success).toBe(false);
    expect(lookupPatchSchema.safeParse({ confirmed: true, confirmedBy: 'someone' }).success).toBe(false);
    expect(lookupPatchSchema.safeParse({ choices: { ...saved, overhangIn: 200 } }).success).toBe(false);
    expect(lookupPatchSchema.safeParse({ choices: { ...saved, wastePct: 90 } }).success).toBe(false);
    expect(lookupPatchSchema.safeParse({ choices: { ...saved, faces: { house: { excluded: [0], unmatchedOut: false } } } }).success).toBe(false);
    const many = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`f${i + 1}`, 'attic']));
    expect(lookupPatchSchema.safeParse({ choices: { ...saved, roles: many } }).success).toBe(false);
  });
});

describe('choicesFrom and hasChoices: what the phone saves for a house', () => {
  it('copies the house state into plain choices', () => {
    const c = choicesFrom({ overhangIn: 18, roles: { 'f3-4': 'garage' }, faces: { house: { excluded: [5], unmatchedOut: false } }, wastePct: 20 });
    expect(c).toEqual({ overhangIn: 18, roles: { 'f3-4': 'garage' }, faces: { house: { excluded: [5], unmatchedOut: false } }, wastePct: 20 });
    expect(lookupPatchSchema.safeParse({ choices: c }).success).toBe(true);
  });
  it('has nothing to save while everything is the default', () => {
    expect(hasChoices(choicesFrom({ overhangIn: null, roles: {}, faces: {}, wastePct: null }))).toBe(false);
    expect(hasChoices(choicesFrom({ overhangIn: 12, roles: {}, faces: {}, wastePct: null }))).toBe(true);
    expect(hasChoices(choicesFrom({ overhangIn: null, roles: { a: 'living' }, faces: {}, wastePct: null }))).toBe(true);
  });
});

describe('the house check: who said it is the right house, and when', () => {
  it('reads a check from the row (Postgres sends a time with an offset)', () => {
    expect(readCheck({ confirmed_at: '2026-12-01T12:30:00.123456+00:00', confirmed_by: 'u1' }, 'Eddie Estimator')).toEqual({
      at: '2026-12-01T12:30:00.123Z',
      by: 'u1',
      byName: 'Eddie',
    });
    expect(readCheck({ confirmed_at: null, confirmed_by: null }, null)).toBeNull();
    expect(readCheck({ confirmed_at: 'not a time', confirmed_by: 'u1' }, null)).toBeNull();
    expect(readCheck({ confirmed_at: '2026-12-01T12:30:00Z', confirmed_by: null }, null)).toEqual({ at: '2026-12-01T12:30:00.000Z', by: null, byName: null });
  });
  it('names the person by their first name', () => {
    expect(firstName('  Pat   Lee ')).toBe('Pat');
    expect(firstName('')).toBeNull();
    expect(firstName(null)).toBeNull();
  });
  it('says when and by whom: "Confirmed today 7:30 AM by Pat"', () => {
    const now = new Date(2026, 11, 1, 15, 0);
    expect(checkedText({ at: new Date(2026, 11, 1, 7, 30).toISOString(), by: 'u1', byName: 'Pat' }, now)).toBe('Confirmed today 7:30 AM by Pat');
    expect(checkedText({ at: new Date(2026, 10, 30, 16, 5).toISOString(), by: null, byName: null }, now)).toBe('Confirmed yesterday 4:05 PM');
  });
});

describe('a big roof', () => {
  it("saves an answer for a part whose id lists many faces", () => {
    const id = `f${Array.from({ length: 24 }, (_, i) => i + 1).join('-')}`;
    expect(id.length).toBeGreaterThan(60);
    expect(lookupPatchSchema.safeParse({ choices: { ...saved, roles: { [id]: 'living' } } }).success).toBe(true);
  });
});
