// The tech sheet with the Roof card on it, and as an estimator sees it (look only: no box to tick).
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CrewJob } from '@/lib/jobs/crew';
import { TechSheetView } from './TechSheet';

const JOB: CrewJob = {
  jobId: '0a000000-0000-4000-8000-000000000001',
  status: 'scheduled',
  scheduledStart: '2026-12-23',
  scheduledDays: 1,
  startedAt: null,
  completedAt: null,
  address: { street: '4 Gable Test Ln', city: 'Newark', zip: '19711', lat: null, lng: null },
  customer: { name: 'Robin Rooftest', phone: null },
  signedTier: 'better',
  areas: [
    {
      areaId: '0a000000-0000-4000-8000-0000000000a1',
      name: 'Attic',
      jobType: 'attic',
      sqft: 1000,
      accessLevel: 'easy',
      removalNeeded: false,
      prepNotes: null,
      hazards: [],
      hazardDisposition: null,
      scope: [{ product: 'cellulose', kind: 'material', description: 'Cellulose', qty: 40, unit: 'bag', hours: null }],
    },
  ],
  actuals: [],
  verified: false,
};
const render = (extra: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(TechSheetView, {
      job: JOB,
      jobs: [JOB],
      today: '2026-12-23',
      ticks: {},
      dayTicks: {},
      equipment: [],
      blowerDoorTest: false,
      onToggleWork: () => undefined,
      onToggleLoad: () => undefined,
      roof: createElement('section', { 'data-testid': 'sheet-roof' }, 'Roof'),
      ...extra,
    }),
  );

describe('the tech sheet', () => {
  it('has the Roof card right under the Job card, where a tech looks for the house, on a phone and beside the work order', () => {
    for (const wide of [false, true]) {
      const html = render({ wide });
      const at = (id: string) => html.indexOf(`data-testid="${id}"`);
      expect(at('sheet-roof')).toBeGreaterThan(at('sheet-job'));
      expect(at('load-truck')).toBeGreaterThan(at('sheet-roof'));
      expect(html.match(/data-testid="sheet-roof"/g)).toHaveLength(1);
    }
  });

  it('for someone who looks only (an estimator) has no box to tick, on the work order or the truck', () => {
    expect(render()).toContain('role="checkbox"');
    const equipment = [{ key: 'bring:ladders', text: 'Ladders' }];
    const html = render({ readOnly: true, equipment });
    // What the crew loads is all there to read, the always-bring list too; nothing says to tick.
    expect(html).toContain('Ladders');
    expect(html).not.toMatch(/A tick here|Loaded on Today/);
    expect(html).not.toContain('role="checkbox"');
    expect(html).not.toContain('Tick each item');
    expect(html).toContain('data-testid="work-order"');
    expect(html).toContain('data-testid="load-truck"');
  });
});
