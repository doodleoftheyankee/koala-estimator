import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mapsUrl, telUrl } from '@/lib/jobs/crew';
import { applyMappings, NO_SETTINGS } from './plan';
import { parseServiceMinderExport } from './serviceminder';
import {
  CREW_APPOINTMENT_COLUMNS,
  crewAppointmentRowSchema,
  crewAppointmentSchema,
  crewAppointmentsResponseSchema,
  FIELD_APPOINTMENT_COLUMNS,
  fieldAppointmentDbRowSchema,
  fieldAppointmentRowSchema,
  fieldAppointmentSchema,
  fieldAppointmentsResponseSchema,
  splitName,
  toCrewAppointment,
  toFieldAppointment,
  crewAppointmentDbRowSchema,
  MARKETING_QUESTION,
  type CrewAppointment,
} from './wire';

const NY = 'America/New_York';
const APPT = 'b7000000-0000-0000-0000-000000000001';
const ESTIMATE = 'c7000000-0000-0000-0000-000000000009';
const MONEY_KEY = /price|cost|revenue|margin/i;
const DOLLARS = /\$\s?\d/;

/** Every key in a JSON value, however deep. */
function keysOf(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(keysOf);
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => [k, ...keysOf(x)]);
  return [];
}

const fieldRow = {
  id: APPT,
  starts_at: '2026-12-02T03:30:00+00:00', // 10:30 PM on Dec 1 in New York
  duration_minutes: 90,
  duration_text: '1 hour 30 mins',
  timeframe: '10 PM - 11 PM',
  service: 'Evaluation',
  customer_name: '  Mary  Ann Example ',
  email: 'mary@example.com',
  phone: '(555) 010-0110',
  street: '12 Sample Street',
  street2: null,
  city: 'Testville',
  state: 'PA',
  zip: '19001',
  notes: 'Side door',
  flash_message: null,
  custom_fields: { 'Attic access': 'Pull-down stairs', 'How did you hear about us?': 'Neighbor', Empty: '', Count: 3 },
  estimate_id: null,
  estimate: null,
};

describe('splitName', () => {
  it('splits a full name into the first word and the rest', () => {
    expect(splitName('Pat Example')).toEqual({ firstName: 'Pat', lastName: 'Example' });
    expect(splitName('Mary Ann Example')).toEqual({ firstName: 'Mary', lastName: 'Ann Example' });
    expect(splitName('  Pat   Example ')).toEqual({ firstName: 'Pat', lastName: 'Example' });
    expect(splitName('Example, Pat')).toEqual({ firstName: 'Pat', lastName: 'Example' });
    expect(splitName('Cher')).toEqual({ firstName: 'Cher', lastName: '' });
    expect(splitName('')).toEqual({ firstName: '', lastName: '' });
    expect(splitName(null)).toEqual({ firstName: '', lastName: '' });
  });
});

