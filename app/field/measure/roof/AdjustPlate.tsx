'use client';
// Adjust, under the house check: everything the estimator can change or look up, in one disclosure
// (closed at first) of one level.
//   (a) the eaves overhang (the house's, so every area of the estimate uses it), with what it
//       changes, and the rakes' own overhang under a disclosure of its own (a roof with rakes)
//   (b) the roof's parts and faces (StructuresList, passed in)
//   (c) what to check on site (what the aerial photo can't see), with the on-site checklist for
//       an attic: knee walls, finished or cathedral rooms, the attic access (the house's, kept
//       with the lookup: lib/roof/insulation InsulationChecks)
//   (d) Insulation details: footprint, the run around the house, the eaves and rakes, gable-end
//       walls, rim joist, baffles, attic vents (with the floors and rafter spacing they use), the
//       knee-wall prompt on a steep roof, the roof deck by part of the roof and each face's pitch;
//       one level, nothing truncated
//   (e) where the numbers come from (the source line, passed in), under the disclosure
// Roofing squares, bundles, waste, edges and materials are for roofers: they stay on the printed
// report and in Copy summary, not here. Section and Tile are shared with Measure's pitch photo.
import { useId, useMemo, useState, type ReactNode } from 'react';
import { DEFAULT_OVERHANG_IN, facing, FT_PER_M, OVERHANG_CHOICES, pitchText, roofFigures, roundFt, roundSqft, SQFT_PER_M2, type LatLng, type RoofChoices, type RoofFigures, type RoofResult } from '@/lib/roof/lookup';
import { photoOnly, traceSizeText } from '@/lib/roof/trace';
import { structureFigures, type RoofStructure } from '@/lib/roof/structures';
import {
  ACCESS_WORDS,
  ATTIC_ACCESS,
  FLOOR_CHOICES,
  insulationNumbers,
  kneeWallPitchOf,
  kneeWallPrompt,
  outlineSplit,
  RAFTER_SPACINGS,
  type AtticAccess,
  type InsulationChecks,
  type InsulationNumbers,
  type OutlineSplit,
  type RafterSpacing,
} from '@/lib/roof/insulation';
import { selectChecks, selectOverhang, selectRake, setLookupChecks, setLookupOverhang, setLookupRake, useHouseSelect } from '@/lib/offline/roofLookup';
import { num } from '@/lib/format';
import { ChevronDown, ChipGroup, cx, deltaText, Icon, ListChecks, SectionHead, Segmented, TriangleAlert } from '@/components/daymark';
import { sqftValue, type HouseRef } from './useTakeoff';
import { setAdjustOpen, useAdjustOpen } from './adjustOpen';

const OVERHANG_OPTIONS = OVERHANG_CHOICES.map((o) => ({
  value: String(o),
  label: o ? `${o}"` : 'None',
}));
/** The rakes' own overhang: the same as the eaves, or one of these (rakes seldom overhang 24"). */
const RAKE_OPTIONS = [{ value: 'same', label: 'Same' }, ...OVERHANG_OPTIONS.filter((o) => o.value !== '24')];
const YES_NO = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
] as const;
const ACCESS_OPTIONS = ATTIC_ACCESS.map((a) => ({ value: a, label: ACCESS_WORDS[a] }));
const FLOOR_OPTIONS = FLOOR_CHOICES.map((n) => ({ value: String(n), label: String(n) }));
const RAFTER_OPTIONS = RAFTER_SPACINGS.map((n) => ({ value: String(n), label: `${n}"` }));

/**
 * Adjust, one disclosure (closed at first, then as the estimator left it: adjustOpen): its closed
 * line says what is set ('Eaves 12" · 4 of 5 faces · Footprint 2,340 sq ft · Around the house 184 ft').
 * Open: the overhang, the faces (`faces`, or nothing when Google found none), what to check on site
 * and Insulation details. The source line (with New lookup) stays under it, open or not.
 * `everyArea`: in an estimate, where every area shares the overhang. `number`: what this area calls
 * its number ("Attic floor"). `checklist`: ask the on-site checklist (an attic, and the page).
 */
