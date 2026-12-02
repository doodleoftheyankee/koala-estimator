// What a failed lookup offers (P1-C), so it never dead-ends: each kind of failure has the next steps
// that can get past it. "Try again" only where a second try can work (no connection, too slow, the
// service busy or having a moment). Not found and no roof data are not fixed by asking again (and
// asking again costs), so they offer the ways round: the right address, the phone's location, or
// measuring by hand. Pure; the screens (LookupError) draw the steps.
import { warningCode } from './warnings';

/** What the estimator can do about a failure. */
export type FailureKind =
  /** Google found no such address (or nothing at the spot). */
  | 'not_found'
  /** Google found the house but has no roof data for it. */
  | 'no_roof_data'
  /** A second try can work: no connection, too slow, busy, or the service had a moment. */
  | 'retry'
  /** The service couldn't use the address as written. */
  | 'address'
  /** Only the office can fix it (the key, the setup, the app's version): measure by hand meanwhile. */
  | 'stuck';

export type FailureStep = 'retry' | 'tap_roof' | 'edit_address' | 'use_location' | 'measure' | 'trace';

/** Codes a second try can fix (lib/roof/takeoff RoofErrorCode, and the phone's own: lib/offline/roofLookup). */
const RETRY: ReadonlySet<string> = new Set(['unreachable', 'timeout', 'busy', 'failed']);

export function failureKind(e: { code: string; message: string }): FailureKind {
  // A server from before the no_roof_data code says it in its message.
  if (e.code === 'no_roof_data' || (e.code === 'not_found' && warningCode(e.message) === 'NO_ROOF_DATA')) return 'no_roof_data';
  if (e.code === 'not_found') return 'not_found';
  if (RETRY.has(e.code)) return 'retry';
  if (e.code === 'invalid') return 'address';
  return 'stuck';
}

/** The steps a screen can offer: a roof to tap on the last photo, the address box, the phone's location, Measure. */
export interface StepsAvailable {
  tapRoof: boolean;
  editAddress: boolean;
  useLocation: boolean;
  measure: boolean;
  /**
   * The photo can be shown where the house is (Google found the place, contract 1.3, or the phone
   * can say where it is), so the outline can be traced on it (P2-B). Missing: no.
   */
  trace?: boolean;
}

/** The steps for a failure, the main one first. Only 'retry' offers Try again. */
export function failureSteps(kind: FailureKind, have: StepsAvailable): FailureStep[] {
  const offered = (steps: Array<FailureStep | false>) => steps.filter((s): s is FailureStep => s !== false);
  switch (kind) {
    case 'retry':
      return offered(['retry', have.measure ? 'measure' : have.editAddress && 'edit_address']);
    case 'not_found':
      return offered([have.tapRoof && 'tap_roof', have.editAddress && 'edit_address', have.useLocation && 'use_location', have.measure && 'measure']);
    case 'no_roof_data':
      return offered([have.tapRoof && 'tap_roof', have.measure && 'measure', have.trace === true && 'trace', have.editAddress && 'edit_address']);
    case 'address':
      return offered([have.tapRoof && 'tap_roof', have.editAddress && 'edit_address', have.measure && 'measure']);
    case 'stuck':
      return offered([have.measure && 'measure']);
  }
}
