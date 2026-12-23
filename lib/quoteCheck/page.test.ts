// What the Quote check page is made of besides the check itself: the period, the filters, the numbers
// Koala still guesses, the owner's forms, the read of the database's answer and the CSV. Made-up data.
import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('@/lib/server/bundle', () => ({ MATERIALS_PRICED: 'x', loadPricingBundle: async () => (await import('@/lib/pricing/__fixtures__/seeded')).seededBundle }));
import { seededBundle } from '@/lib/pricing/__fixtures__/seeded';
import { quotesCsv } from './csv';
import { loadQuotes, type Db } from './data';
import { applyFilters, parseFilters } from './filters';
import { validateReview, validateSettings, validateSize } from './forms';
import { assumptions, startingGuesses } from './guesses';
import { parsePeriod, periodQuery } from './period';
import { wordsHash } from './read';
import { DEFAULT_SETTINGS } from './types';

const TODAY = '2026-12-23';
const ALL = { from: '2000-01-01', through: TODAY };
const raw = (id: number, over: Record<string, unknown> = {}) => ({
  id, customer: 'Drew Sample', contact_id: String(id), address: '11 Madeup Blvd, Sampleton', date: '2026-12-01', status: 'Open', accepted_on: null, is_open: true, title: 'Attic',
  customer_pays: 3000, tax: 0, program_pays: 500, service_price: 0, lines_read: true, original_missing: null, bundled_with: null, members: [],
  lines: [{ proposal_id: id, line_no: 1, line_id: 9, part: 'Fiberglass', description: 'Adding on average R-30 to existing. 1320SqFt total', notes: null, quantity: 1, total: 3000, reads: null, change_order: false }],
  corrections: [], review: null, ...over,
});
/** A stand-in for the database: `all` quotes, a page at a time; the settings row; the Pricing marks. */
function db(all: unknown[], over: { rpcError?: string; settings?: unknown; same?: number[] } = {}) {
  const calls: Array<Record<string, unknown>> = [];
  const rows: Record<string, unknown> = {
    quote_check_settings: over.settings ?? { crew_hourly: 30, keep_share: 0.4, rim_height_ft: 1, drive_minutes: 20, },
    app_settings: [{ key: 'vehicle_cost_per_trip', description: 'Rig cost — PLACEHOLDER' }, { key: 'disposal_cost_per_sqft', description: 'Disposal' }],
    materials: [{ name: 'Blown fiberglass bag' }],
    serviceminder_proposals: (over.same ?? []).map((id) => ({ id })),
  };
  const table = (t: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'or', 'order']) q[m] = () => q;
    q.maybeSingle = async () => ({ data: rows[t], error: null });
    q.then = (f: (v: unknown) => unknown) => Promise.resolve({ data: rows[t], error: null }).then(f);
    return q;
  };
  const client = {
    from: table,
    rpc: async (_name: string, a: Record<string, unknown>) => {
      calls.push(a);
      if (over.rpcError) return { data: null, error: { message: over.rpcError } };
      const [limit, offset] = [Number(a.p_limit), Number(a.p_offset)];
      const asked = a.p_ids as number[] | null;
      const found = over.same && asked ? all.filter((q) => asked.includes((q as { id: number }).id)) : all;
      return { data: { total: found.length, quotes: found.slice(offset, offset + limit) }, error: null };
    },
  };
  return { db: client as unknown as Db, calls };
}

describe('the period', () => {
  it('is the last 90 days until the owner picks another', () => {
    expect(parsePeriod({}, TODAY)).toMatchObject({ key: '90', from: '2026-09-25', through: TODAY });
    expect(parsePeriod({ period: '30' }, TODAY)).toMatchObject({ from: '2026-11-24' });
    expect(parsePeriod({ period: 'year' }, TODAY)).toMatchObject({ from: '2026-01-01', through: TODAY });
    expect(parsePeriod({ period: 'all' }, TODAY).from < '2001').toBe(true);
    expect(parsePeriod({ period: 'dates', from: '2026-10-01', through: '2026-10-31' }, TODAY)).toMatchObject({ key: 'dates', from: '2026-10-01', through: '2026-10-31' });
  });
  it('dates that make no sense fall back, and say so', () => {
    for (const p of [{ from: '2026-13-01', through: '2026-10-31' }, { from: '2026-11-01', through: '2026-10-01' }, { from: 'x' }]) {
      const r = parsePeriod({ period: 'dates', ...p }, TODAY);
      expect([r.key, r.problem !== null]).toEqual(['90', true]);
    }
  });
  it('goes along with every link', () => {
    expect(periodQuery(parsePeriod({ period: 'dates', from: '2026-10-01', through: '2026-10-31' }, TODAY))).toBe('period=dates&from=2026-10-01&through=2026-10-31');
    expect(periodQuery(parsePeriod({}, TODAY))).toBe('period=90');
  });
});

