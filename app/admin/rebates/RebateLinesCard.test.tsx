// Admin > Rebate programs, "Rebate lines from ServiceMinder" (the owner's decision, 2026-12-23): each
// rebate or discount part Koala has seen on a ServiceMinder line that takes money off, with one clear
// choice (The program pays us this / Our own discount) and the name of who pays the rebates. The
// owner changes it; the office reads it. Made-up data only.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { RebatePart } from '@/lib/proposals/data';

vi.mock('server-only', () => ({}));
vi.mock('./actions', () => ({ saveRebateLines: async () => null, saveRebatePrograms: async () => null }));
const { RebateLinesCard } = await import('./RebateLinesCard');

const part = (key: string, name: string, proposals: number, defaultPaidBy: 'program' | 'own', choice: 'program' | 'own' | null = null, addsOnly = false): RebatePart => ({
  key,
  name,
  proposals,
  addsOnly,
  defaultPaidBy,
  choice,
  paidBy: choice ?? defaultPaidBy,
});
const PARTS = [
  part('air seal rebate', 'Air Seal Rebate', 3, 'program'),
  part('r-30 rebate', 'R-30 Rebate', 6, 'program', 'own'),
  part('veteran discount', 'Veteran Discount', 1, 'own'),
  part('sales: rebate', 'Sales', 9, 'program'),
  part('sales', 'Sales', 4, 'own'),
];
const render = (over: { parts?: RebatePart[]; payer?: string; payerError?: string | null; readOnly?: boolean; error?: string | null } = {}) =>
  renderToStaticMarkup(
    <RebateLinesCard parts={over.parts ?? PARTS} payer={over.payer ?? 'Energize Delaware'} payerError={over.payerError ?? null} readOnly={over.readOnly ?? false} error={over.error ?? null} />,
  );
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');
/** One part's block (its fieldset). */
const rowOf = (html: string, key: string) => new RegExp(`<fieldset[^>]*data-rebate-part="${key}"[\\s\\S]*?</fieldset>`).exec(html)?.[0] ?? '';
const checked = (row: string, value: string) => new RegExp(`<input[^>]*type="radio"[^>]*value="${value}"[^>]*checked=""|<input[^>]*checked=""[^>]*value="${value}"`).test(row);

