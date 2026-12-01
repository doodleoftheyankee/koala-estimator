// The appointment import's server actions: only the office and the owner may preview or save; a
// refusal writes nothing; a file that is too big or that is not an appointment download is said in
// words; the save reads the file again, saves only the choices that changed with the user's client
// and imports through import_appointments with the user's session.
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyMappings, NO_SETTINGS, type ProfileLite } from '@/lib/appointments/plan';
import { MAX_IMPORT_BYTES, parseServiceMinderExport, SOURCE } from '@/lib/appointments/serviceminder';

vi.mock('server-only', () => ({}));
const state = vi.hoisted(() => ({
  session: { state: 'ok' } as unknown,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  readErrors: {} as Record<string, { message: string; code?: string }>,
  writes: [] as Array<{ table: string; op: 'upsert' | 'delete'; rows: unknown }>,
  rpcs: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  rpcAnswer: null as null | { data: unknown; error: { message: string; code?: string } | null },
  revalidated: [] as string[],
  reads: 0,
}));
vi.mock('next/cache', () => ({ revalidatePath: (p: string) => void state.revalidated.push(p) }));
vi.mock('@/lib/server/auth', () => ({
  getSessionState: async () => state.session,
  getSessionProfile: async () => {
    const s = state.session as { state: string; profile?: unknown };
    return s.state === 'ok' ? s.profile : null;
  },
}));

type Row = Record<string, unknown>;
/** A stand-in for the user's Supabase client: filters rows in memory, records every write and RPC. */
function fakeDb() {
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    const result = () => {
      state.reads += 1;
      const error = state.readErrors[table] ?? null;
      const data = error ? null : (state.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      return { data, error, count: data?.length ?? null };
    };
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
      gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), q),
      lt: (c: string, v: string) => (filters.push((r) => String(r[c]) < v), q),
      order: () => q,
      range: () => q,
      limit: () => q,
      maybeSingle: async () => {
        const r = result();
        return { ...r, data: r.data?.[0] ?? null };
      },
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad),
      upsert: (rows: Row[]) => {
        state.writes.push({ table, op: 'upsert', rows });
        return { select: async () => ({ data: rows.map((r) => ({ name: r.name })), error: null }) };
      },
      delete: () => ({
        in: (_c: string, names: string[]) => {
          state.writes.push({ table, op: 'delete', rows: names });
          return { select: async () => ({ data: names.map((name) => ({ name })), error: null }) };
        },
      }),
    };
    return q;
  };
  return {
    from,
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcs.push({ fn, args });
      return state.rpcAnswer ?? { data: null, error: { message: 'no answer set' } };
    },
  };
}
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => fakeDb() }));

import { previewAppointmentImport, saveAppointmentImport } from './actions';

const NY = 'America/New_York';
const SAMPLE = fs.readFileSync(path.join(process.cwd(), 'lib', 'appointments', '__fixtures__', 'serviceminder-sample.csv'), 'utf8');
const FILENAME = 'Appointments 2026-December.csv';
const DECEMBER = { start: '2026-12-01', end: '2026-12-31' };

