// "Use my location" (P1-C): where the phone is, for a lookup of the roof at that spot (the pin
// lookup a roof tapped on the photo uses). The browser asks the person first; when they say no, or
// the phone can't tell, the message says so plainly and points to typing the address. Pure apart
// from the geolocation object it is given (navigator.geolocation on a phone, a stand-in in tests).
import type { LatLng } from './lookup';

export type LocationProblem = 'denied' | 'unavailable' | 'timeout';

export const LOCATION_MESSAGES: Readonly<Record<LocationProblem, string>> = {
  denied: "Location is off for this site. Turn it on in the browser's settings, or type the address.",
  unavailable: "Couldn't tell where this phone is. Try again outside, or type the address.",
  timeout: 'Finding where you are took too long. Try again, or type the address.',
};

export class LocationFailed extends Error {
  constructor(readonly code: LocationProblem) {
    super(LOCATION_MESSAGES[code]);
  }
}

/** How long to wait for a position. */
export const LOCATION_TIMEOUT_MS = 15_000;

/** Six decimals: about 10 cm, finer than any phone's fix. */
const round = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * The phone's position now (a fix up to a minute old will do), or a LocationFailed with the plain
 * reason. `geo` is navigator.geolocation (null when the browser has none).
 */
export function findMe(geo: Pick<Geolocation, 'getCurrentPosition'> | null | undefined, timeoutMs = LOCATION_TIMEOUT_MS): Promise<LatLng> {
  return new Promise((resolve, reject) => {
    if (!geo) return reject(new LocationFailed('unavailable'));
    try {
      geo.getCurrentPosition(
        (pos) => {
          const { latitude: lat, longitude: lng } = pos.coords;
          if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return reject(new LocationFailed('unavailable'));
          resolve({ lat: round(lat), lng: round(lng) });
        },
        (err) => reject(new LocationFailed(err.code === 1 ? 'denied' : err.code === 3 ? 'timeout' : 'unavailable')),
        { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60_000 },
      );
    } catch {
      reject(new LocationFailed('unavailable'));
    }
  });
}
