// Rebate revenue (the owner's decision, 2026-12-23; docs/rebate-revenue.md): the rebate program pays
// the business the rebates a ServiceMinder proposal takes off the customer's price. Who that program
// is, is a franchise setting, never code (hard rule 3: lib/franchise-text.test.ts): this franchise's
// is seeded by the migration and the owner changes it on Admin > Rebate programs. So what the business
// earns on a job sold in ServiceMinder is what the customer pays plus the rebates the program pays,
// sales tax left out.
//
// Which lines are rebates the program pays, and what they add up to, is worked out in one place: the
// database (supabase/migrations/20261223000001_rebate_revenue.sql: the functions
// serviceminder_rebate_line_reads and serviceminder_job_revenue, one row a job beside its summary), so
// the Jobs list and a job's page read the same numbers to the cent. This file is the part the screens work out from those numbers: what a job
// comes to and when it is known (jobMoney), the small summary under the sold price (revenueRows), a
// line's tag (programLine), and the owner's choices as they are saved (app_settings rebate_revenue).
// Pure: no database, works in tests. Owner and office only: nothing here reaches a crew or a customer.

/** The app_settings key: who pays the rebates, and the owner's choices by part. */
export const REBATE_SETTINGS_KEY = 'rebate_revenue';
/**
 * The payer's name when the setting cannot be read or names none (the setting itself, seeded by the
 * migration, carries the franchise's program: no franchise's name is written in code).
 */
export const DEFAULT_PAYER = 'the rebate program';

/** A payer's name where it starts a sentence or a label: "the rebate program" reads "The rebate program". */
export const sentenceStart = (payer: string) => payer.charAt(0).toUpperCase() + payer.slice(1);
export const PAYER_MAX = 60;
/**
 * The most choices the setting keeps. A choice is only ever saved for a part Koala has seen on a
 * ServiceMinder line, so a franchise has a few dozen at most; the database reads the setting on every
 * Jobs and job page, so it is never let grow without end.
 */
export const MAX_CHOICES = 500;

/**
 * Who pays for a line that takes money off: the rebate program, or the business itself (its own
 * discount). For a part a change order adds money under (a rebate taken back under a part of its
 * own, or a fee): "program" says the line takes a rebate back, "own" that it is a fee the business
 * charges.
 */
export type PaidBy = 'program' | 'own';

export interface RebateSettings {
  /** The program's name as the app shows it ("<payer> pays"). */
  payer: string;
  /**
   * The owner's choices, by part (partKey; "sales: rebate" for the Sales lines that say "rebate",
   * "sales" for the other Sales lines). A part not here follows the rule.
   */
  parts: Record<string, PaidBy>;
}

const isPaidBy = (v: unknown): v is PaidBy => v === 'program' || v === 'own';
const oneLine = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
/**
 * What a payer's name may not hold: the signs markup is written with, and characters that do not show
 * (control characters, the invisible "format" ones such as a zero-width space or a text-direction
 * mark, private-use and unassigned ones, and the four "filler" letters, U+115F, U+1160, U+3164 and
 * U+FFA0, which Unicode counts as letters and never draws). The name is only ever shown as text; this
 * keeps what is saved plain, and a label like " pays" from ever appearing: a name must have a letter
 * or a digit, so no letter or digit may be one that draws nothing (rebates.test.ts checks the four
 * against Unicode's own list).
 */
const NOT_PLAIN = /[<>\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\u115F\u1160\u3164\uFFA0]/u;
const NOT_PLAIN_ALL = new RegExp(NOT_PLAIN.source, 'gu');
const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** A part's name as the choices are kept by: small letters, every run of space one space (serviceminder_part_key). */
export function partKey(name: string | null | undefined): string {
  return oneLine(name ?? '').toLowerCase();
}