const id = (n: number) => `a7000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const person = (n: number, full_name: string, role: string) => ({ id: id(n), full_name, role, active: true });
const PROFILES = [
  person(1, 'Riley', 'estimator'),
  person(3, 'Jamie', 'office'),
  person(4, 'Kendall', 'crew'),
  person(5, 'Blake', 'crew'),
  person(6, 'Taylor', 'crew'),
  person(7, 'Olive Owner', 'owner'),
];
const CREW_A = 'c7000000-0000-0000-0000-000000000001';

const profile = (role: string) => ({ userId: role === 'office' ? id(3) : id(7), email: null, role, fullName: role === 'office' ? 'Jamie' : 'Olive Owner', pinLogin: false });
const as = (role: string) => {
  state.session = { state: 'ok', profile: profile(role) };
};

function previewForm(text = SAMPLE, filename = FILENAME, choices?: unknown) {
  const fd = new FormData();
  fd.set('text', text);
  fd.set('filename', filename);
  if (choices !== undefined) fd.set('choices', JSON.stringify(choices));
  return fd;
}

const RESULT = { import_id: 'd7000000-0000-0000-0000-000000000001', added: 8, updated: 0, unchanged: 0, removed: 0 };

function saveInput(over: Record<string, unknown> = {}) {
  return {
    text: SAMPLE,
    filename: FILENAME,
    window: DECEMBER,
    services: { Evaluation: 'estimate', 'Residential Retrofit': 'install' },
    people: { 'Riley Tester': id(1), 'Morgan Sample': null, 'Kendall Crewman': id(4), 'Blake Installer': id(5), 'Taylor Fieldhand': id(6), 'Jamie Office': id(3) },
    hiddenParts: ['Sales', 'Fall Rebate', 'Tax Credit Paperwork'],
    ...over,
  } as Parameters<typeof saveAppointmentImport>[0];
}

beforeEach(() => {
  as('office');
  state.tables = {
    appointment_service_kinds: [],
    appointment_people: [],
    appointment_hidden_parts: [],
    profiles: PROFILES,
    crews: [{ id: CREW_A, name: 'Crew A', active: true }],
    crew_members: [
      { crew_id: CREW_A, profile_id: id(4) },
      { crew_id: CREW_A, profile_id: id(5) },
    ],
    appointments: [],
  };
  state.readErrors = {};
  state.writes = [];
  state.rpcs = [];
  state.rpcAnswer = { data: RESULT, error: null };
  state.revalidated = [];
  state.reads = 0;
});

const NOT_STAFF = 'Only the office or the owner can import appointments.';

describe('who may import', () => {
  it('the office previews: counts, every row and the choices, and nothing is written', async () => {
    const r = await previewAppointmentImport(previewForm());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.preview.counts).toEqual({ added: 8, updated: 0, unchanged: 0, removed: 0 });
    expect(r.preview.rowCount).toBe(8);
    // The file has a March and a November row too: the window is its first to last day, not the month in its name.
    expect(r.preview.window).toEqual({ start: '2026-03-08', end: '2026-12-07' });
    expect(r.preview.windowFrom).toBe('rows');
    expect(r.preview.rows.find((x) => x.externalId === '90003')).toMatchObject({ kind: 'install', crew: 'Crew A', status: 'new' });
    expect(r.preview.people.find((x) => x.name === 'Morgan Sample')).toMatchObject({ profileId: null, how: 'none' });
    expect(r.preview.cannotSave).toBeNull();
    expect(state.writes).toEqual([]);
    expect(state.rpcs).toEqual([]);
  });

  it('a file of one month gets that month as its window, from its name', async () => {
    const december = SAMPLE.split(/\r?\n/)
      .filter((l) => !/,(3\/8|11\/1)\/2026 /.test(l))
      .join('\n');
    const r = await previewAppointmentImport(previewForm(december));
    expect(r).toMatchObject({ ok: true, preview: { rowCount: 6, window: DECEMBER, windowFrom: 'filename', outsideWindow: 0 } });
  });

  it('the owner may too', async () => {
    as('owner');
    expect((await previewAppointmentImport(previewForm())).ok).toBe(true);
    expect(await saveAppointmentImport(saveInput())).toMatchObject({ ok: true });
  });

  it.each(['estimator', 'crew'])('a %s is refused, and nothing is read or written', async (role) => {
    as(role);
    expect(await previewAppointmentImport(previewForm())).toMatchObject({ ok: false, error: NOT_STAFF });
    expect(await saveAppointmentImport(saveInput())).toMatchObject({ ok: false, error: NOT_STAFF });
    expect(state.reads).toBe(0);
    expect(state.writes).toEqual([]);
    expect(state.rpcs).toEqual([]);
    expect(state.revalidated).toEqual([]);
  });

  it('signed out: the action’s own words; Koala unreachable: nothing was saved', async () => {
    state.session = { state: 'signed_out' };
    expect(await saveAppointmentImport(saveInput())).toMatchObject({ ok: false, error: NOT_STAFF });
    state.session = { state: 'unreachable' };
    expect(await previewAppointmentImport(previewForm())).toMatchObject({ ok: false, error: "Can't reach Koala right now. Nothing was saved." });
    expect(await saveAppointmentImport(saveInput())).toMatchObject({ ok: false, error: "Can't reach Koala right now. Nothing was saved." });
    expect(state.writes).toEqual([]);
    expect(state.rpcs).toEqual([]);
  });
});

describe('the file', () => {
  it('a file over 900 KB is refused before it is read, in preview and save', async () => {
    const big = `${SAMPLE}\n${'x'.repeat(MAX_IMPORT_BYTES)}`;
    const p = await previewAppointmentImport(previewForm(big));
    expect(p).toMatchObject({ ok: false, error: expect.stringMatching(/one import takes at most 900 KB/) });
    const s = await saveAppointmentImport(saveInput({ text: big }));
    expect(s).toMatchObject({ ok: false, error: expect.stringMatching(/one import takes at most 900 KB/) });
    expect(state.reads).toBe(0);
    expect(state.writes).toEqual([]);
    expect(state.rpcs).toEqual([]);
  });

  it('the file itself may be sent instead of its text', async () => {
    const fd = new FormData();
    fd.set('file', new File([SAMPLE], FILENAME, { type: 'text/csv' }));
    const r = await previewAppointmentImport(fd);
    expect(r).toMatchObject({ ok: true, preview: { filename: FILENAME, rowCount: 8 } });
    const huge = new FormData();
    huge.set('file', new File(['x'.repeat(MAX_IMPORT_BYTES + 1)], 'huge.csv'));
    expect(await previewAppointmentImport(huge)).toMatchObject({ ok: false, error: expect.stringMatching(/900 KB/) });
    expect(await previewAppointmentImport(new FormData())).toMatchObject({ ok: false, error: 'Choose the CSV file to import.' });
  });

  it('more than 5,000 appointments is refused', async () => {
    const header = SAMPLE.split(/\r?\n/)[0]!.replace(/^﻿/, '');
    const rows = Array.from({ length: 5001 }, (_, i) => `${i + 1},,Evaluation,,12/1/2026 9:00:00 AM,,,,,P ${i},,,,,,,,,,,,,,,,`);
    const text = [header, ...rows].join('\n');
    expect(await previewAppointmentImport(previewForm(text))).toMatchObject({ ok: false, error: expect.stringMatching(/5,001 appointments; one import takes at most 5,000/) });
    expect(await saveAppointmentImport(saveInput({ text }))).toMatchObject({ ok: false, error: expect.stringMatching(/5,001 appointments/) });
    expect(state.rpcs).toEqual([]);
  });

  it('a file that is not an appointment download shows its problem, and cannot be saved', async () => {
    const bad = 'Name,Phone\nPat Example,555-010-0101\n';
    const p = await previewAppointmentImport(previewForm(bad, 'contacts.csv'));
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.preview.rowCount).toBe(0);
    expect(p.preview.problems).toEqual([{ line: 1, message: expect.stringMatching(/^This is not a ServiceMinder appointment download: it has no Id, Service and ScheduledStart columns/) }]);
    expect(p.preview.cannotSave).toMatch(/^No appointment in this file could be read/);
    // An empty import would mark every appointment in the window removed: refused.
    expect(await saveAppointmentImport(saveInput({ text: bad }))).toMatchObject({ ok: false, error: 'No appointment in this file could be read, so nothing was imported.' });
    expect(state.writes).toEqual([]);
    expect(state.rpcs).toEqual([]);
  });

  it('bad rows are listed with their spreadsheet row; the good ones are still previewed', async () => {
    const lines = SAMPLE.split(/\r?\n/);
    const text = [...lines.slice(0, 3), '90099,,Evaluation,,not a date,,,,,Broken Example,,,,,,,,,,,,,,,,', ...lines.slice(3)].join('\n');
    const r = await previewAppointmentImport(previewForm(text));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.preview.rowCount).toBe(8);
    expect(r.preview.problems.find((x) => x.line === 4)?.message).toMatch(/^Broken Example: appointment 90099 starts at "not a date"/);
  });
});

describe('the preview against what is stored', () => {
  /** The row the import would store for an appointment of the sample, as the database would hold it. */
  const plannedRow = (externalId: string) => {
    const parse = parseServiceMinderExport(SAMPLE, { timeZone: NY });
    const team: ProfileLite[] = PROFILES.map((p) => ({ id: p.id, fullName: p.full_name, role: p.role as ProfileLite['role'], active: true }));
    const members = [
      { crewId: CREW_A, profileId: id(4) },
      { crewId: CREW_A, profileId: id(5) },
    ];
    const plan = applyMappings(parse, NO_SETTINGS, team, members, [{ id: CREW_A, name: 'Crew A', active: true }]);
    return plan.rows.find((r) => r.row.external_id === externalId)!.row;
  };

  it('counts unchanged, updated and removed as the import will', async () => {
    state.tables.appointments = [
      { ...plannedRow('90001'), id: 'b7000000-0000-0000-0000-000000000001', source: SOURCE, status: 'scheduled' },
      { ...plannedRow('90002'), id: 'b7000000-0000-0000-0000-000000000002', source: SOURCE, status: 'scheduled', notes: 'Older notes' },
      // Booked before for Dec 10, not in this file: marked removed.
      { ...plannedRow('90005'), id: 'b7000000-0000-0000-0000-000000000003', external_id: '89999', customer_name: 'Gone Example', source: SOURCE, status: 'scheduled', starts_at: '2026-12-10T15:00:00.000Z' },
      // Another source's appointment on the same day is left alone.
      { ...plannedRow('90005'), id: 'b7000000-0000-0000-0000-000000000004', external_id: '77777', source: 'calendar', status: 'scheduled', starts_at: '2026-12-10T16:00:00.000Z' },
    ];
    const r = await previewAppointmentImport(previewForm(SAMPLE, FILENAME, { window: DECEMBER }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.preview.counts).toEqual({ added: 6, updated: 1, unchanged: 1, removed: 1 });
    expect(r.preview.removed.map((x) => x.customer)).toEqual(['Gone Example']);
    // A smaller window leaves Dec 10 alone.
    const small = await previewAppointmentImport(previewForm(SAMPLE, FILENAME, { window: { start: '2026-12-01', end: '2026-12-07' } }));
    expect(small).toMatchObject({ ok: true, preview: { counts: { removed: 0 }, windowFrom: 'chosen' } });
  });

  it('applies the choices made in the preview', async () => {
    const r = await previewAppointmentImport(previewForm(SAMPLE, FILENAME, { services: { Evaluation: 'other' }, people: { 'Morgan Sample': id(1) } }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.preview.services.find((s) => s.name === 'Evaluation')).toMatchObject({ kind: 'other', saved: true });
    expect(r.preview.rows.find((x) => x.externalId === '90002')).toMatchObject({ kind: 'other', assigned: 'Riley' });
    expect(state.writes).toEqual([]);
  });

  it('a read that fails is said, never counted as nothing stored', async () => {
    state.readErrors.appointments = { message: 'permission denied for table appointments', code: '42501' };
    expect(await previewAppointmentImport(previewForm())).toMatchObject({ ok: false, error: expect.stringMatching(/^Loading the stored appointments failed/) });
    state.readErrors = { profiles: { message: 'timeout' } };
    expect(await previewAppointmentImport(previewForm())).toMatchObject({ ok: false, error: 'Loading the team failed: timeout' });
  });

  it('refuses choices that are not choices', async () => {
    const fd = previewForm();
    fd.set('choices', '{"services":{"Evaluation":"meeting"}}');
    expect(await previewAppointmentImport(fd)).toMatchObject({ ok: false, error: expect.stringContaining('Estimate visit, Install or Other') });
  });
});

describe('saving', () => {
  it('saves the changed choices with the user client, then imports the file read again', async () => {
    const r = await saveAppointmentImport(saveInput());
    expect(r).toEqual({ ok: true, message: 'Imported 8 appointments: 8 added · 0 updated · 0 unchanged · 0 removed.', counts: { added: 8, updated: 0, unchanged: 0, removed: 0 }, rowCount: 8, at: expect.any(Number) });

    const byTable = Object.fromEntries(state.writes.map((w) => [`${w.table}:${w.op}`, w.rows]));
    expect(byTable['appointment_service_kinds:upsert']).toEqual([
      { name: 'Evaluation', kind: 'estimate' },
      { name: 'Residential Retrofit', kind: 'install' },
    ]);
    // Morgan Sample: nobody on the team and nobody chosen, so not saved (asked again next time).
    expect((byTable['appointment_people:upsert'] as Array<{ name: string }>).map((p) => p.name).sort()).toEqual([
      'Blake Installer',
      'Jamie Office',
      'Kendall Crewman',
      'Riley Tester',
      'Taylor Fieldhand',
    ]);
    // Every part's choice, shown ones too (kept for the next file).
    expect(byTable['appointment_hidden_parts:upsert']).toEqual([
      { name: 'Sales', hidden: true },
      { name: 'Closed Cell 2" LP', hidden: false },
      { name: 'Air Sealing', hidden: false },
      { name: 'Fall Rebate', hidden: true },
      { name: 'Open Cell 5.5" Wall', hidden: false },
      { name: 'Tax Credit Paperwork', hidden: true },
    ]);

    expect(state.rpcs).toHaveLength(1);
    const { fn, args } = state.rpcs[0]!;
    expect(fn).toBe('import_appointments');
    expect(args.p_import).toMatchObject({ source: 'serviceminder', filename: FILENAME, window_start: '2026-12-01', window_end: '2026-12-31', tz: 'America/New_York' });
    const rows = args.p_rows as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(8);
    const install = rows.find((x) => x.external_id === '90003')!;
    expect(install).toMatchObject({ kind: 'install', crew_id: CREW_A, starts_at: '2026-12-02T12:00:00.000Z' });
    // Crews see the material, counted; never the deposit, the rebate or the sales line.
    expect(install.crew_parts).toEqual(['Closed Cell 2" LP ×3', 'Air Sealing']);
    expect(rows.find((x) => x.external_id === '90001')).toMatchObject({ kind: 'estimate', assigned_profile_id: id(1) });
    expect(Object.keys(install)).not.toContain('estimate_id');
    expect(state.revalidated).toEqual(['/appointments', '/appointments/import']);
  });

  it('takes the form the screen sends: the text as it is, the choices as JSON', async () => {
    const { text, filename, ...choices } = saveInput() as unknown as Record<string, unknown>;
    const fd = new FormData();
    fd.set('text', text as string);
    fd.set('filename', filename as string);
    fd.set('choices', JSON.stringify(choices));
    expect(await saveAppointmentImport(fd)).toMatchObject({ ok: true, counts: { added: 8 } });
    expect(state.rpcs).toHaveLength(1);
    const bad = new FormData();
    bad.set('text', SAMPLE);
    bad.set('choices', 'not json');
    expect(await saveAppointmentImport(bad)).toMatchObject({ ok: false });
    expect(state.rpcs).toHaveLength(1);
  });

  it('never takes rows from the browser: only the file is read', async () => {
    const r = await saveAppointmentImport({ ...saveInput(), rows: [{ external_id: 'forged', service: 'Evaluation' }] } as never);
    expect(r.ok).toBe(true);
    expect((state.rpcs[0]!.args.p_rows as Array<{ external_id: string }>).map((x) => x.external_id)).not.toContain('forged');
  });

  it('saving the same choices again writes no choices', async () => {
    state.tables.appointment_service_kinds = [
      { name: 'Evaluation', kind: 'estimate' },
      { name: 'Residential Retrofit', kind: 'install' },
    ];
    state.tables.appointment_people = [
      { name: 'Riley Tester', profile_id: id(1) },
      { name: 'Kendall Crewman', profile_id: id(4) },
      { name: 'Blake Installer', profile_id: id(5) },
      { name: 'Taylor Fieldhand', profile_id: id(6) },
      { name: 'Jamie Office', profile_id: id(3) },
    ];
    state.tables.appointment_hidden_parts = [
      { name: 'Sales', hidden: true },
      { name: 'Closed Cell 2" LP', hidden: false },
      { name: 'Air Sealing', hidden: false },
      { name: 'Fall Rebate', hidden: true },
      { name: 'Open Cell 5.5" Wall', hidden: false },
      { name: 'Tax Credit Paperwork', hidden: true },
    ];
    expect(await saveAppointmentImport(saveInput())).toMatchObject({ ok: true });
    expect(state.writes).toEqual([]);
    expect(state.rpcs).toHaveLength(1);
  });

  it('a changed mapping is saved and used for this import', async () => {
    const r = await saveAppointmentImport(saveInput({ services: { Evaluation: 'other', 'Residential Retrofit': 'install' }, hiddenParts: ['Sales', 'Fall Rebate', 'Tax Credit Paperwork', 'Air Sealing'] }));
    expect(r.ok).toBe(true);
    const rows = state.rpcs[0]!.args.p_rows as Array<Record<string, unknown>>;
    expect(rows.find((x) => x.external_id === '90001')).toMatchObject({ kind: 'other' });
    expect(rows.find((x) => x.external_id === '90003')!.crew_parts).toEqual(['Closed Cell 2" LP ×3']);
  });

  /** The recorded writes, applied to the stand-in tables as the database would (a new part row is hidden by default). */
  function applyWrites() {
    for (const w of state.writes) {
      const rows = (state.tables[w.table] ??= []);
      if (w.op === 'upsert') {
        for (const r of w.rows as Row[]) {
          const i = rows.findIndex((x) => x.name === r.name);
          const next = { ...(w.table === 'appointment_hidden_parts' ? { hidden: true } : {}), ...(i === -1 ? {} : rows[i]), ...r };
          if (i === -1) rows.push(next);
          else rows[i] = next;
        }
      } else state.tables[w.table] = rows.filter((x) => !(w.rows as string[]).includes(x.name as string));
    }
    state.writes = [];
  }
  const partsOf = async () => {
    const p = await previewAppointmentImport(previewForm());
    if (!p.ok) throw new Error(p.error);
    return Object.fromEntries(p.preview.parts.map((x) => [x.name, x.hidden]));
  };

  it('showing every part to crews is kept for the next file (nothing hidden is a choice too)', async () => {
    expect(await saveAppointmentImport(saveInput({ hiddenParts: [] }))).toMatchObject({ ok: true });
    applyWrites();
    expect(await partsOf()).toEqual({
      Sales: false,
      'Closed Cell 2" LP': false,
      'Air Sealing': false,
      'Fall Rebate': false,
      'Open Cell 5.5" Wall': false,
      'Tax Credit Paperwork': false,
    });
    // Saving the same file again with what the preview shows: the crews keep every part.
    state.rpcs = [];
    expect(await saveAppointmentImport(saveInput({ hiddenParts: [] }))).toMatchObject({ ok: true });
    expect(state.writes).toEqual([]);
    expect((state.rpcs[0]!.args.p_rows as Array<Record<string, unknown>>).find((x) => x.external_id === '90003')!.crew_parts).toEqual([
      'Closed Cell 2" LP ×3',
      'Air Sealing',
      'Fall Rebate',
      'Sales',
    ]);
  });

  it('showing the last hidden part is kept too', async () => {
    state.tables.appointment_hidden_parts = [{ name: 'Sales', hidden: true }];
    expect(await saveAppointmentImport(saveInput({ hiddenParts: [] }))).toMatchObject({ ok: true });
    applyWrites();
    expect(await partsOf()).toMatchObject({ Sales: false, 'Fall Rebate': false, 'Tax Credit Paperwork': false });
  });

  it('a part never chosen about starts hidden when it is about money, whatever else is saved; a part shown on purpose stays shown', async () => {
    // Saved from an earlier file: Sales hidden, Fall Rebate shown on purpose. Tax Credit Paperwork is new.
    state.tables.appointment_hidden_parts = [
      { name: 'Sales', hidden: true },
      { name: 'Fall Rebate', hidden: false },
    ];
    expect(await partsOf()).toEqual({
      Sales: true,
      'Closed Cell 2" LP': false,
      'Air Sealing': false,
      'Fall Rebate': false,
      'Open Cell 5.5" Wall': false,
      'Tax Credit Paperwork': true,
    });
  });

  it('refuses a bad window or a team member who is no longer on the team, writing nothing', async () => {
    expect(await saveAppointmentImport(saveInput({ window: { start: '2026-12-31', end: '2026-12-01' } }))).toMatchObject({
      ok: false,
      error: expect.stringContaining('The last day is before the first day'),
    });
    expect(await saveAppointmentImport(saveInput({ people: { 'Riley Tester': id(99) } }))).toMatchObject({
      ok: false,
      error: 'The team member chosen for Riley Tester is no longer on the team. Choose again, then save.',
    });
    expect(state.writes).toEqual([]);
    expect(state.rpcs).toEqual([]);
  });

  it('says what the database refused, and that nothing was imported', async () => {
    state.rpcAnswer = { data: null, error: { code: '42501', message: 'only the office or the owner can import appointments' } };
    expect(await saveAppointmentImport(saveInput())).toMatchObject({ ok: false, error: NOT_STAFF });
    state.rpcAnswer = { data: null, error: { code: '22023', message: 'appointment 90001 is listed twice' } };
    expect(await saveAppointmentImport(saveInput())).toMatchObject({ ok: false, error: 'The import was refused: appointment 90001 is listed twice. Nothing was imported.' });
    expect(state.revalidated).toEqual([]);
  });
});
