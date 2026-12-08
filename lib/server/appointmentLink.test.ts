// /api/sync links a booked visit to the estimate started from it, after the estimate was saved.
// The link never changes the sync's answer: refused, failing or throwing, it is only logged.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoLinkVisit, autoLinkWindow, linkAppointmentEstimate, pickVisit } from './appointmentLink';

const VISIT = 'a7000000-0000-0000-0000-000000000001';
const ESTIMATE = 'b7000000-0000-4000-8000-000000000001';

function client(answer: () => Promise<{ data: unknown; error: { message: string } | null }>) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  return {
    calls,
    rpc: (fn: string, args: Record<string, unknown>) => {
      calls.push([fn, args]);
      return answer();
    },
  };
}

describe('linkAppointmentEstimate', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    warn.mockRestore();
  });

  it('calls link_appointment_estimate with the visit and the estimate, as the signed-in user', async () => {
    const c = client(async () => ({ data: true, error: null }));
    expect(await linkAppointmentEstimate(c, VISIT, ESTIMATE)).toBe(true);
    expect(c.calls).toEqual([['link_appointment_estimate', { p_appointment: VISIT, p_estimate: ESTIMATE }]]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('an estimate not started from a visit: nothing to link, no call', async () => {
    const c = client(async () => ({ data: true, error: null }));
    expect(await linkAppointmentEstimate(c, null, ESTIMATE)).toBe(false);
    expect(await linkAppointmentEstimate(c, undefined, ESTIMATE)).toBe(false);
    expect(await linkAppointmentEstimate(c, '', ESTIMATE)).toBe(false);
    expect(c.calls).toEqual([]);
  });

  it('a visit already linked to another estimate: false, quietly', async () => {
    const c = client(async () => ({ data: false, error: null }));
    expect(await linkAppointmentEstimate(c, VISIT, ESTIMATE)).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('refused, failing or throwing: false and logged, never thrown', async () => {
    expect(await linkAppointmentEstimate(client(async () => ({ data: null, error: { message: 'permission denied' } })), VISIT, ESTIMATE)).toBe(false);
    expect(await linkAppointmentEstimate(client(async () => Promise.reject(new Error('fetch failed'))), VISIT, ESTIMATE)).toBe(false);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0]?.[0])).toContain('permission denied');
    expect(String(warn.mock.calls[1]?.[0])).toContain('fetch failed');
  });
});

describe('a new estimate finds its visit by the customer', () => {
  const customer = { phone: '(555) 010-0181', email: 'alex.sample@example.com', street: '12 Example Road', zip: '19711' };
  const v = (id: string, over: Record<string, unknown> = {}) => ({ id, phone: null, email: null, street: '99 Other Rd', zip: '19711', ...over });
  const A = 'a7000000-0000-0000-0000-0000000000a1';
  const B = 'a7000000-0000-0000-0000-0000000000a2';

  it('from 7 days before the estimate was started to 30 days after', () => {
    expect(autoLinkWindow('2026-12-03T15:00:00.000Z')).toEqual({ from: '2026-11-26T15:00:00.000Z', to: '2027-01-02T15:00:00.000Z' });
    expect(autoLinkWindow('not a date')).toBeNull();
  });

  it('the one visit that shares a phone, an email, or a street and ZIP', () => {
    expect(pickVisit([v(A), v(B, { phone: '555-010-0181', street: null })], customer)).toBe(B);
    expect(pickVisit([v(A, { street: '12 example rd', zip: '19711' }), v(B)], customer)).toBe(A);
    expect(pickVisit([v(A, { email: 'ALEX.SAMPLE@EXAMPLE.COM', street: '12 Example Rd' })], customer)).toBe(A);
    // The visit's Address2 is the unit the estimate's street names.
    const unit = { phone: null, email: null, street: '12 Example Rd, Apt 2', zip: '19711' };
    expect(pickVisit([v(A, { street: '12 Example Road', street2: 'Apt 2' }), v(B, { street: '12 Example Road', street2: 'Apt 3' })], unit)).toBe(A);
  });

  it('never a visit at another house that shares only a phone or an email (a landlord, a family)', () => {
    // Quinn's estimate is for 40 Example Rd; the only visit is at Quinn's other house, 42, same phone.
    const quinn = { phone: '(555) 010-0141', email: 'quinn@example.com', street: '40 Example Rd', zip: '19711' };
    expect(pickVisit([v(A, { phone: '555.010.0141', email: 'quinn@example.com', street: '42 Example Rd' })], quinn)).toBeNull();
    // Another unit of the same house is another house too.
    expect(pickVisit([v(A, { phone: '555.010.0141', street: '40 Example Rd', street2: 'Unit 2' })], { ...quinn, street: '40 Example Rd, Unit 1' })).toBeNull();
    // A visit with no street, or an estimate with none, still goes by the phone.
    expect(pickVisit([v(A, { phone: '555.010.0141', street: null })], quinn)).toBe(A);
    expect(pickVisit([v(A, { phone: '555.010.0141', street: '42 Example Rd' })], { ...quinn, street: '' })).toBe(A);
  });

  it('none, or two or more: no visit', () => {
    expect(pickVisit([], customer)).toBeNull();
    expect(pickVisit([v(A), v(B)], customer)).toBeNull();
    expect(pickVisit([v(A, { phone: '5550100181' }), v(B, { email: 'alex.sample@example.com' })], customer)).toBeNull();
    // A customer with nothing to match on matches nothing.
    expect(pickVisit([v(A, { phone: null, street: null, zip: null })], { phone: '', email: '', street: '', zip: '' })).toBeNull();
  });

  it('a read that fails or throws links nothing and never throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const est = { id: ESTIMATE, createdAt: '2026-12-03T15:00:00.000Z', customer: { phone: customer.phone, email: customer.email }, property: { street: customer.street, zip: customer.zip } };
    const failing = (answer: () => Promise<unknown>) => {
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'is', 'gte', 'lt', 'order', 'limit']) q[m] = () => q;
      q.then = (resolve: (x: unknown) => unknown, reject: (e: unknown) => unknown) => answer().then(resolve, reject);
      const rpcs: string[] = [];
      return { rpcs, client: { from: () => q, rpc: (fn: string) => (rpcs.push(fn), Promise.resolve({ data: true, error: null })) } as never };
    };
    const a = failing(async () => ({ data: null, error: { message: 'boom' } }));
    expect(await autoLinkVisit(a.client, est)).toBeNull();
    const b = failing(async () => Promise.reject(new Error('fetch failed')));
    expect(await autoLinkVisit(b.client, est)).toBeNull();
    expect([...a.rpcs, ...b.rpcs]).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
