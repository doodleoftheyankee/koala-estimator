// Rebate revenue, the part the screens work out (lib/proposals/rebates.ts): what a job's money comes
// to once the database has read the lines (serviceminder_job_revenue: the rule itself and its sums are
// pinned by tests/sql/9k_rebate_revenue.test.sql, on the same cases), when the screens show it, and the
// owner's choices as they are saved. The owner's sample: the customer pays 4,510.00, Energize Delaware
// pays 2,800.00, the job's revenue is 7,310.00. Made-up numbers only.
import { describe, expect, it } from 'vitest';
import { DEFAULT_PAYER, jobMoney, parseRebateSettings, partKey, programLine, revenueRows, sentenceStart, validateRebateChoices } from './rebates';

const row = (sold_total: number | null, program_rebates: number | null, sales_tax: number | null, revenue: number | null) => ({ sold_total, program_rebates, sales_tax, revenue });

describe('jobMoney: what a job sold in ServiceMinder comes to', () => {
  it("the owner's sample: the customer pays 4,510, the program pays 2,800, revenue 7,310", () => {
    expect(jobMoney(row(4510, 2800, 0, 7310), null)).toEqual({ customerPays: 4510, programPays: 2800, salesTax: 0, revenue: 7310, partOnly: false });
  });

  it('a proposal with only a Sales bonus: nothing from the program, revenue is what the customer pays', () => {
    expect(jobMoney(row(1300, 0, 0, 1300), null)).toEqual({ customerPays: 1300, programPays: 0, salesTax: 0, revenue: 1300, partOnly: false });
  });

  it('a change order that takes work off with its rebate reversed: 3,560 from the customer, 1,900 from the program', () => {
    expect(jobMoney(row(3560, 1900, 0, 5460), null)).toMatchObject({ customerPays: 3560, programPays: 1900, revenue: 5460 });
  });

  it('an internal line counts as it does in the total', () => {
    expect(jobMoney(row(2050, 350, 0, 2400), null)).toMatchObject({ customerPays: 2050, programPays: 350, revenue: 2400 });
  });

  it('sales tax is in what the customer pays and never in revenue', () => {
    expect(jobMoney(row(860, 200, 60, 1000), null)).toEqual({ customerPays: 860, programPays: 200, salesTax: 60, revenue: 1000, partOnly: false });
  });

  it('an unknown total: no number at all, whatever else the row says', () => {
    expect(jobMoney(row(null, null, null, null), null)).toEqual({ customerPays: null, programPays: null, salesTax: null, revenue: null, partOnly: false });
    expect(jobMoney(row(null, 2800, 0, 2800), null)).toEqual({ customerPays: null, programPays: null, salesTax: null, revenue: null, partOnly: false });
    expect(jobMoney(null, null).revenue).toBeNull();
  });

  it("a proposal whose lines ServiceMinder refused: the part Koala knows, said as part only, and no revenue built on it", () => {
    expect(jobMoney(row(1200, 300, 0, 1500), 70002)).toEqual({ customerPays: 1200, programPays: 300, salesTax: 0, revenue: null, partOnly: true });
  });

  it('numbers as the database sends them (text with cents), added to the cent; a row from before the columns reads as the customer total alone', () => {
    expect(jobMoney({ sold_total: '4510.00', program_rebates: '2800.00', sales_tax: '0.00', revenue: '7310.00' }, null)).toMatchObject({ customerPays: 4510, programPays: 2800, revenue: 7310 });
    expect(jobMoney({ sold_total: 0.1, program_rebates: 0.2, sales_tax: 0, revenue: null }, null).revenue).toBe(0.3);
    expect(jobMoney({ sold_total: 4510 }, null)).toEqual({ customerPays: 4510, programPays: 0, salesTax: 0, revenue: 4510, partOnly: false });
  });
});

