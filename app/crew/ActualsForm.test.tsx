// The crew's actuals form on a booked job whose quote the office took off (Unlink) after the phone
// had its scope: the whole job asks for the person-hours again, and numbers typed for the old
// quote's areas show as not part of the job any more (never sent), with a way to clear them.
// Made-up job and numbers only.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CrewJob } from '@/lib/jobs/crew';
import type { LocalActuals } from '@/lib/offline/crewDb';
import { emptyRow, valuesOf } from '@/lib/offline/crewSyncCore';
import { ActualsForm } from './ActualsForm';

const JOB = '11111111-1111-4111-8111-1111111111d1';
const AREA = '22222222-2222-4222-8222-2222222222d1';

const job: CrewJob = {
  jobId: JOB,
  status: 'in_progress',
  scheduledStart: '2026-12-08',
  scheduledDays: 1,
  startedAt: '2026-12-08T13:00:00Z',
  completedAt: null,
  address: { street: '60 Example Rd', city: 'Newark', zip: '19711', lat: null, lng: null },
  customer: { name: 'Mo Sample', phone: '(555) 010-0171' },
  signedTier: null,
  areas: [],
  actuals: [],
  verified: false,
};

function draft(hours: number | null): LocalActuals {
  return {
    jobId: JOB,
    ownerId: 'u1',
    rows: [
      { ...emptyRow('33333333-3333-4333-8333-3333333333d1', AREA, 'cellulose', 'bag'), hours, materialQty: hours === null ? null : 64 },
      { ...emptyRow('33333333-3333-4333-8333-3333333333d2', null, null, null), driveMinutes: 20, days: 1, crewSize: 2 },
    ],
    syncState: 'synced',
    mutationId: '44444444-4444-4444-8444-4444444444d1',
    lastError: null,
    updatedAt: '2026-12-08T15:00:00Z',
    syncedAt: null,
  };
}

const render = (d: LocalActuals) => renderToStaticMarkup(<ActualsForm job={job} draft={d} values={valuesOf(d)} setRow={() => {}} />);

describe('ActualsForm after the office unlinked the quote', () => {
  it('shows the old area numbers as not part of the job, never as an area to fill in, and asks for the whole job’s person-hours', () => {
    const html = render(draft(11));
    expect(html).toContain('Not part of this job any more');
    expect(html).toMatch(/Cellulose:<\/span> 11 person-hours · 64 bags/);
    expect(html).toContain('Clear these');
    expect(html).not.toContain('Other area');
    expect(html).toContain('The whole job, all days: no Koala quote on it yet, so the hours go here.');
    expect(html).toContain('Needed to complete the job: person-hours.');
  });

  it('an empty row of the old scope shows nothing', () => {
    const html = render(draft(null));
    expect(html).not.toContain('Not part of this job any more');
    expect(html).not.toContain('Other area');
  });
});

describe('ActualsForm for someone who looks only (an estimator)', () => {
  const look = (d: LocalActuals) => renderToStaticMarkup(<ActualsForm job={job} draft={d} values={valuesOf(d)} setRow={() => {}} readOnly />);
  const EXPLAINED = 'Only the crew and the office enter actuals.';

  it('with nothing entered says so, with no empty form', () => {
    const none = draft(null);
    const html = look({ ...none, rows: [emptyRow('33333333-3333-4333-8333-3333333333d2', null, null, null)] });
    expect(html).toContain(EXPLAINED);
    expect(html).toContain('No actuals entered yet.');
    expect(html).not.toMatch(/<input|<textarea|<fieldset/);
  });

  it('with something entered shows it shut, the explanation first, and never what is needed to complete', () => {
    const html = look(draft(null));
    expect(html).toMatch(/<fieldset[^>]*disabled/);
    expect(html.indexOf(EXPLAINED)).toBeGreaterThanOrEqual(0);
    expect(html.indexOf(EXPLAINED)).toBeLessThan(html.indexOf('<fieldset'));
    expect(html).toContain('value="20"');
    expect(html).not.toMatch(/Needed to complete|Anything that made this job harder|No actuals entered yet|Clear these/);
  });
});

describe('ActualsForm after the office linked a quote to a job the crew had entered the whole job’s person-hours on', () => {
  const linked: CrewJob = {
    ...job,
    signedTier: 'better',
    areas: [
      {
        areaId: AREA,
        name: 'Main attic',
        jobType: 'attic',
        sqft: 900,
        accessLevel: 'easy',
        removalNeeded: false,
        prepNotes: null,
        hazards: [],
        hazardDisposition: null,
        scope: [{ product: 'cellulose', kind: 'material', description: 'Blown cellulose', qty: 60, unit: 'bag', hours: null }],
      },
    ],
  };
  const held = (hours: number | null): LocalActuals => {
    const d = draft(null);
    const jobRow = { ...d.rows[1]!, hours, onServer: true, base: { materialQty: null, hours, crewSize: 2, driveMinutes: 20, days: 1, notes: null }, baseVersion: 1 };
    return { ...d, rows: [d.rows[0]!, jobRow] };
  };
  const renderLinked = (d: LocalActuals) => renderToStaticMarkup(<ActualsForm job={linked} draft={d} values={valuesOf(d)} setRow={() => {}} />);

  it('keeps the whole job’s person-hours in view, says where they go now, and never asks for them', () => {
    const html = renderLinked(held(14));
    expect(html).toContain('Whole-job person-hours');
    expect(html).toContain('Entered before the quote went on this job');
    expect(html).not.toContain('Needed to complete the job: person-hours');
  });

  it('with none held, the whole job shows drive, days and crew size only', () => {
    const html = renderLinked(held(null));
    expect(html).not.toContain('Whole-job person-hours');
    expect(html).toContain('Averages for the whole job, all days.');
  });
});
