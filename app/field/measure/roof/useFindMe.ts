'use client';
// "Use my location" for the Roof lookup page and a failed lookup (P1-C): whether this browser can
// say where the phone is (no button where it can't), finding it, and the plain message when the
// person said no or the phone couldn't tell (lib/roof/location).
import { useCallback, useState, useSyncExternalStore } from 'react';
import { findMe, LOCATION_MESSAGES, LocationFailed } from '@/lib/roof/location';
import type { LatLng } from '@/lib/roof/lookup';

const noSubscribe = () => () => undefined;
/** A browser with geolocation, on a secure page (browsers only give a position there). */
const canLocate = () => 'geolocation' in navigator && window.isSecureContext;

export interface FindMe {
  /** The browser can say where the phone is: show the button. */
  available: boolean;
  /** Finding the phone now. */
  busy: boolean;
  /** Why the last try didn't work, in words; null when it did (or nobody tried). */
  error: string | null;
  /** The phone's spot, or null (then `error` says why). */
  find: () => Promise<LatLng | null>;
  clear: () => void;
}

export function useFindMe(): FindMe {
  const available = useSyncExternalStore(noSubscribe, canLocate, () => false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const find = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      return await findMe(navigator.geolocation);
    } catch (e) {
      setError(e instanceof LocationFailed ? e.message : LOCATION_MESSAGES.unavailable);
      return null;
    } finally {
      setBusy(false);
    }
  }, []);
  const clear = useCallback(() => setError(null), []);
  return { available, busy, error, find, clear };
}