describe('the estimator phone format', () => {
  it('reads an appointments row into it, the day being the business day', () => {
    const a = fieldAppointmentRowSchema.parse(fieldRow);
    expect(a).toEqual({
      id: APPT,
      startsAt: '2026-12-02T03:30:00.000Z',
      localDay: '2026-12-01',
      durationMinutes: 90,
      durationText: '1 hour 30 mins',
      timeframe: '10 PM - 11 PM',
      service: 'Evaluation',
      customer: { name: 'Mary Ann Example', firstName: 'Mary', lastName: 'Ann Example', phone: '(555) 010-0110', email: 'mary@example.com' },
      address: { street: '12 Sample Street', street2: '', city: 'Testville', state: 'PA', zip: '19001' },
      notes: 'Side door',
      flashMessage: null,
      customFields: [
        { label: 'Attic access', value: 'Pull-down stairs' },
        { label: 'Count', value: '3' },
        { label: 'How did you hear about us?', value: 'Neighbor' },
      ],
      estimateId: null,
      estimateElsewhere: false,
    });
    expect(fieldAppointmentSchema.parse(a)).toEqual(a);
    expect(fieldAppointmentsResponseSchema.parse({ appointments: [a], fetchedAt: '2026-12-01T12:00:00.000Z' }).appointments).toEqual([a]);
  });

  it('fills what the booking does not have with nothing', () => {
    const a = fieldAppointmentRowSchema.parse({
      id: APPT,
      starts_at: '2026-12-01T13:15:00Z',
      service: 'Evaluation',
      estimate: { id: ESTIMATE },
      custom_fields: null,
      duration_minutes: '',
      customer_name: null,
    });
    expect(a).toMatchObject({
      durationMinutes: null,
      durationText: null,
      timeframe: null,
      customer: { name: '', firstName: '', lastName: '', phone: null, email: null },
      address: { street: '', street2: '', city: '', state: '', zip: '' },
      notes: null,
      flashMessage: null,
      customFields: [],
      estimateId: ESTIMATE,
    });
  });

  it('works out the day in the zone it is given', () => {
    const row = fieldAppointmentDbRowSchema.parse(fieldRow);
    expect(toFieldAppointment(row, 'UTC').localDay).toBe('2026-12-02');
    expect(toFieldAppointment(row, NY).localDay).toBe('2026-12-01');
  });

  it('refuses a row that is not an appointment', () => {
    expect(fieldAppointmentRowSchema.safeParse({ ...fieldRow, id: 'nope' }).success).toBe(false);
    expect(fieldAppointmentRowSchema.safeParse({ ...fieldRow, starts_at: 'tomorrow' }).success).toBe(false);
    expect(fieldAppointmentRowSchema.safeParse({ ...fieldRow, duration_minutes: -5 }).success).toBe(false);
    expect(fieldAppointmentRowSchema.safeParse({ ...fieldRow, service: null }).success).toBe(false);
    expect(fieldAppointmentSchema.safeParse({ ...fieldAppointmentRowSchema.parse(fieldRow), localDay: '12/1/2026' }).success).toBe(false);
  });

  it('reads only columns the table has (the estimate through the database\'s rules, as an embedded row)', () => {
    expect(FIELD_APPOINTMENT_COLUMNS.split(', ').map((c) => c.split(':')[0]).sort()).toEqual(Object.keys(fieldRow).sort());
    expect(FIELD_APPOINTMENT_COLUMNS).toContain('estimate:estimates(id)');
    // The link itself is read only to say someone else made the estimate: its id never goes out.
    expect(JSON.stringify(fieldAppointmentRowSchema.parse({ ...fieldRow, estimate_id: ESTIMATE, estimate: null }))).not.toContain(ESTIMATE);
  });

  it('sends the estimate only when the caller can read it: one linked to someone else\'s estimate has none', () => {
    // The visit is linked (estimate_id is set) but the database's rules hide the estimate from this
    // estimator (the owner's, the office's, another estimator's): no dead Open estimate, and the
    // phone knows someone else made one (no second estimate for the house).
    expect(fieldAppointmentRowSchema.parse({ ...fieldRow, estimate_id: ESTIMATE, estimate: null })).toMatchObject({ estimateId: null, estimateElsewhere: true });
    expect(fieldAppointmentRowSchema.parse({ ...fieldRow, estimate_id: ESTIMATE })).toMatchObject({ estimateId: null, estimateElsewhere: true });
    expect(fieldAppointmentRowSchema.parse({ ...fieldRow, estimate_id: ESTIMATE, estimate: { id: ESTIMATE } })).toMatchObject({ estimateId: ESTIMATE, estimateElsewhere: false });
    expect(fieldAppointmentRowSchema.parse(fieldRow)).toMatchObject({ estimateId: null, estimateElsewhere: false });
    // PostgREST may send a to-one embed as a one-item list.
    expect(fieldAppointmentRowSchema.parse({ ...fieldRow, estimate: [{ id: ESTIMATE }] }).estimateId).toBe(ESTIMATE);
  });
});

const viewRow = {
  appointment_id: APPT,
  starts_at: '2026-12-02T12:00:00+00:00',
  duration_minutes: 1440,
  duration_text: '1 day',
  timeframe: '7:00 AM - 7:30 AM',
  service: 'Residential Retrofit ($4,500 package)',
  customer_name: 'Alex Sample',
  phone: '(555) 010-0103',
  street: '56 Imaginary Rd',
  street2: null,
  city: 'Testville',
  state: 'PA',
  zip: '19001',
  crew_parts: ['Closed Cell 2" LP ×3', 'Air Sealing $350', '$99', null],
  notes: 'Customer paid a $1,200 deposit (about $450 left).\nTotal 450.00 due at the end.',
  flash_message: 'Collect $200 at the door',
  custom_fields: {
    'Attic access': 'Pull-down stairs',
    'Quoted ($)': '$1,450',
    Budget: 'about $2,000 (firm)',
    'Price quoted': '1,450',
    'Financing plan': '12 months',
  },
  crew_id: 'c7000000-0000-0000-0000-000000000001',
  updated_at: '2026-12-01T12:00:00+00:00',
};