export function AdjustPlate({
  house,
  result,
  f,
  choices,
  structures,
  number,
  faces,
  onSite,
  checklist = false,
  everyArea,
  source,
  tracing = null,
}: {
  house: HouseRef;
  result: RoofResult;
  f: RoofFigures;
  choices: RoofChoices;
  structures: readonly RoofStructure[];
  /** What this area calls its number ("Attic floor"); null when the overhang doesn't change square feet here (the wall run). */
  number: string | null;
  faces: ReactNode;
  onSite: readonly string[];
  checklist?: boolean;
  everyArea: boolean;
  source: ReactNode;
  /** The outline being traced on the photo (P2-B): its size goes in the closed line as it changes. */
  tracing?: readonly LatLng[] | null;
}) {
  const open = useAdjustOpen();
  const id = useId();
  return (
    <section aria-labelledby="roof-adjust-head" className="space-y-4">
      <div className="plate overflow-hidden">
        <h2 id="roof-adjust-head">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setAdjustOpen(!open)}
            className="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-sunken"
          >
            <span className="min-w-0">
              <span className="block text-[18px] font-extrabold text-ink">Adjust</span>
              {open ? null : <span className="block text-[15px] font-semibold text-ink-2">{adjustSummary(result, f, tracing)}</span>}
            </span>
            <Icon icon={ChevronDown} className={cx('shrink-0 text-ink-2 transition-transform duration-[var(--t-quick)]', open && 'rotate-180')} />
          </button>
        </h2>
        {open ? (
          <div id={id} className="space-y-5 border-t border-solid border-line px-4 pt-4 pb-4">
            <Overhang house={house} result={result} f={f} choices={choices} number={number} everyArea={everyArea} />
            {faces}
            <OnSite house={house} items={onSite} checklist={checklist} kneeWallPitch={kneeWallPitchOf(f.mainPitch)} />
            <InsulationDetails house={house} result={result} f={f} choices={choices} structures={structures} tracing={tracing} />
          </div>
        ) : null}
      </div>
      {source}
    </section>
  );
}

/**
 * Adjust's closed line: what is set and the footprint, never cut off ('Eaves 12" · 4 of 5 faces ·
 * Footprint 2,340 sq ft · Around the house 184 ft'). While the outline is traced on the photo, its
 * size as it changes; on a photo with no roof data and nothing traced, that there is no outline yet.
 */
export function adjustSummary(result: Pick<RoofResult, 'segments' | 'perimeterSource' | 'footprintM2'>, f: RoofFigures, tracing: readonly LatLng[] | null = null): string {
  const eaves = f.overhangIn ? `Eaves ${f.overhangIn}"` : 'No eaves overhang';
  const faces = result.segments.length && !(tracing && tracing.length >= 3) ? ` · ${f.facesKept} of ${result.segments.length} faces` : '';
  return `${eaves}${faces} · ${footprintText(result, f, tracing)}`;
}

/**
 * The footprint and the run around the house ("Footprint 2,340 sq ft · Around the house 184 ft");
 * while the outline is traced on the photo, its size as it changes ("Outline 1,160 sq ft · 138 ft
 * around"); on a photo with no roof data and nothing traced, "No outline yet" (never "Footprint 0").
 */
export function footprintText(result: Pick<RoofResult, 'segments' | 'perimeterSource' | 'footprintM2'>, f: RoofFigures, tracing: readonly LatLng[] | null = null): string {
  if (tracing && tracing.length >= 3) return `Outline ${traceSizeText(tracing)}`;
  if (photoOnly(result)) return 'No outline yet';
  return `Footprint ${sqftValue(f.footprintSqft)} sq ft · Around the house ${aroundText(f)}`;
}

/** The eaves overhang: the house's, so changing it changes every number at once (no new lookup). */
function Overhang({ house, result, f, choices, number, everyArea }: { house: HouseRef; result: RoofResult; f: RoofFigures; choices: RoofChoices; number: string | null; everyArea: boolean }) {
  const overhangIn = useHouseSelect(house.estimateId, house.address, selectOverhang);
  // What this overhang changes, against the usual 12": the number in view moves by this much.
  const usual = overhangIn === DEFAULT_OVERHANG_IN || !number ? null : roofFigures(result, { ...choices, overhangIn: DEFAULT_OVERHANG_IN });
  const change = usual ? roundSqft(f.floorSqft) - roundSqft(usual.floorSqft) : 0;
  return (
    <section aria-labelledby="roof-overhang-head" className="space-y-2.5">
      <SectionHead as="h3" id="roof-overhang-head">
        Eaves overhang
      </SectionHead>
      <Segmented label="Eaves overhang" value={String(overhangIn)} onChange={(v) => setLookupOverhang(house.estimateId, house.address, Number(v))} options={OVERHANG_OPTIONS} />
      <p className="text-[15px] leading-snug font-medium text-ink-2">
        {usual && change ? (
          <strong className="font-bold text-ink">
            {number} {deltaText(change)} sq ft against {DEFAULT_OVERHANG_IN}&quot;.{' '}
          </strong>
        ) : null}
        How far the eaves stick out past the walls; the numbers are measured inside them.
        {everyArea ? ' Every area of this estimate uses it.' : ''}
      </p>
      <RakeOverhang house={house} result={result} f={f} choices={choices} number={number} />
    </section>
  );
}

