'use client';
// The steppers that turn the wall run into square feet (P1-D, lib/roof/walls): for exterior walls
// the wall height (8, 9 or 10 ft) and the stories, with "Wall area ≈ 184 ft × 8 ft = 1,472 sq ft";
// for a rim joist the floors with one, with "Band length = wall run × floors". The area sheet's dock
// and House from above's checklist both show them; the house keeps one setup for every area.
import type { ReactNode } from 'react';
import { num } from '@/lib/format';
import { bandText, FLOOR_CHOICES, RIM_HEIGHT_FT, WALL_HEIGHTS_FT, wallAreaText, type WallSetup } from '@/lib/roof/walls';
import { Segmented, SignLabel } from '@/components/daymark';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The steppers' words under them: the wall area (or what is missing), or the band length and its square feet. */
export function wallSetupLine(job: 'walls' | 'rim_joist', setup: WallSetup, runFt: number | null): string {
  if (runFt === null) return job === 'walls' ? 'No wall run to work from.' : 'No wall run to work the band from.';
  if (job === 'rim_joist') {
    const band = runFt * setup.rimFloors;
    return `${bandText(runFt, setup.rimFloors)} · about ${num(band * RIM_HEIGHT_FT)} sq ft at ${RIM_HEIGHT_FT} ft high`;
  }
  return wallAreaText(runFt, setup) ?? 'Pick the wall height for the square feet, or add it in Measure.';
}

export function WallSteppers({
  job,
  setup,
  runFt,
  onChange,
}: {
  job: 'walls' | 'rim_joist';
  setup: WallSetup;
  /** The wall run (rounded feet), or null with no outline. */
  runFt: number | null;
  onChange: (change: Partial<WallSetup>) => void;
}) {
  const floors = (word: [string, string]) => FLOOR_CHOICES.map((n) => ({ value: String(n), label: String(n), ariaLabel: plural(n, word[0], word[1]) }));
  // One row per stepper, its sign label beside it, so every cell stays a full tap target on a 375 px
  // phone inside the checklist (three cells side by side with another stepper would be too narrow).
  const row = (label: string, stepper: ReactNode) => (
    <>
      <SignLabel size={11}>{label}</SignLabel>
      {stepper}
    </>
  );
  return (
    <div data-wall-setup className="space-y-2">
      <div className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
        {job === 'walls' ? (
          <>
            {row(
              'Wall height',
              <Segmented
                size="s"
                label="Wall height"
                value={setup.heightFt === null ? null : String(setup.heightFt)}
                onChange={(v) => onChange({ heightFt: Number(v) })}
                options={WALL_HEIGHTS_FT.map((h) => ({ value: String(h), label: `${h} ft` }))}
              />,
            )}
            {row('Stories', <Segmented size="s" label="Stories" value={String(setup.stories)} onChange={(v) => onChange({ stories: Number(v) })} options={floors(['story', 'stories'])} />)}
          </>
        ) : (
          row('Floors', <Segmented size="s" label="Floors with a rim joist" value={String(setup.rimFloors)} onChange={(v) => onChange({ rimFloors: Number(v) })} options={floors(['floor', 'floors'])} />)
        )}
      </div>
      <p className="text-[14.5px] leading-snug font-semibold text-ink-2">{wallSetupLine(job, setup, runFt)}</p>
    </div>
  );
}
