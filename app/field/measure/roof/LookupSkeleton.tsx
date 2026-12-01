'use client';
// The lookup running: a stand-in for the photo at the photo's own size (so nothing jumps when it
// comes), with the seconds so far in its corner and one honest line about the wait. The earlier
// result is not shown meanwhile, and Stop is in the dock (roof/ReadoutDock).
import { useEffect, useState } from 'react';
import { selectRunning, useHouseSelect } from '@/lib/offline/roofLookup';
import { Icon, LoaderCircle, Satellite } from '@/components/daymark';
import { PHOTO_FRAME, type HouseRef } from './useTakeoff';

/** Shown while the house's lookup runs (the takeoff shows it only then); `label` is what is looked up. */
export function LookupSkeleton({ house, label }: { house: HouseRef; label: string }) {
  const running = useHouseSelect(house.estimateId, house.address, selectRunning);
  const [elapsed, setElapsed] = useState(0);
  const startedAt = running?.startedAt;
  useEffect(() => {
    if (startedAt === undefined) return;
    const tick = () => setElapsed(Math.round((Date.now() - startedAt) / 1000));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  if (!running) return null;
  return (
    <div className="space-y-2.5">
      <div className="plate overflow-hidden">
        {/* A scan line over a dark plate while the photo is on its way (still, with reduced motion). */}
        <div className={`relative w-full overflow-hidden bg-frame ${PHOTO_FRAME}`}>
          <span aria-hidden className="absolute inset-0 animate-[dm-shimmer_2.2s_linear_infinite] bg-[linear-gradient(90deg,transparent_46%,var(--on-frame)_50%,transparent_54%)] bg-[length:300%_100%] opacity-40" />
          <span aria-hidden className="absolute top-2.5 left-2.5 z-[2] inline-flex h-10 items-center gap-1.5 rounded-[10px] border-2 border-solid border-frame bg-on-frame pr-3 pl-2 text-frame">
            <Icon icon={LoaderCircle} size="s" className="animate-spin motion-reduce:animate-none" />
            <span className="gauge-m text-[20px] leading-none">{elapsed}s</span>
          </span>
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-on-frame">
            <Icon icon={Satellite} size="l" />
            <span className="text-[19px] leading-snug font-extrabold [overflow-wrap:anywhere]">{running.pin ? 'Looking up the roof you tapped' : `Looking up ${label}`}</span>
          </span>
        </div>
      </div>
      <p className="text-[15px] leading-snug font-semibold text-ink-2">Finding the house on Google&apos;s photo and measuring the roof: usually 10 to 30 seconds.</p>
    </div>
  );
}
