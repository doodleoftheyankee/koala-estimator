import { describe, expect, it } from 'vitest';
import { rankLinkCandidates } from './booked';

const cand = (id: string, match: { phone?: string | null; email?: string | null; street?: string | null; zip?: string | null }) => ({ id, match });

describe('rankLinkCandidates: the bookings the office may link to a job', () => {
  // Quinn's quote is for 40 Example Rd; Quinn also rents out 42 Example Rd under the same phone.
  const quinn = { phone: '(555) 010-0141', email: null, street: '40 Example Rd', zip: '19711' };

  it('lists the bookings for this customer first, saying what matches, the others after in their order', () => {
    const ranked = rankLinkCandidates(
      [
        cand('a', { phone: '(555) 010-0199', street: '9 Other Rd', zip: '19711' }),
        cand('b', { phone: '555.010.0141', street: '42 Example Rd', zip: '19711' }),
        cand('c', { phone: '(555) 010-0198', email: 'x@example.com', street: '7 Other Rd', zip: '19711' }),
        cand('d', { phone: null, street: '40 Example Road', zip: '19711-0001' }),
      ],
      quinn,
    );
    expect(ranked.map((c) => [c.id, c.matches])).toEqual([
      ['b', ['phone']],
      ['d', ['address']],
      ['a', []],
      ['c', []],
    ]);
  });

  it('suggests a booking that shares only an email, without matching anything else', () => {
    const ranked = rankLinkCandidates([cand('a', { phone: '(555) 010-0144', email: 'Family@Example.com', street: '62 Example Rd', zip: '19711' })], {
      phone: '(555) 010-0143',
      email: 'family@example.com',
      street: '60 Example Rd',
      zip: '19711',
    });
    expect(ranked[0]?.matches).toEqual(['email']);
  });

  it('keeps the order as it is when the job has nothing to match on', () => {
    const ranked = rankLinkCandidates([cand('a', { phone: '(555) 010-0141' }), cand('b', { phone: '(555) 010-0142' })], {});
    expect(ranked.map((c) => [c.id, c.matches])).toEqual([
      ['a', []],
      ['b', []],
    ]);
  });
});
