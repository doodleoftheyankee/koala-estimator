// Opening any staff page (owner, office, estimator or crew) starts an automatic update from
// ServiceMinder when one is due, after the page is sent; a signed-out visit starts nothing.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const s = vi.hoisted(() => ({ profile: null as unknown, started: 0 }));
vi.mock('@/lib/server/auth', () => ({ getSessionProfile: async () => s.profile }));
vi.mock('@/lib/appointments/sync/server', () => ({ startAutoSync: () => void (s.started += 1) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) }));
vi.mock('./AppShell', () => ({ AppShell: ({ children }: { children: unknown }) => children }));

const { StaffShell } = await import('./StaffShell');

beforeEach(() => {
  s.started = 0;
});

describe('StaffShell', () => {
  it('starts an automatic update for every signed-in role', async () => {
    for (const role of ['owner', 'office', 'estimator', 'crew']) {
      s.profile = { userId: '00000000-0000-0000-0000-0000000000a1', email: null, role, fullName: 'Alex Sample', pinLogin: false };
      await StaffShell({ children: null });
    }
    expect(s.started).toBe(4);
  });

  it('starts nothing for a visit with no session', async () => {
    s.profile = null;
    await StaffShell({ children: null });
    expect(s.started).toBe(0);
  });
});
