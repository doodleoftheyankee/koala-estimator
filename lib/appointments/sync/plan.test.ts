// What an automatic update writes, from ServiceMinder's download: for every name a manual import
// would take without asking (a saved choice, a team member's exact full name), exactly the rows and
// the import header the office's Save import sends for the same download and days; a new service or
// person is never guessed: its appointments wait (kind Other, no team member, no crew) and the name
// is listed as needing a choice; the days outside the window are left out; a download that lost a
// column the update was turned on with, or that cannot be read, writes nothing.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyMappings, importHeader, type CrewLite, type CrewMemberLite, type ProfileLite } from '../plan';
import { parseCsv } from '../csv';
import { narrowParse, parseServiceMinderExport, STANDARD_COLUMNS } from '../serviceminder';
import { settingsFromSaved, settingsWithChoices, type SavedMappings } from '@/lib/office/appointmentImport';
import { columnsNotSent, planSync, SYNC_FILENAME, syncWindow } from './plan';

const NY = 'America/New_York';
const SAMPLE = fs.readFileSync(path.join(process.cwd(), 'lib', 'appointments', '__fixtures__', 'serviceminder-sample.csv'), 'utf8');
const DECEMBER = { start: '2026-12-01', end: '2026-12-31' };

const id = (n: number) => `a9000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const p = (n: number, fullName: string, role: ProfileLite['role']): ProfileLite => ({ id: id(n), fullName, role, active: true });
const TEAM = [p(1, 'Riley Tester', 'estimator'), p(2, 'Kendall Crewman', 'crew'), p(3, 'Blake Installer', 'crew'), p(4, 'Taylor Fieldhand', 'crew'), p(5, 'Jamie Office', 'office'), p(6, 'Olive Owner', 'owner')];
const CREW_A: CrewLite = { id: 'c9000000-0000-0000-0000-000000000001', name: 'Crew A', active: true };
const MEMBERS: CrewMemberLite[] = [id(2), id(3), id(4)].map((profileId) => ({ crewId: CREW_A.id, profileId }));
const SAVED: SavedMappings = {
  services: [
    { name: 'Evaluation', kind: 'estimate' },
    { name: 'Residential Retrofit', kind: 'install' },
  ],
  people: [{ name: 'Morgan Sample', profileId: null }],
  parts: [{ name: 'Air Sealing', hidden: false }],
};

const plan = (over: Partial<Parameters<typeof planSync>[0]> = {}) =>
  planSync({ csv: SAMPLE, window: DECEMBER, timeZone: NY, saved: SAVED, profiles: TEAM, crews: [CREW_A], crewMembers: MEMBERS, expectedColumns: null, via: 'download', ...over });

/** What the office's Save import sends for a file: the preview's choices (saved ones and matches), then the save. */
function manualSave(csv: string, window: typeof DECEMBER, saved: SavedMappings) {
  const parse = parseServiceMinderExport(csv, { timeZone: NY });
  const only = narrowParse(parse, (d) => d >= window.start && d <= window.end);
  const preview = applyMappings(only, settingsFromSaved(saved), TEAM, MEMBERS, [CREW_A]);
  const choices = {
    services: Object.fromEntries(preview.services.map((s) => [s.name, s.kind])),
    people: Object.fromEntries(preview.people.map((x) => [x.name, x.profileId])),
    hiddenParts: preview.parts.filter((x) => x.hidden).map((x) => x.name),
  };
  const saveP = applyMappings(only, settingsWithChoices(settingsFromSaved(saved), choices), TEAM, MEMBERS, [CREW_A]);
  return {
    rows: saveP.rows.map((r) => r.row),
    header: importHeader({ filename: SYNC_FILENAME, window, timeZone: NY, problems: [...only.problems, ...saveP.problems] }),
  };
}

describe('planSync: known names', () => {
  it('writes exactly what Save import writes for the same download and days', () => {
    const s = plan();
    if (!s.ok) throw new Error(s.message);
    const m = manualSave(SAMPLE, DECEMBER, SAVED);
    expect(s.rows).toEqual(m.rows);
    expect(s.header).toEqual(m.header);
    expect(s.needsChoice).toEqual({ services: [], people: [] });
    expect(s.header).toMatchObject({ source: 'serviceminder', filename: 'ServiceMinder automatic update', window_start: '2026-12-01', window_end: '2026-12-31', tz: NY });
  });

  it('keeps to the window: the March and November rows are not written', () => {
    const s = plan();
    if (!s.ok) throw new Error(s.message);
    expect(s.rows.map((r) => r.external_id)).toEqual(['90001', '90002', '90003', '90004', '90005', '90006']);
    expect(s.outsideWindow).toBe(2);
  });

  it('sends crews the parts they see and the installs their crew', () => {
    const s = plan();
    if (!s.ok) throw new Error(s.message);
    const alex = s.rows.find((r) => r.external_id === '90003')!;
    expect(alex).toMatchObject({ kind: 'install', crew_id: CREW_A.id, crew_parts: ['Closed Cell 2" LP ×3', 'Air Sealing'] });
    expect(s.rows.find((r) => r.external_id === '90001')).toMatchObject({ kind: 'estimate', assigned_profile_id: id(1) });
  });
});

describe('planSync: new names are never guessed', () => {
  it('a service with no saved kind: its appointments wait as Other, with no crew, and the service needs a choice', () => {
    const s = plan({ saved: { ...SAVED, services: [{ name: 'Evaluation', kind: 'estimate' }] } });
    if (!s.ok) throw new Error(s.message);
    expect(s.needsChoice.services).toEqual(['Residential Retrofit']);
    const installs = s.rows.filter((r) => r.service === 'Residential Retrofit');
    expect(installs).toHaveLength(3);
    // A guess would have said install ("Retrofit"); the update does not guess.
    expect(installs.every((r) => r.kind === 'other' && r.crew_id === null && r.crew_parts.length === 0)).toBe(true);
    // No "No crew for" problem for appointments that are not installs yet.
    expect(s.header.problems.filter((x) => /No crew/.test(x.message))).toEqual([]);
  });

  it('a person matched only by first name, several who could be meant, or nobody: no team member until chosen', () => {
    const team = [p(1, 'Riley', 'estimator'), p(7, 'Taylor Fieldhand', 'crew'), p(8, 'Taylor Fieldhand', 'crew'), ...TEAM.slice(1, 3), ...TEAM.slice(4)];
    const s = plan({ profiles: team, saved: { ...SAVED, people: [] } });
    if (!s.ok) throw new Error(s.message);
    expect(s.needsChoice.people).toEqual(['Riley Tester', 'Morgan Sample', 'Taylor Fieldhand']);
    expect(s.rows.find((r) => r.external_id === '90001')!.assigned_profile_id).toBeNull();
    // Exact full names are taken, as the manual import takes them.
    expect(s.rows.find((r) => r.external_id === '90003')!.assigned_profile_id).toBe(id(2));
  });

  it('a person saved as not on the team, or chosen before, needs nothing', () => {
    const s = plan({ profiles: [p(1, 'Riley', 'estimator'), ...TEAM.slice(1)], saved: { ...SAVED, people: [{ name: 'Morgan Sample', profileId: null }, { name: 'Riley Tester', profileId: id(1) }] } });
    if (!s.ok) throw new Error(s.message);
    expect(s.needsChoice.people).toEqual([]);
    expect(s.rows.find((r) => r.external_id === '90001')!.assigned_profile_id).toBe(id(1));
  });
});

// A name with no choice yet on an appointment Koala already has (ServiceMinder renamed the service,
// or put someone on it who is not on the team): Koala knows what it is and who does it, so it keeps
// that (the kind, the people, the team member, the crew) until the office chooses, instead of taking
// it off the crew's phones overnight. Only appointments new to Koala wait as Other or with nobody.
describe('planSync: a name waiting for a choice on an appointment Koala has', () => {
  const storedFrom = (csv: string) => {
    const s = plan({ csv });
    if (!s.ok) throw new Error(s.message);
    return s.rows.map((r, i) => ({ ...r, id: id(900 + i), source: 'serviceminder', status: 'scheduled' as const }));
  };
  const before = storedFrom(SAMPLE);
  const of = <R extends { external_id: string }>(rows: readonly R[], ext: string): R => rows.find((r) => r.external_id === ext)!;

  it('a renamed service: the installs Koala has stay installs on their crew, with the parts the crew sees; a new one waits as Other', () => {
    const extra = SAMPLE.split(/\r?\n/).find((l) => l.startsWith('90006,'))!.replace(/^90006,C506/, '90009,C509');
    const csv = `${SAMPLE.trimEnd()}\r\n${extra}\r\n`.replaceAll('Residential Retrofit', 'Residential Retrofit (Attic)');
    const s = plan({ csv, stored: before });
    if (!s.ok) throw new Error(s.message);
    expect(s.needsChoice.services).toEqual(['Residential Retrofit (Attic)']);
    for (const ext of ['90003', '90004', '90006']) {
      const was = of(before, ext);
      expect(of(s.rows, ext)).toMatchObject({ service: 'Residential Retrofit (Attic)', kind: 'install', crew_id: CREW_A.id, crew_parts: was.crew_parts, assigned_profile_id: was.assigned_profile_id });
    }
    expect(of(s.rows, '90009')).toMatchObject({ kind: 'other', crew_id: null, crew_parts: [] });
    // No "No crew" problem for the installs kept on their crew.
    expect(s.header.problems.filter((x) => /No crew/.test(x.message))).toEqual([]);
  });

  it('a new helper not on the team: the install keeps its lead\'s team member and its crew, with ServiceMinder\'s names', () => {
    const csv = SAMPLE.replace('Kendall Crewman,Blake Installer,', 'Kendall Crewman,Eli Newhire,');
    const s = plan({ csv, stored: before });
    if (!s.ok) throw new Error(s.message);
    expect(s.needsChoice.people).toEqual(['Eli Newhire']);
    const was = of(before, '90003');
    expect(of(s.rows, '90003')).toMatchObject({
      agent_name: 'Kendall Crewman',
      additional_agents: ['Eli Newhire'],
      assigned_profile_id: id(2),
      crew_id: CREW_A.id,
      crew_parts: was.crew_parts,
      kind: 'install',
    });
    expect(s.plan.rows.find((r) => r.row.external_id === '90003')).toMatchObject({ assignedName: 'Kendall Crewman', crewName: 'Crew A', crewHow: 'kept' });
    // New to Koala, the same people: the lead's team member and the crew a manual import gives.
    const fresh = plan({ csv });
    if (!fresh.ok) throw new Error(fresh.message);
    expect(of(fresh.rows, '90003')).toMatchObject({ agent_name: 'Kendall Crewman', assigned_profile_id: id(2), crew_id: CREW_A.id });
  });

  it('the same lead, waiting for a choice (no longer matched): the appointment keeps its team member and crew', () => {
    // Kendall Crewman left the team (inactive), so the name is not a team member's any more.
    const team = TEAM.map((x) => (x.id === id(2) ? { ...x, active: false } : x));
    const s = plan({ stored: before, profiles: team });
    if (!s.ok) throw new Error(s.message);
    expect(s.needsChoice.people).toEqual(['Kendall Crewman']);
    for (const ext of ['90003', '90004']) expect(of(s.rows, ext)).toMatchObject({ agent_name: 'Kendall Crewman', assigned_profile_id: id(2), crew_id: CREW_A.id });
  });

  // A waiting name that replaced the lead is nobody yet: the appointment is never left on the old
  // lead's phone (or the old crew's) under the new name, nor shown unchanged.
  it('a visit given to someone not on the team: nobody is assigned, as a manual import does', () => {
    const csv = SAMPLE.replace('8:00 AM - 9:00 AM,,,Pat Example,Pat.Example@Example.com,(555) 010-0101,12 Sample Street,,Testville,PA,19001,Riley Tester,', '8:00 AM - 9:00 AM,,,Pat Example,Pat.Example@Example.com,(555) 010-0101,12 Sample Street,,Testville,PA,19001,Nina Newhire,');
    const s = plan({ csv, stored: before });
    if (!s.ok) throw new Error(s.message);
    expect(s.needsChoice.people).toEqual(['Nina Newhire']);
    expect(of(s.rows, '90001')).toMatchObject({ kind: 'estimate', agent_name: 'Nina Newhire', assigned_profile_id: null, crew_id: null });
    expect(of(s.rows, '90001')).toEqual(manualSave(csv, DECEMBER, SAVED).rows.find((r) => r.external_id === '90001'));
    expect(s.plan.rows.find((r) => r.row.external_id === '90001')).toMatchObject({ assignedName: null });
  });

  it('an install given to a new crew not on the team: nobody assigned and no crew, never left on the old crew\'s phones', () => {
    const csv = SAMPLE.replace('Kendall Crewman,Blake Installer,', 'Bo Newlead,Al Newhelper,');
    const s = plan({ csv, stored: before });
    if (!s.ok) throw new Error(s.message);
    expect(s.needsChoice.people).toEqual(['Bo Newlead', 'Al Newhelper']);
    expect(of(s.rows, '90003')).toMatchObject({ kind: 'install', agent_name: 'Bo Newlead', additional_agents: ['Al Newhelper'], assigned_profile_id: null, crew_id: null });
    expect(s.header.problems.map((x) => x.message).join(' ')).toMatch(/No crew for Alex Sample .*: someone on it \(Bo Newlead, Al Newhelper\) waits for a choice/);
    // A new lead with a known helper still on the install: the crew stays while those Koala knows make it that crew.
    const helperStays = plan({ csv: SAMPLE.replace('Kendall Crewman,Blake Installer,', 'Bo Newlead,Blake Installer,'), stored: before });
    if (!helperStays.ok) throw new Error(helperStays.message);
    expect(of(helperStays.rows, '90003')).toMatchObject({ agent_name: 'Bo Newlead', additional_agents: ['Blake Installer'], assigned_profile_id: null, crew_id: CREW_A.id });
    // Those Koala knows on it are now on another crew: no crew until the office chooses for the new name.
    const CREW_B: CrewLite = { id: 'c9000000-0000-0000-0000-000000000002', name: 'Crew B', active: true };
    const moved = plan({
      csv: SAMPLE.replace('Kendall Crewman,Blake Installer,', 'Bo Newlead,Blake Installer,'),
      stored: before,
      crews: [CREW_A, CREW_B],
      crewMembers: [...MEMBERS.filter((m) => m.profileId !== id(3)), { crewId: CREW_B.id, profileId: id(3) }],
    });
    if (!moved.ok) throw new Error(moved.message);
    expect(of(moved.rows, '90003')).toMatchObject({ assigned_profile_id: null, crew_id: null });
  });

  it('names with a choice are applied as they are, on appointments Koala has too', () => {
    const csv = SAMPLE.replace('Kendall Crewman,Blake Installer,', 'Taylor Fieldhand,Blake Installer,');
    const s = plan({ csv, stored: before });
    if (!s.ok) throw new Error(s.message);
    expect(s.needsChoice).toEqual({ services: [], people: [] });
    expect(of(s.rows, '90003')).toMatchObject({ agent_name: 'Taylor Fieldhand', assigned_profile_id: id(4), crew_id: CREW_A.id });
  });
});

// ServiceMinder books some estimate visits under an install service, with only the estimator on
// them. An update makes such a booking the estimator's visit, as Save import does: never an install
// with no crew (the booked jobs trigger would make it a job no crew sees, and the estimator would
// never get the visit).
describe('planSync: an install service only the estimator is on', () => {
  // 90006 again as 90015, with only these people on it.
  const withPeople = (people: string) => {
    const extra = SAMPLE.split(/\r?\n/)
      .find((l) => l.startsWith('90006,'))!
      .replace(/^90006,C506/, '90015,C515')
      .replace('Jamie Office,"Kendall Crewman, Taylor Fieldhand"', people);
    return `${SAMPLE.trimEnd()}\r\n${extra}\r\n`;
  };
  const csv = withPeople('Riley Tester,');
  const of = <R extends { external_id: string }>(rows: readonly R[], ext: string): R => rows.find((r) => r.external_id === ext)!;

  it('new to Koala: the estimator\'s estimate visit, exactly as Save import writes it', () => {
    const s = plan({ csv });
    if (!s.ok) throw new Error(s.message);
    expect(of(s.rows, '90015')).toMatchObject({ service: 'Residential Retrofit', kind: 'estimate', agent_name: 'Riley Tester', assigned_profile_id: id(1), crew_id: null, crew_parts: [] });
    expect(s.plan.rows.find((r) => r.row.external_id === '90015')).toMatchObject({ assignedName: 'Riley Tester', crewName: null, crewHow: null });
    expect(s.rows).toEqual(manualSave(csv, DECEMBER, SAVED).rows);
    expect(s.header.problems).toEqual([]);
  });

  it('stored as an install with no crew (an import before the rule): the update makes it the estimator\'s visit', () => {
    const first = plan({ csv });
    if (!first.ok) throw new Error(first.message);
    const stored = first.rows.map((r, i) => ({
      ...r,
      ...(r.external_id === '90015' ? { kind: 'install' as const, crew_id: null, crew_parts: ['Air Sealing'] } : {}),
      id: id(950 + i),
      source: 'serviceminder',
      status: 'scheduled' as const,
    }));
    const s = plan({ csv, stored });
    if (!s.ok) throw new Error(s.message);
    expect(of(s.rows, '90015')).toMatchObject({ kind: 'estimate', assigned_profile_id: id(1), crew_id: null, crew_parts: [] });
    expect(s.header.problems).toEqual([]);
    // Its service renamed (waiting for a choice): Koala keeps the kind it knows (install), and with
    // only the estimator on it, it is still the estimator's visit.
    const renamed = plan({ csv: csv.replaceAll('Residential Retrofit', 'Residential Retrofit (Attic)'), stored });
    if (!renamed.ok) throw new Error(renamed.message);
    expect(renamed.needsChoice.services).toEqual(['Residential Retrofit (Attic)']);
    expect(of(renamed.rows, '90015')).toMatchObject({ kind: 'estimate', assigned_profile_id: id(1), crew_id: null, crew_parts: [] });
    expect(of(renamed.rows, '90003')).toMatchObject({ kind: 'install', crew_id: CREW_A.id });
    expect(renamed.header.problems).toEqual([]);
    // Someone on it waits for a choice (they may be a crew member): it stays an install, and its
    // crew waits for the office's choice.
    const waiting = plan({ csv: withPeople('Riley Tester,Nina Newhire'), stored });
    if (!waiting.ok) throw new Error(waiting.message);
    expect(waiting.needsChoice.people).toEqual(['Nina Newhire']);
    expect(of(waiting.rows, '90015')).toMatchObject({ kind: 'install', assigned_profile_id: id(1), crew_id: null });
  });
});

describe('planSync: what is never written', () => {
  it('a download that lost a column the update was turned on with', () => {
    const noNotes = SAMPLE.split(/\r?\n/)
      .map((l, i) => (i === 0 ? l.replace(',Notes,', ',Remarks,') : l))
      .join('\n');
    const s = plan({ csv: noNotes, expectedColumns: [...STANDARD_COLUMNS] });
    expect(s).toMatchObject({ ok: false, kind: 'columns_changed' });
    if (!s.ok) expect(s.message).toMatch(/no Notes column/);
    // Turned on without Notes (the owner saw it on the test): it goes ahead.
    expect(plan({ csv: noNotes, expectedColumns: STANDARD_COLUMNS.filter((c) => c !== 'Notes') }).ok).toBe(true);
  });

  // The status column (without it a cancelled appointment the download still lists is booked again)
  // and the business's own questions (without one, its answers are cleared) are columns the update
  // relies on too.
  it('a download that lost the status column, or a question, the update was turned on with', () => {
    const header = 'Id,Service,ScheduledStart,Name,Notes,Status,Attic access';
    const rows = ['1,Evaluation,12/1/2026 8:15:00 AM,Alex Sample,,Scheduled,Pull-down stairs', '2,Evaluation,12/2/2026 8:15:00 AM,Sam Placeholder,,Cancelled,'];
    const file = (h: string) => [h, ...rows].join('\r\n') + '\r\n';
    const expectedColumns = ['Id', 'Service', 'ScheduledStart', 'Name', 'Notes', 'Status', 'Attic access'];
    const kept = plan({ csv: file(header), expectedColumns });
    expect(kept.ok).toBe(true);
    if (kept.ok) expect(kept.parse.cancelled.map((c) => c.externalId)).toEqual(['2']);
    // ServiceMinder renames its status column: read as a question, the cancelled install would be booked again.
    const renamed = plan({ csv: file(header.replace(',Status,', ',Slot Status,')), expectedColumns });
    expect(renamed).toMatchObject({ ok: false, kind: 'columns_changed' });
    if (!renamed.ok) expect(renamed.message).toMatch(/no Status column any more, so nothing was updated \(without it a cancelled appointment would be booked again\)/);
    const noQuestion = plan({ csv: file(header.replace(',Attic access', ',Other question')), expectedColumns });
    expect(noQuestion).toMatchObject({ ok: false, kind: 'columns_changed' });
    if (!noQuestion.ok) expect(noQuestion.message).toMatch(/no Attic access column any more, so nothing was updated \(it would clear it on every appointment\)/);
    const both = plan({ csv: file(header.replace(',Status,', ',Slot Status,').replace(',Notes,', ',Remarks,')), expectedColumns });
    expect(both.ok).toBe(false);
    if (!both.ok) expect(both.message).toMatch(/no Notes and Status columns any more, so nothing was updated \(it would clear Notes on every appointment, and without the Status column a cancelled appointment would be booked again\)/);
    // Turned on without them (the test saw none): it goes ahead.
    expect(plan({ csv: file(header.replace(',Status,', ',Slot Status,')), expectedColumns: ['Id', 'Service', 'ScheduledStart', 'Name', 'Notes'] }).ok).toBe(true);
  });

  // Production turned updates on while Koala read "Postal Code" as a question, so the recorded columns
  // name it. Reading it as the ZIP must not look like a column that went away and stop every update.
  it('goes on when a column recorded as a question is now read as a standard one ("Postal Code", the ZIP)', () => {
    const csv = SAMPLE.replace(',Zip,', ',Postal Code,');
    const recorded = [...STANDARD_COLUMNS.filter((c) => c !== 'Zip'), 'Postal Code'];
    const s = plan({ csv, expectedColumns: recorded });
    if (!s.ok) throw new Error(s.message);
    expect(s.rows.length).toBeGreaterThan(0);
    expect(s.rows.every((r) => /^\d{5}/.test(r.zip ?? '') && !('Postal Code' in r.custom_fields))).toBe(true);
    // Recorded since as Zip, or ServiceMinder writing Zip again: the same column.
    expect(plan({ csv, expectedColumns: [...STANDARD_COLUMNS] }).ok).toBe(true);
    expect(plan({ expectedColumns: recorded }).ok).toBe(true);
    // Gone under both names: nothing is written, as for any column.
    expect(plan({ csv: SAMPLE.replace(',Zip,', ',Region code,'), expectedColumns: recorded })).toMatchObject({ ok: false, kind: 'columns_changed' });
  });

  it('the download carries every column: nothing is kept from what is stored', () => {
    const s = plan();
    if (!s.ok) throw new Error(s.message);
    expect(s.notCarried).toEqual({ columns: [], fields: [] });
  });

  it('a download that cannot be read', () => {
    expect(plan({ csv: 'Name,Phone\nAlex Sample,(555) 010-0101\n' })).toMatchObject({ ok: false, kind: 'unreadable' });
  });

  it('cancelled appointments are left out and counted', () => {
    const csv = SAMPLE.split(/\r?\n/)
      .map((l, i) => (i === 0 ? `${l.replace(/^﻿/, '')},Status` : l.startsWith('90002,') ? `${l},Cancelled` : l ? `${l},` : l))
      .join('\n');
    const s = plan({ csv });
    if (!s.ok) throw new Error(s.message);
    expect(s.rows.map((r) => r.external_id)).not.toContain('90002');
    expect(s.parse.cancelled).toHaveLength(1);
  });
});

// A booking Koala has on the update's days that ServiceMinder moved past them (a customer postponed
// to next summer): the download lists it on its new day. A manual import of the file moves it; an
// update must too, never mark it removed for want of a row on those days.
describe('planSync: a booking moved out of the window', () => {
  const stored = (csv: string, window = DECEMBER) => {
    const s = plan({ csv, window });
    if (!s.ok) throw new Error(s.message);
    return s.rows.map((r, i) => ({ ...r, id: id(900 + i), source: 'serviceminder', status: 'scheduled' as const }));
  };
  const moved = SAMPLE.replace('12/2/2026 7:00:00 AM', '7/11/2027 8:00:00 AM');

  it('is applied as a move, as a manual import of the same file moves it', () => {
    const s = plan({ csv: moved, stored: stored(SAMPLE) });
    if (!s.ok) throw new Error(s.message);
    const row = s.rows.find((r) => r.external_id === '90003');
    expect(row).toMatchObject({ starts_at: '2027-07-11T12:00:00.000Z', kind: 'install', crew_id: CREW_A.id });
    expect(row).toEqual(manualSave(moved, { start: '2026-12-01', end: '2027-12-31' }, SAVED).rows.find((r) => r.external_id === '90003'));
    // The March and November rows are still left alone (Koala does not have them on these days).
    expect(s.rows.map((r) => r.external_id)).toEqual(['90001', '90002', '90003', '90004', '90005', '90006']);
    expect(s.outsideWindow).toBe(2);
    expect(s.header).toMatchObject({ window_start: '2026-12-01', window_end: '2026-12-31' });
  });

  it('only for an appointment Koala has booked on the window\'s days: a stored one elsewhere, or a removed one, is left alone', () => {
    const elsewhere = stored(SAMPLE.replace('12/2/2026 7:00:00 AM', '1/20/2027 7:00:00 AM'), { start: '2026-12-01', end: '2027-01-31' });
    expect(plan({ csv: moved, stored: elsewhere }).ok && (plan({ csv: moved, stored: elsewhere }) as { rows: { external_id: string }[] }).rows.map((r) => r.external_id)).not.toContain('90003');
    const removed = stored(SAMPLE).map((e) => (e.external_id === '90003' ? { ...e, status: 'removed' as const } : e));
    const s = plan({ csv: moved, stored: removed });
    if (!s.ok) throw new Error(s.message);
    expect(s.rows.map((r) => r.external_id)).not.toContain('90003');
  });

  // An earlier update marked it removed (the appointment list could not see its new day): the
  // download, which lists it on its new day, books it there again, as a manual import of it does.
  it('one an earlier automatic update marked removed is booked again on its new day', () => {
    const removed = stored(SAMPLE).map((e) => (e.external_id === '90003' ? { ...e, status: 'removed' as const } : e));
    const s = plan({ csv: moved, stored: removed, removedByUpdate: ['90003'] });
    if (!s.ok) throw new Error(s.message);
    const row = s.rows.find((r) => r.external_id === '90003');
    expect(row).toMatchObject({ starts_at: '2027-07-11T12:00:00.000Z', kind: 'install', crew_id: CREW_A.id });
    expect(row).toEqual(manualSave(moved, { start: '2026-12-01', end: '2027-12-31' }, SAVED).rows.find((r) => r.external_id === '90003'));
    // Marked removed on other days than the window's: left alone.
    const elsewhere = stored(SAMPLE.replace('12/2/2026 7:00:00 AM', '1/20/2027 7:00:00 AM'), { start: '2026-12-01', end: '2027-01-31' }).map((e) => (e.external_id === '90003' ? { ...e, status: 'removed' as const } : e));
    const other = plan({ csv: moved, stored: elsewhere, removedByUpdate: ['90003'] });
    if (!other.ok) throw new Error(other.message);
    expect(other.rows.map((r) => r.external_id)).not.toContain('90003');
  });
});

describe('syncWindow', () => {
  it('runs from 14 days back to 180 days ahead, in business days', () => {
    expect(syncWindow(new Date('2026-12-03T15:00:00Z'), NY)).toEqual({ start: '2026-11-19', end: '2027-06-01' });
    // 11:30 PM on the 3rd in New York is already the 4th in UTC.
    expect(syncWindow(new Date('2026-12-04T04:30:00Z'), NY)).toEqual({ start: '2026-11-19', end: '2027-06-01' });
  });
});

// The appointment list (read when the download cannot be had) carries none of the business's own
// questions and, depending on ServiceMinder, maybe not every column: an appointment already stored
// keeps its own values for those (appointments_apply_sync, p_hold.fields), so a list run never wipes
// them, and a column the update was turned on with that the list lacks is no reason to stop.
describe('planSync: the appointment list', () => {
  const noNotes = SAMPLE.split(/\r?\n/)
    .map((l, i) => (i === 0 ? l.replace(',Notes,', ',Remarks,') : l))
    .join('\n');

  it("keeps the business's own questions from what is stored", () => {
    const s = plan({ via: 'query' });
    if (!s.ok) throw new Error(s.message);
    expect(s.notCarried).toEqual({ columns: [], fields: ['custom_fields'] });
  });

  it('a column the update was turned on with that the list lacks: it goes ahead, keeping the stored values', () => {
    const s = plan({ csv: noNotes, via: 'query', expectedColumns: [...STANDARD_COLUMNS] });
    if (!s.ok) throw new Error(s.message);
    expect(s.notCarried).toEqual({ columns: ['Notes'], fields: ['notes', 'custom_fields'] });
    // The download still may not lose one.
    expect(plan({ csv: noNotes, via: 'download', expectedColumns: [...STANDARD_COLUMNS] })).toMatchObject({ ok: false, kind: 'columns_changed' });
  });

  it("a person's or a part's column the list lacks keeps who is on it and what the crew sees", () => {
    const noPeople = SAMPLE.split(/\r?\n/)
      .map((l, i) => (i === 0 ? l.replace(',ServiceAgentName,', ',Agent X,').replace(',Parts,', ',Items X,') : l))
      .join('\n');
    const s = plan({ csv: noPeople, via: 'query' });
    if (!s.ok) throw new Error(s.message);
    expect(s.notCarried).toEqual({
      columns: ['Parts', 'ServiceAgentName'],
      fields: ['parts', 'crew_parts', 'agent_name', 'assigned_profile_id', 'additional_agents', 'crew_id', 'custom_fields'],
    });
  });

  it('a list without the helpers never puts a new lead with the old crew: the people, team member and crew are kept together', () => {
    // ServiceMinder moved the install from Crew A to Crew B; the list names the new lead but no helpers.
    const noHelpers = SAMPLE.split(/\r?\n/)
      .map((l, i) => (i === 0 ? l.replace(',AdditionalAgents,', ',Helpers X,') : l))
      .join('\n');
    const s = plan({ csv: noHelpers, via: 'query' });
    if (!s.ok) throw new Error(s.message);
    expect(s.notCarried).toEqual({ columns: ['AdditionalAgents'], fields: ['agent_name', 'assigned_profile_id', 'additional_agents', 'crew_id', 'custom_fields'] });
  });
});

// Data without the lead's or the helpers' column (the appointment list without them, or a first
// download without them) cannot say who is on a booking, so an update keeps who is on each one Koala
// has (p_hold.fields). Who is on an install service's booking also decides its kind (only the
// estimator on it: an estimate visit), so the update keeps that appointment's kind too. Never
// decided from the people the data lacks: an install the estimator leads with the crew on it is
// never made an estimate visit (the booked jobs trigger would cancel its job), and an estimate visit
// under an install service is never made an install (a job no crew sees).
describe('planSync: data without everyone on a booking keeps the kind Koala has', () => {
  // 90006 again, as 90015 (only the estimator on it), 90016 (the estimator leads, Crew A helps) and
  // 90017 (new to Koala).
  const line = (ext: string, people: string, service = 'Residential Retrofit') =>
    SAMPLE.split(/\r?\n/)
      .find((l) => l.startsWith('90006,'))!
      .replace(/^90006,C506,Residential Retrofit/, `${ext},C${ext.slice(2)},${service}`)
      .replace('Jamie Office,"Kendall Crewman, Taylor Fieldhand"', people);
  const VISIT = line('90015', 'Riley Tester,');
  const LED = line('90016', 'Riley Tester,"Kendall Crewman, Blake Installer"');
  const csv = `${SAMPLE.trimEnd()}\r\n${VISIT}\r\n${LED}\r\n`;
  const full = plan({ csv });
  if (!full.ok) throw new Error(full.message);
  const stored = full.rows.map((r, i) => ({ ...r, id: id(970 + i), source: 'serviceminder', status: 'scheduled' as const }));
  const of = <R extends { external_id: string }>(rows: readonly R[], ext: string): R => rows.find((r) => r.external_id === ext)!;
  /** The file without one column (as the appointment list without a field, or a download without a column). */
  const without = (text: string, column: string) => {
    const rows = parseCsv(text.replace(/^﻿/, ''));
    const at = rows[0]!.indexOf(column);
    const q = (f: string) => (/[",\r\n]/.test(f) ? `"${f.replaceAll('"', '""')}"` : f);
    return `${rows.map((r) => r.filter((_, i) => i !== at).map(q).join(',')).join('\r\n')}\r\n`;
  };
  const kinds = (rows: readonly { external_id: string; kind: string }[]) => Object.fromEntries(rows.map((r) => [r.external_id, r.kind]));

  it('as the full data writes them: the estimator\'s visit, and the install the estimator leads on Crew A', () => {
    expect(of(full.rows, '90015')).toMatchObject({ kind: 'estimate', crew_id: null });
    expect(of(full.rows, '90016')).toMatchObject({ kind: 'install', crew_id: CREW_A.id, additional_agents: ['Kendall Crewman', 'Blake Installer'] });
  });

  it('the list without the helpers: the install the estimator leads stays an install', () => {
    const s = plan({ csv: without(csv, 'AdditionalAgents'), via: 'query', stored });
    if (!s.ok) throw new Error(s.message);
    expect(s.notCarried.fields).toEqual(expect.arrayContaining(['agent_name', 'assigned_profile_id', 'additional_agents', 'crew_id']));
    expect(of(s.rows, '90016')).toMatchObject({ kind: 'install', crew_parts: ['Air Sealing'] });
    expect(kinds(s.rows)).toEqual(kinds(stored));
  });

  it('the list without the lead: the estimator\'s visit under an install service stays the estimator\'s visit', () => {
    const s = plan({ csv: without(csv, 'ServiceAgentName'), via: 'query', stored });
    if (!s.ok) throw new Error(s.message);
    expect(s.notCarried.fields).toEqual(expect.arrayContaining(['agent_name', 'assigned_profile_id', 'additional_agents', 'crew_id']));
    expect(of(s.rows, '90015')).toMatchObject({ kind: 'estimate', crew_parts: [] });
    expect(kinds(s.rows)).toEqual(kinds(stored));
  });

  it('a first download without the helpers, which keeps who is on each booking: no kind changes either', () => {
    const noHelpers = without(csv, 'AdditionalAgents');
    // An update's first download (no columns expected yet): it keeps what it lacks.
    const s = plan({ csv: noHelpers, stored, unchecked: true });
    if (!s.ok) throw new Error(s.message);
    expect(s.columnsKept).toEqual(['AdditionalAgents']);
    expect(of(s.rows, '90016')).toMatchObject({ kind: 'install', crew_parts: ['Air Sealing'] });
    expect(kinds(s.rows)).toEqual(kinds(stored));
    // The test of the connection keeps nothing (an update turned on with its columns expects no
    // helpers and writes the people the download has), so it shows the kind those people give.
    const t = plan({ csv: noHelpers, stored });
    if (!t.ok) throw new Error(t.message);
    expect(t.columnsKept).toEqual([]);
    expect(of(t.rows, '90016')).toMatchObject({ kind: 'estimate', agent_name: 'Riley Tester', additional_agents: [] });
  });

  it('the service still decides: a booking whose service is now an estimate visit\'s is one', () => {
    const moved = csv.replace(LED, line('90016', 'Riley Tester,"Kendall Crewman, Blake Installer"', 'Evaluation'));
    const s = plan({ csv: without(moved, 'AdditionalAgents'), via: 'query', stored });
    if (!s.ok) throw new Error(s.message);
    expect(of(s.rows, '90016')).toMatchObject({ kind: 'estimate', crew_parts: [] });
  });

  it("a booking new to Koala in such data: its service's kind, never a guess from the people the data lacks", () => {
    const fresh = `${csv.trimEnd()}\r\n${line('90017', 'Riley Tester,"Kendall Crewman, Blake Installer"')}\r\n`;
    const s = plan({ csv: without(fresh, 'AdditionalAgents'), via: 'query', stored });
    if (!s.ok) throw new Error(s.message);
    expect(of(s.rows, '90017')).toMatchObject({ kind: 'install', agent_name: 'Riley Tester', crew_id: null });
    // The data with everyone on it decides from them, as Save import does.
    const all = plan({ csv: fresh, via: 'query', stored });
    if (!all.ok) throw new Error(all.message);
    expect(of(all.rows, '90017')).toMatchObject({ kind: 'install', crew_id: CREW_A.id });
    const alone = plan({ csv: `${csv.trimEnd()}\r\n${line('90017', 'Riley Tester,')}\r\n`, via: 'query', stored });
    if (!alone.ok) throw new Error(alone.message);
    expect(of(alone.rows, '90017')).toMatchObject({ kind: 'estimate' });
  });
});

