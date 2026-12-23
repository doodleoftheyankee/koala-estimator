import 'server-only';
// Loads the quotes of Quote check and checks them on the spot: nothing worked out is stored, so a new
// quote is checked as soon as an update from ServiceMinder brings it, and a change in Pricing shows at
// once. Always with the signed-in user's own client: the database gives the owner alone anything
// (quote_check_read and the three quote_check tables, 20261225000001_quote_check.sql).
import { z } from 'zod';
import { errorMessage } from '@/lib/admin/forms';
import { MATERIALS_PRICED, loadPricingBundle } from '@/lib/server/bundle';
import type { createClient } from '@/lib/supabase/server';
import { checkQuote, type QuoteInput } from './check';
import { createCoster } from './cost';
import { assumptions, COST_SETTINGS, startingGuesses } from './guesses';
import { markReplaced, type ListedQuote } from './totals';
import { DEFAULT_SETTINGS, type QuoteCheckSettings } from './types';

export type Db = Awaited<ReturnType<typeof createClient>>;

const text = z.string().nullable();
const num = z.coerce.number();
const maybe = z.union([z.null(), num]);
const reviewOf = (r: { note: string | null; left_out: boolean; reason: string | null } | null) => (r ? { note: r.note, leftOut: r.left_out, reason: r.reason } : null);
const quoteRow = z
  .object({
    id: z.number(), customer: text, contact_id: text, address: text, date: text, status: text, accepted_on: text, is_open: z.boolean(), title: text,
    customer_pays: maybe, tax: num, program_pays: num, service_price: num, lines_read: z.boolean(), original_missing: maybe, bundled_with: maybe,
    members: z.array(z.object({ id: z.number(), via: z.enum(['change_order', 'bundled']), counted: z.boolean(), title: text, review: z.object({ note: text, left_out: z.boolean(), reason: text }).nullable() })),
    lines: z.array(
      z.object({
        proposal_id: z.number(), line_no: z.number(), line_id: maybe, part: z.string(), description: text, notes: text, quantity: maybe, total: num,
        reads: z.enum(['program', 'reversal', 'own']).nullable(), change_order: z.boolean(),
      }),
    ),
    corrections: z.array(z.object({ proposal_id: z.number(), line_key: z.string(), words_hash: z.string(), size: num, unit: z.enum(['sqft', 'lnft']), added_r: maybe, inches: maybe })),
    review: z.object({ note: text, left_out: z.boolean(), reason: text }).nullable(),
  })
  .transform(
    (q): QuoteInput => ({
      id: q.id, customer: q.customer, contactId: q.contact_id, address: q.address, date: q.date, statusText: q.status, acceptedOn: q.accepted_on, open: q.is_open, title: q.title,
      customerPays: q.customer_pays, tax: q.tax, programPays: q.program_pays, servicePrice: q.service_price, linesRead: q.lines_read, originalMissing: q.original_missing, bundledWith: q.bundled_with,
      members: q.members.map((m) => ({ ...m, review: reviewOf(m.review) })),
      lines: q.lines.map((l) => ({ proposalId: l.proposal_id, lineNo: l.line_no, lineId: l.line_id, part: l.part, description: l.description, notes: l.notes, quantity: l.quantity, total: l.total, reads: l.reads, changeOrder: l.change_order })),
      corrections: q.corrections.map((c) => ({ proposalId: c.proposal_id, lineKey: c.line_key, wordsHash: c.words_hash, size: c.size, unit: c.unit, addedR: c.added_r, inches: c.inches })),
      review: reviewOf(q.review),
    }),
  );
const answer = z.object({ total: z.number(), quotes: z.array(quoteRow) });
const settingsRow = z.object({ crew_hourly: num, keep_share: num, rim_height_ft: num, drive_minutes: num });

const PAGE = 1000;

export type Wanted = { from: string; through: string } | { ids: number[] };

export async function readQuotes(db: Db, want: Wanted): Promise<QuoteInput[]> {
  const page = async (offset: number) => {
    const r = await db.rpc('quote_check_read', { p_from: 'from' in want ? want.from : null, p_through: 'from' in want ? want.through : null, p_limit: PAGE, p_offset: offset, p_ids: 'ids' in want ? want.ids : null });
    if (r.error) throw new Error(`Koala could not read the quotes: ${r.error.message}`);
    return answer.parse(r.data);
  };
  const first = await page(0);
  const rest = await Promise.all(Array.from({ length: Math.max(0, Math.ceil(first.total / PAGE) - 1) }, (_, i) => page((i + 1) * PAGE)));
  // An update from ServiceMinder between two pages can move a quote from one to the next: each once.
  return [...new Map([first, ...rest].flatMap((p) => p.quotes).map((q) => [q.id, q])).values()];
}

export interface LoadedQuotes {
  quotes: ListedQuote[];
  settings: QuoteCheckSettings;
  guesses: string[];
  /** What every job is taken to be, in plain sentences. */
  assumed: string[];
  error: string | null;
}

export async function loadQuotes(db: Db, want: Wanted): Promise<LoadedQuotes> {
  try {
    const [rows, bundle, own, marks, materials] = await Promise.all([
      readQuotes(db, want),
      loadPricingBundle(db),
      db.from('quote_check_settings').select('crew_hourly, keep_share, rim_height_ft, drive_minutes').maybeSingle(),
      db.from('app_settings').select('key, description').in('key', Object.keys(COST_SETTINGS)),
      db.from('materials').select('name').eq('active', true).eq('needs_owner_input', true).or(MATERIALS_PRICED).order('name'),
    ]);
    for (const r of [own, marks, materials]) if (r.error) throw new Error(`Koala could not read the settings: ${r.error.message}`);
    const s = settingsRow.parse(own.data);
    const settings: QuoteCheckSettings = { crewHourly: s.crew_hourly, keepShare: s.keep_share, rimHeightFt: s.rim_height_ft, driveMinutes: s.drive_minutes };
    const coster = createCoster(bundle, settings);
    return {
      quotes: markReplaced(rows.map((q) => checkQuote(q, coster))),
      settings,
      guesses: startingGuesses({
        settings: z.array(z.object({ key: z.string(), description: text })).parse(marks.data),
        materials: z.array(z.object({ name: z.string() })).parse(materials.data).map((m) => m.name),
        coefficients: bundle.coefficientSet.coefficients,
        own: settings,
      }),
      assumed: assumptions(settings, bundle.coefficientSet.coefficients),
      error: null,
    };
  } catch (e) {
    return { quotes: [], settings: DEFAULT_SETTINGS, guesses: [], assumed: [], error: errorMessage(e) };
  }
}
