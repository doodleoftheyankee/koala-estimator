// The Schedule's Link estimate: which estimates a visit offers, in what order and words, and the
// form's checks. Made-up customers, 555 phones and example.com only.
import { describe, expect, it } from 'vitest';
import { estimateChoiceLabel, estimateChoices, LINK_CHOICES_MAX, linkVisitForm, preselectedEstimate, type LinkableEstimate } from './visitLinks';

const TODAY = '2026-12-03';

const est = (n: number, over: Partial<LinkableEstimate> = {}): LinkableEstimate => ({
  id: `e7000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  createdAt: `2026-11-${String(10 + (n % 19)).padStart(2, '0')}T15:00:00.000Z`,
  customerName: `Sam Other${n}`,
  phone: `(555) 010-02${String(n % 100).padStart(2, '0')}`,
  email: `other${n}@example.com`,
  street: `${n} Elsewhere Ave`,
  city: 'Testville',
  zip: '19001',
  ...over,
});

const visit = { phone: '555.010.0123', email: 'Alex.Sample@Example.com', street: '12 Example Road', zip: '19001-1234' };

describe('estimateChoices', () => {
  it('puts the estimates for the visit\'s customer first, saying what matched, then the rest newest first', () => {
    const older = est(1, { createdAt: '2026-11-20T15:00:00.000Z' });
    const newer = est(2, { createdAt: '2026-12-02T15:00:00.000Z' });
    const samePhone = est(3, { customerName: 'Alex Sample', phone: '(555) 010-0123', createdAt: '2026-11-15T15:00:00.000Z' });
    const phoneAndAddress = est(4, { customerName: 'Alex Sample', phone: '+1 555 010 0123', street: '12 Example Rd.', zip: '19001', createdAt: '2026-11-12T15:00:00.000Z' });
    const choices = estimateChoices(visit, [older, newer, samePhone, phoneAndAddress], TODAY);
    expect(choices.map((c) => c.id)).toEqual([phoneAndAddress.id, samePhone.id, newer.id, older.id]);
    expect(choices.map((c) => c.matches)).toEqual([['phone', 'address'], ['phone'], [], []]);
    expect(choices[0]!.label).toBe('Alex Sample · 12 Example Rd. · started Thu, Nov 12 · same phone and address');
    expect(choices[2]!.label).toBe('Sam Other2 · 2 Elsewhere Ave · started Wed, Dec 2');
  });

  it('an email alone matches, in any case', () => {
    const e = est(5, { email: 'alex.sample@example.com' });
    expect(estimateChoices(visit, [e], TODAY)[0]!.matches).toEqual(['email']);
  });

  it(`lists at most ${LINK_CHOICES_MAX}`, () => {
    const many = Array.from({ length: LINK_CHOICES_MAX + 5 }, (_, i) => est(i + 10));
    expect(estimateChoices(visit, many, TODAY)).toHaveLength(LINK_CHOICES_MAX);
  });

  it('none: none', () => {
    expect(estimateChoices(visit, [], TODAY)).toEqual([]);
  });
});

describe('preselectedEstimate (a landlord: one phone, two houses)', () => {
  // Quinn owns 40 and 42 Example Rd, one phone. The visit is at 42; an estimate was written at 40.
  const at42 = { phone: '(555) 010-0191', email: null, street: '42 Example Rd', zip: '19001' };
  const for40 = est(40, { customerName: 'Quinn Sample', phone: '(555) 010-0191', street: '40 Example Rd', zip: '19001' });
  const other = est(41);

  it('picks nothing on a phone or an email alone: the office checks the house first', () => {
    const choices = estimateChoices(at42, [for40, other], TODAY);
    expect(choices[0]!.id).toBe(for40.id);
    expect(choices[0]!.matches).toEqual(['phone']);
    expect(preselectedEstimate(choices)).toBe('');
  });

  it('picks the estimate for the same house', () => {
    const for42 = est(42, { customerName: 'Quinn Sample', phone: null, email: null, street: '42 Example Road', zip: '19001', createdAt: '2026-11-01T15:00:00.000Z' });
    const choices = estimateChoices(at42, [for40, other, for42], TODAY);
    expect(choices.map((c) => c.id).slice(0, 2)).toEqual([for42.id, for40.id]);
    expect(preselectedEstimate(choices)).toBe(for42.id);
  });

  it('none: nothing picked', () => {
    expect(preselectedEstimate([])).toBe('');
  });
});

describe('estimateChoiceLabel', () => {
  it('an estimate with no name or street yet says so plainly', () => {
    expect(estimateChoiceLabel(est(6, { customerName: '  ', street: null }), [], TODAY)).toBe('No name yet · started Mon, Nov 16');
    expect(estimateChoiceLabel(est(7), ['email', 'phone', 'address'], TODAY)).toBe('Sam Other7 · 7 Elsewhere Ave · started Tue, Nov 17 · same email, phone and address');
  });
});

describe('linkVisitForm', () => {
  const VISIT = 'b7000000-0000-4000-8000-000000000023';
  const EST = 'e7000000-0000-4000-8000-000000000023';
  it('takes a visit and an estimate', () => {
    expect(linkVisitForm.parse({ appointment_id: VISIT, estimate_id: ` ${EST} ` })).toEqual({ appointment_id: VISIT, estimate_id: EST });
  });
  it('no estimate picked: says to pick one', () => {
    const r = linkVisitForm.safeParse({ appointment_id: VISIT, estimate_id: '' });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.message)).toContain('Pick an estimate to link');
  });
  it('a bad visit id: refused', () => {
    expect(linkVisitForm.safeParse({ appointment_id: 'nope', estimate_id: EST }).success).toBe(false);
  });
});
