import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyMappings, diffAgainstExisting, existingAppointmentSchema, NO_SETTINGS, type CrewLite, type CrewMemberLite, type ProfileLite } from '@/lib/appointments/plan';
import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, parseServiceMinderExport, SOURCE } from '@/lib/appointments/serviceminder';
import {
  buildPreview,
  byteLength,
  mappingWrites,
  MAX_PREVIEW_ROWS,
  NO_SAVED_MAPPINGS,
  noWrites,
  parseChoices,
  saveImportSchema,
  savedMessage,
  settingsFromSaved,
  settingsWithChoices,
  teamOptions,
  tooBigMessage,
  tooManyRowsMessage,
} from './appointmentImport';

const NY = 'America/New_York';
const SAMPLE = fs.readFileSync(path.join(process.cwd(), 'lib', 'appointments', '__fixtures__', 'serviceminder-sample.csv'), 'utf8');
const parse = parseServiceMinderExport(SAMPLE, { timeZone: NY });

// A made-up team (this feature's test id prefixes).
const id = (n: number) => `a7000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const RILEY: ProfileLite = { id: id(1), fullName: 'Riley', role: 'estimator', active: true };
const AVERY: ProfileLite = { id: id(2), fullName: 'Avery', role: 'estimator', active: true };
const JAMIE: ProfileLite = { id: id(3), fullName: 'Jamie', role: 'office', active: true };
const KENDALL: ProfileLite = { id: id(4), fullName: 'Kendall', role: 'crew', active: true };
const BLAKE: ProfileLite = { id: id(5), fullName: 'Blake', role: 'crew', active: true };
const TAYLOR: ProfileLite = { id: id(6), fullName: 'Taylor', role: 'crew', active: true };
const FORMER: ProfileLite = { id: id(8), fullName: 'Morgan', role: 'estimator', active: false };
const TEAM = [RILEY, AVERY, JAMIE, KENDALL, BLAKE, TAYLOR, FORMER];
const CREW_A: CrewLite = { id: 'c7000000-0000-0000-0000-000000000001', name: 'Crew A', active: true };
const MEMBERS: CrewMemberLite[] = [
  { crewId: CREW_A.id, profileId: KENDALL.id },
  { crewId: CREW_A.id, profileId: BLAKE.id },
];
const dayOf = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: NY }).format(new Date(iso));

describe('limits', () => {
  it('refuses a file over 900 KB and more than 5,000 appointments, in words', () => {
    expect(tooBigMessage(MAX_IMPORT_BYTES)).toBeNull();
    expect(tooBigMessage(MAX_IMPORT_BYTES + 1)).toMatch(/^This file is 901 KB; one import takes at most 900 KB\. .*Nothing was imported\.$/);
    expect(tooManyRowsMessage(MAX_IMPORT_ROWS)).toBeNull();
    expect(tooManyRowsMessage(MAX_IMPORT_ROWS + 1)).toMatch(/^This file has 5,001 appointments; one import takes at most 5,000\./);
  });

  it('measures the file as the server receives it (UTF-8 bytes)', () => {
    expect(byteLength('abc')).toBe(3);
    expect(byteLength('×')).toBe(2);
  });
});

describe('the choices sent back', () => {
  it('reads nothing as no choices, and refuses what is not a choice', () => {
    expect(parseChoices(null)).toEqual({ ok: true, choices: {} });
    expect(parseChoices('')).toEqual({ ok: true, choices: {} });
    expect(parseChoices('{"services":{"Evaluation":"install"},"people":{"Morgan Sample":null}}')).toEqual({
      ok: true,
      choices: { services: { Evaluation: 'install' }, people: { 'Morgan Sample': null } },
    });
    expect(parseChoices('not json')).toMatchObject({ ok: false });
    expect(parseChoices('{"services":{"Evaluation":"meeting"}}')).toMatchObject({ ok: false, error: expect.stringContaining('Estimate visit, Install or Other') });
    expect(parseChoices('{"people":{"Morgan Sample":"someone"}}')).toMatchObject({ ok: false });
    expect(parseChoices('{"window":{"start":"2026-12-31","end":"2026-12-01"}}')).toMatchObject({ ok: false, error: expect.stringContaining('before the first day') });
  });

  it('a save needs the file, the window and every choice', () => {
    const ok = saveImportSchema.safeParse({ text: SAMPLE, filename: 'x.csv', window: { start: '2026-12-01', end: '2026-12-31' }, services: {}, people: {}, hiddenParts: [] });
    expect(ok.success).toBe(true);
    expect(saveImportSchema.safeParse({ text: '', window: { start: '2026-12-01', end: '2026-12-31' }, services: {}, people: {}, hiddenParts: [] }).success).toBe(false);
    expect(saveImportSchema.safeParse({ text: SAMPLE, services: {}, people: {}, hiddenParts: [] }).success).toBe(false);
  });

  it('puts the choices made in the preview over the saved ones', () => {
    const saved = settingsFromSaved({
      services: [{ name: 'Evaluation', kind: 'estimate' }],
      people: [{ name: 'Morgan Sample', profileId: AVERY.id }],
      parts: [
        { name: 'Sales', hidden: true },
        { name: 'Fall Rebate', hidden: false },
      ],
    });
    expect(saved).toEqual({
      services: { Evaluation: 'estimate' },
      people: { 'Morgan Sample': AVERY.id },
      parts: { Sales: true, 'Fall Rebate': false },
      hiddenParts: null,
    });
    expect(settingsFromSaved(NO_SAVED_MAPPINGS)).toEqual(NO_SETTINGS);
    const s = settingsWithChoices(saved, { services: { Evaluation: 'other' }, people: { 'Riley Tester': null }, hiddenParts: [] });
    expect(s).toEqual({
      services: { Evaluation: 'other' },
      people: { 'Morgan Sample': AVERY.id, 'Riley Tester': null },
      parts: { Sales: true, 'Fall Rebate': false },
      hiddenParts: [],
    });
    expect(settingsWithChoices(saved, {})).toEqual(saved);
  });
});

describe('mappingWrites: only the saved choices that change', () => {
  const allChoices = (over: Partial<{ services: Record<string, 'estimate' | 'install' | 'other'>; people: Record<string, string | null>; hiddenParts: string[] }> = {}) => {
    const plan = applyMappings(parse, NO_SETTINGS, TEAM, MEMBERS, [CREW_A]);
    return {
      services: Object.fromEntries(plan.services.map((s) => [s.name, s.kind])),
      people: Object.fromEntries(plan.people.map((p) => [p.name, p.profileId])),
      hiddenParts: plan.parts.filter((p) => p.hidden).map((p) => p.name),
      ...over,
    };
  };

  it('first import: every service, every matched person, every part hidden or shown; unmatched names stay unsaved', () => {
    const w = mappingWrites({ parse, choices: allChoices(), saved: NO_SAVED_MAPPINGS, profiles: TEAM });
    expect(w.services).toEqual([
      { name: 'Evaluation', kind: 'estimate' },
      { name: 'Residential Retrofit', kind: 'install' },
    ]);
    // Morgan Sample matches nobody (the only Morgan has left) and nobody was chosen: asked again next time.
    expect(w.people.map((p) => p.name).sort()).toEqual(['Blake Installer', 'Jamie Office', 'Kendall Crewman', 'Riley Tester', 'Taylor Fieldhand']);
    expect(w.people.find((p) => p.name === 'Riley Tester')).toEqual({ name: 'Riley Tester', profile_id: RILEY.id });
    expect(w.parts).toEqual([
      { name: 'Sales', hidden: true },
      { name: 'Closed Cell 2" LP', hidden: false },
      { name: 'Air Sealing', hidden: false },
      { name: 'Fall Rebate', hidden: true },
      { name: 'Open Cell 5.5" Wall', hidden: false },
      { name: 'Tax Credit Paperwork', hidden: true },
    ]);
  });

  it('the same choices again write nothing (no audit noise)', () => {
    const first = mappingWrites({ parse, choices: allChoices(), saved: NO_SAVED_MAPPINGS, profiles: TEAM });
    const saved = {
      services: first.services,
      people: first.people.map((p) => ({ name: p.name, profileId: p.profile_id })),
      parts: first.parts,
    };
    const again = mappingWrites({ parse, choices: allChoices(), saved, profiles: TEAM });
    expect(noWrites(again)).toBe(true);
  });

  it('an override is saved under the saved spelling; showing a hidden part is saved as shown', () => {
    const saved = {
      services: [{ name: 'evaluation', kind: 'estimate' as const }],
      people: [{ name: 'riley tester', profileId: RILEY.id }],
      parts: [
        { name: 'SALES', hidden: true },
        { name: 'Fall Rebate', hidden: true },
        { name: 'Closed Cell 2" LP', hidden: false },
        { name: 'Air Sealing', hidden: false },
        { name: 'Open Cell 5.5" Wall', hidden: false },
        { name: 'Tax Credit Paperwork', hidden: false },
      ],
    };
    const w = mappingWrites({
      parse,
      choices: allChoices({ services: { Evaluation: 'other', 'Residential Retrofit': 'install' }, people: { 'Riley Tester': AVERY.id, 'Morgan Sample': AVERY.id }, hiddenParts: ['Fall Rebate'] }),
      saved,
      profiles: TEAM,
    });
    expect(w.services).toEqual([
      { name: 'evaluation', kind: 'other' },
      { name: 'Residential Retrofit', kind: 'install' },
    ]);
    expect(w.people).toEqual([
      { name: 'riley tester', profile_id: AVERY.id },
      { name: 'Morgan Sample', profile_id: AVERY.id },
    ]);
    expect(w.parts).toEqual([{ name: 'SALES', hidden: false }]);
  });

  it('taking a matched person off the team is saved as nobody; a person without a choice is left alone', () => {
    const w = mappingWrites({ parse, choices: { services: {}, people: { 'Riley Tester': null }, hiddenParts: [] }, saved: NO_SAVED_MAPPINGS, profiles: TEAM });
    expect(w.people).toEqual([{ name: 'Riley Tester', profile_id: null }]);
  });
});

describe('buildPreview', () => {
  const plan = applyMappings(parse, NO_SETTINGS, TEAM, MEMBERS, [CREW_A]);
  const window = { start: '2026-12-01', end: '2026-12-31' };
  const stored = (externalId: string, over: Record<string, unknown> = {}) => {
    const r = plan.rows.find((p) => p.row.external_id === externalId)!.row;
    return existingAppointmentSchema.parse({ ...r, id: `b7000000-0000-0000-0000-${externalId.padStart(12, '0')}`, source: SOURCE, status: 'scheduled', ...over });
  };

  it('counts what saving would do, lists every row with its status and the ones marked removed', () => {
    const existing = [
      stored('90001'),
      stored('90002', { notes: 'Changed since' }),
      existingAppointmentSchema.parse({
        ...stored('90005'),
        id: 'b7000000-0000-0000-0000-000000099999',
        external_id: '89999',
        customer_name: 'Gone Example',
        starts_at: '2026-12-10T15:00:00.000Z',
      }),
    ];
    const diff = diffAgainstExisting(
      plan.rows.map((r) => r.row),
      existing,
      window,
      { timeZone: NY },
    );
    const p = buildPreview({ filename: 'Appointments 2026-December.csv', parse, plan, diff, window, windowFrom: 'filename', profiles: TEAM, choices: {}, dayOf });
    expect(p.counts).toEqual({ added: 6, updated: 1, unchanged: 1, removed: 1 });
    expect(p.rowCount).toBe(8);
    expect(p.rows.map((r) => r.externalId)).toEqual(['90007', '90008', '90001', '90002', '90003', '90004', '90005', '90006']);
    expect(p.rows.find((r) => r.externalId === '90001')).toMatchObject({ status: 'same', kind: 'estimate', assigned: 'Riley', day: '2026-12-01', customer: 'Pat Example' });
    expect(p.rows.find((r) => r.externalId === '90002')).toMatchObject({ status: 'changed', assigned: null, agentName: 'Morgan Sample' });
    expect(p.rows.find((r) => r.externalId === '90003')).toMatchObject({ status: 'new', kind: 'install', crew: 'Crew A' });
    expect(p.removed).toEqual([
      { id: 'b7000000-0000-0000-0000-000000099999', externalId: '89999', day: '2026-12-10', startsAt: '2026-12-10T15:00:00.000Z', customer: 'Gone Example', service: 'Evaluation' },
    ]);
    // The March and November rows are outside December: saved all the same.
    expect(p.outsideWindow).toBe(2);
    expect(p.window).toEqual(window);
    expect(p.windowFrom).toBe('filename');
    expect(p.cannotSave).toBeNull();
  });

  it('lists every service, person and part with the current choice and how often it is in the file', () => {
    const p = buildPreview({ filename: null, parse, plan, diff: null, window, windowFrom: 'rows', profiles: TEAM, choices: {}, dayOf });
    expect(p.services).toEqual([
      { name: 'Evaluation', kind: 'estimate', saved: false, guess: 'estimate', count: 5 },
      { name: 'Residential Retrofit', kind: 'install', saved: false, guess: 'install', count: 3 },
    ]);
    expect(p.people.find((x) => x.name === 'Morgan Sample')).toEqual({ name: 'Morgan Sample', profileId: null, fullName: null, how: 'none', count: 2 });
    expect(p.people.find((x) => x.name === 'Kendall Crewman')).toMatchObject({ profileId: KENDALL.id, how: 'first-name', count: 3 });
    expect(p.parts.filter((x) => x.hidden).map((x) => x.name)).toEqual(['Sales', 'Fall Rebate', 'Tax Credit Paperwork']);
    // No diff yet: every row counts as added.
    expect(p.counts).toEqual({ added: 8, updated: 0, unchanged: 0, removed: 0 });
    // The team to choose from: active people only, estimators first.
    expect(p.team.map((t) => t.label)).toEqual(['Avery · Estimator', 'Riley · Estimator', 'Blake · Crew', 'Kendall · Crew', 'Taylor · Crew', 'Jamie · Office']);
  });

  it('cannot be saved with no rows, or with no window', () => {
    const bad = parseServiceMinderExport('Name,Phone\nPat Example,555-010-0101\n', { timeZone: NY });
    const empty = applyMappings(bad, NO_SETTINGS, TEAM, MEMBERS, [CREW_A]);
    const p = buildPreview({ filename: 'x.csv', parse: bad, plan: empty, diff: null, window: null, windowFrom: null, profiles: TEAM, choices: {}, dayOf });
    expect(p.rowCount).toBe(0);
    expect(p.problems).toHaveLength(1);
    expect(p.problems[0]!.message).toMatch(/no Id, Service and ScheduledStart columns/);
    expect(p.cannotSave).toMatch(/^No appointment in this file could be read/);
    const noWindow = buildPreview({ filename: null, parse, plan, diff: null, window: null, windowFrom: null, profiles: TEAM, choices: {}, dayOf });
    expect(noWindow.cannotSave).toBe('Choose the first and last day this file covers.');
  });

  it('counts the rows the download lists as cancelled (left out, not problems)', () => {
    const text = ['Id,Service,ScheduledStart,Name,Status', '1,Evaluation,12/1/2026 8:15:00 AM,Alex Sample,Scheduled', '2,Evaluation,12/2/2026 9:00:00 AM,Sam Placeholder,Cancelled'].join('\n');
    const withStatus = parseServiceMinderExport(text, { timeZone: NY });
    const p = buildPreview({ filename: null, parse: withStatus, plan: applyMappings(withStatus, NO_SETTINGS, TEAM, MEMBERS, [CREW_A]), diff: null, window, windowFrom: 'rows', profiles: TEAM, choices: {}, dayOf });
    expect(p.rowCount).toBe(1);
    expect(p.cancelled).toBe(1);
    expect(p.problems).toEqual([]);
    expect(buildPreview({ filename: null, parse, plan, diff: null, window, windowFrom: 'rows', profiles: TEAM, choices: {}, dayOf }).cancelled).toBe(0);
  });

  it(`lists at most ${MAX_PREVIEW_ROWS} rows; the counts cover them all`, () => {
    const header = SAMPLE.split(/\r?\n/)[0]!.replace(/^﻿/, '');
    const lines = Array.from({ length: MAX_PREVIEW_ROWS + 20 }, (_, i) => `${100000 + i},,Evaluation,,12/${(i % 28) + 1}/2026 9:00:00 AM,1 hour,,,,Pat Example ${i},,,,,,,,,,,,,,,,`);
    const big = parseServiceMinderExport([header, ...lines].join('\n'), { timeZone: NY });
    const bigPlan = applyMappings(big, NO_SETTINGS, TEAM, MEMBERS, [CREW_A]);
    const p = buildPreview({ filename: null, parse: big, plan: bigPlan, diff: null, window, windowFrom: 'rows', profiles: TEAM, choices: {}, dayOf });
    expect(p.rowCount).toBe(MAX_PREVIEW_ROWS + 20);
    expect(p.rows).toHaveLength(MAX_PREVIEW_ROWS);
    expect(p.counts.added).toBe(MAX_PREVIEW_ROWS + 20);
  });
});

describe('words', () => {
  it('offers someone chosen before who has left, marked so', () => {
    expect(teamOptions(TEAM, new Set([FORMER.id])).map((t) => t.label)).toContain('Morgan · Estimator (no longer active)');
    expect(teamOptions(TEAM, new Set()).map((t) => t.label)).not.toContain('Morgan · Estimator (no longer active)');
  });

  it('says what a save did', () => {
    expect(savedMessage(10, { added: 3, updated: 1, unchanged: 6, removed: 0 })).toBe('Imported 10 appointments: 3 added · 1 updated · 6 unchanged · 0 removed.');
    expect(savedMessage(1, { added: 1, updated: 0, unchanged: 0, removed: 0 })).toBe('Imported 1 appointment: 1 added · 0 updated · 0 unchanged · 0 removed.');
  });
});