describe('reading the quotes', () => {
  it('reads every page and checks each quote', async () => {
    const { db: client, calls } = db(Array.from({ length: 2300 }, (_, i) => raw(i + 1)));
    const r = await loadQuotes(client, { from: '2026-09-25', through: TODAY });
    expect(r.error).toBeNull();
    expect(r.quotes).toHaveLength(2300);
    expect(calls.map((c) => c.p_offset)).toEqual([0, 1000, 2000]);
    expect(r.quotes[0]).toMatchObject({ customerPays: 3000, programPays: 500, received: 3500 });
    expect(r.quotes[0]!.result).not.toBe('unknown');
    expect(r.guesses.join(' ')).toContain('Vehicle cost per trip');
  });
  it('uses the owner\'s settings and typed sizes', async () => {
    const q = raw(1);
    const l = q.lines[0]!;
    const hash = wordsHash({ part: l.part, description: l.description, notes: null, quantity: 1 });
    const cheap = await loadQuotes(db([q]).db, ALL);
    const own = await loadQuotes(db([raw(1, { corrections: [{ proposal_id: 1, line_key: 'id:9', words_hash: hash, size: 660, unit: 'sqft', added_r: null, inches: null }] })], { settings: { crew_hourly: 60, keep_share: 0.4, rim_height_ft: 1, drive_minutes: 20 } }).db, ALL);
    expect(own.quotes[0]!.lines[0]!.correction).toBe('used');
    expect(own.quotes[0]!.cost!.materials).toBeLessThan(cheap.quotes[0]!.cost!.materials);
    expect(own.settings.crewHourly).toBe(60);
  });
  it('one quote knows the quote that replaces it, as the list of the same period does', async () => {
    const same = [raw(10, { contact_id: 'C', date: '2026-12-01' }), raw(11, { contact_id: 'C', date: '2026-12-10' }), raw(12, { contact_id: 'other', date: '2026-12-11' })];
    const period = { from: '2026-09-25', through: TODAY };
    const list = await loadQuotes(db(same).db, period);
    expect(list.quotes.map((q) => q.replacedBy)).toEqual([11, null, null]);
    const { db: client, calls } = db(same, { same: [10, 11] });
    const one = await loadQuotes(client, { id: 10, ...period });
    expect(one.quotes.map((q) => [q.id, q.replacedBy])).toEqual([[10, 11]]);
    expect(calls.map((c) => c.p_ids)).toEqual([[10], [10, 11]]);
    // The newer one outside the period chosen, or the quote itself: nothing is replaced there.
    expect((await loadQuotes(db(same, { same: [10, 11] }).db, { id: 10, from: '2026-11-01', through: '2026-12-05' })).quotes[0]!.replacedBy).toBeNull();
    expect((await loadQuotes(db(same, { same: [10, 11] }).db, { id: 10, from: '2026-12-05', through: TODAY })).quotes[0]!.replacedBy).toBeNull();
    expect((await loadQuotes(db(same, { same: [] }).db, { id: 99, ...period })).quotes).toEqual([]);
  });
  it('a read that fails is an error, never an empty check', async () => {
    expect((await loadQuotes(db([], { rpcError: 'no answer' }).db, ALL)).error).toContain('no answer');
    expect((await loadQuotes(db([{ id: 'x' }]).db, ALL)).error).not.toBeNull();
  });
});

describe('the filters', () => {
  it('narrow the list by result, status and kind of work', async () => {
    const { quotes } = await loadQuotes(db([raw(1), raw(2, { accepted_on: '2026-12-02', is_open: false }), raw(3, { lines: [{ ...raw(3).lines[0], description: 'Dense pack 300SQFT', part: 'Cellulose' }] })]).db, ALL);
    const ids = (p: Record<string, string>) => applyFilters(quotes, parseFilters(p)).map((q) => q.id);
    expect(ids({})).toEqual([1, 2, 3]);
    expect(ids({ status: 'sold' })).toEqual([2]);
    expect(ids({ result: 'unknown' })).toEqual([3]);
    expect(ids({ kind: 'foam' })).toEqual([]);
    expect(ids({ result: 'nonsense' })).toEqual([1, 2, 3]);
  });
});

