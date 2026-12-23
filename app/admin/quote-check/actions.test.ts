// Quote check is the owner's alone (docs/quote-check.md): every save, and the download, refuses the
// office, an estimator and a crew before it reads or writes anything; what the owner saves goes to
// Quote check's own tables and nowhere else (never Pricing, never a proposal); a size typed for a line
// ServiceMinder changed meanwhile is refused.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
const state = vi.hoisted(() => ({ role: 'owner', touched: [] as string[], written: [] as Array<{ table: string; op: string; row: unknown }>, quote: null as unknown }));
vi.mock('@/lib/server/auth', async () => {
  const { NextResponse } = await import('next/server');
  const profile = () => ({ userId: '11111111-1111-4111-8111-111111111111', email: null, role: state.role, fullName: 'Pat Example' });
  return {
    getSessionState: async () => ({ state: 'ok', profile: profile() }),
    getSessionProfile: async () => profile(),
    authorize: async (...roles: string[]) => (roles.includes(state.role) ? { profile: profile(), error: null } : { profile: null, error: NextResponse.json({ error: 'forbidden' }, { status: 403 }) }),
  };
});
vi.mock('@/lib/server/bundle', () => ({ MATERIALS_PRICED: 'x', loadPricingBundle: async () => (await import('@/lib/pricing/__fixtures__/seeded')).seededBundle }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    rpc: async (name: string) => {
      state.touched.push(name);
      return { data: { total: 1, quotes: [state.quote] }, error: null };
    },
    from: (table: string) => {
      state.touched.push(table);
      const reads: Record<string, unknown> = { quote_check_settings: { crew_hourly: 30, keep_share: 0.4, rim_height_ft: 1, drive_minutes: 20 }, app_settings: [], materials: [] };
      let answer: unknown = reads[table];
      const q: Record<string, unknown> = {};
      const write = (op: string) => (row: unknown) => {
        state.written.push({ table, op, row });
        answer = Array.isArray(row) ? row.map((_, i) => ({ id: i })) : [{ id: 1 }];
        return q;
      };
      for (const m of ['select', 'eq', 'in', 'or', 'order']) q[m] = () => q;
      Object.assign(q, { update: write('update'), upsert: write('upsert'), delete: write('delete'), maybeSingle: async () => ({ data: answer, error: null }) });
      q.then = (f: (v: unknown) => unknown) => Promise.resolve({ data: answer, error: null }).then(f);
      return q;
    },
  }),
}));

import { clearSize, saveQuoteCheckSettings, saveReview, saveSize } from './actions';
import { GET } from './download/route';
import { wordsHash } from '@/lib/quoteCheck/read';

const LINE = { proposal_id: 70001, line_no: 1, line_id: 9, part: 'Cellulose', description: 'Dense pack 300SQFT', notes: null, quantity: 1, total: 900, reads: null, change_order: false };
const HASH = wordsHash({ part: 'Cellulose', description: 'Dense pack 300SQFT', notes: null, quantity: 1 });
const form = (o: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(o)) fd.set(k, v);
  return fd;
};
const SETTINGS = { crew_hourly: '32', keep_share: '45', rim_height_ft: '1', drive_minutes: '25' };
const SIZE = { quote: '70001', proposal: '70001', line: 'id:9', words: HASH, size: '300', unit: 'sqft', added_r: '38', inches: '' };
const REVIEW = { quote: '70001', note: 'Ask', left_out: 'true', reason: 'A test' };

beforeEach(() => {
  Object.assign(state, { role: 'owner', touched: [], written: [] });
  state.quote = {
    id: 70001, customer: 'Drew Sample', contact_id: '1', address: null, date: '2026-12-01', status: 'Open', accepted_on: null, is_open: true, title: null, customer_pays: 900, tax: 0, program_pays: 0,
    service_price: 0, lines_read: true, original_missing: null, bundled_with: null, members: [], lines: [LINE], corrections: [], review: null,
  };
});

describe('nobody but the owner', () => {
  it.each(['office', 'estimator', 'crew'])('%s saves nothing and downloads nothing', async (role) => {
    state.role = role;
    for (const r of [await saveQuoteCheckSettings(null, form(SETTINGS)), await saveSize(null, form(SIZE)), await clearSize(null, form(SIZE)), await saveReview(null, form(REVIEW))]) {
      expect(r).toMatchObject({ ok: false, error: 'Only the owner can use Quote check.' });
    }
    expect((await GET(new Request('http://localhost/admin/quote-check/download'))).status).toBe(403);
    expect(state.touched).toEqual([]);
  });
});