describe('RebateLinesCard', () => {
  it('lists each part with how many proposals it is on and one clear choice, the rule\'s answer chosen until the owner says otherwise', () => {
    const html = render();
    expect(text(html)).toContain('Rebate lines from ServiceMinder');
    const air = rowOf(html, 'air seal rebate');
    expect(text(air)).toContain('Air Seal Rebate');
    expect(text(air)).toContain('Takes money off on 3 proposals');
    expect(text(air)).toContain('The program pays us this');
    expect(text(air)).toContain('Our own discount');
    expect(air).toContain('name="part:air seal rebate"');
    expect(checked(air, 'program')).toBe(true);
    expect(checked(air, 'own')).toBe(false);
    // A discount part: our own discount by the rule.
    expect(checked(rowOf(html, 'veteran discount'), 'own')).toBe(true);
    expect(text(rowOf(html, 'veteran discount'))).toContain('Takes money off on 1 proposal');
  });

  it('a part of work that once carried a discount: the row says it is about the lines that take money off, and so does the card', () => {
    // "Fiberglass" is on most proposals as work; on one, a promotion was written under it.
    const html = render({ parts: [...PARTS, part('fiberglass', 'Fiberglass', 1, 'own')] });
    const row = text(rowOf(html, 'fiberglass'));
    expect(row).toContain('Fiberglass');
    expect(row).toContain('Takes money off on 1 proposal');
    expect(row).not.toMatch(/(^| )On 1 proposal/);
    expect(text(html)).toContain('Each row below is a part with lines that take money off. The choice is for those lines only, never for the work written under the same part.');
  });

  it('a part a change order adds money under, with no line that takes money off: the row asks whether it takes a rebate back or is a fee', () => {
    // The fourth review: a rebate taken back under "Rebate Reversal" was not counted, and the owner had no row to say so.
    const html = render({ parts: [...PARTS, part('rebate reversal', 'Rebate Reversal', 2, 'program', null, true), part('rebate paperwork fee', 'Rebate Paperwork Fee', 1, 'own', null, true)] });
    const reversal = rowOf(html, 'rebate reversal');
    expect(text(reversal)).toContain('Rebate Reversal');
    expect(text(reversal)).toContain('Adds money on 2 change orders');
    expect(text(reversal)).not.toContain('Takes money off');
    expect(text(reversal)).toContain('This takes a rebate back');
    expect(text(reversal)).toContain('This is a fee we charge');
    expect(text(reversal)).not.toContain('The program pays us this');
    expect(text(reversal)).not.toContain('Our own discount');
    // The same field and values as every row: "program" takes the rebate back, "own" is the business's own charge.
    expect(reversal).toContain('name="part:rebate reversal"');
    expect(checked(reversal, 'program')).toBe(true);
    expect(checked(reversal, 'own')).toBe(false);
    expect(text(reversal)).toContain('A change order adds money under this part. A rebate taken back comes off what the program pays you; a fee you charge does not.');
    // A part whose name says it is a fee starts as a fee.
    const fee = rowOf(html, 'rebate paperwork fee');
    expect(text(fee)).toContain('Adds money on 1 change order');
    expect(checked(fee, 'own')).toBe(true);
    expect(checked(fee, 'program')).toBe(false);
    // A row that takes money off reads as before.
    expect(text(rowOf(html, 'air seal rebate'))).toContain('The program pays us this');
    expect(text(rowOf(html, 'air seal rebate'))).not.toContain('This takes a rebate back');
    expect(text(rowOf(html, 'air seal rebate'))).not.toContain('A change order adds money under this part');
    // The card says rows of both kinds are below, and what each choice is for.
    expect(text(html)).toContain(
      'Each row below that says “Takes money off” is a part with lines that take money off. The choice is for those lines only, never for the work written under the same part. ' +
        'A row that says “Adds money” is a part a change order adds money under: its choice says whether that line takes a rebate back or is a fee you charge.',
    );
    // And the rule it starts from.
    expect(text(html)).toContain('A line with “rebate” in its part’s name starts as paid by the program, and so does a Sales line that says “rebate”, unless the name or the words say it is a fee. Any other Sales line and any other discount start as your own.');
  });

  it("the owner's choice on such a row is marked as theirs", () => {
    const html = render({ parts: [part('rebate reversal', 'Rebate Reversal', 2, 'program', 'own', true)] });
    const row = rowOf(html, 'rebate reversal');
    expect(checked(row, 'own')).toBe(true);
    expect(text(row)).toContain('Your choice');
    // With only such rows, the card says nothing of lines that take money off.
    expect(text(html)).toContain('Each row below is a part a change order adds money under: its choice says whether that line takes a rebate back or is a fee you charge.');
    expect(text(html)).not.toContain('is a part with lines that take money off');
    // The office reads the same row, with the choice marked as the owner's.
    expect(text(rowOf(render({ parts: [part('rebate reversal', 'Rebate Reversal', 2, 'program', 'own', true)], readOnly: true }), 'rebate reversal'))).toContain('The owner’s choice');
  });

  it("shows the owner's own choice, and says it is theirs", () => {
    const r30 = rowOf(render(), 'r-30 rebate');
    expect(checked(r30, 'own')).toBe(true);
    expect(checked(r30, 'program')).toBe(false);
    expect(text(r30)).toContain('Your choice');
    expect(text(rowOf(render(), 'air seal rebate'))).not.toContain('Your choice');
  });

  it('a bonus rebate under Sales is a row of its own, paid by the program; the other Sales lines are "Other Sales lines (your own discounts)"', () => {
    const html = render();
    const bonus = rowOf(html, 'sales: rebate');
    expect(text(bonus)).toContain('Sales lines that say “rebate”');
    expect(text(bonus)).toContain('Takes money off on 9 proposals');
    expect(text(bonus)).toContain('Lines written under the part named Sales that take money off and say “rebate”, such as “Bonus Rebate (Valid until 12/31)”.');
    expect(bonus).toContain('name="part:sales: rebate"');
    expect(checked(bonus, 'program')).toBe(true);
    expect(text(bonus)).not.toContain('Your choice');
    const sales = rowOf(html, 'sales');
    expect(text(sales)).toContain('Other Sales lines (your own discounts)');
    expect(text(sales)).toContain('Lines written under the part named Sales that take money off and do not say “rebate”, such as a coupon or a price cut. A rebate fee you waive is here too.');
    expect(checked(sales, 'own')).toBe(true);
    // With no bonus rebate seen, there is nothing for the other lines to be "other" than.
    const alone = text(rowOf(render({ parts: PARTS.filter((p) => p.key !== 'sales: rebate') }), 'sales'));
    expect(alone).toContain('Sales lines (your own discounts)');
    expect(alone).not.toContain('Other Sales lines');
  });

  it('the owner switches the bonus rebates apart from the other Sales lines', () => {
    const html = render({ parts: PARTS.map((p) => (p.key === 'sales: rebate' ? part('sales: rebate', 'Sales', 9, 'program', 'own') : p)) });
    expect(checked(rowOf(html, 'sales: rebate'), 'own')).toBe(true);
    expect(text(rowOf(html, 'sales: rebate'))).toContain('Your choice');
    expect(text(rowOf(html, 'sales'))).not.toContain('Your choice');
  });

  it("the office reads the owner's choice as the owner's, never as its own", () => {
    const r30 = text(rowOf(render({ readOnly: true }), 'r-30 rebate'));
    expect(r30).toContain('The owner’s choice');
    expect(r30).not.toContain('Your choice');
    expect(text(rowOf(render({ readOnly: true }), 'air seal rebate'))).not.toContain('choice');
  });

  it('once the owner says the program pays the Sales lines, the row no longer calls them "your own discounts", and says what that counts', () => {
    const flipped = PARTS.map((p) => (p.key === 'sales' ? part('sales', 'Sales', 4, 'own', 'program') : p));
    const sales = text(rowOf(render({ parts: flipped }), 'sales'));
    expect(sales).toContain('Sales lines');
    expect(sales).not.toContain('your own discounts');
    expect(sales).toContain('Your choice');
    expect(sales).toContain(
      'They are set as paid by the program, so every coupon and price cut under Sales is counted as a rebate it pays you. On a change order, one of these lines is counted only when the proposal has no Sales work it could be taking off.',
    );
    expect(checked(rowOf(render({ parts: flipped }), 'sales'), 'program')).toBe(true);
    // Left as the business's own: the row says so, and no more.
    expect(text(rowOf(render(), 'sales'))).not.toContain('They are set as paid by the program');
  });

  it("when only the name of who pays could not be read: said as that, never as the lines not loading; no name field holding a stand-in name, and no Save (a save would replace the owner's name)", () => {
    const html = render({ payer: 'the rebate program', payerError: 'timeout' });
    const t = text(html);
    expect(t).toContain('The name of who pays you the rebates could not be read, so nothing can be saved here yet: timeout. Reload the page to try again. The lines below are as saved.');
    // The lines did load and are shown: the card never says they did not.
    expect(t).not.toContain('The rebate lines did not load');
    expect(t).not.toContain('Nothing can be saved here until it loads');
    expect(html).not.toContain('name="payer"');
    expect(html).not.toContain('the rebate program"');
    expect(html).not.toContain('Save rebate lines');
    expect(html).toMatch(/<fieldset[^>]*disabled=""/);
    expect(text(rowOf(html, 'air seal rebate'))).toContain('Takes money off on 3 proposals');
  });

  it('when the name and the list both could not be read: each said in its own sentence', () => {
    const t = text(render({ payer: 'the rebate program', parts: [], payerError: 'timeout.', error: 'permission denied' }));
    expect(t).toContain('The rebate lines did not load: permission denied');
    expect(t).toContain('The name of who pays you the rebates could not be read, so nothing can be saved here yet: timeout. Reload the page to try again.');
    expect(t).not.toContain('The lines below are as saved');
  });

  it('has a short field for who pays the rebates, holding the name saved (this franchise\'s is seeded by the migration)', () => {
    const html = render();
    expect(html).toMatch(/<input[^>]*name="payer"[^>]*value="Energize Delaware"|<input[^>]*value="Energize Delaware"[^>]*name="payer"/);
    expect(html).toContain('maxLength="60"');
    expect(text(html)).toContain('Who pays you the rebates');
    expect(render({ payer: 'The utility program' })).toContain('value="The utility program"');
  });

  it('says in plain words what the choice does, and what Koala does not do', () => {
    const t = text(render());
    expect(t).toContain('The customer pays the proposal’s total after rebates. When the rebate program pays you the rebate later, that money is part of what you earn on the job.');
    expect(t).toContain('Koala does not track whether the program has paid you yet.');
    expect(t).not.toMatch(/program-paid/i);
  });

  it('the owner gets Save; the office reads the same list with nothing to change', () => {
    expect(render()).toContain('Save rebate lines');
    const office = render({ readOnly: true });
    expect(office).not.toContain('Save rebate lines');
    expect(office).toMatch(/<fieldset[^>]*disabled=""/);
    expect(text(rowOf(office, 'air seal rebate'))).toContain('The program pays us this');
  });

  it('before any proposal with a rebate or a discount is read: says so, and still takes the name', () => {
    const html = render({ parts: [] });
    expect(text(html)).toContain('Koala has not read a ServiceMinder proposal with a rebate or a discount line yet. They show here after ServiceMinder’s proposals are read.');
    expect(html).toContain('name="payer"');
  });

  it('with no line to choose for, the card never points at rows that are not there, nor asks for a choice there is none to make', () => {
    for (const readOnly of [false, true]) {
      const t = text(render({ parts: [], readOnly }));
      expect(t).not.toContain('Each row below');
      expect(t).not.toContain('which lines are which');
      expect(t).not.toContain('The choice is for those lines only');
      // What the card is for is still said, and so is what Koala does not do.
      expect(t).toContain('Koala adds the rebates the program pays you to each job’s revenue on Jobs and on the job’s page.');
      expect(t).toContain('Koala has not read a ServiceMinder proposal with a rebate or a discount line yet.');
      expect(t).toContain('Koala does not track whether the program has paid you yet.');
    }
    // Nor above "The rebate lines did not load": there is no row below that either.
    const failed = text(render({ parts: [], error: 'permission denied' }));
    expect(failed).not.toContain('Each row below');
    expect(failed).not.toContain('which lines are which');
  });

  it('with lines to choose for: the owner is asked to say which are which; the office, who saves nothing here, is told the owner does', () => {
    const owner = text(render());
    expect(owner).toContain('Tell it here which lines are which.');
    expect(owner).toContain('Each row below is a part with lines that take money off. The choice is for those lines only, never for the work written under the same part.');
    const office = text(render({ readOnly: true }));
    expect(office).toContain('The owner says here which lines are which.');
    expect(office).not.toContain('Tell it here');
    expect(office).toContain('Each row below is a part with lines that take money off. The choice is for those lines only, never for the work written under the same part.');
    // The owner, while the saved name could not be read (nothing can be saved yet): not asked to do what the card will not take.
    const unread = text(render({ payer: 'the rebate program', payerError: 'timeout' }));
    expect(unread).not.toContain('Tell it here');
    expect(unread).toContain('This card is where you say which lines are which.');
  });

  it('says what a change order does, and what to do about a Sales line that says "rebate": never a promise that work is "never" read as one', () => {
    const t = text(render());
    expect(t).toContain('On a change order, work added or taken off is not counted as a rebate, and a rebate taken back comes off what the program pays. A Sales line that says “rebate” can be read as a rebate even when it is work, so leave that word out of a line that is work.');
    expect(t).not.toContain('is never counted as a rebate');
  });

  it("says a changed choice changes past and finished jobs' revenue too", () => {
    expect(text(render())).toContain('A choice you change here changes every job’s revenue, past and finished jobs too.');
  });

  it('a list that could not be read is said, never shown as empty', () => {
    const html = render({ parts: [], error: 'permission denied' });
    expect(text(html)).toContain('The rebate lines did not load: permission denied');
    expect(text(html)).not.toContain('has not read a ServiceMinder proposal');
  });
});
