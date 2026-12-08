// The office's "Possible match" between a signed quote waiting for its booking and the booked jobs
// with no quote. Made-up people, 555 numbers and example streets only.
import { describe, expect, it } from 'vitest';
import { contactKey, matchReasons, matchText, possibleJobs, possibleQuotes, type OpenBookedJob, type WaitingQuote } from './waiting';

const quote = (over: Partial<WaitingQuote> = {}): WaitingQuote => ({
  quoteId: '11111111-1111-4111-8111-1111111111a1',
  estimateId: '22222222-2222-4222-8222-2222222222a1',
  version: 1,
  customer: 'Quinn Sample',
  address: '40 Example Rd, Newark 19711',
  signedAt: '2027-01-06T15:00:00Z',
  signedPrice: 5000,
  signedTier: 'better',
  match: { phone: '(555) 010-0141', email: 'quinn@example.com', street: '40 Example Rd', zip: '19711' },
  visitContacts: [],
  cancelledJobId: null,
  signedJobId: null,
  ...over,
});

const job = (id: string, over: Partial<OpenBookedJob> = {}): OpenBookedJob => ({
  jobId: id,
  status: 'scheduled',
  scheduledStart: '2027-01-20',
  customer: 'Someone Sample',
  address: '9 Other Rd, Newark 19711',
  crew: 'Crew A',
  service: 'Attic Insulation',
  match: { phone: '(555) 010-0199', email: null, street: '9 Other Rd', zip: '19711' },
  contacts: [],
  hasQuote: false,
  ...over,
});

describe('a ServiceMinder customer', () => {
  it('is its source family and contact id; none without an id', () => {
    expect(contactKey('serviceminder', ' 80000001 ')).toBe('serviceminder:80000001');
    expect(contactKey('serviceminder.email', '80000001')).toBe('serviceminder:80000001');
    expect(contactKey('serviceminder', '  ')).toBeNull();
    expect(contactKey('serviceminder', null)).toBeNull();
  });
});

describe('possible matches', () => {
  it('lists the job of the visit’s ServiceMinder customer first, then the same phone, email or house, never a job sharing nothing', () => {
    const q = quote({ visitContacts: ['serviceminder:K-1'] });
    const ranked = possibleJobs(q, [
      job('a', { match: { phone: '(555) 010-0141', street: '42 Example Rd', zip: '19711' }, scheduledStart: '2027-01-10' }),
      job('b', { contacts: ['serviceminder:K-1'], match: { phone: '(555) 010-0141', street: '40 Example Rd', zip: '19711' }, scheduledStart: '2027-01-30' }),
      job('c'),
      job('d', { match: { phone: null, street: '40 Example Road', zip: '19711-0001' } }),
    ]);
    expect(ranked.map((m) => [m.item.jobId, m.reasons])).toEqual([
      ['b', ['serviceminder', 'phone', 'address']],
      ['d', ['address']],
      ['a', ['phone']],
    ]);
    expect(matchText(ranked[0]!.reasons)).toBe('the same ServiceMinder customer as the estimate visit, and same phone and address');
    expect(matchText(['phone'])).toBe('same phone');
    expect(matchText(['phone', 'email', 'address'])).toBe('same phone, email and address');
  });

  it('a landlord’s other house shares only the phone: suggested, never more', () => {
    // Quinn's quote is for 40 Example Rd; 42 Example Rd is booked under the same phone.
    const reasons = matchReasons(quote(), job('x', { match: { phone: '555.010.0141', street: '42 Example Rd', zip: '19711' } }));
    expect(reasons).toEqual(['phone']);
  });

  it('suggests a completed job with no quote (the install done before the visit was linked), never a cancelled one', () => {
    const same = { match: { phone: '(555) 010-0141' } };
    expect(
      possibleJobs(quote(), [
        job('done', { ...same, status: 'completed', scheduledStart: '2027-01-02' }),
        job('off', { ...same, status: 'cancelled' }),
        job('on', { ...same, status: 'in_progress' }),
      ]).map((m) => m.item.jobId),
    ).toEqual(['done', 'on']);
  });

  it('offers a job that already has a quote, of more than one booking (a second quote’s booking can be made a job of its own), never to Link as it is', () => {
    const same = { match: { phone: '(555) 010-0141', street: '40 Example Rd', zip: '19711' } };
    const ranked = possibleJobs(quote(), [job('taken', { ...same, hasQuote: true }), job('open', { ...same, scheduledStart: '2027-01-30' })]);
    expect(ranked.map((m) => [m.item.jobId, m.item.hasQuote])).toEqual([
      ['open', false],
      ['taken', true],
    ]);
  });

  it('a booked job lists the quotes it may be for, the latest signed first among equals', () => {
    const j = job('j', { match: { phone: '(555) 010-0141', street: '40 Example Rd', zip: '19711' } });
    const ranked = possibleQuotes(j, [
      quote({ quoteId: 'q-old', signedAt: '2027-01-02T10:00:00Z' }),
      quote({ quoteId: 'q-new', signedAt: '2027-01-05T10:00:00Z' }),
      quote({ quoteId: 'q-none', match: { phone: '(555) 010-0177', street: '1 Far Rd', zip: '19711' } }),
    ]);
    expect(ranked.map((m) => m.item.quoteId)).toEqual(['q-new', 'q-old']);
  });
});
