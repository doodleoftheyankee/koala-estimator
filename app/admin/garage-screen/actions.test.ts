// Admin, "Garage screen": who may do what, that only the link's hash is saved, and the messages' rules.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
const state = vi.hoisted(() => ({ role: 'owner', calls: [] as Array<[string, unknown]>, error: null as { message: string; code?: string; hint?: string } | null }));
vi.mock('@/lib/server/auth', () => {
  const profile = () => ({ userId: '11111111-1111-4111-8111-111111111111', email: null, role: state.role, fullName: 'Test Person' });
  return { getSessionProfile: async () => profile(), getSessionState: async () => ({ state: 'ok', profile: profile() }) };
});
const answer = async (name: string, args: unknown) => {
  state.calls.push([name, args]);
  return { data: null, error: state.error };
};
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    rpc: (name: string, args: unknown) => answer(name, args),
    from: (table: string) => ({ insert: (row: unknown) => answer(`insert ${table}`, row), delete: () => ({ eq: (c: string, v: unknown) => answer(`delete ${table}`, { [c]: v }) }) }),
  }),
}));

import { hashQuoteToken, isWellFormedToken } from '@/lib/quotes/token';
import { addGarageMessage, makeGarageLink, removeGarageMessage, saveGarageScreen } from './actions';

const ID = '22222222-2222-4222-8222-222222222222';
beforeEach(() => Object.assign(state, { role: 'owner', calls: [], error: null }));

describe('the link and the switches', () => {
  it('a new link each time; the database gets its hash alone', async () => {
    const links = [await makeGarageLink(), await makeGarageLink()].map((r) => (r.ok ? r.path : ''));
    expect(links[0]).not.toBe(links[1]);
    const token = links[0]!.replace('/garage/', '');
    expect(isWellFormedToken(token)).toBe(true);
    expect(state.calls[0]).toEqual(['garage_screen_set_link', { p_hash: hashQuoteToken(token) }]);
    expect(JSON.stringify(state.calls)).not.toContain(token);
  });
  it('a link that was not saved is never handed over', async () => {
    state.error = { message: 'no answer' };
    expect(await makeGarageLink()).toEqual({ ok: false, error: 'Saving failed: no answer' });
  });
  it('the owner’s alone: the office, an estimator and a crew are refused before the database', async () => {
    for (state.role of ['office', 'estimator', 'crew']) {
      expect(await makeGarageLink()).toMatchObject({ ok: false, error: expect.stringContaining('Only the owner') });
      expect(await saveGarageScreen({ on: true, lastName: true, street: true })).toMatchObject({ ok: false, error: expect.stringContaining('Only the owner') });
    }
    expect(state.calls).toEqual([]);
  });
  it('saves the switches, and nothing that is not a switch', async () => {
    expect(await saveGarageScreen({ on: false, lastName: true, street: false })).toMatchObject({ ok: true });
    expect(state.calls).toEqual([['garage_screen_save', { p_on: false, p_last_name: true, p_street: false }]]);
    expect(await saveGarageScreen({ on: 'yes' } as never)).toMatchObject({ ok: false });
    expect(await saveGarageScreen(null as never)).toMatchObject({ ok: false });
    expect(state.calls).toHaveLength(1);
  });
});

describe('the messages', () => {
  it('the owner and the office add and remove them; an estimator and a crew cannot', async () => {
    for (state.role of ['owner', 'office']) {
      expect(await addGarageMessage({ body: ' Safety  meeting ', lastDay: '' })).toMatchObject({ ok: true });
      expect(await removeGarageMessage(ID)).toMatchObject({ ok: true });
    }
    expect(state.calls.slice(0, 2)).toEqual([['insert garage_messages', { body: 'Safety meeting', last_day: null }], ['delete garage_messages', { id: ID }]]);
    state.calls = [];
    for (state.role of ['estimator', 'crew']) {
      expect(await addGarageMessage({ body: 'x', lastDay: '' })).toMatchObject({ ok: false });
      expect(await removeGarageMessage(ID)).toMatchObject({ ok: false });
    }
    expect(state.calls).toEqual([]);
  });
  it('refuses a price, an empty message and a made-up id; says when there is no room', async () => {
    for (const body of ['', 'Bonus $50', 'x'.repeat(91)]) expect(await addGarageMessage({ body, lastDay: '' })).toMatchObject({ ok: false });
    expect(await removeGarageMessage('all')).toMatchObject({ ok: false });
    expect(state.calls).toEqual([]);
    state.error = { message: 'full', code: 'P0001', hint: 'garage_messages_full' };
    expect(await addGarageMessage({ body: 'One more', lastDay: '' })).toMatchObject({ ok: false, error: 'There is room for 10 messages. Remove one first.' });
  });
});
