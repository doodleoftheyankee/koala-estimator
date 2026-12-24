// Rebate revenue, the part the screens work out (lib/proposals/rebates.ts): what a job's money comes
// to once the database has read the lines (serviceminder_job_revenue: the rule itself and its sums are
// pinned by tests/sql/9k_rebate_revenue.test.sql, on the same cases), when the screens show it, and the
// owner's choices as they are saved. The owner's sample: the customer pays 4,510.00, Energize Delaware
// pays 3,500.00, the job's revenue is 8,010.00. Made-up numbers only.
import { describe, expect, it } from 'vitest';
import { costsRevenue, DEFAULT_PAYER, jobMoney, MAX_CHOICES, moneyUnread, parseRebateSettings, partKey, programLine, revenueRows, sentenceStart, validateRebateChoices } from './rebates';

const row = (sold_total: number | null, program_rebates: number | null, sales_tax: number | null, revenue: number | null) => ({ sold_total, program_rebates, sales_tax, revenue });

describe('jobMoney: what a job sold in ServiceMinder comes to', () => {
  it("the owner's sample: the customer pays 4,510, the program pays 3,500, revenue 8,010", () => {
    expect(jobMoney(row(4510, 3500, 0, 8010), null)).toEqual({ customerPays: 4510, programPays: 3500, salesTax: 0, revenue: 8010, partOnly: false });
  });

  it('a proposal with only a coupon of our own: nothing from the program, revenue is what the customer pays', () => {
    expect(jobMoney(row(1300, 0, 0, 1300), null)).toEqual({ customerPays: 1300, programPays: 0, salesTax: 0, revenue: 1300, partOnly: false });
  });

  it('a change order that takes work off with its rebate reversed: 3,560 from the customer, 2,600 from the program', () => {
    expect(jobMoney(row(3560, 2600, 0, 6160), null)).toMatchObject({ customerPays: 3560, programPays: 2600, revenue: 6160 });
  });

  it('an internal line counts as it does in the total', () => {
    expect(jobMoney(row(2050, 350, 0, 2400), null)).toMatchObject({ customerPays: 2050, programPays: 350, revenue: 2400 });
  });

  it("a change order counted on another job than the proposal it changes: the rebate it takes back comes off here (below zero), so the two jobs together are right", () => {
    // The proposal's job keeps 4,510 / 3,500 / 8,010; this one is the take-off (-1,850) with its rebate taken back (+900).
    expect(jobMoney(row(-950, -900, 0, -1850), null)).toEqual({ customerPays: -950, programPays: -900, salesTax: 0, revenue: -1850, partOnly: false });
    expect(jobMoney({ sold_total: -950, program_rebates: -900, sales_tax: 0 }, null).revenue).toBe(-1850);
  });

  it('sales tax is in what the customer pays and never in revenue', () => {
    expect(jobMoney(row(860, 200, 60, 1000), null)).toEqual({ customerPays: 860, programPays: 200, salesTax: 60, revenue: 1000, partOnly: false });
  });

  it('an unknown total: no number at all, whatever else the row says', () => {
    expect(jobMoney(row(null, null, null, null), null)).toEqual({ customerPays: null, programPays: null, salesTax: null, revenue: null, partOnly: false });
    expect(jobMoney(row(null, 3500, 0, 3500), null)).toEqual({ customerPays: null, programPays: null, salesTax: null, revenue: null, partOnly: false });
    expect(jobMoney(null, null).revenue).toBeNull();
  });

  it("a proposal whose lines ServiceMinder refused: the part Koala knows, said as part only, and no revenue built on it", () => {
    expect(jobMoney(row(1200, 300, 0, 1500), 70002)).toEqual({ customerPays: 1200, programPays: 300, salesTax: 0, revenue: null, partOnly: true });
  });

  it('numbers as the database sends them (text with cents), added to the cent; a row from before the columns reads as the customer total alone', () => {
    expect(jobMoney({ sold_total: '4510.00', program_rebates: '3500.00', sales_tax: '0.00', revenue: '8010.00' }, null)).toMatchObject({ customerPays: 4510, programPays: 3500, revenue: 8010 });
    expect(jobMoney({ sold_total: 0.1, program_rebates: 0.2, sales_tax: 0, revenue: null }, null).revenue).toBe(0.3);
    expect(jobMoney({ sold_total: 4510 }, null)).toEqual({ customerPays: 4510, programPays: 0, salesTax: 0, revenue: 4510, partOnly: false });
  });
});

