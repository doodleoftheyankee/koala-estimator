// The sold scope as a crew reads it: how much from the line's words ("1050SQFT" is 1,050 sq ft)
// or its quantity, and words with no price: no $ amount, no amount with cents; R-values, inches and
// dates kept. The wire format leaves out a line that does not read, never the whole job.
import { describe, expect, it } from 'vitest';
import { crewJobSchema } from '@/lib/jobs/crew';
import { quantityInWords, scopeQuantity, scopeSummary, scopeWords } from './scope';

describe('quantityInWords and scopeQuantity', () => {
  it('reads the quantity the description gives', () => {
    expect(quantityInWords('Install fiberglass blown-in to R-49 1050SQFT')).toEqual({ value: 1050, unit: 'sq ft' });
    expect(quantityInWords('Closed cell foam on the basement rim joists 130LNFT')).toEqual({ value: 130, unit: 'linear ft' });
    expect(quantityInWords('crawl space walls 210 SQ FT')).toEqual({ value: 210, unit: 'sq ft' });
    expect(quantityInWords('1,200 sq. ft of attic')).toEqual({ value: 1200, unit: 'sq ft' });
    expect(quantityInWords('12 bags of cellulose')).toEqual({ value: 12, unit: 'bags' });
    expect(quantityInWords('400 board feet')).toEqual({ value: 400, unit: 'board ft' });
    expect(quantityInWords('R-49 to 16 inches')).toBeNull();
    expect(quantityInWords(null)).toBeNull();
  });

  it('says how much: the words first, else a quantity above one, else nothing', () => {
    expect(scopeQuantity({ quantity: 1, description: 'Remove the old attic insulation 1050SQFT' })).toBe('1,050 sq ft');
    expect(scopeQuantity({ quantity: 3, description: 'Baffles at the eaves' })).toBe('3');
    expect(scopeQuantity({ quantity: 2.5, description: null })).toBe('2.5');
    expect(scopeQuantity({ quantity: 1, description: 'Seal the attic bypasses' })).toBeNull();
    expect(scopeQuantity({ quantity: null, description: null })).toBeNull();
  });
});

describe('scopeWords', () => {
  it('takes out every price: $ amounts, bracketed prices and amounts with cents', () => {
    expect(scopeWords('Fiberglass 2700.00 over 1050SQFT ($2,700), -1,100.00 off')).toBe('Fiberglass over 1050SQFT, off');
    expect(scopeWords('Was $1,850 now included')).toBe('Was now included');
    expect(scopeWords('R-49 at 5.5 in, until 12/31')).toBe('R-49 at 5.5 in, until 12/31');
    expect(scopeWords(null)).toBe('');
  });
});

describe('the crew wire format', () => {
  const job = {
    jobId: '00000000-0000-4000-8000-000000000001',
    status: 'scheduled',
    scheduledStart: '2026-12-10',
    scheduledDays: 1,
    startedAt: null,
    completedAt: null,
    address: { street: '11 Madeup Blvd', city: 'Testville', zip: '19003', lat: null, lng: null },
    customer: { name: 'Drew Sample', phone: null },
    signedTier: null,
    areas: [],
    actuals: [],
    verified: false,
  };

  it('carries the sold scope with no price, and leaves out a line that does not read', () => {
    const parsed = crewJobSchema.parse({
      ...job,
      soldScope: [
        { part: 'Fiberglass', quantity: 1, description: 'Install fiberglass 1050SQFT for 2700.00 ($2,700)' },
        { part: 42, quantity: 'lots', description: null },
        { part: '', quantity: null, description: null },
        { part: 'Home Air Sealing', quantity: 1, description: null },
      ],
    });
    expect(parsed.soldScope).toEqual([
      { part: 'Fiberglass', quantity: 1, description: 'Install fiberglass 1050SQFT for' },
      { part: 'Home Air Sealing', quantity: 1, description: null },
    ]);
  });

  it('keeps the job when the scope does not read at all, and a job cached before it existed', () => {
    expect(crewJobSchema.parse({ ...job, soldScope: 'garbled' }).soldScope).toBeUndefined();
    expect(crewJobSchema.parse(job).soldScope).toBeUndefined();
  });

  it('says the scope in words for a phone on an app that does not show it', () => {
    expect(
      scopeSummary([
        { part: 'Fiberglass', quantity: 1, description: 'Install fiberglass blown-in to R-49 1050SQFT' },
        { part: 'Home Air Sealing', quantity: 1, description: null },
      ]),
    ).toBe('Scope sold in ServiceMinder:\n- Fiberglass: 1,050 sq ft. Install fiberglass blown-in to R-49 1050SQFT\n- Home Air Sealing');
    expect(scopeSummary([])).toBeNull();
  });
});