/** The saved setting, read defensively: anything missing or malformed falls back (the default payer, no choice). */
export function parseRebateSettings(value: unknown): RebateSettings {
  const v = value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const parts = v.parts !== null && typeof v.parts === 'object' && !Array.isArray(v.parts) ? (v.parts as Record<string, unknown>) : {};
  // A name saved some other way than the form: shown without what the form would refuse.
  const payer = oneLine(typeof v.payer === 'string' ? v.payer.replace(NOT_PLAIN_ALL, '') : '').slice(0, PAYER_MAX);
  return {
    payer: HAS_LETTER_OR_DIGIT.test(payer) ? payer : DEFAULT_PAYER,
    parts: Object.fromEntries(Object.entries(parts).filter((e): e is [string, PaidBy] => isPaidBy(e[1]))),
  };
}

/** The form field of a part's choice on Admin > Rebate programs. */
export const PART_FIELD = 'part:';

export type RebateChoices = { ok: true; value: RebateSettings } | { ok: false; error: string };

/**
 * The owner's form (payer, and "part:<name>" = program | own for each line listed) as the setting to
 * save. `known`: the parts the page lists (serviceminder_rebate_parts, read again by the action).
 * A choice is taken only for one of those or for a part saved before; any other field is not saved
 * (nobody can fill the setting with made-up parts). A choice saved before for a part that is not on
 * the form is kept: a part Koala no longer sees on any proposal keeps the owner's answer for when it
 * comes back.
 * The name: plain text with at least one letter or digit, saved as the owner typed it (a generic one
 * too: an owner paid by more than one program may want "The rebate program"). A form with no name is
 * refused: when the page could not read the saved name it shows no name field and no Save, so a
 * stand-in name is never posted over what the owner typed.
 */
export function validateRebateChoices(form: Record<string, string>, saved: RebateSettings, known: readonly string[]): RebateChoices {
  const raw = typeof form.payer === 'string' ? form.payer : '';
  if (NOT_PLAIN.test(raw.replace(/\s/g, ' '))) return { ok: false, error: 'Use only letters, numbers, spaces and plain punctuation in the name of who pays the rebates (no < or >).' };
  const typed = oneLine(raw);
  if (!typed) return { ok: false, error: 'Type who pays you the rebates: the name of the rebate program.' };
  if (typed.length > PAYER_MAX) return { ok: false, error: `Keep the name of who pays the rebates to ${PAYER_MAX} characters or fewer.` };
  if (!HAS_LETTER_OR_DIGIT.test(typed)) return { ok: false, error: 'Type who pays you the rebates: a name with at least one letter or number.' };
  const allowed = new Set([...known.map(partKey), ...Object.keys(saved.parts)]);
  const parts: Record<string, PaidBy> = { ...saved.parts };
  for (const [field, choice] of Object.entries(form)) {
    if (!field.startsWith(PART_FIELD)) continue;
    const key = partKey(field.slice(PART_FIELD.length));
    if (!key || !allowed.has(key)) continue;
    // Each row offers two answers ("The program pays us this" or "Our own discount"; for a part a
    // change order adds money under, "This takes a rebate back" or "This is a fee we charge").
    if (!isPaidBy(choice)) return { ok: false, error: 'Choose one of the two answers for each line.' };
    parts[key] = choice;
  }
  if (Object.keys(parts).length > MAX_CHOICES) {
    return { ok: false, error: `There are more than ${MAX_CHOICES} saved choices. Tell whoever set Koala up: this list should never be that long.` };
  }
  return { ok: true, value: { payer: typed, parts: Object.fromEntries(Object.entries(parts).sort(([a], [b]) => a.localeCompare(b))) } };
}

// ---------------------------------------------------------------------------
// A job's money
// ---------------------------------------------------------------------------

type Num = number | string | null | undefined;
const n = (v: Num): number | null => {
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};
const cents = (v: number) => Math.round(v * 100);

/** What serviceminder_job_revenue says of a job's money (numbers may come as text). */
export interface JobMoneyRow {
  sold_total?: Num;
  program_rebates?: Num;
  sales_tax?: Num;
  revenue?: Num;
  /** The proposal the program's amount depends on, whose lines Koala has not: the amount and the revenue are null. */
  waits_for?: number | null;
}

