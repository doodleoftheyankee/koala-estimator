// "Use my location" (P1-C): the phone's position for a pin lookup, and a plain message when the
// phone won't or can't say where it is. A stand-in for navigator.geolocation; no real position.
import { describe, expect, it } from 'vitest';
import { findMe, LOCATION_MESSAGES, LocationFailed } from './location';

type Geo = Parameters<typeof findMe>[0];
const at = (latitude: number, longitude: number): Geo => ({
  getCurrentPosition: (ok) => ok({ coords: { latitude, longitude, accuracy: 8 } } as GeolocationPosition),
});
const failing = (code: number): Geo => ({
  getCurrentPosition: (_ok, err) => err?.({ code, message: 'x', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError),
});
const fails = (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error('expected a failure');
    },
    (e: unknown) => e as LocationFailed,
  );

describe('findMe', () => {
  it('gives the spot, to about 10 cm', async () => {
    expect(await findMe(at(39.6841234567, -75.7497654321))).toEqual({ lat: 39.684123, lng: -75.749765 });
  });

  it('asks for a fresh, precise position with a time limit', async () => {
    let asked: PositionOptions | undefined;
    await findMe({ getCurrentPosition: (ok, _err, o) => ((asked = o), ok({ coords: { latitude: 1, longitude: 2 } } as GeolocationPosition)) }, 9000);
    expect(asked).toMatchObject({ enableHighAccuracy: true, timeout: 9000 });
    expect(asked!.maximumAge).toBeLessThanOrEqual(60_000);
  });

  it('says plainly when location is turned off, unknown or too slow', async () => {
    const denied = await fails(findMe(failing(1)));
    expect(denied).toBeInstanceOf(LocationFailed);
    expect([denied.code, denied.message]).toEqual(['denied', LOCATION_MESSAGES.denied]);
    expect(LOCATION_MESSAGES.denied).toBe("Location is off for this site. Turn it on in the browser's settings, or type the address.");
    expect((await fails(findMe(failing(2)))).code).toBe('unavailable');
    expect((await fails(findMe(failing(3)))).code).toBe('timeout');
    expect((await fails(findMe(at(Number.NaN, 2)))).code).toBe('unavailable');
    expect((await fails(findMe(at(91, 2)))).code).toBe('unavailable');
  });

  it('a phone with no location at all fails the same plain way', async () => {
    expect((await fails(findMe(null))).code).toBe('unavailable');
    expect(
      (
        await fails(
          findMe({
            getCurrentPosition: () => {
              throw new Error('blocked');
            },
          }),
        )
      ).code,
    ).toBe('unavailable');
  });

  it('every message is plain and points to typing the address', () => {
    for (const m of Object.values(LOCATION_MESSAGES)) {
      expect(m).toMatch(/type the address\.$/);
      expect(m.length).toBeLessThanOrEqual(100);
    }
  });
});