describe('revenueRows: the small summary under the sold price', () => {
  const money = (customerPays: number | null, programPays: number | null, salesTax: number | null, revenue: number | null, partOnly = false) => ({ customerPays, programPays, salesTax, revenue, partOnly });

  it("the owner's sample: Customer pays / Energize Delaware pays / Job revenue", () => {
    expect(revenueRows(money(4510, 3500, 0, 8010), 'Energize Delaware')).toEqual([
      { key: 'customer', label: 'Customer pays', amount: 4510 },
      { key: 'program', label: 'Energize Delaware pays', amount: 3500 },
      { key: 'revenue', label: 'Job revenue', amount: 8010 },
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

  it('sales tax given back (a change order counted on its own job that takes taxed work off): on its own line too, so the rows still add up to the revenue', () => {
    // serviceminder_job_revenue for that job: -424.00 | -100.00 | -24.00 | -500.00.
    const rows = revenueRows(money(-424, -100, -24, -500), 'Energize Delaware');
    expect(rows).toEqual([
      { key: 'customer', label: 'Customer pays', amount: -424 },
      { key: 'program', label: 'Rebate taken back: Energize Delaware pays less', amount: -100 },
      { key: 'tax', label: 'Sales tax given back (not revenue)', amount: -24 },
      { key: 'revenue', label: 'Job revenue', amount: -500 },
    ]);
    // What the customer pays, plus what the program pays, less the tax, is the revenue shown.
    const amount = (key: string) => rows?.find((r) => r.key === key)?.amount ?? 0;
    expect(amount('customer') + amount('program') - amount('tax')).toBe(amount('revenue'));
    // With no rebate on the job, the tax given back alone still shows: revenue is not the customer's total.
    expect(revenueRows(money(-424, 0, -24, -400), 'Energize Delaware')).toEqual([
      { key: 'customer', label: 'Customer pays', amount: -424 },
      { key: 'tax', label: 'Sales tax given back (not revenue)', amount: -24 },
      { key: 'revenue', label: 'Job revenue', amount: -400 },
    ]);
  });

  it('a rebate taken back on this job (the program pays less): said in words, the amount below zero', () => {
    expect(revenueRows(money(-950, -900, 0, -1850), 'Energize Delaware')).toEqual([
      { key: 'customer', label: 'Customer pays', amount: -950 },
      { key: 'program', label: 'Rebate taken back: Energize Delaware pays less', amount: -900 },
      { key: 'revenue', label: 'Job revenue', amount: -1850 },
    ]);
  });

  it("what the program pays could not be read: no summary (the card says so instead), never the customer's total passed off as revenue", () => {
    expect(moneyUnread(4510)).toEqual({ customerPays: 4510, programPays: null, salesTax: null, revenue: null, partOnly: false });
    expect(moneyUnread(null)).toEqual({ customerPays: null, programPays: null, salesTax: null, revenue: null, partOnly: false });
    expect(revenueRows(moneyUnread(4510), 'Energize Delaware')).toBeNull();
  });

  it("a change order that may take back a rebate given on a proposal whose lines Koala has not: the customer's total is known, what the program pays and the revenue are not", () => {
    // serviceminder_job_revenue for that job: -950.00 | null | 0.00 | null, waits_for 681151.
    const waits = jobMoney({ sold_total: '-950.00', program_rebates: null, sales_tax: '0.00', revenue: null, waits_for: 681151 }, null);
    expect(waits).toEqual({ customerPays: -950, programPays: null, salesTax: 0, revenue: null, partOnly: false, waitsFor: 681151 });
    expect(revenueRows(waits, 'Energize Delaware')).toBeNull();
    expect(costsRevenue(null, waits)).toEqual({ revenue: null, programPays: 0, salesTax: 0, notKnown: true, waitsFor: 681151, unread: null });
    // A price signed in Koala is the revenue, as ever.
    expect(costsRevenue(5200, waits)).toEqual({ revenue: 5200, programPays: 0, salesTax: 0, notKnown: false, unread: null });
    // Once it waits for nothing, the amounts are there again.
    expect(jobMoney({ sold_total: -950, program_rebates: -900, sales_tax: 0, revenue: -1850, waits_for: null }, null)).toEqual(money(-950, -900, 0, -1850));
  });

  it('part only: what is known so far, and never a revenue number', () => {
    expect(revenueRows(money(1200, 300, 0, null, true), 'Energize Delaware')).toEqual([
      { key: 'customer', label: 'Customer pays, known so far', amount: 1200 },
      { key: 'program', label: 'Energize Delaware pays, known so far', amount: 300 },
      { key: 'revenue', label: 'Job revenue', amount: null },
    ]);
  });

  it("uses the payer's name the owner typed; the fallback name starts a label with a capital", () => {
    expect(revenueRows(money(4510, 3500, 0, 8010), 'The utility program')?.[1]?.label).toBe('The utility program pays');
    expect(revenueRows(money(4510, 3500, 0, 8010), DEFAULT_PAYER)?.[1]?.label).toBe('The rebate program pays');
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

  it('reads a saved name defensively too: markup signs and invisible characters are dropped, and a name with no letter or digit left is the fallback', () => {
    expect(parseRebateSettings({ payer: '<b>Energize</b> Delaware' }).payer).toBe('bEnergize/b Delaware');
    expect(parseRebateSettings({ payer: 'Energize\u200b Dela\u0007ware' }).payer).toBe('Energize Delaware');
    expect(parseRebateSettings({ payer: '\u200b' }).payer).toBe(DEFAULT_PAYER);
    expect(parseRebateSettings({ payer: '---' }).payer).toBe(DEFAULT_PAYER);
  });

  const known = ['air seal rebate', 'r-30 rebate', 'sales', 'utility incentive'];

  it("saves the payer's name and each choice for a part the page lists, keeping saved choices for parts not on the form", () => {
    const saved = { payer: 'Energize Delaware', parts: { 'old incentive': 'program' as const, 'r-30 rebate': 'program' as const } };
    const r = validateRebateChoices({ payer: '  Energize   Delaware  ', 'part:r-30 rebate': 'own', 'part:Sales': 'own', 'part:utility incentive': 'program', other: 'x' }, saved, known);
    expect(r).toEqual({ ok: true, value: { payer: 'Energize Delaware', parts: { 'old incentive': 'program', 'r-30 rebate': 'own', sales: 'own', 'utility incentive': 'program' } } });
  });

  it('the bonus rebates under Sales ("sales: rebate") and the other Sales lines are two choices, saved apart', () => {
    const saved = { payer: 'Energize Delaware', parts: {} };
    const r = validateRebateChoices({ payer: 'Energize Delaware', 'part:sales: rebate': 'own', 'part:sales': 'program' }, saved, ['sales', 'sales: rebate']);
    expect(r).toEqual({ ok: true, value: { payer: 'Energize Delaware', parts: { sales: 'program', 'sales: rebate': 'own' } } });
    // One is never taken for the other.
    expect(validateRebateChoices({ payer: 'Energize Delaware', 'part:sales: rebate': 'own' }, saved, ['sales'])).toEqual({ ok: true, value: { payer: 'Energize Delaware', parts: {} } });
  });

  it('refuses an empty or overlong name, and a choice that is neither', () => {
    const saved = { payer: 'Energize Delaware', parts: {} };
    expect(validateRebateChoices({ payer: ' ' }, saved, known)).toEqual({ ok: false, error: 'Type who pays you the rebates: the name of the rebate program.' });
    expect(validateRebateChoices({ payer: 'x'.repeat(61) }, saved, known)).toEqual({ ok: false, error: 'Keep the name of who pays the rebates to 60 characters or fewer.' });
    expect(validateRebateChoices({ payer: 'Energize Delaware', 'part:sales': 'maybe' }, saved, known)).toEqual({ ok: false, error: 'Choose one of the two answers for each line.' });
    expect(validateRebateChoices({ 'part:sales': 'own' }, saved, known)).toEqual({ ok: false, error: 'Type who pays you the rebates: the name of the rebate program.' });
  });

  it('refuses a name with markup signs, with characters that do not show, or with no letter or digit', () => {
    const saved = { payer: 'Energize Delaware', parts: {} };
    const plain = { ok: false, error: 'Use only letters, numbers, spaces and plain punctuation in the name of who pays the rebates (no < or >).' };
    expect(validateRebateChoices({ payer: '<img src=x onerror=alert(1)>' }, saved, known)).toEqual(plain);
    expect(validateRebateChoices({ payer: 'Energize > Delaware' }, saved, known)).toEqual(plain);
    expect(validateRebateChoices({ payer: 'A\u0007B\u0000C' }, saved, known)).toEqual(plain);
    expect(validateRebateChoices({ payer: 'Energize\u200bDelaware' }, saved, known)).toEqual(plain);
    expect(validateRebateChoices({ payer: 'Energize\u202eDelaware' }, saved, known)).toEqual(plain);
    const letters = { ok: false, error: 'Type who pays you the rebates: a name with at least one letter or number.' };
    expect(validateRebateChoices({ payer: '\u200b' }, saved, known)).toEqual(plain);
    expect(validateRebateChoices({ payer: '---' }, saved, known)).toEqual(letters);
    expect(validateRebateChoices({ payer: '. .' }, saved, known)).toEqual(letters);
    // Plain names pass: an ampersand, an apostrophe, a web address, letters of any alphabet.
    for (const payer of ["Energize Delaware & Co.", "O'Brien's Program (DE)", 'www.example.org', 'Programme d\u2019énergie 2', '에너지 프로그램']) {
      expect(validateRebateChoices({ payer }, saved, known)).toMatchObject({ ok: true, value: { payer } });
    }
  });

  it('refuses the "filler" letters that draw nothing (Unicode counts them as letters), alone or inside a name: never a label like " pays"', () => {
    const saved = { payer: 'Energize Delaware', parts: {} };
    const plain = { ok: false, error: 'Use only letters, numbers, spaces and plain punctuation in the name of who pays the rebates (no < or >).' };
    for (const payer of ['\u3164', '\u115f\u115f\u115f', '\u1160', '\uffa0', 'Energize\u3164Delaware']) {
      expect(validateRebateChoices({ payer }, saved, known), JSON.stringify(payer)).toEqual(plain);
    }
    // Every letter or digit Unicode itself says is never drawn (whatever the list grows to) is refused.
    const drawsNothing: string[] = [];
    for (let c = 0; c <= 0x10ffff; c += 1) {
      if (c >= 0xd800 && c <= 0xdfff) continue;
      const ch = String.fromCodePoint(c);
      if (/[\p{L}\p{N}]/u.test(ch) && /\p{Default_Ignorable_Code_Point}/u.test(ch)) drawsNothing.push(ch);
    }
    expect(drawsNothing.length).toBeGreaterThanOrEqual(4);
    for (const payer of drawsNothing) expect(validateRebateChoices({ payer }, saved, known), `U+${payer.codePointAt(0)!.toString(16)}`).toEqual(plain);
    // A name saved some other way: the fillers are dropped, and a name with nothing left is the fallback.
    expect(parseRebateSettings({ payer: '\u3164' }).payer).toBe('the rebate program');
    expect(parseRebateSettings({ payer: '\u115f\u1160\uffa0' }).payer).toBe('the rebate program');
    expect(parseRebateSettings({ payer: 'Energize\u3164 Delaware' }).payer).toBe('Energize Delaware');
    // So the summary under the sold price always names who pays.
    const rows = revenueRows(jobMoney({ sold_total: 4510, program_rebates: 3500, sales_tax: 0, revenue: 8010 }, null), parseRebateSettings({ payer: '\u3164' }).payer);
    expect(rows?.map((r) => r.label)).toEqual(['Customer pays', 'The rebate program pays', 'Job revenue']);
  });

  it('takes a choice only for a part the page lists or one saved before: a made-up part is not saved', () => {
    const saved = { payer: 'Energize Delaware', parts: { 'old incentive': 'program' as const } };
    const form: Record<string, string> = { payer: 'Energize Delaware', 'part:sales': 'own', 'part:old incentive': 'own' };
    for (let i = 0; i < 2000; i += 1) form[`part:made up ${i}`] = 'program';
    expect(validateRebateChoices(form, saved, known)).toEqual({ ok: true, value: { payer: 'Energize Delaware', parts: { 'old incentive': 'own', sales: 'own' } } });
  });

  it('keeps no more saved choices than a franchise could have parts', () => {
    const many = Array.from({ length: MAX_CHOICES + 1 }, (_, i) => `rebate part ${i}`);
    const form = Object.fromEntries([['payer', 'Energize Delaware'], ...many.map((k) => [`part:${k}`, 'program'])]);
    expect(validateRebateChoices(form, { payer: 'Energize Delaware', parts: {} }, many)).toEqual({
      ok: false,
      error: `There are more than ${MAX_CHOICES} saved choices. Tell whoever set Koala up: this list should never be that long.`,
    });
  });

  it('a name the owner types is saved as typed, the generic "The rebate program" too: never "Saved" with the old name kept', () => {
    const saved = parseRebateSettings({ payer: 'Energize Delaware', parts: {} });
    // An owner whose rebates come from more than one program names none of them.
    expect(validateRebateChoices({ payer: 'The rebate program' }, saved, ['sales'])).toEqual({ ok: true, value: { payer: 'The rebate program', parts: {} } });
    expect(validateRebateChoices({ payer: 'THE REBATE PROGRAM', 'part:r-30 rebate': 'own' }, saved, known)).toEqual({
      ok: true,
      value: { payer: 'THE REBATE PROGRAM', parts: { 'r-30 rebate': 'own' } },
    });
    expect(validateRebateChoices({ payer: 'the rebate program' }, { payer: DEFAULT_PAYER, parts: {} }, known)).toMatchObject({ ok: true, value: { payer: 'the rebate program' } });
  });

  it('a form with no name field (the page could not read the saved name, so it shows none) is refused: nothing replaces the name the owner saved', () => {
    const saved = parseRebateSettings({ payer: 'Energize Delaware', parts: {} });
    expect(validateRebateChoices({ 'part:r-30 rebate': 'own' }, saved, known)).toEqual({ ok: false, error: 'Type who pays you the rebates: the name of the rebate program.' });
  });
});

describe('costsRevenue: the revenue the Costs card counts', () => {
  const money = (customerPays: number | null, programPays: number | null, salesTax: number | null, revenue: number | null, partOnly = false) => ({ customerPays, programPays, salesTax, revenue, partOnly });

  it('a price signed in Koala is the revenue, as before; nothing from the program', () => {
    expect(costsRevenue(5200, money(4510, 3500, 0, 8010))).toEqual({ revenue: 5200, programPays: 0, salesTax: 0, notKnown: false, unread: null });
  });

  it("a job sold in ServiceMinder: the customer's total plus what the program pays", () => {
    expect(costsRevenue(null, money(4510, 3500, 0, 8010))).toEqual({ revenue: 8010, programPays: 3500, salesTax: 0, notKnown: false, unread: null });
    expect(costsRevenue(null, money(-950, -900, 0, -1850))).toEqual({ revenue: -1850, programPays: -900, salesTax: 0, notKnown: false, unread: null });
    expect(costsRevenue(null, null)).toEqual({ revenue: null, programPays: 0, salesTax: 0, notKnown: false, unread: null });
  });

  it('sales tax in the price: the revenue leaves it out, and carries how much, so the card can say why the revenue is less (or, for tax given back, more) than the money on the page', () => {
    // 4,224.50 from the customer, 24.50 of it tax; 3,500 from the program: 7,700 of revenue.
    expect(costsRevenue(null, money(4224.5, 3500, 24.5, 7700))).toEqual({ revenue: 7700, programPays: 3500, salesTax: 24.5, notKnown: false, unread: null });
    // Tax and no rebate.
    expect(costsRevenue(null, money(1060, 0, 60, 1000))).toEqual({ revenue: 1000, programPays: 0, salesTax: 60, notKnown: false, unread: null });
    // The job of a change order that takes taxed work off: tax given back.
    expect(costsRevenue(null, money(-1060, 0, -60, -1000))).toEqual({ revenue: -1000, programPays: 0, salesTax: -60, notKnown: false, unread: null });
    // No tax is said of a revenue the card does not show, nor of a price signed in Koala.
    expect(costsRevenue(null, money(1060, 300, 60, null, true)).salesTax).toBe(0);
    expect(costsRevenue(null, { ...moneyUnread(1060), salesTax: 60 }, 'timeout').salesTax).toBe(0);
    expect(costsRevenue(5200, money(1060, 0, 60, 1000)).salesTax).toBe(0);
  });

  it('part only: no revenue, said as not known yet', () => {
    expect(costsRevenue(null, money(1200, 300, 0, null, true))).toEqual({ revenue: null, programPays: 0, salesTax: 0, notKnown: true, unread: null });
  });

  it("what the program pays could not be read: no revenue and the reason, never the customer's total alone", () => {
    expect(costsRevenue(null, moneyUnread(4510), 'relation does not exist')).toEqual({ revenue: null, programPays: 0, salesTax: 0, notKnown: false, unread: 'relation does not exist' });
    // A price signed in Koala does not depend on that read.
    expect(costsRevenue(5200, moneyUnread(4510), 'relation does not exist')).toEqual({ revenue: 5200, programPays: 0, salesTax: 0, notKnown: false, unread: null });
  });
});
