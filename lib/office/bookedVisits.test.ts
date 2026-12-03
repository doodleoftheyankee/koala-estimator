// The office Estimates page's "Booked visits" strip: its words. Made-up customers only.
import { describe, expect, it } from 'vitest';
import { bookedVisitDetail, bookedVisitsMore, bookedVisitsTitle, bookedVisitWhen } from './bookedVisits';

describe('booked visits strip', () => {
  it('says when, by day word, with the arrival window', () => {
    expect(bookedVisitWhen({ startsAt: '2026-12-03T14:00:00.000Z', day: '2026-12-03', timeframe: null }, '2026-12-03')).toBe('Today · 9:00 AM');
    expect(bookedVisitWhen({ startsAt: '2026-12-23T15:00:00.000Z', day: '2026-12-23', timeframe: '10-12' }, '2026-12-03')).toBe('Wed, Dec 23 · 10:00 AM · Arrival 10-12');
  });

  it('says where, what and who goes, and a visit with no one in Koala', () => {
    expect(bookedVisitDetail({ street: '12 Example Rd', city: 'Testville', service: 'Evaluation', assignedName: 'Jo Estimator' })).toBe(
      '12 Example Rd, Testville · Evaluation · with Jo Estimator',
    );
    expect(bookedVisitDetail({ street: null, city: null, service: 'Evaluation', assignedName: null })).toBe('Evaluation · Not assigned in Koala');
  });

  it('counts them, and the ones left for the Schedule', () => {
    expect(bookedVisitsTitle(1)).toBe('1 booked visit with no estimate yet');
    expect(bookedVisitsTitle(9)).toBe('9 booked visits with no estimate yet');
    expect(bookedVisitsMore(6, 6)).toBeNull();
    expect(bookedVisitsMore(7, 6)).toBe('1 more on the Schedule.');
    expect(bookedVisitsMore(9, 6)).toBe('3 more on the Schedule.');
  });
});
