'use client';
// Adjust, under the house check: everything the estimator can change or look up, in one disclosure
// (closed at first) of one level.
//   (a) the eaves overhang (the house's, so every area of the estimate uses it), with what it changes
//   (b) the roof's parts and faces (StructuresList, passed in)
//   (c) what to check on site (what the aerial photo can't see)
//   (d) Insulation details: footprint, the run around the house, the roof deck by part of the roof
//       and each face's pitch; one level, nothing truncated
//   (e) where the numbers come from (the source line, passed in), under the disclosure
// Roofing squares, bundles, waste, edges and materials are for roofers: they stay on the printed
// report and in Copy summary, not here. Section and Tile are shared with Measure's pitch photo.
import { useId, useState, type ReactNode } from 'react';
import { DEFAULT_OVERHANG_IN, facing, OVERHANG_CHOICES, pitchText, roofFigures, roundFt, roundSqft, SQFT_PER_M2, type RoofChoices, type RoofFigures, type RoofResult } from '@/lib/roof/lookup';
import { structureFigures, type RoofStructure } from '@/lib/roof/structures';
import { selectOverhang, setLookupOverhang, useHouseSelect } from '@/lib/offline/roofLookup';
import { num } from '@/lib/format';
import { ChevronDown, cx, deltaText, Icon, ListChecks, SectionHead, Segmented } from '@/components/daymark';
import { sqftValue, type HouseRef } from './useTakeoff';
import { setAdjustOpen, useAdjustOpen } from './adjustOpen';

const OVERHANG_OPTIONS = OVERHANG_CHOICES.map((o) => ({
  value: String(o),
  label: o ? `${o}"` : 'None',
}));

/**
 * Adjust, one disclosure (closed at first, then as the estimator left it: adjustOpen): its closed
 * line says what is set ('Eaves 12" · 4 of 5 faces · Footprint 2,340 sq ft · Around the house 184 ft').
 * Open: the overhang, the faces (`faces`, or nothing when Google found none), what to check on site
 * and Insulation details. The source line (with New lookup) stays under it, open or not.
 * `everyArea`: in an estimate, where every area shares the overhang. `number`: what this area calls
 * its number ("Attic floor").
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
  everyArea,
  source,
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
  everyArea: boolean;
  source: ReactNode;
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
              {open ? null : <span className="block text-[15px] font-semibold text-ink-2">{adjustSummary(result, f)}</span>}
            </span>
            <Icon icon={ChevronDown} className={cx('shrink-0 text-ink-2 transition-transform duration-[var(--t-quick)]', open && 'rotate-180')} />
          </button>
        </h2>
        {open ? (
          <div id={id} className="space-y-5 border-t border-solid border-line px-4 pt-4 pb-4">
            <Overhang house={house} result={result} f={f} choices={choices} number={number} everyArea={everyArea} />
            {faces}
            <OnSite items={onSite} />
            <InsulationDetails result={result} f={f} choices={choices} structures={structures} />
          </div>
        ) : null}
      </div>
      {source}
    </section>
  );
}

/** Adjust's closed line: what is set and the footprint, never cut off ('Eaves 12" · 4 of 5 faces · Footprint 2,340 sq ft · Around the house 184 ft'). */
export function adjustSummary(result: Pick<RoofResult, 'segments'>, f: RoofFigures): string {
  const eaves = f.overhangIn ? `Eaves ${f.overhangIn}"` : 'No eaves overhang';
  const faces = result.segments.length ? ` · ${f.facesKept} of ${result.segments.length} faces` : '';
  return `${eaves}${faces} · Footprint ${sqftValue(f.footprintSqft)} sq ft · Around the house ${aroundText(f)}`;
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
    </section>
  );
}

/** What to check on site: what the aerial photo can't see. */
function OnSite({ items }: { items: readonly string[] }) {
  if (!items.length) return null;
  return (
    <section aria-labelledby="roof-on-site-head" className="space-y-2">
      <SectionHead as="h3" id="roof-on-site-head">
        Check on site
      </SectionHead>
      <ul className="space-y-1.5">
        {items.map((w) => (
          <li key={w} className="flex items-start gap-2 text-[15.5px] leading-snug font-semibold text-ink">
            <Icon icon={ListChecks} size="s" className="mt-0.5 shrink-0 text-ink-2" />
            <span>{w}</span>
          </li>
        ))}
      </ul>
    </section>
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
 * line, never cut off), the roof deck by part of the roof, and each face's pitch and roof surface.
 * The attic floor and roof deck themselves are the dock's: not repeated here.
 */
function InsulationDetails({ result, f, choices, structures }: { result: RoofResult; f: RoofFigures; choices: RoofChoices; structures: readonly RoofStructure[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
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
            <span className="block text-[15px] font-semibold text-ink-2">
              Footprint {sqftValue(f.footprintSqft)} sq ft · Around the house {aroundText(f)}
            </span>
          </span>
          <Icon icon={ChevronDown} className={cx('shrink-0 text-ink-2 transition-transform duration-[var(--t-quick)]', open && 'rotate-180')} />
        </button>
      </h3>
      {open ? (
        <div id={id} className="space-y-4 border-t border-solid border-line px-4 pt-2 pb-4">
          <dl className="divide-y divide-solid divide-line text-[15.5px] font-semibold">
            <div className={row}>
              <dt className="text-ink-2">Footprint (roof seen from above, to the drip edge)</dt>
              <dd className={value}>{sqftValue(f.footprintSqft)} sq ft</dd>
            </div>
            <div className={row}>
              <dt className="text-ink-2">Around the house (the wall run)</dt>
              <dd className={value}>{aroundText(f)}</dd>
            </div>
          </dl>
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
