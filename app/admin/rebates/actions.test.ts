// Release, "blower door under the accuracy rules" (review B flow-B10, L36): saving the rebate
// programs while Koala's database or sign-in service does not answer says so. Before, the owner was
// told "Only the owner can change the rebate programs.", as if they were not allowed.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
const state = vi.hoisted(() => ({
  value: { state: 'ok' } as unknown,
  writes: 0,
  saved: null as unknown,
  written: [] as Array<Record<string, unknown>>,
  /** The parts Koala has seen (the database function serviceminder_rebate_parts), and whether that read fails. */
  parts: [] as string[],
  partsError: null as string | null,
}));
vi.mock('@/lib/server/auth', () => ({
  getSessionState: async () => state.value,
  getSessionProfile: async () => {
    const s = state.value as { state: string; profile?: unknown };
    return s.state === 'ok' ? s.profile : null;
  },
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    // The parts the page lists, read again by the save.
    rpc: async (name: string) =>
      name !== 'serviceminder_rebate_parts'
        ? { data: null, error: { message: `unexpected function ${name}` } }
        : state.partsError
          ? { data: null, error: { message: state.partsError } }
          : { data: state.parts.map((part_key) => ({ part_key, name: part_key, proposals: 1, default_paid_by: 'own', choice: null, paid_by: 'own', adds_only: part_key === 'rebate reversal' })), error: null },
    from: () => ({
      // The setting as it is saved now (the rebate lines' save reads it first).
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.saved === null ? null : { value: state.saved }, error: null }) }) }),
      upsert: (row: Record<string, unknown>) => {
        state.writes += 1;
        state.written.push(row);
        return { select: async () => ({ data: [{ key: row.key }], error: null }) };
      },
    }),
  }),
}));

import { saveRebateLines, saveRebatePrograms } from './actions';
import { SEEDED } from '@/lib/blowerdoor/__fixtures__/settings';

const form = () => {
  const fd = new FormData();
  fd.set('settings', JSON.stringify(SEEDED));
  return fd;
};
const owner = { userId: '11111111-1111-4111-8111-111111111111', email: null, role: 'owner', fullName: 'Olive Owner' };

describe('saving the rebate programs', () => {
  beforeEach(() => {
    state.value = { state: 'ok', profile: owner };
    state.writes = 0;
  });

  it("Koala unreachable: \"Can't reach Koala right now. Nothing was saved.\", not \"Only the owner …\"", async () => {
    state.value = { state: 'unreachable' };
    const r = await saveRebatePrograms(null, form());
    expect(r).toMatchObject({ ok: false, error: "Can't reach Koala right now. Nothing was saved." });
    expect(state.writes).toBe(0);
  });

  it('signed out, or the office: the action\'s own words', async () => {
    state.value = { state: 'signed_out' };
    expect(await saveRebatePrograms(null, form())).toMatchObject({ ok: false, error: 'Only the owner can change the rebate programs.' });
    state.value = { state: 'ok', profile: { ...owner, role: 'office' } };
    expect(await saveRebatePrograms(null, form())).toMatchObject({ ok: false, error: 'Only the owner can change the rebate programs.' });
    expect(state.writes).toBe(0);
  });

  it('the owner saves', async () => {
    expect(await saveRebatePrograms(null, form())).toMatchObject({ ok: true, message: 'Saved 2 programs. Phones get them the next time they sync.' });
    expect(state.writes).toBe(1);
  });
});