describe('the CSV', () => {
  it('has one row a quote, says why it cannot tell, and never lets a spreadsheet run a cell', async () => {
    const { quotes, settings } = await loadQuotes(db([raw(1, { customer: '=HYPERLINK("x")', address: '1 Main St, "Rear"' }), raw(2, { lines_read: false, customer_pays: null, lines: [] })]).db, ALL);
    const csv = quotesCsv(quotes, settings, { guesses: [], assumed: [] });
    const rows = csv.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
    expect(rows[3]).toBe('');
    expect(rows[1]).toContain('"\'=HYPERLINK(""x"")"');
    expect(rows[1]).toContain('"1 Main St, ""Rear"""');
    expect(rows[2]).toContain('ServiceMinder has not sent all the lines');
    expect(rows[0]).toContain('Left after job cost');
    expect(csv).not.toMatch(/profit|break-even|minimum/i);
  });
  it('says what the page says about its figures: overhead, today\'s costs, guesses, whose quotes', async () => {
    const { quotes, settings, guesses, assumed } = await loadQuotes(db([raw(1)]).db, ALL);
    const csv = quotesCsv(quotes, settings, { guesses, assumed });
    const head = csv.split('\r\n')[0]!;
    expect(head).toContain('Job cost at today’s costs, overhead not included');
    for (const s of ['Overhead is not included', 'today’s costs', 'does not tell Koala who wrote', 'still a starting guess', 'Vehicle cost per trip', 'moderately hard to reach', '20 minute drive']) expect(csv.slice(csv.indexOf('Drew Sample'))).toContain(s);
  });
  it('names each amount as the page does, and says which quotes are not in the dollars', async () => {
    const extra = { ...raw(1).lines[0], line_no: 2, line_id: 10, part: 'Sales', description: 'New bath fan', total: 200 };
    const { quotes, settings } = await loadQuotes(db([raw(1, { address: null, customer_pays: 3200, lines: [raw(1).lines[0], extra] }), raw(2, { lines_read: false, customer_pays: null, lines: [] })]).db, ALL);
    const [head, one, two] = quotesCsv(quotes, settings, { guesses: [], assumed: [] }).replace(/^\uFEFF/, '').split('\r\n');
    const at = (row: string, name: string) => row.split(',')[head!.split(',').indexOf(name)];
    expect([at(one!, 'You receive'), at(one!, 'Extras left out'), at(one!, 'For the work checked')]).toEqual(['3700.00', '200.00', '3500.00']);
    expect(one).toContain(',Yes,');
    expect(two).toContain('Counted, but not in the dollars');
  });
  it('keeps a negative amount a number', async () => {
    const { quotes, settings } = await loadQuotes(db([raw(1, { customer_pays: 100, program_pays: 0 })]).db, ALL);
    expect(quotesCsv(quotes, settings, { guesses: [], assumed: [] })).toMatch(/,-\d+\.\d\d,/);
  });
});

describe('the numbers Koala still guesses', () => {
  const own = (o: object) => startingGuesses({ settings: [], materials: [], coefficients: [], own: { ...DEFAULT_SETTINGS, ...o } }).join('\n');
  it('are listed until the owner sets them', () => {
    const all = startingGuesses({ settings: [{ key: 'vehicle_cost_per_trip', description: 'x PLACEHOLDER' }], materials: ['Batts'], coefficients: seededBundle.coefficientSet.coefficients, own: DEFAULT_SETTINGS });
    expect(all.join('\n')).toMatch(/Vehicle cost per trip[\s\S]*Batts[\s\S]*20 minute drive[\s\S]*1 ft/);
    const none = startingGuesses({ settings: [{ key: 'vehicle_cost_per_trip', description: 'Rig' }], materials: [], coefficients: seededBundle.coefficientSet.coefficients.map((c) => ({ ...c, sampleSize: 9 })), own: { ...DEFAULT_SETTINGS, driveMinutes: 25, rimHeightFt: 0.8 } });
    expect(none).toEqual([]);
  });
  it('each on its own: a new share confirms no drive and no rim joist', () => {
    expect(own({ keepShare: 0.35 })).toMatch(/20 minute drive[\s\S]*1 ft/);
    expect(own({ driveMinutes: 25 })).not.toContain('drive');
    expect(own({ driveMinutes: 25 })).toContain('1 ft');
  });
  it('what every job is taken to be is always said, with the numbers in use', () => {
    const t = assumptions({ ...DEFAULT_SETTINGS, crewHourly: 32, driveMinutes: 25, rimHeightFt: 0.8 }, seededBundle.coefficientSet.coefficients, 2).join('\n');
    for (const s of ['$32 an hour', '25 minute drive', '0.8 ft high', 'moderately hard to reach', '15 percent more crew time']) expect(t).toContain(s);
  });
});