/**
 * The rakes' own overhang (the sloped edges at the gable ends), under a disclosure of its own: only
 * on a roof whose rakes were measured. "Same" (the start) keeps the contract's numbers.
 */
function RakeOverhang({ house, result, f, choices, number }: { house: HouseRef; result: RoofResult; f: RoofFigures; choices: RoofChoices; number: string | null }) {
  const rakeIn = useHouseSelect(house.estimateId, house.address, selectRake);
  const split = useMemo(() => outlineSplit(result), [result]);
  const [open, setOpen] = useState(rakeIn !== null);
  const id = useId();
  if (!split.measured || !(split.rakeM > 0)) return null;
  // What the rakes' own overhang changes, against the same as the eaves.
  const same = rakeIn === null || !number ? null : roofFigures(result, { ...choices, rakeIn: null });
  const change = same ? roundSqft(f.floorSqft) - roundSqft(same.floorSqft) : 0;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="-ml-1 flex min-h-11 items-center gap-1.5 rounded-control px-1 text-left text-[15.5px] font-bold text-ink hover:bg-sunken"
      >
        <span>Rake overhang: {rakeWords(rakeIn)}</span>
        <Icon icon={ChevronDown} size="s" className={cx('shrink-0 text-ink-2 transition-transform duration-[var(--t-quick)]', open && 'rotate-180')} />
      </button>
      {open ? (
        <div id={id} className="mt-1.5">
          <RakeChoice rakeIn={rakeIn} split={split} change={change} number={number} onChange={(v) => setLookupRake(house.estimateId, house.address, v)} />
        </div>
      ) : null}
    </div>
  );
}

/** "same as the eaves", "none" or 6". */
export const rakeWords = (rakeIn: number | null) => (rakeIn === null ? 'same as the eaves' : rakeIn ? `${rakeIn}"` : 'none');

/** The rake overhang's choices and what they change (the attic floor against "Same"), with how much of the outline is rakes. */
export function RakeChoice({
  rakeIn,
  split,
  change,
  number,
  onChange,
}: {
  rakeIn: number | null;
  split: Pick<OutlineSplit, 'rakeM' | 'exact'>;
  /** The number in view against the same overhang as the eaves (sq ft, rounded). */
  change: number;
  number: string | null;
  onChange: (rakeIn: number | null) => void;
}) {
  const rakeFt = num(roundFt(split.rakeM * FT_PER_M));
  return (
    <div className="space-y-2">
      <Segmented label="Rake overhang" value={rakeIn === null ? 'same' : String(rakeIn)} onChange={(v) => onChange(v === 'same' ? null : Number(v))} options={RAKE_OPTIONS} />
      <p className="text-[15px] leading-snug font-medium text-ink-2">
        {change ? (
          <strong className="font-bold text-ink">
            {number} {deltaText(change)} sq ft against the same as the eaves.{' '}
          </strong>
        ) : null}
        The sloped edges at the gable ends often stick out less than the eaves. They are {split.exact ? '' : 'about '}
        {rakeFt} ft of the outline.
      </p>
    </div>
  );
}