// Rebate revenue (the owner's decision, 2026-12-23): which ServiceMinder lines the rebate program pays
// the business for, and the program's name, saved by the owner only (app_settings rebate_revenue).
describe('saving the rebate lines from ServiceMinder', () => {
  const lines = (over: Record<string, string> = {}) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ payer: 'Energize Delaware', 'part:air seal rebate': 'program', 'part:sales': 'own', ...over })) fd.set(k, v);
    return fd;
  };
  beforeEach(() => {
    state.value = { state: 'ok', profile: owner };
    state.writes = 0;
    state.written = [];
    state.saved = { payer: 'Energize Delaware', parts: { 'old incentive': 'program' } };
    state.parts = ['air seal rebate', 'r-30 rebate', 'sales', 'sales: rebate'];
    state.partsError = null;
  });

  it('the owner saves the name and each choice; a choice saved before for a part not on the form is kept', async () => {
    const r = await saveRebateLines(null, lines({ 'part:r-30 rebate': 'own' }));
    expect(r).toMatchObject({ ok: true, message: 'Saved. Every job’s revenue follows these choices now, past and finished jobs too.' });
    expect(state.writes).toBe(1);
    expect(state.written[0]).toMatchObject({
      key: 'rebate_revenue',
      value: { payer: 'Energize Delaware', parts: { 'air seal rebate': 'program', 'old incentive': 'program', 'r-30 rebate': 'own', sales: 'own' } },
      updated_by: owner.userId,
    });
  });

  it('the office, or nobody signed in: refused in plain words, nothing written', async () => {
    state.value = { state: 'ok', profile: { ...owner, role: 'office' } };
    expect(await saveRebateLines(null, lines())).toMatchObject({ ok: false, error: 'Only the owner can change which rebate lines the program pays.' });
    state.value = { state: 'signed_out' };
    expect(await saveRebateLines(null, lines())).toMatchObject({ ok: false, error: 'Only the owner can change which rebate lines the program pays.' });
    state.value = { state: 'unreachable' };
    expect(await saveRebateLines(null, lines())).toMatchObject({ ok: false, error: "Can't reach Koala right now. Nothing was saved." });
    expect(state.writes).toBe(0);
  });

  it('a choice for a part Koala has never seen is not saved; one for a part the page lists, or saved before, is', async () => {
    const r = await saveRebateLines(null, lines({ 'part:made up part': 'program', 'part:old incentive': 'own' }));
    expect(r).toMatchObject({ ok: true });
    expect(state.written[0]).toMatchObject({ value: { payer: 'Energize Delaware', parts: { 'air seal rebate': 'program', 'old incentive': 'own', sales: 'own' } } });
    expect(Object.keys((state.written[0]?.value as { parts: object }).parts)).not.toContain('made up part');
  });

  it('a part a change order adds money under is on the list too: the owner\'s answer for it is saved like any other (program: it takes a rebate back; own: a fee)', async () => {
    state.parts = ['air seal rebate', 'rebate reversal', 'sales'];
    const r = await saveRebateLines(null, lines({ 'part:rebate reversal': 'own' }));
    expect(r).toMatchObject({ ok: true });
    expect(state.written[0]).toMatchObject({ value: { parts: { 'air seal rebate': 'program', 'old incentive': 'program', 'rebate reversal': 'own', sales: 'own' } } });
  });

  it('when the parts cannot be read again, nothing is written and the owner is told', async () => {
    state.partsError = 'timeout';
    expect(await saveRebateLines(null, lines())).toMatchObject({ ok: false, error: 'Saving failed: timeout' });
    expect(state.writes).toBe(0);
  });

  it('a name with markup signs or characters that do not show is refused in plain words, nothing written', async () => {
    const plain = 'Use only letters, numbers, spaces and plain punctuation in the name of who pays the rebates (no < or >).';
    expect(await saveRebateLines(null, lines({ payer: '<img src=x onerror=alert(1)>' }))).toMatchObject({ ok: false, error: plain });
    expect(await saveRebateLines(null, lines({ payer: 'A\u0000B' }))).toMatchObject({ ok: false, error: plain });
    expect(await saveRebateLines(null, lines({ payer: '\u200b' }))).toMatchObject({ ok: false, error: plain });
    expect(state.writes).toBe(0);
  });

  it('the owner types the generic name "The rebate program" over a saved one: it is saved as typed, never "Saved" with the old name kept', async () => {
    const r = await saveRebateLines(null, lines({ payer: 'The rebate program', 'part:r-30 rebate': 'own' }));
    expect(r).toMatchObject({ ok: true, message: 'Saved. Every job’s revenue follows these choices now, past and finished jobs too.' });
    expect(state.written[0]).toMatchObject({ value: { payer: 'The rebate program', parts: { 'r-30 rebate': 'own' } } });
  });

  it("a form with no name field (the page could not read the saved name, so it offers none to save) is refused: the owner's name is never replaced", async () => {
    const fd = lines({ 'part:r-30 rebate': 'own' });
    fd.delete('payer');
    expect(await saveRebateLines(null, fd)).toMatchObject({ ok: false, error: 'Type who pays you the rebates: the name of the rebate program.' });
    expect(state.writes).toBe(0);
  });

  it('a name left empty, or a choice that is neither: said, nothing written', async () => {
    expect(await saveRebateLines(null, lines({ payer: '  ' }))).toMatchObject({ ok: false, error: 'Type who pays you the rebates: the name of the rebate program.' });
    expect(await saveRebateLines(null, lines({ 'part:sales': 'both' }))).toMatchObject({ ok: false, error: 'Choose one of the two answers for each line.' });
    expect(state.writes).toBe(0);
  });
});