describe('the owner\'s forms', () => {
  it('settings', () => {
    expect(validateSettings({ crew_hourly: '$32.50', keep_share: '45%', rim_height_ft: '1', drive_minutes: '25' })).toEqual({ ok: true, value: { crew_hourly: 32.5, keep_share: 0.45, rim_height_ft: 1, drive_minutes: 25 } });
    for (const bad of [{ crew_hourly: '0' }, { keep_share: '96' }, { keep_share: '' }, { drive_minutes: '2.5' }, { rim_height_ft: '11' }]) {
      expect(validateSettings({ crew_hourly: '30', keep_share: '40', rim_height_ft: '1', drive_minutes: '20', ...bad }).ok).toBe(false);
    }
  });
  it('a size', () => {
    expect(validateSize({ size: '1,320', unit: 'sqft', added_r: '30', inches: '' })).toEqual({ ok: true, value: { size: 1320, unit: 'sqft', added_r: 30, inches: null } });
    for (const bad of [{ size: '-1' }, { size: '' }, { unit: 'acres' }, { added_r: '0' }, { inches: '31' }] as Array<Record<string, string>>) expect(validateSize({ size: '10', unit: 'sqft', ...bad }).ok).toBe(false);
  });
  it('a note, and a reason to leave a quote out', () => {
    expect(validateReview({ note: ' Ask ', left_out: 'false', reason: '' })).toEqual({ ok: true, value: { note: 'Ask', left_out: false, reason: null } });
    expect(validateReview({ note: '', left_out: 'true', reason: '' })).toEqual({ ok: false, error: 'Type why this quote is left out.' });
  });
});

it('the driving cost can be worked out from the words: how many people, and the time added to the drive', () => {
  const k = seededBundle.coefficientSet.coefficients;
  const said = assumptions(DEFAULT_SETTINGS, k, 2);
  expect(said).toContain('Each job is done by a crew of 2, and everyone drives there and back each day.');
  expect(said).toContain('Koala adds 10 percent to the drive time.');
  expect(assumptions(DEFAULT_SETTINGS, k.map((c) => (c.kind === 'drive_time_factor' ? { ...c, value: 1 } : c)), 3).join(' ')).toMatch(/crew of 3(?!.*percent to the drive)/);
  expect(startingGuesses({ settings: [], materials: [], coefficients: k, own: DEFAULT_SETTINGS }).join(' ')).toContain('How long work takes, setup time, waste and the time added to a drive');
});
it('the loaded quotes say the crew in use, and the download says which cost is missing and never what to type', async () => {
  const words = 'Remove existing insulation and adding R-49. 1200SQFT total';
  const l = { ...raw(1).lines[0]!, description: words };
  const hash = wordsHash({ part: l.part, description: words, notes: null, quantity: 1 });
  const typed = { proposal_id: 1, line_key: 'id:9', words_hash: hash, size: 1200, unit: 'sqft', added_r: 49, inches: null };
  const off = { proposal_id: 3, line_no: 1, line_id: 1, part: 'Fiberglass', description: 'Now 1500SQFT total, adding R-30', notes: null, quantity: 1, total: 700, reads: null, change_order: true };
  const { quotes, settings, assumed } = await loadQuotes(db([raw(1, { lines: [l], corrections: [typed] }), raw(2, { lines: [...raw(2).lines, off] })]).db, ALL);
  expect(assumed.join(' ')).toContain('a crew of 2');
  const [head, one, two] = quotesCsv(quotes, settings, { guesses: [], assumed: [] }).split('\r\n');
  expect(head).toContain('Cost missing from the check');
  expect(one).toContain('The cost of removing the old insulation is not in this check');
  expect(two).toContain('adds to the “Fiberglass” line for $3,000.00 or takes its place.');
  expect(two).not.toMatch(/type 0|save the size/i);
});