export interface JobMoney {
  /** The sold total: what the customer pays (rebates taken off, tax in). Null while it is not known. */
  customerPays: number | null;
  /**
   * The rebates the program pays the business for the proposals counted. Below zero only on the job
   * of a change order that takes back a rebate counted on the customer's other job (the program pays
   * that much less). Null with no customer total, when it could not be read (moneyUnread), or while it
   * waits for another proposal (waitsFor).
   */
  programPays: number | null;
  /**
   * The sales tax in what the customer pays (0 where there is none; below zero on the job of a change
   * order that takes taxed work off: tax given back). Null with no customer total.
   */
  salesTax: number | null;
  /**
   * What the business earns: the customer's total plus the program's rebates, less the tax. Null
   * whenever the customer's total is not fully known: never a revenue built on an unknown total.
   */
  revenue: number | null;
  /** ServiceMinder refused a counted proposal's lines: the amounts are only the part Koala knows. */
  partOnly: boolean;
  /**
   * A change order counted on this job may take back a rebate given on this proposal, which is counted on
   * another job (or on none) and whose lines Koala has not (ServiceMinder refused them, or they are not
   * read yet): what the program pays and the revenue are not known, though the customer's total is.
   * Not there when it waits for none.
   */
  waitsFor?: number;
}

/**
 * A job's money from its summary row. No customer total, no number at all. A total that is only the
 * part Koala knows (linesRefused: ServiceMinder refused a counted proposal's lines) keeps its known
 * amounts and has no revenue. While the program's amount waits for another proposal's lines (waits_for),
 * only the customer's total and its tax are known.
 */
export function jobMoney(row: JobMoneyRow | null | undefined, linesRefused: number | null | undefined): JobMoney {
  const customerPays = n(row?.sold_total);
  if (customerPays === null) return { customerPays: null, programPays: null, salesTax: null, revenue: null, partOnly: false };
  const waitsFor = row?.waits_for ?? null;
  if (waitsFor !== null) return { customerPays, programPays: null, salesTax: n(row?.sales_tax) ?? 0, revenue: null, partOnly: false, waitsFor };
  const programPays = n(row?.program_rebates) ?? 0;
  const salesTax = n(row?.sales_tax) ?? 0;
  const partOnly = linesRefused !== null && linesRefused !== undefined;
  const revenue = n(row?.revenue) ?? (cents(customerPays) + cents(programPays) - cents(salesTax)) / 100;
  return { customerPays, programPays, salesTax, revenue: partOnly ? null : revenue, partOnly };
}

/**
 * A job's money when what the program pays could not be read (the job's revenue, or its lines): what
 * the customer pays, as the job's summary has it, and nothing else. Never a revenue: the screens say
 * it could not be read, and the Jobs figures count what the customer pays, as before this was read.
 */
export function moneyUnread(customerPays: number | null | undefined): JobMoney {
  return { customerPays: customerPays ?? null, programPays: null, salesTax: null, revenue: null, partOnly: false };
}

export interface RevenueRow {
  key: 'customer' | 'program' | 'tax' | 'revenue';
  label: string;
  /** Null: not known yet (the revenue of a job whose total is part only). */
  amount: number | null;
}

/**
 * The small summary under the sold price: Customer pays / <payer> pays / Job revenue, with the sales
 * tax on its own line when there is any. Null when there is nothing to add to the customer's total
 * (the program pays nothing and there is no tax: revenue is the customer's total), or no total, or
 * what the program pays could not be read or is not known yet (waitsFor: the card says so). A job whose change order takes back a rebate counted on
 * the customer's other job says so: "Rebate taken back: <payer> pays less", the amount below zero.
 * The tax is whatever the database took out of revenue, above or below zero (below: the job of a
 * change order that takes taxed work off gives tax back), so the rows always add up: what the customer
 * pays, plus what the program pays, less the tax, is the revenue shown.
 */
