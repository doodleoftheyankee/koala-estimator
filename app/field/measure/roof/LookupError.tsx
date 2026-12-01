'use client';
// The lookup failed: what happened in words, what was looked up, and two next steps: Try again,
// and the way round it (tap the right roof on the last photo, measure by hand, or edit the address).
// Not found is not fixed by trying again, so then the way round is the main step.
import type { ReactNode } from 'react';
import type { LatLng } from '@/lib/roof/lookup';
import type { HouseLookup, LookupFailed } from '@/lib/offline/roofLookup';
import { Button, cx, Icon, OctagonAlert, PencilLine, Pointer, RefreshCw, Ruler } from '@/components/daymark';
import type { FailedSteps } from './useTakeoff';

export function LookupError({
  error,
  failed,
  label,
  steps,
  hasPhoto,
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
  onRetry: (o: { pin: LatLng | null; fresh: boolean }) => void;
  onTapRoof: () => void;
}) {
  const retry = () =>
    onRetry({
      pin: failed?.pin ?? null,
      fresh: failed?.fresh ?? false,
    });
  const notFound = error.code === 'not_found';
  const other: ReactNode =
    failed?.pin && hasPhoto ? (
      <Button variant={notFound ? 'primary' : 'secondary'} icon={Pointer} onClick={onTapRoof}>
        Tap the right roof
      </Button>
    ) : steps.onEditAddress ? (
      <Button variant={notFound ? 'primary' : 'secondary'} icon={PencilLine} onClick={steps.onEditAddress}>
        Edit address
      </Button>
    ) : steps.onMeasure ? (
      <Button variant={notFound ? 'primary' : 'secondary'} icon={Ruler} onClick={steps.onMeasure}>
        Measure by hand
      </Button>
    ) : null;
  return (
    <div className="space-y-3 rounded-plate border-[length:var(--bw)] border-solid border-bad bg-bad-fill p-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 text-bad">
          <Icon icon={OctagonAlert} />
        </span>
        <div className="min-w-0 space-y-1">
          <p role="alert" className="text-[17px] leading-snug font-bold text-ink">
            {error.message}
          </p>
          <p className="text-[15px] font-medium text-ink-2">{failed?.pin ? 'Looked up: the roof you tapped on the photo' : `Looked up: ${label}`}</p>
        </div>
      </div>
      <div className={cx('grid gap-3', other && 'sm:grid-cols-2')}>
        {other}
        <Button variant={other && notFound ? 'secondary' : 'primary'} icon={RefreshCw} onClick={retry}>
          Try again
        </Button>
      </div>
    </div>
  );
}
