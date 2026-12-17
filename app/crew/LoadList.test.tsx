// The crew app's Load list, rendered as it first paints (before the phone's ticks and the owner's
// list come out of IndexedDB): today's materials summed and rounded up, each a 56 px box to tick
// with gloves, the jobs with their notes, and never a price.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CrewAppointment } from '@/lib/appointments/wire';
import type { CrewJob, ScopeLine } from '@/lib/jobs/crew';
import { alwaysBringLines, dayLoadList, type Ticks } from '@/lib/jobs/loadList';
import type { LocalJob } from '@/lib/offline/crewDb';
import { DayBody, LoadList } from './LoadList';

const TODAY = '2026-11-20';

function localJob(over: Partial<CrewJob>): LocalJob {
  const job: CrewJob = {
    jobId: '00000000-0000-4000-8000-000000000001',
    status: 'scheduled',
    scheduledStart: TODAY,
    scheduledDays: 2,
    startedAt: null,
    completedAt: null,
    address: { street: '7 Loading Dock Rd', city: 'Springfield', zip: '62701', lat: null, lng: null },
    customer: { name: 'Dana Loader', phone: null },
    signedTier: 'better',
    areas: [1, 2].map((n) => ({
      areaId: `00000000-0000-4000-8000-00000000010${n}`,
      name: `Attic ${n}`,
      jobType: 'attic' as const,
      sqft: 1000,
      accessLevel: 'moderate' as const,
      removalNeeded: false,
      prepNotes: null,
      hazards: [],
      hazardDisposition: null,
      scope: [
        { product: 'cellulose' as const, kind: 'material' as const, description: 'Blown cellulose', qty: 31.4, unit: 'bag' as const, hours: null },
        { product: 'cellulose' as const, kind: 'labor' as const, description: 'Install cellulose', qty: 9, unit: 'hour' as const, hours: 9 },
      ],
    })),
    actuals: [],
    verified: false,
    notes: { estimator: 'Gate code 4411.\nDog in the yard.', office: 'Park on the street.' },
    ...over,
  };
  return { id: job.jobId, ownerId: 'u1', job, fetchedAt: '2026-11-20T12:00:00Z' };
}

const render = (jobs: LocalJob[]) =>
  renderToStaticMarkup(createElement(LoadList, { ownerId: 'u1', jobs, today: TODAY, online: false, onOpen: () => {} }));

describe('crew Load list', () => {
  it("shows today's materials added up, then rounded up once, as boxes to tick", () => {
    const html = render([localJob({})]);
    expect(html).toContain('Load list');
    expect(html).toContain('Blown cellulose');
    expect(html).toContain('63 bags'); // 31.4 + 31.4 = 62.8, not 32 + 32
    expect(html).not.toContain('64 bags');
    expect(html).not.toContain('Install cellulose');
    const box = /<button[^>]*role="checkbox"[^>]*>/.exec(html)?.[0] ?? '';
    expect(box).toContain('aria-checked="false"');
    expect(box).toMatch(/min-h-14/); // 56 px, over the 44 px floor
    expect(html).toContain('0 of 1 loaded');
  });

  it('heads each job with its customer, street, day of the job and both notes', () => {
    const html = render([localJob({})]).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(html).toContain('Dana Loader');
    expect(html).toContain('7 Loading Dock Rd · Day 1 of 2');
    expect(html).toContain('From the estimator');
    expect(html).toContain('Gate code 4411.');
    expect(html).toContain('From the office');
    expect(html).toContain('Park on the street.');
    expect(html).not.toMatch(/\$/);
  });

  it('says when nothing starts today, and keeps the tabs (44 px or more)', () => {
    const html = render([localJob({ scheduledStart: '2026-11-21' })]);
    expect(html).toContain('no job starts today');
    expect(html).toContain('Nothing to load for today.');
    expect(html).toMatch(/role="tab"[^>]*min-h-\[52px\]/);
  });
});

/** One day's list as the card shows it, with the ticks this phone has stored for the day. */
const renderDay = (jobs: LocalJob[], ticks: Ticks) =>
  renderToStaticMarkup(
    createElement(DayBody, {
      day: dayLoadList(
        jobs.map((j) => j.job),
        TODAY,
      ),
      equipment: alwaysBringLines(['Ladders']),
      ticks,
      onToggle: () => {},
      onOpen: () => {},
      when: 'today',
    }),
  );
const boxOf = (html: string, name: string) => new RegExp(`<button[^>]*role="checkbox"[^>]*>(?:(?!</button>).)*${name}`).exec(html)?.[0] ?? '';
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('crew Load list: a tick holds the amount it was loaded at (review LOAD-TICK-1)', () => {
  const KEY = 'm:cellulose|bag|blown cellulose';

  it('a material ticked at 20 bags is not ticked when the day now needs 63, and says what changed', () => {
    const html = renderDay([localJob({})], { [KEY]: { qty: 20, plusUnknown: false } });
    const box = boxOf(html, 'Blown cellulose');
    expect(box).toContain('aria-checked="false"');
    expect(words(html)).toContain('Changed after it was ticked: was 20 bags, now 63 bags.');
  });

  it('ticked at 63 bags it is loaded, with no change note; a thing to bring stays ticked as it was', () => {
    const html = renderDay([localJob({})], { [KEY]: { qty: 63, plusUnknown: false }, 'a:ladders': true });
    expect(boxOf(html, 'Blown cellulose')).toContain('aria-checked="true"');
    expect(boxOf(html, 'Ladders')).toContain('aria-checked="true"');
    expect(html).not.toContain('Changed after it was ticked');
  });
});