describe('the crew phone format', () => {
  it('reads a crew_appointment_view row into it with every $ amount taken out again', () => {
    const c = crewAppointmentRowSchema.parse(viewRow);
    expect(c).toEqual<CrewAppointment>({
      id: APPT,
      startsAt: '2026-12-02T12:00:00.000Z',
      localDay: '2026-12-02',
      durationMinutes: 1440,
      durationText: '1 day',
      timeframe: '7:00 AM - 7:30 AM',
      service: 'Residential Retrofit',
      customer: { name: 'Alex Sample', phone: '(555) 010-0103' },
      address: { street: '56 Imaginary Rd', street2: '', city: 'Testville', state: 'PA', zip: '19001', lat: null, lng: null },
      parts: [
        { name: 'Closed Cell 2" LP', count: 3 },
        { name: 'Air Sealing', count: 1 },
      ],
      notes: 'Customer paid a deposit.\nTotal 450.00 due at the end.',
      flashMessage: 'Collect at the door',
      customFields: [
        { label: 'Attic access', value: 'Pull-down stairs' },
        { label: 'Budget', value: 'about (firm)' },
      ],
    });
    const json = JSON.stringify(c);
    expect(json).not.toMatch(DOLLARS);
    expect(keysOf(JSON.parse(json)).filter((k) => MONEY_KEY.test(k))).toEqual([]);
    expect(json).not.toContain('crew_id');
    expect(json).not.toContain(viewRow.crew_id);
  });

  it('gives an address the crew job links work with', () => {
    const c = crewAppointmentRowSchema.parse(viewRow);
    expect(mapsUrl(c.address)).toBe(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('56 Imaginary Rd, Testville 19001')}`);
    expect(telUrl(c.customer.phone)).toBe('tel:5550100103');
  });

  it('puts every text through the stripper again when the phone reads the response, and drops unknown keys', () => {
    const sneaky = {
      ...crewAppointmentRowSchema.parse(viewRow),
      service: 'Install $1,000',
      durationText: '$5',
      customer: { name: 'Alex Sample', phone: null, price: 1 },
      address: { street: '56 Imaginary Rd ($12 toll)', street2: '', city: 'Testville', state: 'PA', zip: '19001', lat: null, lng: null },
      parts: [
        { name: 'Batts $0.85/sqft', count: 2 },
        { name: '$40', count: 1 },
      ],
      notes: 'Balance $300\n\n$20',
      flashMessage: '$50',
      customFields: [
        { label: 'Deposit', value: '$100' },
        { label: 'Total cost', value: '4500' },
        { label: 'Gate', value: 'code 4321' },
      ],
      price: 4500,
      cost: 2000,
    };
    const r = crewAppointmentsResponseSchema.parse({ appointments: [sneaky], fetchedAt: '2026-12-01T12:00:00.000Z' });
    const c = r.appointments[0]!;
    expect(c).toMatchObject({
      service: 'Install',
      durationText: null,
      customer: { name: 'Alex Sample', phone: null },
      address: { street: '56 Imaginary Rd' },
      parts: [{ name: 'Batts', count: 2 }],
      notes: 'Balance',
      flashMessage: null,
      customFields: [{ label: 'Gate', value: 'code 4321' }],
    });
    const json = JSON.stringify(r);
    expect(json).not.toMatch(DOLLARS);
    expect(keysOf(JSON.parse(json)).filter((k) => MONEY_KEY.test(k))).toEqual([]);
  });

  it('is idempotent: reading its own output again changes nothing', () => {
    const c = crewAppointmentRowSchema.parse(viewRow);
    expect(crewAppointmentSchema.parse(c)).toEqual(c);
  });

  it('sends no "$ 450" to the crew phone when an amount follows two spaces or no-break spaces (as the phone shows it)', () => {
    const c = crewAppointmentRowSchema.parse({
      ...viewRow,
      notes: 'Deposit $  500 paid\nBalance due $  450 on completion',
      flash_message: 'Balance $  450',
      timeframe: '8-10 AM, $  50 trip',
      custom_fields: { 'Owes $  200': 'no', Gate: 'code $  12' },
    });
    expect(c).toMatchObject({
      notes: 'Deposit paid\nBalance due on completion',
      flashMessage: 'Balance',
      timeframe: '8-10 AM, trip',
      customFields: [
        { label: 'Gate', value: 'code' },
        { label: 'Owes', value: 'no' },
      ],
    });
    // The body the route sends is what the phone shows: reading it again changes nothing.
    const body = JSON.stringify({ appointments: [c], fetchedAt: '2026-12-01T12:00:00.000Z' });
    expect(body).not.toMatch(/\$\s*\d/);
    expect(crewAppointmentsResponseSchema.parse(JSON.parse(body)).appointments[0]).toEqual(c);
  });

  it('fills what the booking does not have with nothing', () => {
    const c = crewAppointmentRowSchema.parse({ appointment_id: APPT, starts_at: '2026-12-01T13:15:00Z', service: null });
    expect(c).toEqual<CrewAppointment>({
      id: APPT,
      startsAt: '2026-12-01T13:15:00.000Z',
      localDay: '2026-12-01',
      durationMinutes: null,
      durationText: null,
      timeframe: null,
      service: '',
      customer: { name: '', phone: null },
      address: { street: '', street2: '', city: '', state: '', zip: '', lat: null, lng: null },
      parts: [],
      notes: null,
      flashMessage: null,
      customFields: [],
    });
  });

  it('works out the day in the zone it is given', () => {
    const row = crewAppointmentDbRowSchema.parse({ ...viewRow, starts_at: '2026-12-02T03:30:00Z' });
    expect(toCrewAppointment(row, NY).localDay).toBe('2026-12-01');
    expect(toCrewAppointment(row, 'UTC').localDay).toBe('2026-12-02');
  });

  it('reads the view\'s columns, never the crew id or a money column', () => {
    const cols = CREW_APPOINTMENT_COLUMNS.split(', ');
    expect(cols).not.toContain('crew_id');
    expect(cols.filter((c) => /price|cost|margin|revenue|financ/i.test(c))).toEqual([]);
    expect(cols.sort()).toEqual(Object.keys(viewRow).filter((k) => k !== 'crew_id' && k !== 'updated_at').sort());
  });

  it('refuses a row that is not an appointment', () => {
    expect(crewAppointmentRowSchema.safeParse({ ...viewRow, appointment_id: 'x' }).success).toBe(false);
    expect(crewAppointmentRowSchema.safeParse({ ...viewRow, starts_at: null }).success).toBe(false);
    expect(crewAppointmentSchema.safeParse({ ...crewAppointmentRowSchema.parse(viewRow), parts: [{ name: 'A', count: 0 }] }).success).toBe(false);
  });
});

describe('from the download to the crew phone', () => {
  it('shows a crew the synthetic installs with no $ amount anywhere', () => {
    const text = fs.readFileSync(path.join(process.cwd(), 'lib', 'appointments', '__fixtures__', 'serviceminder-sample.csv'), 'utf8');
    const plan = applyMappings(parseServiceMinderExport(text, { timeZone: NY }), NO_SETTINGS, [], []);
    const installs = plan.rows.filter((p) => p.row.kind === 'install');
    expect(installs).toHaveLength(3);
    // As the view would give them back, before its own stripping (the app's copy alone must suffice).
    const crew = installs.map((p, i) =>
      crewAppointmentRowSchema.parse({
        appointment_id: `b7000000-0000-0000-0000-00000000000${i + 1}`,
        starts_at: p.row.starts_at,
        duration_minutes: p.row.duration_minutes,
        duration_text: p.row.duration_text,
        timeframe: p.row.timeframe,
        service: p.row.service,
        customer_name: p.row.customer_name,
        phone: p.row.phone,
        street: p.row.street,
        street2: p.row.street2,
        city: p.row.city,
        state: p.row.state,
        zip: p.row.zip,
        crew_parts: p.row.crew_parts,
        notes: p.row.notes,
        flash_message: p.row.flash_message,
        custom_fields: p.row.custom_fields,
      }),
    );
    const json = JSON.stringify({ appointments: crew, fetchedAt: '2026-12-01T12:00:00.000Z' });
    expect(json).not.toMatch(DOLLARS);
    expect(keysOf(JSON.parse(json)).filter((k) => MONEY_KEY.test(k))).toEqual([]);
    expect(crew[0]).toMatchObject({
      service: 'Residential Retrofit',
      parts: [
        { name: 'Closed Cell 2" LP', count: 3 },
        { name: 'Air Sealing', count: 1 },
      ],
      notes: 'Customer paid a deposit.\nTotal 450.00 due at the end, bring the invoice.',
      flashMessage: 'Dog in yard - use the side gate',
      customFields: [
        { label: 'Attic access', value: 'Pull-down stairs' },
        { label: 'How did you hear about us?', value: 'Online search' },
      ],
    });
  });
});

describe('marketing permissions stay off the phones', () => {
  const extra = { 'SMS Marketing Consent': 'No', 'Email opt-in': 'Yes', 'Newsletter': 'Yes', 'Attic access': 'Pull-down stairs' };

  it('the estimator phone leaves out consent and opt-in questions, keeping the rest', () => {
    const a = fieldAppointmentRowSchema.parse({ ...fieldRow, custom_fields: extra });
    expect(a.customFields).toEqual([{ label: 'Attic access', value: 'Pull-down stairs' }]);
  });

  it('the crew phone leaves them out too', () => {
    const c = crewAppointmentRowSchema.parse({ ...viewRow, custom_fields: extra });
    expect(c.customFields).toEqual([{ label: 'Attic access', value: 'Pull-down stairs' }]);
  });

  it('does not catch ordinary questions', () => {
    for (const label of ['How did you hear about us?', 'Attic access', 'Optional notes', 'Pets', 'Gate code']) {
      expect(MARKETING_QUESTION.test(label)).toBe(false);
    }
  });
});
