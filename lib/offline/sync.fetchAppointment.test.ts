// fetchAppointment: one booked estimate visit for a /field?appt= link the phone's own list does not
// have (the owner or the office starting an estimate from someone else's visit on the Schedule). It
// reads GET /api/field/appointments?id=, never keeps the answer as the phone's list, throws on a
// sign-out and answers null on anything else. The network and IndexedDB are stand-ins; made-up
// customers only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const setMeta = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./db', () => ({
  appointmentsKey: (id: string) => `appointments:${id}`,
  db: () => ({}),
  getCachedBundle: async () => null,
  META: {},
  setMeta,
}));
vi.mock('./photos', () => ({ syncPhotos: async () => undefined }));
vi.mock('./blowerDoor', () => ({ refreshBlowerDoorSettings: async () => undefined, syncBlowerDoor: async () => undefined }));

import { AuthRequiredError, fetchAppointment } from './sync';

const VISIT = 'a7000000-0000-4000-8000-000000000023';

const visit = {
  id: VISIT,
  startsAt: '2026-12-23T15:00:00.000Z',
  localDay: '2026-12-23',
  durationMinutes: 60,
  durationText: '1 hour',
  timeframe: null,
  service: 'Evaluation',
  customer: { name: 'Alex Sample', firstName: 'Alex', lastName: 'Sample', phone: '(555) 010-0123', email: 'alex@example.com' },
  address: { street: '12 Example Rd', street2: '', city: 'Testville', state: 'PA', zip: '19001' },
  notes: null,
  flashMessage: null,
  customFields: [],
  estimateId: null,
};

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('fetchAppointment', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetchMock.mockReset();
    setMeta.mockClear();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads that one visit, never cached, and does not keep it as the phone\'s list', async () => {
    fetchMock.mockResolvedValue(answer(200, { appointments: [visit], fetchedAt: '2026-12-03T15:00:00.000Z' }));
    expect(await fetchAppointment(VISIT)).toEqual(visit);
    expect(fetchMock).toHaveBeenCalledWith(`/api/field/appointments?id=${VISIT}`, { cache: 'no-store' });
    expect(setMeta).not.toHaveBeenCalled();
  });

  it('none the person may start from, an error, a bad answer or no signal: null', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { appointments: [], fetchedAt: '2026-12-03T15:00:00.000Z' }));
    expect(await fetchAppointment(VISIT)).toBeNull();
    fetchMock.mockResolvedValueOnce(answer(500, { error: 'boom' }));
    expect(await fetchAppointment(VISIT)).toBeNull();
    fetchMock.mockResolvedValueOnce(answer(200, { appointments: 'no' }));
    expect(await fetchAppointment(VISIT)).toBeNull();
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await fetchAppointment(VISIT)).toBeNull();
  });

  it('signed out: throws, as the list does', async () => {
    fetchMock.mockResolvedValue(answer(401, { error: 'Not signed in' }));
    await expect(fetchAppointment(VISIT)).rejects.toBeInstanceOf(AuthRequiredError);
  });
});
