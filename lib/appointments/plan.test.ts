import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  applyMappings,
  CANONICAL_FIELDS,
  canonicalContent,
  crewPartsWithCounts,
  defaultHiddenParts,
  diffAgainstExisting,
  EXISTING_APPOINTMENT_COLUMNS,
  existingAppointmentSchema,
  formatCrewPart,
  guessKind,
  hiddenPartNames,
  importHeader,
  importWindowSchema,
  matchPerson,
  monthInFilename,
  NO_SETTINGS,
  parseCrewPart,
  resolveCrew,
  resolveService,
  suggestWindow,
  type AppointmentImportRow,
  type CrewLite,
  type CrewMemberLite,
  type ImportSettings,
  type KeptMapping,
  type ProfileLite,
} from './plan';
import { parseServiceMinderExport, SOURCE } from './serviceminder';

const NY = 'America/New_York';
const SAMPLE = fs.readFileSync(path.join(process.cwd(), 'lib', 'appointments', '__fixtures__', 'serviceminder-sample.csv'), 'utf8');
const parsed = parseServiceMinderExport(SAMPLE, { timeZone: NY });

// A made-up team. Ids use this feature's test prefixes.
const id = (n: number) => `a7000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const RILEY: ProfileLite = { id: id(1), fullName: 'Riley', role: 'estimator', active: true };
const AVERY: ProfileLite = { id: id(2), fullName: 'Avery', role: 'estimator', active: true };
const JAMIE: ProfileLite = { id: id(3), fullName: 'Jamie', role: 'office', active: true };
const KENDALL: ProfileLite = { id: id(4), fullName: 'Kendall', role: 'crew', active: true };
const BLAKE: ProfileLite = { id: id(5), fullName: 'Blake', role: 'crew', active: true };
const TAYLOR: ProfileLite = { id: id(6), fullName: 'Taylor', role: 'crew', active: true };
const OWNER: ProfileLite = { id: id(7), fullName: 'Quinn Owner', role: 'owner', active: true };
const FORMER: ProfileLite = { id: id(8), fullName: 'Morgan', role: 'estimator', active: false };
const TEAM = [RILEY, AVERY, JAMIE, KENDALL, BLAKE, TAYLOR, OWNER, FORMER];

const CREW_A: CrewLite = { id: 'c7000000-0000-0000-0000-000000000001', name: 'Crew A', active: true };
const CREW_B: CrewLite = { id: 'c7000000-0000-0000-0000-000000000002', name: 'Crew B', active: true };
const CREWS = [CREW_A, CREW_B];
const MEMBERS: CrewMemberLite[] = [
  { crewId: CREW_A.id, profileId: KENDALL.id },
  { crewId: CREW_A.id, profileId: BLAKE.id },
  { crewId: CREW_B.id, profileId: TAYLOR.id },
  // The office person is on crew B's list too: only crew-role people count.
  { crewId: CREW_B.id, profileId: JAMIE.id },
];

const settings = (s: Partial<ImportSettings> = {}): ImportSettings => ({ ...NO_SETTINGS, ...s });
const planOf = (s: ImportSettings = NO_SETTINGS) => applyMappings(parsed, s, TEAM, MEMBERS, CREWS);
const rowOf = (plan: ReturnType<typeof planOf>, externalId: string) => plan.rows.find((r) => r.row.external_id === externalId)!;

describe('guessKind', () => {
  it('guesses from generic words only', () => {
    for (const s of ['Evaluation', 'Free Estimate', 'Home Energy Assessment', 'Attic Inspection', 'Consultation', 'Quote visit']) expect(guessKind(s), s).toBe('estimate');
    for (const s of ['Residential Retrofit', 'Attic Install', 'Installation', 'Job', 'Project day']) expect(guessKind(s), s).toBe('install');
    for (const s of ['Warranty Visit', 'Follow-up call', '']) expect(guessKind(s), s).toBe('other');
  });

  it('is overridden by a saved kind (matched ignoring case and spaces)', () => {
    expect(resolveService('Evaluation')).toEqual({ name: 'Evaluation', kind: 'estimate', saved: false, guess: 'estimate' });
    expect(resolveService('Evaluation', settings({ services: { ' evaluation ': 'other' } }))).toEqual({
      name: 'Evaluation',
      kind: 'other',
      saved: true,
      guess: 'estimate',
    });
    expect(resolveService('Warranty Visit', settings({ services: { 'Warranty Visit': 'install' } })).kind).toBe('install');
    // A stored value that is not a kind is ignored.
    expect(resolveService('Evaluation', settings({ services: { Evaluation: 'meeting' as never } })).saved).toBe(false);
  });
});

describe('matchPerson', () => {
  it('matches the exact full name, ignoring case and spaces', () => {
    const team = [{ ...RILEY, fullName: 'Riley Tester' }, OWNER];
    expect(matchPerson('riley   TESTER', team)).toEqual({ name: 'riley   TESTER', profileId: RILEY.id, fullName: 'Riley Tester', how: 'exact' });
  });

  it('matches by first name when exactly one active team member has it', () => {
    expect(matchPerson('Kendall Crewman', TEAM)).toMatchObject({ profileId: KENDALL.id, how: 'first-name' });
    expect(matchPerson('Riley Tester', TEAM)).toMatchObject({ profileId: RILEY.id, how: 'first-name', fullName: 'Riley' });
    // A team member with an initial for a last name fits; one with another last name does not.
    expect(matchPerson('Kendall Crewman', [{ ...KENDALL, fullName: 'Kendall C.' }])).toMatchObject({ profileId: KENDALL.id, how: 'first-name' });
    expect(matchPerson('Kendall Crewman', [{ ...KENDALL, fullName: 'Kendall Smith' }])).toMatchObject({ profileId: null, how: 'none' });
    // The file gives a first name only.
    expect(matchPerson('Kendall', [{ ...KENDALL, fullName: 'Kendall Crewman' }])).toMatchObject({ profileId: KENDALL.id, how: 'first-name' });
  });

  it('leaves a name nobody on the team has for the office to pick', () => {
    expect(matchPerson('Morgan Sample', TEAM)).toEqual({ name: 'Morgan Sample', profileId: null, fullName: null, how: 'none' });
    expect(matchPerson('', TEAM)).toMatchObject({ profileId: null, how: 'none' });
  });

  it('never matches an inactive team member', () => {
    expect(matchPerson('Morgan', TEAM)).toMatchObject({ profileId: null, how: 'none' });
    expect(matchPerson('Morgan Sample', [{ ...FORMER, fullName: 'Morgan Sample' }])).toMatchObject({ profileId: null, how: 'none' });
  });

  it('assigns nobody when a first name is ambiguous, on the team or in the file', () => {
    const chris = { id: id(20), fullName: 'Chris', role: 'estimator' as const, active: true };
    const chrisA = { id: id(21), fullName: 'Chris A.', role: 'crew' as const, active: true };
    expect(matchPerson('Chris Adams', [chris, chrisA])).toMatchObject({ profileId: null, how: 'ambiguous' });
    // One Chris on the team but two in the file: either could be them.
    expect(matchPerson('Chris Adams', [chris], NO_SETTINGS, ['Chris Adams', 'Chris Brown'])).toMatchObject({ profileId: null, how: 'ambiguous' });
    expect(matchPerson('Chris Brown', [chris], NO_SETTINGS, ['Chris Adams', 'Chris Brown'])).toMatchObject({ profileId: null, how: 'ambiguous' });
    // The same person written twice is not two people.
    expect(matchPerson('Chris Adams', [chris], NO_SETTINGS, ['Chris Adams', 'chris  adams'])).toMatchObject({ profileId: chris.id, how: 'first-name' });
    // Two team members with the same full name.
    expect(matchPerson('Chris Adams', [{ ...chris, fullName: 'Chris Adams' }, { ...chrisA, fullName: 'chris adams' }])).toMatchObject({
      profileId: null,
      how: 'ambiguous',
    });
    // An exact full name wins over an ambiguous first name.
    expect(matchPerson('Chris Adams', [{ ...chris, fullName: 'Chris Adams' }, chrisA])).toMatchObject({ profileId: chris.id, how: 'exact' });
  });

  it('does not guess by first name a team member already saved as someone else (another person with that first name)', () => {
    // Last month "Kendall Crewman" was saved as Kendall; this month's file names "Kendall Rogers",
    // who is not on the team: the office chooses, the install does not go to Kendall's crew.
    const s = settings({ people: { 'Kendall Crewman': KENDALL.id } });
    expect(matchPerson('Kendall Rogers', TEAM, s, ['Kendall Rogers'])).toEqual({ name: 'Kendall Rogers', profileId: null, fullName: null, how: 'ambiguous' });
    // The saved name is still that team member; a first name nobody is saved for still matches.
    expect(matchPerson('Kendall Crewman', TEAM, s)).toMatchObject({ profileId: KENDALL.id, how: 'saved' });
    expect(matchPerson('Blake Installer', TEAM, s)).toMatchObject({ profileId: BLAKE.id, how: 'first-name' });
    // Saved as nobody is no claim on a team member.
    expect(matchPerson('Kendall Rogers', TEAM, settings({ people: { 'Kendall Crewman': null } }))).toMatchObject({ profileId: KENDALL.id, how: 'first-name' });
    // In a plan: the install is left without a crew for the office to decide.
    const file = SAMPLE.replace(/Kendall Crewman,Blake Installer/, 'Kendall Rogers,');
    const plan = applyMappings(parseServiceMinderExport(file, { timeZone: NY }), s, TEAM, MEMBERS, CREWS);
    expect(plan.rows.find((r) => r.row.external_id === '90003')!.row).toMatchObject({ assigned_profile_id: null, crew_id: null });
  });

  it('uses the saved choice first: a team member, or deliberately nobody', () => {
    expect(matchPerson('Morgan Sample', TEAM, settings({ people: { 'Morgan Sample': AVERY.id } }))).toEqual({
      name: 'Morgan Sample',
      profileId: AVERY.id,
      fullName: 'Avery',
      how: 'saved',
    });
    expect(matchPerson('Riley Tester', TEAM, settings({ people: { 'riley tester': null } }))).toEqual({
      name: 'Riley Tester',
      profileId: null,
      fullName: null,
      how: 'saved',
    });
    // Saved to someone no longer on the team (deleted): matched again.
    expect(matchPerson('Riley Tester', TEAM, settings({ people: { 'Riley Tester': id(99) } }))).toMatchObject({ profileId: RILEY.id, how: 'first-name' });
    // A saved choice may name an inactive team member: the office chose it.
    expect(matchPerson('Morgan Sample', TEAM, settings({ people: { 'Morgan Sample': FORMER.id } }))).toMatchObject({ profileId: FORMER.id, how: 'saved' });
  });
});

describe('resolveCrew', () => {
  it('picks the crew most of the crew members on the install belong to', () => {
    expect(resolveCrew([KENDALL.id, BLAKE.id], MEMBERS, TEAM)).toEqual({ crewId: CREW_A.id, how: 'majority' });
    expect(resolveCrew([KENDALL.id, TAYLOR.id, BLAKE.id], MEMBERS, TEAM)).toEqual({ crewId: CREW_A.id, how: 'majority' });
    expect(resolveCrew([TAYLOR.id], MEMBERS, TEAM)).toEqual({ crewId: CREW_B.id, how: 'majority' });
  });

  it('gives no crew on a tie', () => {
    expect(resolveCrew([KENDALL.id, TAYLOR.id], MEMBERS, TEAM)).toEqual({ crewId: null, how: 'tie' });
    // The office person on crew B's list does not break the tie: only crew-role people count.
    expect(resolveCrew([JAMIE.id, KENDALL.id, TAYLOR.id], MEMBERS, TEAM)).toEqual({ crewId: null, how: 'tie' });
  });

  it('gives no crew when nobody on it is a crew member', () => {
    expect(resolveCrew([], MEMBERS, TEAM)).toEqual({ crewId: null, how: 'none' });
    expect(resolveCrew([null, null], MEMBERS, TEAM)).toEqual({ crewId: null, how: 'none' });
    expect(resolveCrew([JAMIE.id, RILEY.id], MEMBERS, TEAM)).toEqual({ crewId: null, how: 'none' });
    // A crew-role person on no crew.
    expect(resolveCrew([KENDALL.id], [], TEAM)).toEqual({ crewId: null, how: 'none' });
  });

  it('counts a person once, and only active crews in the list when one is given', () => {
    expect(resolveCrew([KENDALL.id, KENDALL.id, TAYLOR.id], MEMBERS, TEAM)).toEqual({ crewId: null, how: 'tie' });
    expect(resolveCrew([KENDALL.id, TAYLOR.id], MEMBERS, TEAM, [{ ...CREW_A, active: false }, CREW_B])).toEqual({ crewId: CREW_B.id, how: 'majority' });
    expect(resolveCrew([KENDALL.id], MEMBERS, TEAM, [CREW_B])).toEqual({ crewId: null, how: 'none' });
  });
});

describe('parts crews see', () => {
  it('hides money lines by default', () => {
    const names = [
      'Sales',
      'Fall Rebate',
      'Discount 10%',
      'Permit Fee',
      'Deposit',
      'Sales Tax',
      'Tax Credit Paperwork',
      'Financing',
      'Payment Plan',
      'Store Credit',
      'Closed Cell 2" LP',
      'Air Sealing',
      'Batts R-19',
      'sales',
    ];
    expect(defaultHiddenParts(names)).toEqual([
      'Sales',
      'Fall Rebate',
      'Discount 10%',
      'Permit Fee',
      'Deposit',
      'Sales Tax',
      'Tax Credit Paperwork',
      'Financing',
      'Payment Plan',
      'Store Credit',
    ]);
  });

  it("uses the preview's list instead of the defaults when it sends one", () => {
    const names = ['Sales', 'Air Sealing', 'Fall Rebate'];
    expect(hiddenPartNames(names)).toEqual(['Sales', 'Fall Rebate']);
    expect(hiddenPartNames(names, settings({ hiddenParts: [] }))).toEqual([]);
    expect(hiddenPartNames(names, settings({ hiddenParts: ['air  sealing', 'Not In File'] }))).toEqual(['Air Sealing']);
  });

  it('uses each saved choice, and the defaults for a part never chosen about, whatever else is saved', () => {
    const names = ['Sales', 'Air Sealing', 'Fall Rebate', 'Spring Rebate', 'Processing Fee', 'Ladder'];
    // Sales hidden, Fall Rebate shown on purpose, Ladder hidden: the new money lines start hidden.
    const s = settings({ parts: { sales: true, 'Fall Rebate': false, Ladder: true } });
    expect(hiddenPartNames(names, s)).toEqual(['Sales', 'Spring Rebate', 'Processing Fee', 'Ladder']);
    // Everything shown on purpose: nothing hidden, the money words included.
    expect(hiddenPartNames(['Sales', 'Fall Rebate'], settings({ parts: { Sales: false, 'Fall Rebate': false } }))).toEqual([]);
  });

  it('collapses repeats with counts in first-seen order, leaving hidden parts out', () => {
    expect(crewPartsWithCounts(['Closed Cell 2" LP', 'Sales', 'Closed Cell 2" LP', 'Air Sealing', 'closed cell 2"  lp', 'Sales'], ['sales'])).toEqual([
      { name: 'Closed Cell 2" LP', count: 3 },
      { name: 'Air Sealing', count: 1 },
    ]);
    expect(crewPartsWithCounts([])).toEqual([]);
    expect(crewPartsWithCounts(['', '  '])).toEqual([]);
  });

  it('writes a part with its count and reads it back', () => {
    expect(formatCrewPart({ name: 'Closed Cell 2" LP', count: 3 })).toBe('Closed Cell 2" LP ×3');
    expect(formatCrewPart({ name: 'Air Sealing', count: 1 })).toBe('Air Sealing');
    expect(parseCrewPart('Closed Cell 2" LP ×3')).toEqual({ name: 'Closed Cell 2" LP', count: 3 });
    expect(parseCrewPart('Air Sealing')).toEqual({ name: 'Air Sealing', count: 1 });
    expect(parseCrewPart('  Air   Sealing ×12 ')).toEqual({ name: 'Air Sealing', count: 12 });
    expect(parseCrewPart('×3')).toEqual({ name: '×3', count: 1 });
    expect(parseCrewPart('Thing ×0')).toEqual({ name: 'Thing ×0', count: 1 });
    fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom('a', 'B', ' ', '"', '×', '1', '-') }), fc.integer({ min: 1, max: 99 }), (raw, count) => {
        const name = raw.replace(/\s+/g, ' ').trim();
        fc.pre(name !== '' && !/×\s*\d+$/.test(name));
        expect(parseCrewPart(formatCrewPart({ name, count }))).toEqual({ name, count });
      }),
      { numRuns: 300 },
    );
  });
});

describe('applyMappings: the synthetic download with nothing saved', () => {
  const plan = planOf();

  it('guesses each service\'s kind and matches people by first name', () => {
    expect(plan.services).toEqual([
      { name: 'Evaluation', kind: 'estimate', saved: false, guess: 'estimate' },
      { name: 'Residential Retrofit', kind: 'install', saved: false, guess: 'install' },
    ]);
    expect(plan.people.map((p) => [p.name, p.fullName, p.how])).toEqual([
      ['Riley Tester', 'Riley', 'first-name'],
      ['Morgan Sample', null, 'none'],
      ['Kendall Crewman', 'Kendall', 'first-name'],
      ['Blake Installer', 'Blake', 'first-name'],
      ['Taylor Fieldhand', 'Taylor', 'first-name'],
      ['Jamie Office', 'Jamie', 'first-name'],
    ]);
  });

  it('assigns estimate visits to the matched estimator, or nobody', () => {
    expect(rowOf(plan, '90001')).toMatchObject({ assignedName: 'Riley', crewHow: null, crewName: null, kindSaved: false });
    expect(rowOf(plan, '90001').row).toMatchObject({ kind: 'estimate', assigned_profile_id: RILEY.id, crew_id: null, crew_parts: [] });
    expect(rowOf(plan, '90002').row).toMatchObject({ kind: 'estimate', assigned_profile_id: null });
  });

  it('gives installs their crew and the parts crews see, with counts', () => {
    const r3 = rowOf(plan, '90003');
    expect(r3).toMatchObject({ crewName: 'Crew A', crewHow: 'majority', assignedName: 'Kendall' });
    expect(r3.row).toMatchObject({
      kind: 'install',
      crew_id: CREW_A.id,
      assigned_profile_id: KENDALL.id,
      parts: ['Closed Cell 2" LP', 'Closed Cell 2" LP', 'Closed Cell 2" LP', 'Air Sealing', 'Fall Rebate', 'Sales'],
      crew_parts: ['Closed Cell 2" LP ×3', 'Air Sealing'],
    });
    const r4 = rowOf(plan, '90004');
    expect(r4.row).toMatchObject({ crew_id: CREW_A.id, crew_parts: ['Open Cell 5.5" Wall ×2'] });
  });

  it('gives an install split evenly between crews no crew, with a problem', () => {
    const r6 = rowOf(plan, '90006');
    expect(r6).toMatchObject({ crewName: null, crewHow: 'tie' });
    expect(r6.row.crew_id).toBeNull();
    expect(plan.problems).toEqual([
      {
        line: 7,
        message:
          'No crew for Drew Sample on Mon, Dec 7: the people on it (Jamie Office, Kendall Crewman, Taylor Fieldhand) are on different crews in equal numbers. Crews will not see it until it has one.',
      },
    ]);
  });

  it('lists every part with whether crews see it', () => {
    expect(plan.parts).toEqual([
      { name: 'Sales', hidden: true, defaultHidden: true },
      { name: 'Closed Cell 2" LP', hidden: false, defaultHidden: false },
      { name: 'Air Sealing', hidden: false, defaultHidden: false },
      { name: 'Fall Rebate', hidden: true, defaultHidden: true },
      { name: 'Open Cell 5.5" Wall', hidden: false, defaultHidden: false },
      { name: 'Tax Credit Paperwork', hidden: true, defaultHidden: true },
    ]);
  });

  it('copies every imported field into the row, under the table\'s column names', () => {
    const r3 = rowOf(plan, '90003');
    expect(r3.line).toBe(4);
    expect(r3.localDay).toBe('2026-12-02');
    expect(r3.row).toEqual<AppointmentImportRow>({
      external_id: '90003',
      external_contact_id: 'C503',
      service: 'Residential Retrofit',
      kind: 'install',
      starts_at: '2026-12-02T12:00:00.000Z',
      duration_minutes: 1440,
      duration_text: '1 day',
      timeframe: '7:00 AM - 7:30 AM',
      customer_name: 'Alex Sample',
      email: 'alex.sample@example.com',
      phone: '(555) 010-0103',
      street: '56 Imaginary Rd',
      street2: null,
      city: 'Testville',
      state: 'PA',
      zip: '19001',
      parts: ['Closed Cell 2" LP', 'Closed Cell 2" LP', 'Closed Cell 2" LP', 'Air Sealing', 'Fall Rebate', 'Sales'],
      crew_parts: ['Closed Cell 2" LP ×3', 'Air Sealing'],
      agent_name: 'Kendall Crewman',
      additional_agents: ['Blake Installer'],
      assigned_profile_id: KENDALL.id,
      crew_id: CREW_A.id,
      notes: 'Customer paid a $1,200 deposit (about $450 left).\nTotal 450.00 due at the end, bring the invoice.',
      flash_message: 'Dog in yard - use the side gate',
      constraints_text: 'Mornings only',
      custom_fields: { 'How did you hear about us?': 'Online search', 'Attic access': 'Pull-down stairs' },
    });
  });

  it('never sends the import\'s own columns: source, status, estimate_id, content_hash', () => {
    for (const p of plan.rows) {
      for (const k of ['source', 'status', 'estimate_id', 'content_hash', 'last_import_id', 'id']) expect(p.row).not.toHaveProperty(k);
    }
  });
});

describe('applyMappings: saved choices win', () => {
  it('uses the saved kind, person and hidden parts', () => {
    const plan = planOf(
      settings({
        services: { 'Residential Retrofit': 'other' },
        people: { 'Morgan Sample': AVERY.id, 'Riley Tester': null },
        hiddenParts: ['Air Sealing'],
      }),
    );
    expect(plan.services[1]).toEqual({ name: 'Residential Retrofit', kind: 'other', saved: true, guess: 'install' });
    expect(rowOf(plan, '90002')).toMatchObject({ assignedName: 'Avery' });
    expect(rowOf(plan, '90002').row.assigned_profile_id).toBe(AVERY.id);
    expect(rowOf(plan, '90001').row.assigned_profile_id).toBeNull();
    // Not installs any more: no crew, no crew parts, no crew problems.
    expect(rowOf(plan, '90003')).toMatchObject({ crewHow: null, kindSaved: true });
    expect(rowOf(plan, '90003').row).toMatchObject({ kind: 'other', crew_id: null, crew_parts: [] });
    expect(plan.problems).toEqual([]);
    expect(plan.parts.filter((p) => p.hidden).map((p) => p.name)).toEqual(['Air Sealing']);
  });

  it('shows crews every part when the saved list is empty', () => {
    const plan = planOf(settings({ hiddenParts: [] }));
    expect(rowOf(plan, '90003').row.crew_parts).toEqual(['Closed Cell 2" LP ×3', 'Air Sealing', 'Fall Rebate', 'Sales']);
  });

  it('resolves a tie once the office says who is who', () => {
    // Jamie Office saved as nobody, Taylor as nobody: crew A by Kendall alone.
    const plan = planOf(settings({ people: { 'Taylor Fieldhand': null } }));
    expect(rowOf(plan, '90006').row.crew_id).toBe(CREW_A.id);
    expect(plan.problems).toEqual([]);
  });

  it('reports an install with nobody matched to a crew', () => {
    const text = 'Id,Service,ScheduledStart,Name,ServiceAgentName\n5,Attic Install,12/2/2026 8:00:00 AM,Pat Example,Morgan Sample\n6,Attic Install,12/2/2026 9:00:00 AM,,\n';
    const plan = applyMappings(parseServiceMinderExport(text, { timeZone: NY }), NO_SETTINGS, TEAM, MEMBERS, CREWS);
    expect(plan.problems).toEqual([
      { line: 2, message: 'No crew for Pat Example on Wed, Dec 2: nobody on it (Morgan Sample) is matched to a crew member. Crews will not see it until it has one.' },
      { line: 3, message: 'No crew for appointment 6 on Wed, Dec 2: nobody is on it. Crews will not see it until it has one.' },
    ]);
  });

  it('makes an install service only estimators are on an estimate visit for that estimator', () => {
    const text =
      'Id,Service,ScheduledStart,Name,ServiceAgentName,AdditionalAgents\n' +
      '7,Attic Install,12/9/2026 10:00:00 AM,Pat Example,Riley Sample,\n' +
      '8,Attic Install,12/9/2026 11:00:00 AM,Sam Example,Riley Sample,Avery Sample\n' +
      '9,Attic Install,12/9/2026 8:00:00 AM,Lee Example,Riley Sample,Kendall Sample\n';
    const plan = applyMappings(parseServiceMinderExport(text, { timeZone: NY }), NO_SETTINGS, TEAM, MEMBERS, CREWS);
    expect(rowOf(plan, '7').row).toMatchObject({ kind: 'estimate', assigned_profile_id: RILEY.id, crew_id: null, crew_parts: [] });
    expect(rowOf(plan, '7')).toMatchObject({ crewHow: null, crewName: null });
    expect(rowOf(plan, '8').row).toMatchObject({ kind: 'estimate', assigned_profile_id: RILEY.id, crew_id: null });
    // A crew member on it: still an install, on that crew.
    expect(rowOf(plan, '9').row).toMatchObject({ kind: 'install', crew_id: CREW_A.id });
    expect(plan.problems).toEqual([]);
  });

  it('never decides the kind from data that does not say everyone on it (an automatic update keeps it)', () => {
    // The data has no helpers column: 7 is the estimator's visit, 8 an install the estimator leads.
    const text =
      'Id,Service,ScheduledStart,Name,ServiceAgentName\n' +
      '7,Attic Install,12/9/2026 10:00:00 AM,Pat Example,Riley Sample\n' +
      '8,Attic Install,12/9/2026 11:00:00 AM,Sam Example,Riley Sample\n' +
      '9,Attic Install,12/9/2026 1:00:00 PM,Lee Example,Riley Sample\n';
    const kept = (r: { externalId: string }): KeptMapping | null =>
      r.externalId === '7' ? { kind: 'estimate', peopleUnknown: true } : r.externalId === '8' ? { kind: 'install', peopleUnknown: true } : { peopleUnknown: true };
    const plan = applyMappings(parseServiceMinderExport(text, { timeZone: NY }), NO_SETTINGS, TEAM, MEMBERS, CREWS, kept);
    expect(rowOf(plan, '7').row).toMatchObject({ kind: 'estimate', crew_parts: [] });
    expect(rowOf(plan, '8').row).toMatchObject({ kind: 'install' });
    // New to Koala: the service's kind.
    expect(rowOf(plan, '9').row).toMatchObject({ kind: 'install' });
  });

  it('works without a crew list (crew names unknown)', () => {
    const plan = applyMappings(parsed, NO_SETTINGS, TEAM, MEMBERS);
    expect(rowOf(plan, '90003')).toMatchObject({ crewName: null, crewHow: 'majority' });
    expect(rowOf(plan, '90003').row.crew_id).toBe(CREW_A.id);
  });
});

describe('CANONICAL_FIELDS and canonicalContent', () => {
  const plan = planOf();
  const row = rowOf(plan, '90003').row;

  it('cover every imported field except the key', () => {
    expect([...CANONICAL_FIELDS].sort()).toEqual(Object.keys(row).filter((k) => k !== 'external_id').sort());
    expect(EXISTING_APPOINTMENT_COLUMNS.split(', ')).toEqual(['id', 'source', 'external_id', 'status', ...CANONICAL_FIELDS]);
  });

  it('treat a row as the database gives it back as equal', () => {
    const asStored = {
      ...row,
      starts_at: '2026-12-02T12:00:00+00:00',
      custom_fields: { 'Attic access': 'Pull-down stairs', 'How did you hear about us?': 'Online search' },
      assigned_profile_id: row.assigned_profile_id!.toUpperCase(),
      duration_minutes: '1440',
      parts: [...row.parts, null],
    };
    expect(canonicalContent(asStored)).toBe(canonicalContent(row));
    expect(canonicalContent({ ...row, starts_at: '2026-12-02T07:00:00-05:00' })).toBe(canonicalContent(row));
  });

  it('tell apart what the database hash tells apart', () => {
    const base = canonicalContent(row);
    // An empty text is not none; a fraction of a second counts; a number is not its text.
    expect(canonicalContent({ ...row, street2: '' })).not.toBe(base);
    expect(canonicalContent({ ...row, starts_at: '2026-12-02T12:00:00.400Z' })).not.toBe(base);
    expect(canonicalContent({ ...row, custom_fields: { ...row.custom_fields, Count: 3 } })).not.toBe(
      canonicalContent({ ...row, custom_fields: { ...row.custom_fields, Count: '3' } }),
    );
  });

  it('change with any canonical field', () => {
    const base = canonicalContent(row);
    const changes: Partial<AppointmentImportRow> = {
      external_contact_id: 'C999',
      service: 'Other Service',
      kind: 'other',
      starts_at: '2026-12-02T13:00:00.000Z',
      duration_minutes: 60,
      duration_text: '1 hour',
      timeframe: null,
      customer_name: 'Someone Else',
      email: null,
      phone: '(555) 010-9999',
      street: '1 Other St',
      street2: 'Unit 1',
      city: 'Elsewhere',
      state: 'NY',
      zip: '19999',
      parts: ['Sales'],
      crew_parts: [],
      agent_name: 'Riley Tester',
      additional_agents: [],
      assigned_profile_id: RILEY.id,
      crew_id: CREW_B.id,
      notes: 'Changed',
      flash_message: null,
      constraints_text: null,
      custom_fields: {},
    };
    expect(Object.keys(changes).sort()).toEqual([...CANONICAL_FIELDS].sort());
    for (const [k, v] of Object.entries(changes)) expect(canonicalContent({ ...row, [k]: v }), k).not.toBe(base);
    // Order matters in lists (the file's order).
    expect(canonicalContent({ ...row, parts: [...row.parts].reverse() })).not.toBe(base);
  });
});

describe('existingAppointmentSchema', () => {
  it('reads a stored row as the database sends it', () => {
    const r = existingAppointmentSchema.parse({
      id: 'b7000000-0000-0000-0000-000000000001',
      source: SOURCE,
      external_id: '90003',
      status: 'scheduled',
      external_contact_id: null,
      service: 'Residential Retrofit',
      kind: 'install',
      starts_at: '2026-12-02T12:00:00+00:00',
      duration_minutes: '1440',
      duration_text: '1 day',
      timeframe: '',
      customer_name: 'Alex Sample',
      email: null,
      phone: null,
      street: null,
      street2: null,
      city: null,
      state: null,
      zip: null,
      parts: null,
      crew_parts: ['Air Sealing', null],
      agent_name: null,
      additional_agents: [],
      assigned_profile_id: null,
      crew_id: CREW_A.id,
      notes: null,
      flash_message: null,
      constraints_text: null,
      custom_fields: null,
      price: 1200, // a column it does not read is dropped
    });
    expect(r).toMatchObject({ duration_minutes: 1440, timeframe: '', parts: [], crew_parts: ['Air Sealing'], custom_fields: {}, crew_id: CREW_A.id });
    expect(r).not.toHaveProperty('price');
    expect(existingAppointmentSchema.safeParse({ ...r, status: 'deleted' }).success).toBe(false);
  });
});

describe('diffAgainstExisting', () => {
  const plan = planOf();
  const rows = plan.rows.map((p) => p.row);
  const WINDOW = { start: '2026-12-01', end: '2026-12-07' };
  let n = 0;
  const stored = (r: AppointmentImportRow, extra: Record<string, unknown> = {}) => ({
    id: `b7000000-0000-0000-0000-${String(++n).padStart(12, '0')}`,
    source: SOURCE,
    status: 'scheduled' as const,
    ...r,
    ...extra,
  });

  it('counts everything as added when nothing is stored', () => {
    const d = diffAgainstExisting(rows, [], WINDOW, { timeZone: NY });
    expect(d).toMatchObject({ added: 8, updated: 0, unchanged: 0, removed: 0, removedRows: [] });
    expect(Object.values(d.status)).toEqual(Array(8).fill('new'));
  });

  it('counts the same file again as unchanged (import twice changes nothing)', () => {
    const existing = rows.map((r) => stored(r, { starts_at: r.starts_at.replace('.000Z', '+00:00') }));
    expect(diffAgainstExisting(rows, existing, WINDOW, { timeZone: NY })).toMatchObject({ added: 0, updated: 0, unchanged: 8, removed: 0 });
  });

  it('counts a changed row, a mapping change and a removed row coming back as updated', () => {
    const existing = rows.map((r) =>
      r.external_id === '90001'
        ? stored(r, { notes: 'old notes' })
        : r.external_id === '90002'
          ? stored(r, { assigned_profile_id: AVERY.id })
          : r.external_id === '90005'
            ? stored(r, { status: 'removed' })
            : stored(r),
    );
    const d = diffAgainstExisting(rows, existing, WINDOW, { timeZone: NY });
    expect(d).toMatchObject({ added: 0, updated: 3, unchanged: 5, removed: 0 });
    expect(d.status).toMatchObject({ '90001': 'changed', '90002': 'changed', '90005': 'changed', '90003': 'same' });
  });

  it('removes only scheduled rows of the same source, on business days inside the window, that the file does not list', () => {
    const base = rows[0]!;
    const gone = (externalId: string, startsAt: string, extra: Record<string, unknown> = {}) =>
      stored({ ...base, external_id: externalId, starts_at: startsAt }, extra);
    const existing = [
      ...rows.map((r) => stored(r)),
      gone('80001', '2026-12-03T15:00:00.000Z'), // inside: removed
      gone('80002', '2026-12-08T03:00:00.000Z'), // 10 PM on Dec 7 in New York: inside, removed
      gone('80003', '2026-12-01T04:59:00.000Z'), // 11:59 PM on Nov 30 in New York: outside
      gone('80004', '2026-12-08T15:00:00.000Z'), // after the window
      gone('80005', '2026-12-03T15:00:00.000Z', { source: 'calendar' }), // another source
      gone('80006', '2026-12-03T15:00:00.000Z', { status: 'removed' }), // already removed
      gone('80007', '2026-12-01T05:00:00.000Z'), // midnight starting Dec 1: inside
    ];
    const d = diffAgainstExisting(rows, existing, WINDOW, { timeZone: NY });
    expect(d).toMatchObject({ added: 0, updated: 0, unchanged: 8, removed: 3 });
    expect(d.removedRows.map((r) => r.external_id)).toEqual(['80007', '80001', '80002']);
  });

  it('keeps rows of the file outside the window (they are still imported, never removed)', () => {
    const narrow = { start: '2026-12-02', end: '2026-12-02' };
    const existing = rows.map((r) => stored(r));
    expect(diffAgainstExisting(rows, existing, narrow, { timeZone: NY })).toMatchObject({ unchanged: 8, removed: 0 });
    // A smaller file over the same window: the rows it no longer lists inside the window are removed.
    const fewer = rows.filter((r) => r.external_id !== '90003');
    const d = diffAgainstExisting(fewer, existing, narrow, { timeZone: NY });
    expect(d).toMatchObject({ unchanged: 7, removed: 1 });
    expect(d.removedRows[0]!.external_id).toBe('90003');
  });

  it('matches stored rows of another source by nothing, and can diff another source', () => {
    const existing = rows.map((r) => stored(r, { source: 'calendar' }));
    expect(diffAgainstExisting(rows, existing, WINDOW, { timeZone: NY })).toMatchObject({ added: 8, removed: 0 });
    expect(diffAgainstExisting(rows, existing, WINDOW, { timeZone: NY, source: 'calendar' })).toMatchObject({ unchanged: 8 });
  });

  it('counts a repeated external id once', () => {
    expect(diffAgainstExisting([rows[0]!, rows[0]!], [], WINDOW, { timeZone: NY })).toMatchObject({ added: 1 });
  });
});

describe('the window a file speaks for', () => {
  it('reads a month from the file name', () => {
    expect(monthInFilename('Appointments 2026-December.csv')).toEqual({ start: '2026-12-01', end: '2026-12-31' });
    expect(monthInFilename('2026-Feb.csv')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
    expect(monthInFilename('2028-February.csv')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
    expect(monthInFilename('dec_2026.csv')).toEqual({ start: '2026-12-01', end: '2026-12-31' });
    expect(monthInFilename('Sept 2026 export.csv')).toEqual({ start: '2026-09-01', end: '2026-09-30' });
    expect(monthInFilename('2026November.csv')).toEqual({ start: '2026-11-01', end: '2026-11-30' });
    expect(monthInFilename('C:\\Downloads\\2027-january.csv')).toEqual({ start: '2027-01-01', end: '2027-01-31' });
    for (const none of ['appointments-2026-12-01.csv', 'export.csv', 'decorations 2026.csv', 'mayhem.csv', '', null, undefined]) {
      expect(monthInFilename(none), String(none)).toBeNull();
    }
  });

  it('suggests the named month when every appointment is in it, else the first to the last day', () => {
    expect(suggestWindow('2026-December.csv', '2026-12-01', '2026-12-07')).toEqual({ start: '2026-12-01', end: '2026-12-31', from: 'filename' });
    expect(suggestWindow('2026-December.csv', null, null)).toEqual({ start: '2026-12-01', end: '2026-12-31', from: 'filename' });
    expect(suggestWindow('2026-December.csv', '2026-11-30', '2026-12-07')).toEqual({ start: '2026-11-30', end: '2026-12-07', from: 'rows' });
    expect(suggestWindow('export.csv', '2026-12-01', '2026-12-07')).toEqual({ start: '2026-12-01', end: '2026-12-07', from: 'rows' });
    expect(suggestWindow('export.csv', null, null)).toBeNull();
    expect(suggestWindow('sample.csv', parsed.firstDay, parsed.lastDay)).toEqual({ start: '2026-03-08', end: '2026-12-07', from: 'rows' });
  });

  it('checks a window the office typed', () => {
    expect(importWindowSchema.safeParse({ start: '2026-12-01', end: '2026-12-31' }).success).toBe(true);
    expect(importWindowSchema.safeParse({ start: '2026-12-01', end: '2026-12-01' }).success).toBe(true);
    expect(importWindowSchema.safeParse({ start: '2026-12-31', end: '2026-12-01' }).success).toBe(false);
    expect(importWindowSchema.safeParse({ start: '2026-02-30', end: '2026-03-01' }).success).toBe(false);
    expect(importWindowSchema.safeParse({ start: '2026-01-01', end: '2027-03-01' }).success).toBe(false);
    expect(importWindowSchema.safeParse({ start: '2026-01-01' }).success).toBe(false);
  });
});

describe('importHeader', () => {
  it('is the appointment_imports row the database import takes', () => {
    expect(
      importHeader({
        filename: '2026-December.csv',
        window: { start: '2026-12-01', end: '2026-12-31' },
        timeZone: NY,
        problems: [{ line: 3, message: 'x' }],
      }),
    ).toEqual({
      source: SOURCE,
      filename: '2026-December.csv',
      window_start: '2026-12-01',
      window_end: '2026-12-31',
      tz: NY,
      problems: [{ line: 3, message: 'x' }],
    });
  });
});