export function revenueRows(m: JobMoney, payer: string): RevenueRow[] | null {
  if (m.customerPays === null || m.programPays === null) return null;
  const program = m.programPays;
  const tax = m.salesTax ?? 0;
  if (program === 0 && tax === 0) return null;
  const known = m.partOnly ? ', known so far' : '';
  return [
    { key: 'customer', label: `Customer pays${known}`, amount: m.customerPays },
    ...(program > 0 ? [{ key: 'program' as const, label: `${sentenceStart(payer)} pays${known}`, amount: program }] : []),
    ...(program < 0 ? [{ key: 'program' as const, label: `Rebate taken back: ${payer} pays less${known}`, amount: program }] : []),
    ...(tax > 0 ? [{ key: 'tax' as const, label: 'Sales tax collected (not revenue)', amount: tax }] : []),
    ...(tax < 0 ? [{ key: 'tax' as const, label: 'Sales tax given back (not revenue)', amount: tax }] : []),
    { key: 'revenue', label: 'Job revenue', amount: m.revenue },
  ];
}

/** A line as serviceminder_rebate_lines reads it. */
export interface RebateLineRow {
  proposal_id: number | string;
  line_no: number | string;
  reads_as: string | null;
  amount?: Num;
}

/** How a proposal's line reads: a rebate the program pays (program), one a change order takes back (reversal), or neither (null). */
export function programLine(rows: readonly RebateLineRow[], proposalId: number, lineNo: number): 'program' | 'reversal' | null {
  const r = rows.find((x) => Number(x.proposal_id) === proposalId && Number(x.line_no) === lineNo);
  return r?.reads_as === 'program' || r?.reads_as === 'reversal' ? r.reads_as : null;
}

// ---------------------------------------------------------------------------
// The job page's Costs card
// ---------------------------------------------------------------------------

export interface CostsRevenue {
  /** The revenue the card counts and takes the margin on. Null: none known. */
  revenue: number | null;
  /**
   * How much of it the rebate program pays (0 for a price signed in Koala): "Includes ... that <payer>
   * pays". Below zero when a rebate counted on the customer's other job is taken back on this one.
   */
  programPays: number;
  /**
   * The sales tax in the customer's price that the revenue leaves out (0 where there is none, and for
   * a price signed in Koala): "Sales tax of ... is left out". Below zero when tax is given back (the job
   * of a change order that takes taxed work off). So what the customer pays, plus what the program
   * pays, less this, is the revenue the card shows.
   */
  salesTax: number;
  /** A ServiceMinder total known only in part: the card says the revenue is not known yet. */
  notKnown: boolean;
  /** Not known because a rebate line of a change order depends on this proposal, whose lines Koala has not (JobMoney.waitsFor). */
  waitsFor?: number;
  /** What the program pays could not be read (why): the card says so and shows no revenue. */
  unread: string | null;
}

/**
 * The revenue the Costs card counts: the price signed in Koala when there is one (as before), else
 * what a job sold in ServiceMinder earns (the customer's total plus the program's rebates, less tax).
 * Never a number built on a ServiceMinder total that is not known, or known only in part, nor on the
 * customer's total alone when what the program pays could not be read (unread: why). What the program
 * pays and the tax left out are carried only with a revenue the card shows.
 */
export function costsRevenue(signed: number | null | undefined, money: JobMoney | null | undefined, unread: string | null = null): CostsRevenue {
  const none = { programPays: 0, salesTax: 0, notKnown: false, unread: null };
  if (signed !== null && signed !== undefined) return { ...none, revenue: signed };
  if (!money || money.customerPays === null) return { ...none, revenue: null };
  if (unread === null && money.waitsFor !== undefined) return { ...none, revenue: null, notKnown: true, waitsFor: money.waitsFor };
  if (unread !== null || money.programPays === null) return { ...none, revenue: null, unread: unread ?? 'the server sent no amount' };
  if (money.partOnly || money.revenue === null) return { ...none, revenue: null, notKnown: true };
  return { ...none, revenue: money.revenue, programPays: money.programPays, salesTax: money.salesTax ?? 0 };
}
