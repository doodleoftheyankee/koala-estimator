// The appointments list rows: each opens to its detail (phone, address, parts, notes, flash
// message, custom answers, the estimate), every link is a 48 px tap target, a removed appointment
// says so in words, and a missing crew or team member is said in warn words.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AppointmentListItem } from '@/lib/office/appointments';
import type { EstimateChoice } from '@/lib/office/visitLinks';

// Link estimate's server action (app/appointments/actions.ts): not called by a render.
vi.mock('./actions', () => ({ linkVisitEstimate: async () => null }));

import { AppointmentRows, LastImportLine } from './parts';

const item = (over: Partial<AppointmentListItem> = {}): AppointmentListItem => ({
  id: 'b7000000-0000-0000-0000-000000000001',
  removed: false,
  service: 'Evaluation',
  kind: 'estimate',
  startsAt: '2026-12-01T13:15:00.000Z',
  day: '2026-12-01',
  durationMinutes: 60,
  durationText: '1 hour',
  timeframe: '8:00 AM - 9:00 AM',
  customer: 'Pat Example',
  email: 'pat.example@example.com',
  phone: '(555) 010-0101',
  street: '12 Sample Street',
  street2: null,
  city: 'Testville',
  state: 'PA',
  zip: '19001',
  parts: ['Sales', 'Sales'],
  crewParts: [],
  agentName: 'Riley Tester',
  additionalAgents: [],
  assignedName: 'Riley',
  crewName: null,
  notes: 'Ask for "Pat Jr." at the door',
  flashMessage: null,
  constraints: null,
  customFields: [{ label: 'How did you hear about us?', value: 'Neighbor' }],
  estimateId: 'e7000000-0000-0000-0000-000000000001',
  estimateElsewhere: false,
  jobId: null,
  ...over,
});

/** The opening tag of the element whose text is `text`. */
function tagFor(html: string, text: string): string {
  const at = html.indexOf(`>${text}<`);
  expect(at, `"${text}" in the markup`).toBeGreaterThan(-1);
  return html.slice(html.lastIndexOf('<', at), at + 1);
}

