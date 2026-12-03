// The Schedule's Link estimate reads the estimates started since a day that no visit is linked to
// yet, newest first. The database is a stand-in that records the query; made-up customers only.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { LINKABLE_LIMIT, loadLinkableEstimates } from './data';

const calls: unknown[][] = [];
let result: { data: unknown; error: null | { message: string } } = { data: [], error: null };
const db = {
  from: (table: string) => {
    calls.push(['from', table]);
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'gte', 'order', 'limit']) {
      q[m] = (...args: unknown[]) => {
        calls.push([m, ...args]);
        return q;
      };
    }
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
    return q;
  },
} as unknown as Parameters<typeof loadLinkableEstimates>[0];

const est = (n: number, visits: Array<{ id: string }> | null) => ({
  id: `e7000000-0000-4000-8000-00000000000${n}`,
  created_at: `2026-12-0${n}T15:00:00+00:00`,
  customer: { first_name: 'Alex', last_name: ` Sample${n} `, phone: '(555) 010-0123', email: '' },
  property: [{ street: '12 Example Rd', city: 'Testville', zip: '19001' }],
  visits,
});

describe('loadLinkableEstimates', () => {
  beforeEach(() => {
    calls.length = 0;
    result = { data: [est(2, []), est(1, [{ id: 'b7000000-0000-4000-8000-000000000001' }]), est(3, null)], error: null };
  });

  it('reads the estimates started since the day, newest first, with the visits linked to them', async () => {
    await loadLinkableEstimates(db, '2026-11-01T04:00:00.000Z');
    expect(calls[0]).toEqual(['from', 'estimates']);
    expect(String(calls[1]![1])).toContain('visits:appointments!appointments_estimate_id_fkey(id)');
    expect(calls.slice(2)).toEqual([
      ['gte', 'created_at', '2026-11-01T04:00:00.000Z'],
      ['order', 'created_at', { ascending: false }],
      ['order', 'id'],
      ['limit', LINKABLE_LIMIT],
    ]);
  });

  it('keeps only the ones no visit is linked to, in the picker\'s words', async () => {
    expect(await loadLinkableEstimates(db, '2026-11-01T04:00:00.000Z')).toEqual([
      {
        id: 'e7000000-0000-4000-8000-000000000002',
        createdAt: '2026-12-02T15:00:00+00:00',
        customerName: 'Alex Sample2',
        phone: '(555) 010-0123',
        email: null,
        street: '12 Example Rd',
        city: 'Testville',
        zip: '19001',
      },
      expect.objectContaining({ id: 'e7000000-0000-4000-8000-000000000003' }),
    ]);
  });

  it('cannot be read: offers none (the visit keeps Start estimate)', async () => {
    result = { data: null, error: { message: 'boom' } };
    expect(await loadLinkableEstimates(db, '2026-11-01T04:00:00.000Z')).toEqual([]);
  });
});
