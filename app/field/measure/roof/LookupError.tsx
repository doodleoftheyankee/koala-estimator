'use client';
// The lookup failed: what happened in words, what was looked up, and the next steps that can get
// past it, the main one first (lib/roof/failure): never a dead end. Not found offers Edit address,
// Use my location and Measure by hand; no roof data offers Measure by hand (and Edit address on the
// page) and, where the photo can be shown at the house, tracing its outline on it (P2-B); a roof
// tapped on the photo that failed offers tapping another. Try again only where a
// second try can work (no signal, too slow, busy): not found and no roof data are not fixed by
// asking again. Nothing here says what a lookup costs.
import type { LatLng } from '@/lib/roof/lookup';
import { failureKind, failureSteps, type FailureStep } from '@/lib/roof/failure';
import type { HouseLookup, LookupFailed } from '@/lib/offline/roofLookup';
import { Button, cx, Icon, LoaderCircle, LocateFixed, OctagonAlert, PencilLine, PenTool, Pointer, RefreshCw, Ruler, type LucideIcon } from '@/components/daymark';
import type { FailedSteps } from './useTakeoff';

const STEP_WORDS: Record<FailureStep, { label: string; icon: LucideIcon }> = {
  retry: { label: 'Try again', icon: RefreshCw },
  tap_roof: { label: 'Tap the right roof', icon: Pointer },
  edit_address: { label: 'Edit address', icon: PencilLine },
  use_location: { label: 'Use my location', icon: LocateFixed },
  measure: { label: 'Measure by hand', icon: Ruler },
  trace: { label: 'Trace it on the photo', icon: PenTool },
};

export function LookupError({
  error,
  failed,
  label,
  steps,
  hasPhoto,
  located = false,
  locating = false,
  locationError = null,
  onRetry,
  onTapRoof,
}: {
  error: LookupFailed;
  /** The request that failed (a tapped spot, or the address), for Try again. */
  failed: HouseLookup['failed'];
  /** What was looked up, in words. */
  label: string;
  steps: FailedSteps;
  /** An earlier result's photo is still there to tap the right roof on. */
  hasPhoto: boolean;
  /** The lookup that failed was of the phone's location (Use my location). */
  located?: boolean;
  /** Use my location is finding the phone. */
  locating?: boolean;
  /** Why the phone's location couldn't be had (turned off, unknown), in words. */
  locationError?: string | null;
  onRetry: (o: { pin: LatLng | null; fresh: boolean }) => void;
  onTapRoof: () => void;
}) {
  const retry = () =>
    onRetry({
      pin: failed?.pin ?? null,
      fresh: failed?.fresh ?? false,
    });
  const tapRoof = Boolean(failed?.pin && hasPhoto);
  const offered = failureSteps(failureKind(error), {
    tapRoof,
    editAddress: Boolean(steps.onEditAddress),
    useLocation: Boolean(steps.onUseLocation),
    measure: Boolean(steps.onMeasure),
    trace: Boolean(steps.onTrace),
  });
  const action: Record<FailureStep, (() => void) | undefined> = {
    retry,
    tap_roof: onTapRoof,
    edit_address: steps.onEditAddress,
    use_location: steps.onUseLocation,
    measure: steps.onMeasure,
    trace: steps.onTrace,
  };
  const what = located ? 'your location' : tapRoof ? 'the roof you tapped on the photo' : label;
  return (
    <div data-lookup-error className="space-y-3 rounded-plate border-[length:var(--bw)] border-solid border-bad bg-bad-fill p-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 text-bad">
          <Icon icon={OctagonAlert} />
        </span>
        <div className="min-w-0 space-y-1">
          <p role="alert" className="text-[17px] leading-snug font-bold text-ink">
            {error.message}
          </p>
          <p className="text-[15px] font-medium text-ink-2 [overflow-wrap:anywhere]">Looked up: {what}</p>
        </div>
      </div>
      {offered.length ? (
        <div className={cx('grid gap-3', offered.length > 1 && 'sm:grid-cols-2')}>
          {offered.map((step, i) => {
            const busy = step === 'use_location' && locating;
            return (
              <Button key={step} variant={i === 0 ? 'primary' : 'secondary'} icon={busy ? LoaderCircle : STEP_WORDS[step].icon} disabled={busy} onClick={action[step]}>
                {busy ? 'Finding you…' : STEP_WORDS[step].label}
              </Button>
            );
          })}
        </div>
      ) : null}
      {locationError ? (
        <p role="alert" className="text-[15px] leading-snug font-bold text-ink">
          {locationError}
        </p>
      ) : null}
    </div>
  );
}