describe('AppointmentRows', () => {
  const html = renderToStaticMarkup(
    <AppointmentRows
      label="Today"
      rows={[
        item(),
        item({
          id: 'b7000000-0000-0000-0000-000000000002',
          kind: 'install',
          service: 'Residential Retrofit',
          customer: 'Alex Sample',
          assignedName: 'Kendall',
          agentName: 'Kendall Crewman',
          additionalAgents: ['Blake Installer'],
          crewName: null,
          parts: ['Closed Cell 2" LP', 'Closed Cell 2" LP', 'Sales'],
          crewParts: ['Closed Cell 2" LP ×2'],
          flashMessage: 'Dog in yard - use the side gate',
          estimateId: null,
          jobId: 'f7000000-0000-0000-0000-000000000001',
        }),
        item({ id: 'b7000000-0000-0000-0000-000000000003', removed: true, customer: 'Sam Placeholder', assignedName: null, agentName: 'Morgan Sample', estimateId: null }),
      ]}
    />,
  );

  it('opens each row with a 48 px summary, in a plate list and a table', () => {
    expect(html.match(/<details/g)).toHaveLength(6);
    for (const s of html.match(/<summary[^>]*>/g) ?? []) expect(s).toMatch(/min-h-12/);
    expect(html).toContain('aria-label="Today"');
    expect(html).toContain('<caption class="sr-only">Today</caption>');
  });

  it('shows the time, how long, the customer, town and service, the kind and who goes', () => {
    expect(html).toContain('8:15 AM');
    expect(html).toContain('1 hour');
    expect(html).toContain('Pat Example');
    expect(html).toContain('Testville · Evaluation');
    expect(html).toContain('>Estimate visit<');
    expect(html).toContain('>Install<');
    expect(html).toContain('>Riley<');
  });

  it('says a removed appointment and a missing crew or team member in words', () => {
    expect(html.match(/>Removed from ServiceMinder</g)).toHaveLength(2);
    expect(html).toContain('No crew (Kendall Crewman, Blake Installer)');
    expect(html).toContain('Morgan Sample (not on the team)');
    expect(html).toContain('>Flash message<');
    expect(html).toContain('>Notes<');
  });

  it('opens to the phone, the address on a map, parts with counts, notes and answers, and the estimate', () => {
    const tel = tagFor(html, '(555) 010-0101');
    expect(tel).toContain('href="tel:5550100101"');
    expect(tel).toMatch(/min-h-12/);
    const map = tagFor(html, '12 Sample Street, Testville PA 19001');
    expect(map).toContain('href="https://www.google.com/maps/search/?api=1&amp;query=12%20Sample%20Street%2C%20Testville%20PA%2019001"');
    expect(map).toMatch(/min-h-12/);
    expect(html).toContain('Closed Cell 2&quot; LP ×2, Sales');
    expect(html).toContain('Ask for &quot;Pat Jr.&quot; at the door');
    expect(html).toContain('How did you hear about us?');
    expect(html).toContain('Dog in yard - use the side gate');
    const estimate = tagFor(html, 'Open the estimate started from this visit');
    expect(estimate).toContain('href="/field?e=e7000000-0000-0000-0000-000000000001"');
    expect(estimate).toMatch(/min-h-12/);
    expect(html).toContain('No estimate started from this visit yet.');
  });

  it('a long link or code in the booking wraps inside the detail, so a phone never scrolls sideways (finding: 823 px at 390)', () => {
    const url = 'https://example.test/bookings/attachments/0123456789abcdef0123456789abcdef/photo-front-of-house.jpg';
    const long = renderToStaticMarkup(
      <AppointmentRows label="Today" rows={[item({ notes: `Gate code 1234. Photos: ${url}`, flashMessage: url, constraints: url, customFields: [{ label: 'Link', value: url }] })]} />,
    );
    const dls = long.match(/<dl[^>]*>/g) ?? [];
    expect(dls.length).toBeGreaterThan(0);
    // One column that may shrink below its content on a phone, two equal ones wider up.
    for (const dl of dls) expect(dl).toContain('grid-cols-[minmax(0,1fr)]');
    for (const dl of dls) expect(dl).toContain('@xl:grid-cols-[repeat(2,minmax(0,1fr))]');
    const dds = long.match(/<dd[^>]*>/g) ?? [];
    expect(dds.length).toBeGreaterThan(8);
    for (const dd of dds) expect(dd).toMatch(/min-w-0/);
    for (const dd of dds) expect(dd).toContain('[overflow-wrap:anywhere]');
    // Each fact (the dt and dd's box) may shrink too.
    const facts = [...long.matchAll(/<div( class="[^"]*")?><dt/g)].map((m) => m[1] ?? '');
    expect(facts.length).toBe(dds.length);
    for (const f of facts) expect(f).toMatch(/min-w-0/);
  });

  it('an install opens to its job on Jobs, with a 48 px link; a visit has no job line', () => {
    const job = tagFor(html, 'Open the job on Jobs');
    expect(job).toContain('href="/jobs/f7000000-0000-0000-0000-000000000001"');
    expect(job).toMatch(/min-h-12/);
    // Once in the phone list and once in the table: only the install's row.
    expect(html.match(/Open the job on Jobs/g)).toHaveLength(2);
  });

  it("a visit linked to an estimate the viewer cannot open (another estimator's) says so, with no dead link", () => {
    const other = renderToStaticMarkup(<AppointmentRows label="Today" rows={[item({ estimateId: null, estimateElsewhere: true })]} />);
    expect(other).toContain('Someone else started the estimate for this visit.');
    expect(other).not.toContain('/field?e=');
    expect(other).not.toContain('No estimate started from this visit yet.');
  });
});

describe('a visit with no estimate yet', () => {
  const VISIT = 'b7000000-0000-0000-0000-000000000023';
  const visit = item({ id: VISIT, estimateId: null, customer: 'Alex Sample', phone: '(555) 010-0123', street: '12 Example Rd' });
  const choices: EstimateChoice[] = [
    { id: 'e7000000-0000-0000-0000-000000000023', label: 'Alex Sample · 12 Example Rd · started Dec 2 · same phone and address', matches: ['phone', 'address'] },
    { id: 'e7000000-0000-0000-0000-000000000024', label: 'Sam Other · 9 Elsewhere Ave · started Dec 1', matches: [] },
  ];

  it('the owner and the office: Start estimate opens the field app on the visit, and Link an estimate offers the choices, the matching one picked', () => {
    const html = renderToStaticMarkup(<AppointmentRows label="Dec 23" rows={[visit]} linkChoices={new Map([[VISIT, choices]])} />);
    const start = html.match(new RegExp(`<a[^>]*href="/field\\?appt=${VISIT}"[^>]*>(?:<svg.*?</svg>)?Start estimate</a>`))?.[0];
    expect(start, 'a Start estimate link to the field app on the visit').toBeTruthy();
    expect(start).toMatch(/min-h-12/);
    expect(html).toContain('No estimate for this visit yet.');
    expect(tagFor(html, 'Link an estimate')).toMatch(/min-h-12/);
    expect(html).toContain(`name="appointment_id" value="${VISIT}"`);
    expect(html).toMatch(/<option value="e7000000-0000-0000-0000-000000000023" selected="">Alex Sample · 12 Example Rd · started Dec 2 · same phone and address<\/option>/);
    expect(html).toContain('Sam Other · 9 Elsewhere Ave · started Dec 1');
    expect(tagFor(html, 'Link estimate')).toMatch(/min-h-12/);
  });

  it('nothing for the customer: no estimate is picked for them', () => {
    const html = renderToStaticMarkup(<AppointmentRows label="Dec 23" rows={[visit]} linkChoices={new Map([[VISIT, [choices[1]!]]])} />);
    expect(html).toContain('<option value="" selected="">Pick an estimate</option>');
    expect(html).toContain('<option value="e7000000-0000-0000-0000-000000000024">Sam Other');
  });

  it('a phone alone (a landlord\'s other house): nothing is picked, the office checks the house', () => {
    const otherHouse: EstimateChoice = { id: 'e7000000-0000-0000-0000-000000000025', label: 'Alex Sample · 40 Example Rd · started Dec 1 · same phone', matches: ['phone'] };
    const html = renderToStaticMarkup(<AppointmentRows label="Dec 23" rows={[visit]} linkChoices={new Map([[VISIT, [otherHouse, choices[1]!]]])} />);
    expect(html).toContain('<option value="" selected="">Pick an estimate</option>');
    expect(html).toContain('<option value="e7000000-0000-0000-0000-000000000025">Alex Sample · 40 Example Rd');
  });

  it('no estimate to link: says to start one', () => {
    const html = renderToStaticMarkup(<AppointmentRows label="Dec 23" rows={[visit]} linkChoices={new Map()} />);
    expect(html).toContain('No estimate without a visit from the last 30 days. Start one instead.');
    expect(html).not.toContain('<form');
  });

  it('an estimator, or a removed visit: no Start or Link here', () => {
    for (const [rows, linkChoices] of [
      [[visit], undefined],
      [[{ ...visit, removed: true }], new Map([[VISIT, choices]])],
    ] as const) {
      const html = renderToStaticMarkup(<AppointmentRows label="Dec 23" rows={[...rows]} linkChoices={linkChoices} />);
      expect(html).toContain('No estimate started from this visit yet.');
      expect(html).not.toContain('/field?appt=');
      expect(html).not.toContain('Link an estimate');
    }
  });
});

describe('LastImportLine', () => {
  it('says when, who, which file and what it did', () => {
    const html = renderToStaticMarkup(
      <LastImportLine
        error={null}
        last={{
          id: 'd7000000-0000-0000-0000-000000000001',
          filename: 'Appointments 2026-December.csv',
          importedAt: '2026-12-01T14:14:00.000Z',
          importedBy: 'Jamie',
          windowStart: '2026-12-01',
          windowEnd: '2026-12-31',
          rowCount: 10,
          added: 3,
          updated: 1,
          unchanged: 6,
          removed: 0,
          problemCount: 1,
        }}
      />,
    );
    expect(html.replace(/<[^>]+>/g, '')).toBe(
      'Last import: Dec 1 · 9:14 AM by Jamie (Appointments 2026-December.csv): 3 added · 1 updated · 6 unchanged · 0 removed · 1 row not used.',
    );
    expect(renderToStaticMarkup(<LastImportLine last={null} error={null} />)).toContain('No import yet.');
    expect(renderToStaticMarkup(<LastImportLine last={null} error="timeout" />)).toContain('The last import could not be read: timeout');
  });
});