describe('columnsNotSent', () => {
  it('the columns Koala uses that the data lacks and the stored appointments have values for: what it would clear', () => {
    const s = plan({});
    if (!s.ok) throw new Error(s.message);
    const stored = s.rows.map((r, i) => ({ ...r, id: id(800 + i), source: 'serviceminder', status: 'scheduled' as const }));
    const all = [...STANDARD_COLUMNS];
    expect(columnsNotSent(all, stored)).toEqual([]);
    // Not sent: Parts and Notes have values here; Constraints only on 90003; FlashMessage on nothing stored once cleared.
    const sent = all.filter((c) => !['Parts', 'Notes', 'Constraints', 'FlashMessage', 'ActualStart'].includes(c));
    expect(columnsNotSent(sent, stored)).toEqual(['Parts', 'Notes', 'Constraints', 'FlashMessage']);
    const plain = stored.map((e) => ({ ...e, constraints_text: null, flash_message: '  ', notes: null }));
    expect(columnsNotSent(sent, plain)).toEqual(['Parts']);
    // A person's column: anyone on it counts (who is on it is kept whole).
    const noAgent = all.filter((c) => c !== 'ServiceAgentName');
    expect(columnsNotSent(noAgent, stored.map((e) => ({ ...e, agent_name: null, assigned_profile_id: null, crew_id: null, additional_agents: ['Kendall Crewman'] })))).toEqual(['ServiceAgentName']);
    expect(columnsNotSent(noAgent, stored.map((e) => ({ ...e, agent_name: null, assigned_profile_id: null, crew_id: null, additional_agents: [] })))).toEqual([]);
    // Only this source's appointments count.
    expect(columnsNotSent(sent, stored.map((e) => ({ ...e, source: 'other' })))).toEqual([]);
  });
});