/** What to check on site: what the aerial photo can't see, and for an attic the on-site checklist. */
function OnSite({ house, items, checklist, kneeWallPitch }: { house: HouseRef; items: readonly string[]; checklist: boolean; kneeWallPitch: number | null }) {
  const checks = useHouseSelect(house.estimateId, house.address, selectChecks);
  if (!items.length && !checklist) return null;
  return (
    <section aria-labelledby="roof-on-site-head" className="space-y-3">
      <SectionHead as="h3" id="roof-on-site-head">
        Check on site
      </SectionHead>
      {items.length ? (
        <ul className="space-y-1.5">
          {items.map((w) => (
            <li key={w} className="flex items-start gap-2 text-[15.5px] leading-snug font-semibold text-ink">
              <Icon icon={ListChecks} size="s" className="mt-0.5 shrink-0 text-ink-2" />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {checklist ? <OnSiteChecklist checks={checks} kneeWallPitch={kneeWallPitch} onChange={(c) => setLookupChecks(house.estimateId, house.address, c)} /> : null}
    </section>
  );
}

/**
 * The on-site checklist: knee walls, finished or cathedral rooms, and the attic access, each one
 * tap (a second tap on the same answer keeps it). A steep main roof (10/12 or more) puts the
 * knee-wall prompt first. The answers go with the house (and the report and summary).
 */
export function OnSiteChecklist({ checks, kneeWallPitch, onChange }: { checks: InsulationChecks; kneeWallPitch: number | null; onChange: (c: Partial<InsulationChecks>) => void }) {
  const ask = 'mb-1.5 block text-[16px] leading-snug font-bold text-ink';
  return (
    <div className="space-y-3.5" data-checklist>
      {kneeWallPitch !== null && checks.kneeWalls === null ? (
        <p className="flex items-start gap-2 text-[15.5px] leading-snug font-semibold text-ink">
          <Icon icon={TriangleAlert} size="s" className="mt-0.5 shrink-0 text-warn" />
          <span>{kneeWallPrompt(kneeWallPitch)}</span>
        </p>
      ) : null}
      <div>
        <span className={ask}>Knee walls?</span>
        <Segmented label="Knee walls" value={checks.kneeWalls} onChange={(v) => onChange({ kneeWalls: v })} options={YES_NO} />
      </div>
      <div>
        <span className={ask}>Finished or cathedral rooms?</span>
        <Segmented label="Finished or cathedral rooms" value={checks.finishedRooms} onChange={(v) => onChange({ finishedRooms: v })} options={YES_NO} />
      </div>
      <div>
        <span className={ask}>Attic access</span>
        <ChipGroup<AtticAccess> label="Attic access" value={checks.atticAccess} onChange={(v) => onChange({ atticAccess: v })} options={ACCESS_OPTIONS} />
      </div>
    </div>
  );
}

/**
 * A part of the roof by its name and faces only ("Lower roof · 2 faces"): its share of the roof deck
 * is the one number on its row (not also its size seen from above, which reads as a second footprint).
 */
export const partName = (s: Pick<RoofStructure, 'name' | 'faces'>) => (s.faces.length ? `${s.name} · ${s.faces.length === 1 ? '1 face' : `${s.faces.length} faces`}` : s.name);

/** The run around the house, with "rough" when it is from the building's size. */
const aroundText = (f: RoofFigures) => (f.wallRunFt === null ? '—' : `${num(roundFt(f.wallRunFt))} ft${f.wallRunRough ? ' (rough)' : ''}`);

/**
 * Insulation details, one level: the footprint and the run around the house (also in its closed
 * line, never cut off), the numbers the roof edges support (InsulationRows: eaves and rakes,
 * gable-end walls, rim joist, baffles, attic vents, with the floors and rafter spacing they use),
 * the roof deck by part of the roof, and each face's pitch and roof surface. The attic floor and
 * roof deck themselves are the dock's: not repeated here.
 */
function InsulationDetails({
  house,
  result,
  f,
  choices,
  structures,
  tracing,
}: {
  house: HouseRef;
  result: RoofResult;
  f: RoofFigures;
  choices: RoofChoices;
  structures: readonly RoofStructure[];
  tracing: readonly LatLng[] | null;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const checks = useHouseSelect(house.estimateId, house.address, selectChecks);
  const parts = open && structures.length > 1 ? structureFigures(result, structures, choices) : null;
  const byId = new Map(structures.map((s) => [s.id, s]));
  const row = 'flex items-baseline justify-between gap-3 py-2';
  const value = 'gauge-m text-[19px] whitespace-nowrap text-ink';
  return (
    <section className="plate overflow-hidden">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-sunken"
        >
          <span className="min-w-0">
            <span className="block text-[17px] font-extrabold text-ink">Insulation details</span>
            <span className="block text-[15px] font-semibold text-ink-2">{footprintText(result, f, tracing)}</span>
          </span>
          <Icon icon={ChevronDown} className={cx('shrink-0 text-ink-2 transition-transform duration-[var(--t-quick)]', open && 'rotate-180')} />
        </button>
      </h3>
      {open ? (
        <div id={id} className="space-y-4 border-t border-solid border-line px-4 pt-2 pb-4">
          <InsulationRows n={insulationNumbers(result, choices, f, checks)} f={f} kneeWalls={checks.kneeWalls} onChecks={(c) => setLookupChecks(house.estimateId, house.address, c)} />
          {parts ? (
            <div>
              <h4 className="sign-label text-ink-2 [--sign-size:11.5px]">Roof deck by part of the roof</h4>
              <ul className="mt-1 divide-y divide-solid divide-line">
                {parts.shares.map((p) => {
                  const s = byId.get(p.id);
                  if (!s) return null;
                  return (
                    <li key={p.id} className={row}>
                      <span className="min-w-0 text-[15.5px] font-semibold text-ink">
                        {partName(s)}
                        {p.state === 'off' ? <span className="text-ink-3"> · left out</span> : p.state === 'some' ? <span className="text-ink-3"> · some faces</span> : null}
                      </span>
                      <span className={value}>{p.state === 'off' ? '—' : `${sqftValue(p.deckSqft)} sq ft`}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
          {result.segments.length ? (
            <div>
              <h4 className="sign-label text-ink-2 [--sign-size:11.5px]">Each face</h4>
              <table className="mt-1 w-full text-left text-[15px] font-semibold text-ink">
                <thead className="text-ink-2">
                  <tr>
                    <th scope="col" className="py-1.5 pr-2 font-bold">
                      Face
                    </th>
                    <th scope="col" className="py-1.5 pr-2 font-bold">
                      Pitch
                    </th>
                    <th scope="col" className="py-1.5 pr-2 font-bold">
                      Faces
                    </th>
                    <th scope="col" className="py-1.5 text-right font-bold">
                      Roof surface
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-solid divide-line">
                  {result.segments.map((s) => (
                    <tr key={s.n} className={choices.excluded.includes(s.n) ? 'text-ink-3' : undefined}>
                      <td className="py-1.5 pr-2">{s.n}</td>
                      <td className="gauge-m py-1.5 pr-2 text-[17px]">{pitchText(s.rise)}</td>
                      <td className="py-1.5 pr-2">{facing(s.azimuthDeg, s.rise).replace(/^faces /, '')}</td>
                      <td className="gauge-m py-1.5 text-right text-[17px]">{sqftValue(s.areaM2 * SQFT_PER_M2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

const floorsWords = (n: number) => `${n} ${n === 1 ? 'floor' : 'floors'}`;
/** Square feet to one decimal ("10.7"). */
const tenths = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

/** One reading in Insulation details: what it is (and a line under it), and the number, "about" when it is. */
function Reading({ label, hint, value, about = false }: { label: string; hint?: string; value: string; about?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <dt className="min-w-0 text-ink-2">
        {label}
        {hint ? <span className="block text-[14.5px] leading-snug font-medium text-ink-3">{hint}</span> : null}
      </dt>
      <dd className="gauge-m text-[19px] whitespace-nowrap text-ink">
        {about ? <span className="font-sans text-[14.5px] font-semibold text-ink-2">about </span> : null}
        {value}
      </dd>
    </div>
  );
}

/**
 * Insulation details' numbers (lib/roof/insulation): the footprint and the run around the house,
 * the eaves and rakes of the outline (a roof with rakes), the gable-end walls, the rim joist with its
 * floors, the baffles with the rafter spacing, the attic vents, and on a steep roof the knee-wall
 * prompt until knee walls are answered on the checklist (`kneeWalls`; the report and summary drop
 * it then too). The floors and the rafter spacing are the house's (the on-site checklist's).
 */
export function InsulationRows({
  n,
  f,
  kneeWalls,
  onChecks,
}: {
  n: InsulationNumbers;
  f: RoofFigures;
  kneeWalls: InsulationChecks['kneeWalls'];
  onChecks: (c: Partial<InsulationChecks>) => void;
}) {
  const label = 'mb-1.5 block text-[15.5px] leading-snug font-bold text-ink';
  return (
    <>
      <dl className="divide-y divide-solid divide-line text-[15.5px] font-semibold" data-insulation>
        <Reading label="Footprint (roof seen from above, to the drip edge)" value={`${sqftValue(f.footprintSqft)} sq ft`} />
        <Reading label="Around the house (the wall run)" value={aroundText(f)} />
        {n.split.measured && n.rakeFt > 0 ? <Reading label="Eaves · rakes of the outline" about={n.approx} value={`${num(roundFt(n.eaveFt))} · ${num(roundFt(n.rakeFt))} ft`} /> : null}
        {n.gableEnds ? (
          <Reading label={n.gableEnds.count ? `Gable-end walls (${n.gableEnds.count})` : 'Gable-end walls'} about={n.gableEnds.count > 0} value={n.gableEnds.count ? `${sqftValue(n.gableEnds.sqft)} sq ft` : 'None'} />
        ) : null}
        {n.rimFt !== null ? <Reading label={`Rim joist (band), ${floorsWords(n.floors)}`} value={`${num(roundFt(n.rimFt))} ft`} /> : null}
        {n.baffles !== null ? <Reading label={`Baffles at the eaves, rafters ${n.rafterIn}" apart`} about={n.baffles > 0} value={num(n.baffles)} /> : null}
        {n.ventSqft ? (
          <Reading label="Attic vents, net free area (1/150 of the floor)" hint={`${tenths(n.ventSqft.at300)} sq ft at 1/300, with balanced high and low vents.`} value={`${tenths(n.ventSqft.at150)} sq ft`} />
        ) : null}
      </dl>
      <div className="space-y-3">
        <div>
          <span className={label}>Floors with a rim joist</span>
          <Segmented size="s" label="Floors with a rim joist" value={String(n.floors)} onChange={(v) => onChecks({ floors: Number(v) })} options={FLOOR_OPTIONS} />
        </div>
        <div>
          <span className={label}>Rafter spacing</span>
          <Segmented size="s" label="Rafter spacing" value={String(n.rafterIn)} onChange={(v) => onChecks({ rafterIn: Number(v) as RafterSpacing })} options={RAFTER_OPTIONS} />
        </div>
      </div>
      {n.kneeWallPitch !== null && kneeWalls === null ? (
        <p className="flex items-start gap-2 text-[15.5px] leading-snug font-semibold text-ink">
          <Icon icon={TriangleAlert} size="s" className="mt-0.5 shrink-0 text-warn" />
          <span>{kneeWallPrompt(n.kneeWallPitch)}</span>
        </p>
      ) : null}
    </>
  );
}

/** A plate that opens and closes; the line under the title says what is inside while it is closed. */
export function Section({ title, summary, startOpen, children }: { title: string; summary: string; startOpen: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  const id = useId();
  return (
    <section className="plate overflow-hidden">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-sunken"
        >
          <span className="min-w-0">
            <span className="block text-[17px] font-extrabold text-ink">{title}</span>
            {open ? null : <span className="block truncate text-[15px] font-semibold text-ink-2">{summary}</span>}
          </span>
          <Icon icon={ChevronDown} className={cx('shrink-0 text-ink-2 transition-transform duration-[var(--t-quick)]', open && 'rotate-180')} />
        </button>
      </h3>
      {open ? (
        <div id={id} className="space-y-3 border-t border-solid border-line px-4 pt-3 pb-4">
          {children}
        </div>
      ) : null}
    </section>
  );
}

/** A small reading: a label, a gauge number with its unit, and a line under it. */
export function Tile({ label, value, unit, sub }: { label: string; value: string; unit?: string; sub?: string }) {
  return (
    <div className="min-w-0 rounded-control bg-sunken px-3 py-2.5">
      <div className="text-[15px] leading-snug font-bold text-ink-2">{label}</div>
      {/* The unit wraps under a long number on a narrow phone instead of running out of the tile. */}
      <div className="flex flex-wrap items-baseline gap-x-1.5 text-ink">
        <span className="gauge text-[32px]">{value}</span>
        {unit ? <span className="text-[15px] font-extrabold">{unit}</span> : null}
      </div>
      {sub ? <div className="text-[15px] leading-snug font-medium text-ink-3">{sub}</div> : null}
    </div>
  );
}