describe('crew Load list: a material set to 0 on the estimate is not loaded (review LOAD-ZERO-1)', () => {
  const withScope = (extra: ScopeLine[][]) =>
    localJob({
      areas: localJob({}).job.areas.map((a, i) => ({ ...a, scope: [...a.scope, ...(extra[i] ?? [])] })),
    });

  it('leaves the material out: no row, no box, not counted', () => {
    const zero: ScopeLine = { product: 'air_sealing', kind: 'material', description: 'Air sealing foam', qty: 0, unit: 'sqft', hours: null };
    const html = render([withScope([[zero], [zero]])]);
    expect(html).not.toContain('Air sealing foam');
    expect(html).not.toContain('Amount not on the estimate');
    expect(html).toContain('0 of 1 loaded');
  });

  it('keeps the part of a material with no amount on the estimate next to the part with one', () => {
    const unknown: ScopeLine = { product: 'cellulose', kind: 'material', description: 'Blown cellulose', qty: null, unit: 'bag', hours: null };
    const html = words(renderDay([withScope([[], [unknown]])], {}));
    expect(html).toContain('63 bags');
    expect(html).toContain('Plus an amount not on the estimate');
  });
});

/** A booked install from the booking system's download, as the crew phone keeps it. */
function booked(over: Partial<CrewAppointment> = {}): CrewAppointment {
  return {
    id: 'a7000000-0000-4000-8000-000000000001',
    startsAt: '2026-11-20T14:00:00.000Z', // 9:00 AM Eastern
    localDay: TODAY,
    durationMinutes: 240,
    durationText: '4 hours',
    timeframe: null,
    service: 'Residential Retrofit',
    customer: { name: 'Robin Sample', phone: '(555) 010-0144' },
    address: { street: '18 Pretend Ave', street2: '', city: 'Testville', state: 'PA', zip: '19001', lat: null, lng: null },
    parts: [
      { name: 'Closed Cell 2" LP', count: 3 },
      { name: 'Blown cellulose', count: 1 },
    ],
    notes: null,
    flashMessage: null,
    customFields: [],
    ...over,
  };
}

describe('crew Load list: booked installs', () => {
  const renderWith = (jobs: LocalJob[], appointments: CrewAppointment[]) =>
    renderToStaticMarkup(createElement(LoadList, { ownerId: 'u1', jobs, appointments, today: TODAY, online: false, onOpen: () => {} }));

  it("lists the day's booked installs with their parts by name, never added to the materials", () => {
    const html = renderWith([localJob({})], [booked()]);
    const text = words(html);
    expect(text).toContain('1 job starts · 1 booked install');
    expect(text).toContain('Booked installs');
    expect(text).toContain('Robin Sample');
    expect(text).toContain('9:00 AM · 4 hours · 18 Pretend Ave · Testville');
    expect(text).toMatch(/Closed Cell 2&quot; LP ×3 , listed 3 times/);
    // The job's material is still the estimate's sum: the booking's part of the same name adds nothing.
    expect(text).toContain('63 bags');
    expect(text).toContain('0 of 1 loaded');
    // Parts are not boxes to tick.
    expect(boxOf(html, 'Closed Cell')).toBe('');
    expect(html).not.toMatch(/\$\s?\d/);
  });

  it('only that day: an install tomorrow is not on today\'s list', () => {
    const text = words(renderWith([localJob({})], [booked({ localDay: '2026-11-21', startsAt: '2026-11-21T14:00:00.000Z' })]));
    expect(text).toContain('1 job starts');
    expect(text).not.toContain('booked install');
    expect(text).not.toContain('Robin Sample');
  });

  it('a day with only a booked install has something to load: no "Nothing to load", and the always-bring list counts', () => {
    const html = renderToStaticMarkup(
      createElement(DayBody, {
        day: dayLoadList([], TODAY),
        booked: [booked({ parts: [] })],
        equipment: alwaysBringLines(['Ladders']),
        ticks: {},
        onToggle: () => {},
        onOpen: () => {},
        when: 'today',
      }),
    );
    const text = words(html);
    expect(text).not.toContain('Nothing to load');
    expect(text).toContain('Booked installs');
    expect(text).toContain('No parts on the booking.');
    expect(boxOf(html, 'Ladders')).toContain('aria-checked="false"');
    expect(renderWith([], [booked()])).toContain('1 booked install');
  });

  it('an always-bring line with a long unbroken word wraps inside its row, never cut off by the list (review round 4)', () => {
    const html = renderToStaticMarkup(
      createElement(DayBody, { day: dayLoadList([], TODAY), equipment: alwaysBringLines(['Respirators/goggles/gloves/Tyvek/booties']), ticks: {}, onToggle: () => {}, onOpen: () => {}, when: 'today' }),
    );
    const span = /<span class="([^"]*)"[^>]*data-equipment[^>]*>Respirators\/goggles\/gloves\/Tyvek\/booties<\/span>/.exec(html);
    expect(span).not.toBeNull();
    expect(span![1]).toMatch(/\[overflow-wrap:anywhere\]/);
    expect(span![1]).toMatch(/\bmin-w-0\b/);
  });

  it('with neither a job nor a booked install it still says there is nothing to load', () => {
    const text = words(renderWith([], []));
    expect(text).toContain('no job starts today');
    expect(text).toContain('Nothing to load for today.');
    expect(text).not.toContain('Booked installs');
  });
});