describe('what the owner saves', () => {
  it('goes to Quote check\'s own tables, never to Pricing or a proposal', async () => {
    for (const r of [await saveQuoteCheckSettings(null, form(SETTINGS)), await saveSize(null, form(SIZE)), await clearSize(null, form(SIZE)), await saveReview(null, form(REVIEW))]) expect(r).toMatchObject({ ok: true });
    expect(state.written.map((w) => `${w.op} ${w.table}`)).toEqual(['update quote_check_settings', 'upsert quote_check_lines', 'delete quote_check_lines', 'upsert quote_check_quotes']);
    expect(state.written[0]!.row).toEqual({ crew_hourly: 32, keep_share: 0.45, rim_height_ft: 1, drive_minutes: 25 });
    expect(state.written[1]!.row).toEqual({ proposal_id: 70001, line_key: 'id:9', words_hash: HASH, size: 300, unit: 'sqft', added_r: 38, inches: null });
    expect(state.written[3]!.row).toEqual([{ id: 70001, note: 'Ask', left_out: true, reason: 'A test' }]);
  });
  it('a size for a line that changed, or is not there, is refused', async () => {
    state.quote = { ...(state.quote as object), lines: [{ ...LINE, description: 'Dense pack 500SQFT' }] };
    expect(await saveSize(null, form(SIZE))).toMatchObject({ ok: false, error: expect.stringContaining('changed') });
    expect(await saveSize(null, form({ ...SIZE, line: 'id:10' }))).toMatchObject({ ok: false });
    expect(await saveSize(null, form({ ...SIZE, quote: 'x' }))).toMatchObject({ ok: false });
    expect(state.written).toEqual([]);
  });
  it('blown-in insulation needs an R-value with the size, unless there is no work', async () => {
    expect(await saveSize(null, form({ ...SIZE, added_r: '' }))).toMatchObject({ ok: false, error: 'Type the R-value added too.' });
    expect(await saveSize(null, form({ ...SIZE, added_r: '', size: '0' }))).toMatchObject({ ok: true });
  });
  it('what a change order takes off needs its size only, also under Sales; other extras have none', async () => {
    const save = (over: object) => {
      const l = { ...LINE, ...over };
      state.quote = { ...(state.quote as object), lines: [l] };
      return saveSize(null, form({ ...SIZE, words: wordsHash(l), added_r: '' }));
    };
    expect(await save({ change_order: true, total: -900 })).toMatchObject({ ok: true });
    expect(await save({ part: 'Sales', change_order: true, total: -900, reads: 'own' })).toMatchObject({ ok: true });
    for (const l of [{ part: 'Sales' }, { part: 'Sales', total: -900, reads: 'own' }, { part: 'Sales', change_order: true, total: -900, reads: 'program' }]) expect(await save(l)).toMatchObject({ ok: false, error: 'This line is not work, so it has no size.' });
  });
  it('a line of the quote itself that takes another one off takes a size as well', async () => {
    const off = { ...LINE, line_no: 7, line_id: 77, description: 'No charge', total: -Number(LINE.total) };
    state.quote = { ...(state.quote as object), lines: [LINE, off] };
    expect(await saveSize(null, form({ ...SIZE, line: 'id:77', words: wordsHash(off), size: '0', added_r: '' }))).toMatchObject({ ok: true });
    expect(await saveSize(null, form({ ...SIZE, line: 'id:77', words: wordsHash(off), size: '100', added_r: '' }))).toMatchObject({ ok: true });
  });
  it('once the owner decides on a joined quote, the earlier Leave out on its parts has been answered', async () => {
    state.quote = { ...(state.quote as object), members: [{ id: 70002, via: 'bundled', counted: true, title: null, review: { note: null, left_out: true, reason: 'why' } }, { id: 70003, via: 'bundled', counted: true, title: null, review: null }] };
    expect(await saveReview(null, form({ ...REVIEW, left_out: 'false', reason: '' }))).toMatchObject({ ok: true });
    expect(state.written).toEqual([{ table: 'quote_check_quotes', op: 'upsert', row: [{ id: 70001, note: 'Ask', left_out: false, reason: null }, { id: 70002, note: 'You left it out before it joined quote 70001: why', left_out: false, reason: null }] }]);
  });
  it('downloads the period as a file nothing keeps', async () => {
    const r = await GET(new Request('http://localhost/admin/quote-check/download?period=30'));
    expect([r.status, r.headers.get('content-type'), r.headers.get('cache-control')]).toEqual([200, 'text/csv; charset=utf-8', 'private, no-store']);
    expect(r.headers.get('content-disposition')).toMatch(/^attachment; filename="quote-check-\d{4}-\d\d-\d\d-to-\d{4}-\d\d-\d\d\.csv"$/);
    expect(await r.text()).toContain('70001');
  });
});
