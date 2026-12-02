'use client';
// Under Adjust (P2-B): the outline the numbers use and the other buildings on the lot.
//   The outline: Google's, or traced on the photo by the estimator ("Outline traced by Eddie"), with
//   "Edit the outline on the photo" (the map's edit mode), "Use Google's outline" and, once its size
//   has been checked on site, "Checked on site" (until then the confidence stays at Check).
//   Other buildings: a detached garage or a workshop kept with the house, each with what it is
//   (Garage, Living space, Leave out), its own number and the area's total; the buildings Google
//   sent with the lookup (contract 1.3) to add with one tap, each with the floor it would add, and
//   "Tap another building" for a roof to look up and add (never the same building twice, nor the
//   house itself as traced on the photo).
import { useId } from 'react';
import type { RoofJob, RoofResult } from '@/lib/roof/lookup';
import { BUILDING_ROLE_WORDS, BUILDING_ROLES, buildingLines, candidateBuildings, type AddedBuilding, type BuildingRole, type HouseFigures } from '@/lib/roof/buildings';
import type { TracedOutline } from '@/lib/roof/trace';
import { addGoogleBuilding, removeBuilding, setBuildingRole } from '@/lib/offline/roofLookup';
import { num } from '@/lib/format';
import { FT_PER_M, roundSqft } from '@/lib/roof/lookup';
import { Button, HousePlus, PenTool, Pointer, SectionHead, Segmented, SwitchTrack, Trash2 } from '@/components/daymark';
import type { HouseRef, Tracer } from './useTakeoff';

const ROLE_OPTIONS = BUILDING_ROLES.map((value) => ({ value, label: BUILDING_ROLE_WORDS[value] }));
const sqft = (n: number) => `${num(roundSqft(n))} sq ft`;

export function OutlinePlate({
  house,
  google,
  trace,
  buildings,
  job,
  overhangIn,
  houseFigures,
  numbers,
  online,
  busy,
  building,
  tracer,
  onPickBuilding,
}: {
  house: HouseRef;
  /** Google's own result: its outline, and the other buildings it sent. */
  google: RoofResult;
  trace: TracedOutline | null;
  buildings: readonly AddedBuilding[];
  job: RoofJob;
  overhangIn: number;
  /** This area's figures from the house alone (no other buildings): its number is the first subtotal. */
  houseFigures: HouseFigures;
  /** The lookup the numbers use (its outline traced on the photo, when it was): a building it takes in is counted once. */
  numbers?: RoofResult | null;
  online: boolean;
  /** A lookup is running. */
  busy: boolean;
  /** Adding a building by a tap: busy, and what came of it. */
  building: { busy: boolean; note: string | null };
  tracer: Tracer;
  /** "Tap another building": the photo waits for a tap on it. */
  onPickBuilding: () => void;
}) {
  const head = useId();
  // Not the house as the numbers have it (traced on the photo when it was), nor one already kept.
  const candidates = candidateBuildings(google, buildings, trace ? [trace.ring] : google.outline, overhangIn);
  const { lines, house: houseOnly, total } = buildingLines(houseFigures, buildings, job, overhangIn, numbers ?? null);
  const counted = lines.filter((l) => l.counted);
  const googleHas = google.outline.length > 0;
  return (
    <section aria-labelledby={head} data-outline-plate className="space-y-4">
      <div className="space-y-2.5">
        <SectionHead as="h3" id={head}>
          Outline and buildings
        </SectionHead>
        <p data-outline-source className="text-[15.5px] leading-snug font-semibold text-ink">
          {trace ? `Outline traced on the photo${trace.by ? ` by ${trace.by}` : ''}.` : googleHas ? "Google's outline." : 'No outline yet: trace it on the photo.'}
        </p>
        <div className="grid gap-2.5 sm:grid-cols-2">
          <Button icon={PenTool} onClick={tracer.start} disabled={busy}>
            {trace || !googleHas ? 'Edit the outline on the photo' : 'Correct the outline on the photo'}
          </Button>
          {trace && googleHas ? <Button onClick={tracer.useGoogle}>Use Google&apos;s outline</Button> : null}
        </div>
        {trace ? (
          <button
            type="button"
            role="switch"
            aria-checked={trace.checked}
            onClick={() => tracer.setChecked(!trace.checked)}
            className="flex min-h-11 w-full items-center justify-between gap-3 text-left"
          >
            <span className="text-[15.5px] leading-snug font-semibold text-ink">Its size checked on site</span>
            <SwitchTrack on={trace.checked} />
          </button>
        ) : null}
      </div>

      <div className="space-y-2.5">
        <h4 className="text-[16px] font-extrabold text-ink">Other buildings</h4>
        {!lines.length && !candidates.length ? <p className="text-[15px] leading-snug font-medium text-ink-2">A detached garage or a workshop: add it, then say what it is.</p> : null}
        {lines.length ? (
          <ul className="space-y-3">
            {buildings.map((b) => {
              const line = lines.find((l) => l.id === b.id)!;
              return (
                <li key={b.id} data-building={b.name} className="space-y-2 rounded-control border-[length:var(--bw)] border-solid border-line p-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[16px] font-bold text-ink">
                      {b.name} · <span className="gauge-m">{sqft(line.sqft)}</span>
                    </p>
                    <Button size="sm" variant="ghost" icon={Trash2} onClick={() => removeBuilding(house.estimateId, house.address, b.id)} aria-label={`Remove ${b.name}`}>
                      Remove
                    </Button>
                  </div>
                  <Segmented label={`What is ${b.name}?`} value={b.role} onChange={(role: BuildingRole) => setBuildingRole(house.estimateId, house.address, b.id, role)} options={ROLE_OPTIONS} />
                </li>
              );
            })}
          </ul>
        ) : null}
        {candidates.map((c) => {
          // Its floor inside the walls at this overhang: the number it adds once added (as its row says then).
          const away = c.building.distanceM !== null ? `${num(Math.round(c.building.distanceM * FT_PER_M))} ft away` : `with a floor of about ${sqft(c.floorSqft)}`;
          return (
            <div key={c.index} data-building-candidate className="flex items-center justify-between gap-3">
              <p className="text-[15px] leading-snug font-semibold text-ink-2">
                Google also found a building{c.building.distanceM !== null ? ` ${away}` : ''} (floor about {sqft(c.floorSqft)}).
              </p>
              {/* Its name starts with the word on it and says which building (there can be several). */}
              <Button size="sm" icon={HousePlus} onClick={() => addGoogleBuilding(house.estimateId, house.address, c.index)} aria-label={`Add the building ${away}`}>
                Add
              </Button>
            </div>
          );
        })}
        <Button icon={Pointer} block disabled={!online || busy || building.busy} onClick={onPickBuilding}>
          {building.busy ? 'Looking it up…' : 'Tap another building'}
        </Button>
        {!online ? <p className="text-[15px] font-bold text-ink-2">No signal. Adding a building by a tap needs a connection.</p> : null}
        {building.note ? (
          <p role="status" className="text-[15px] font-bold text-ink">
            {building.note}
          </p>
        ) : null}
        {counted.length ? (
          <p data-building-total className="text-[15.5px] leading-snug font-semibold text-ink">
            This area: house {sqft(houseOnly)}
            {counted.map((l) => ` + ${l.name} ${sqft(l.addsSqft)}`).join('')} = <span className="gauge-m">{sqft(total)}</span>
          </p>
        ) : null}
      </div>
    </section>
  );
}