describe('revenueRows: the small summary under the sold price', () => {
  const money = (customerPays: number | null, programPays: number | null, salesTax: number | null, revenue: number | null, partOnly = false) => ({ customerPays, programPays, salesTax, revenue, partOnly });

  it("the owner's sample: Customer pays / Energize Delaware pays / Job revenue", () => {
    expect(revenueRows(money(4510, 2800, 0, 7310), 'Energize Delaware')).toEqual([
      { key: 'customer', label: 'Customer pays', amount: 4510 },
      { key: 'program', label: 'Energize Delaware pays', amount: 2800 },
      { key: 'revenue', label: 'Job revenue', amount: 7310 },
    ]);
  });

  it('hidden when the program pays nothing and there is no tax: revenue is the customer total', () => {
    expect(revenueRows(money(1300, 0, 0, 1300), 'Energize Delaware')).toBeNull();
  });

  it('hidden when the total is not known', () => {
    expect(revenueRows(money(null, null, null, null), 'Energize Delaware')).toBeNull();
  });

  it('tax on its own line, said not to be revenue; hidden when there is none', () => {
    expect(revenueRows(money(860, 200, 60, 1000), 'Energize Delaware')).toEqual([
      { key: 'customer', label: 'Customer pays', amount: 860 },
      { key: 'program', label: 'Energize Delaware pays', amount: 200 },
      { key: 'tax', label: 'Sales tax collected (not revenue)', amount: 60 },
      { key: 'revenue', label: 'Job revenue', amount: 1000 },
    ]);
    expect(revenueRows(money(1060, 0, 60, 1000), 'Energize Delaware')?.map((r) => r.key)).toEqual(['customer', 'tax', 'revenue']);
  });

  it('part only: what is known so far, and never a revenue number', () => {
    expect(revenueRows(money(1200, 300, 0, null, true), 'Energize Delaware')).toEqual([
      { key: 'customer', label: 'Customer pays, known so far', amount: 1200 },
      { key: 'program', label: 'Energize Delaware pays, known so far', amount: 300 },
      { key: 'revenue', label: 'Job revenue', amount: null },
    ]);
  });

  it("uses the payer's name the owner typed; the fallback name starts a label with a capital", () => {
    expect(revenueRows(money(4510, 2800, 0, 7310), 'The utility program')?.[1]?.label).toBe('The utility program pays');
    expect(revenueRows(money(4510, 2800, 0, 7310), DEFAULT_PAYER)?.[1]?.label).toBe('The rebate program pays');
    expect(sentenceStart('Energize Delaware')).toBe('Energize Delaware');
  });
});

describe('the lines the program pays for', () => {
  it('reads the database\'s answer for a line: a rebate the program pays, one taken back, or nothing', () => {
    const lines = [
      { proposal_id: 70001, line_no: 6, reads_as: 'program', amount: '900.00' },
      { proposal_id: 70001, line_no: 10, reads_as: 'own', amount: 700 },
      { proposal_id: 70002, line_no: 1, reads_as: 'reversal', amount: -900 },
    ];
    expect(programLine(lines, 70001, 6)).toBe('program');
    expect(programLine(lines, 70002, 1)).toBe('reversal');
    expect(programLine(lines, 70001, 10)).toBeNull();
    expect(programLine(lines, 70001, 0)).toBeNull();
  });
});

describe("the owner's choices (app_settings rebate_revenue)", () => {
  it('a part\'s name is kept in small letters, every run of space one space (as the database keeps it)', () => {
    expect(partKey('  R-30   Rebate ')).toBe('r-30 rebate');
    expect(partKey('SALES')).toBe('sales');
    expect(partKey(null)).toBe('');
  });

  it('reads the saved setting; anything missing or malformed falls back ("the rebate program", no choice: no franchise\'s name is written in code)', () => {
    expect(parseRebateSettings({ payer: 'Energize Delaware', parts: { 'r-30 rebate': 'own', 'utility incentive': 'program', odd: 'maybe' } })).toEqual({
      payer: 'Energize Delaware',
      parts: { 'r-30 rebate': 'own', 'utility incentive': 'program' },
    });
    expect(parseRebateSettings(null)).toEqual({ payer: DEFAULT_PAYER, parts: {} });
    expect(DEFAULT_PAYER).toBe('the rebate program');
    expect(parseRebateSettings({ payer: '   ', parts: [] })).toEqual({ payer: 'the rebate program', parts: {} });
    expect(parseRebateSettings('x')).toEqual({ payer: 'the rebate program', parts: {} });
  });

  it('saves the payer\'s name and each choice, keeping saved choices for parts not on the form', () => {
    const saved = { payer: 'Energize Delaware', parts: { 'old incentive': 'program' as const, 'r-30 rebate': 'program' as const } };
    const r = validateRebateChoices({ payer: '  Energize   Delaware  ', 'part:r-30 rebate': 'own', 'part:Sales': 'own', 'part:utility incentive': 'program', other: 'x' }, saved);
    expect(r).toEqual({ ok: true, value: { payer: 'Energize Delaware', parts: { 'old incentive': 'program', 'r-30 rebate': 'own', sales: 'own', 'utility incentive': 'program' } } });
  });

  it('refuses an empty or overlong name, and a choice that is neither', () => {
    const saved = { payer: 'Energize Delaware', parts: {} };
    expect(validateRebateChoices({ payer: ' ' }, saved)).toEqual({ ok: false, error: 'Type who pays you the rebates: the name of the rebate program.' });
    expect(validateRebateChoices({ payer: 'x'.repeat(61) }, saved)).toEqual({ ok: false, error: 'Keep the name of who pays the rebates to 60 characters or fewer.' });
    expect(validateRebateChoices({ payer: 'Energize Delaware', 'part:sales': 'maybe' }, saved)).toEqual({ ok: false, error: 'Choose "The program pays us this" or "Our own discount" for each line.' });
    expect(validateRebateChoices({ 'part:sales': 'own' }, saved)).toEqual({ ok: false, error: 'Type who pays you the rebates: the name of the rebate program.' });
  });
});
