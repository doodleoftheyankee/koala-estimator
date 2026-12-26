// Admin, "Garage screen": what the list says beside each saved message.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./actions', () => ({ addGarageMessage: async () => null, makeGarageLink: async () => null, removeGarageMessage: async () => null, saveGarageScreen: async () => null }));
const messages = vi.hoisted(() => ({ rows: [] as Array<{ id: string; body: string; last_day: string | null }> }));
vi.mock('@/lib/server/auth', () => ({ requireRole: async () => ({ role: 'office' }) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => {
    const list = { data: messages.rows, error: null, select: () => list, order: () => list, then: (done: (v: unknown) => void) => done({ data: messages.rows, error: null }) };
    return { from: () => list };
  },
}));
vi.mock('@/components/daymark', async (all) => ({ ...(await all<Record<string, unknown>>()), useToast: () => ({ show: () => undefined }) }));
const { default: GarageScreenPage } = await import('./page');

const said = async (body: string, last_day: string | null = null) => {
  messages.rows = [{ id: '1', body, last_day }];
  const html = renderToStaticMarkup(await GarageScreenPage());
  return /data-testid="garage-messages">([\s\S]*?)<button/.exec(html)![1]!.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
};

describe('a saved message', () => {
  it('that the TV leaves out says so, and why', async () => {
    expect(await said('Shed is 4451')).toBe('Shed is 4451 Not showing on the TV It reads like a price, a phone number, an email or a code. Remove it, then add it in other words.');
  });
  it('that shows, or has ended, says that instead', async () => {
    expect(await said('Truck 205 door is broken')).toBe('Truck 205 door is broken Shows until you remove it');
    expect(await said('Shed is 4451', '2020-01-02')).toMatch(/^Shed is 4451 Ended/);
  });
});
