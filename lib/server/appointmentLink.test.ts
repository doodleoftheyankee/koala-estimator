// /api/sync links a booked visit to the estimate started from it, after the estimate was saved.
// The link never changes the sync's answer: refused, failing or throwing, it is only logged.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { linkAppointmentEstimate } from './appointmentLink';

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
