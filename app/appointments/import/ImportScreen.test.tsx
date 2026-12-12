// The import screen: a CSV file picker to start, then the preview's parts (counts, problems with
// their spreadsheet row, the selects for each service and person, a checkbox per part, every row
// with its status, the appointments marked removed), all with 48 px controls.
import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { applyMappings, NO_SETTINGS, type ProfileLite } from '@/lib/appointments/plan';
import { parseServiceMinderExport } from '@/lib/appointments/serviceminder';
import { buildPreview } from '@/lib/office/appointmentImport';

vi.mock('server-only', () => ({}));
vi.mock('./actions', () => ({ previewAppointmentImport: async () => null, saveAppointmentImport: async () => null }));

import { afterFailedPreview, ImportScreen, PartsCard, PeopleCard, PreviewSummary, Problems, Rows, ServicesCard } from './ImportScreen';

const NY = 'America/New_York';
const SAMPLE = fs.readFileSync(path.join(process.cwd(), 'lib', 'appointments', '__fixtures__', 'serviceminder-sample.csv'), 'utf8');
const id = (n: number) => `a7000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const TEAM: ProfileLite[] = [
  { id: id(1), fullName: 'Riley', role: 'estimator', active: true },
  { id: id(4), fullName: 'Kendall', role: 'crew', active: true },
];
const parse = parseServiceMinderExport(SAMPLE, { timeZone: NY });
const plan = applyMappings(parse, NO_SETTINGS, TEAM, [], []);
const preview = buildPreview({
  filename: 'Appointments 2026-December.csv',
  parse,
  plan,
  diff: null,
  window: { start: '2026-12-01', end: '2026-12-31' },
  windowFrom: 'filename',
  profiles: TEAM,
  choices: {},
  dayOf: (iso) => iso.slice(0, 10),
});

describe('the import screen', () => {
  it('starts with a CSV file picker, named and 48 px tall', () => {
    const html = renderToStaticMarkup(<ImportScreen maxBytes={900 * 1024} maxRows={5000} />);
    const input = /<input[^>]*type="file"[^>]*>/.exec(html)?.[0] ?? '';
    expect(input).toContain('accept=".csv,text/csv"');
    expect(input).toMatch(/min-h-12/);
    expect(html).toContain('Appointment download from ServiceMinder (CSV)');
    expect(html).toContain('At most 900 KB and 5,000 appointments a file.');
    expect(html).not.toContain('Save import');
  });

  it('counts what saving would do', () => {
    const html = renderToStaticMarkup(<PreviewSummary preview={preview} updating={false} />);
    for (const label of ['Added', 'Updated', 'Unchanged', 'Removed']) expect(html).toContain(`>${label}<`);
    // Nobody in this team is on a crew: each install is a problem ("No crew for …").
    expect(html.replace(/<[^>]+>/g, '')).toContain('Appointments 2026-December.csv: 8 appointments read, 3 problems.');
  });

  it('says how many the download lists as cancelled', () => {
    const html = renderToStaticMarkup(<PreviewSummary preview={{ ...preview, cancelled: 2 }} updating={false} />);
    expect(html.replace(/<[^>]+>/g, '')).toContain('Appointments 2026-December.csv: 8 appointments read, 3 problems, 2 cancelled in ServiceMinder (left out).');
  });

  it('lists each problem with its spreadsheet row', () => {
    const bad = parseServiceMinderExport('Name,Phone\nPat Example,555-010-0101\n', { timeZone: NY });
    const p = buildPreview({ filename: 'x.csv', parse: bad, plan: applyMappings(bad, NO_SETTINGS, TEAM, [], []), diff: null, window: null, windowFrom: null, profiles: TEAM, choices: {}, dayOf: (s) => s });
    const html = renderToStaticMarkup(<Problems preview={p} />);
    expect(html).toContain('Nothing in this file can be imported');
    expect(html).toContain('Row 1:');
  });

  it('offers each service’s kind, saying it is a guess until chosen', () => {
    const html = renderToStaticMarkup(<ServicesCard services={preview.services} value={{}} touched={[]} onChange={() => {}} />);
    expect(html).toContain('aria-label="Kind of Evaluation"');
    for (const k of ['Estimate visit', 'Install', 'Other']) expect(html).toContain(`>${k}</option>`);
    expect(html).toContain('>Guess: check it<');
    expect(renderToStaticMarkup(<ServicesCard services={preview.services} value={{}} touched={['Evaluation']} onChange={() => {}} />)).toContain('>Your choice<');
  });

  it('offers each person a team member or nobody, saying how they were matched', () => {
    const html = renderToStaticMarkup(<PeopleCard preview={preview} value={{}} touched={[]} onChange={() => {}} />);
    expect(html).toContain('aria-label="Team member for Morgan Sample"');
    expect(html).toContain('>Not on the team</option>');
    expect(html).toContain('>Riley · Estimator</option>');
    expect(html).toContain('>Matched by first name<');
    expect(html).toContain('>Not matched: choose<');
  });

  it('a 48 px checkbox per part, money lines unticked', () => {
    const hidden = preview.parts.filter((p) => p.hidden).map((p) => p.name);
    const html = renderToStaticMarkup(<PartsCard preview={preview} hidden={hidden} onChange={() => {}} />);
    const boxes = [...html.matchAll(/<label[^>]*>\s*<input[^>]*type="checkbox"[^>]*>/g)].map((m) => m[0]);
    expect(boxes).toHaveLength(preview.parts.length);
    for (const b of boxes) expect(b).toMatch(/min-h-12/);
    const sales = /<input[^>]*type="checkbox"[^>]*>(?:(?!<\/label>).)*Sales/.exec(html)?.[0] ?? '';
    expect(sales).not.toContain('checked');
    const air = /<input[^>]*type="checkbox"[^>]*>(?:(?!<\/label>).)*Air Sealing/.exec(html)?.[0] ?? '';
    expect(air).toContain('checked');
  });

  it("says the ticks are for the booking card: on a job's Scope card crews see every line's price and the rebates either way", () => {
    const html = renderToStaticMarkup(<PartsCard preview={preview} hidden={[]} onChange={() => {}} />)
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#x27;|&#39;/g, "'")
      .replace(/\s+/g, ' ');
    expect(html).toContain(
      "These are for the booking card. On a job's Scope card crews see the customer's prices and every rebate either way; a part of work unticked here shows there by its amount only.",
    );
  });

  it('a preview of a newly chosen file that fails starts the picker over, so choosing the same file again works', () => {
    // Chrome fires no change for the same file in the same picker: a dropped connection would
    // leave the page stuck on "choose the file again" (finding: re-picking did nothing).
    expect(afterFailedPreview({ fresh: true, network: true, hasPreview: false })).toEqual({ idle: true, newPicker: true, title: 'Not checked' });
    expect(afterFailedPreview({ fresh: true, network: false, hasPreview: false })).toEqual({
      idle: true,
      newPicker: true,
      title: 'This file cannot be imported',
    });
    // A choice changed on a preview already shown: the picker and the preview stay (Try again).
    expect(afterFailedPreview({ fresh: false, network: true, hasPreview: true })).toEqual({ idle: false, newPicker: false, title: 'Not imported' });
  });

  it('lists every row with its status, kind and who goes', () => {
    const html = renderToStaticMarkup(<Rows preview={preview} />);
    expect(html).toContain('Pat Example');
    expect(html).toContain('>New<');
    expect(html).toContain('>Install<');
    // Nobody in this team is on a crew.
    expect(html).toContain('No crew');
  });
});
