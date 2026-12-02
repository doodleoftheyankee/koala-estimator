'use client';
// "House from above" (P1-D): one lookup of the house fills every area it can, from the top of the
// Areas step, instead of a sheet per area that each re-identifies the same garage.
//
//   HouseCard   the card at the top of the Areas step: the house's numbers once it is looked up
//               ("Attic floor 1,450 · Roof deck 1,620 · Pitch 6/12") and one button: "Look up the
//               house" (runs the lookup, once: every area shares it) or "Add to estimate" (opens
//               it, no new lookup). Why not, when it can't (no address, no signal, a signed quote).
//   HouseSheet  the same takeoff body as an area's sheet (the photo, the house check, the
//               lower-roof question, Adjust), with the "Add to estimate" checklist under the
//               question (lib/roof/checklist: built from the roof's parts, ticked from the areas
//               and job types the estimate has; walls with their height and stories, the rim joist
//               with its floors). The dock holds the house's numbers and "Fill 3 areas"; it waits
//               for the house check and a lower roof's answer, asks before it replaces a size the
//               estimator put in, and never changes a quote that is out or signed. The pass goes
//               through lib/roof/apply (the area handles it: AreasStep).
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { EstimateDraft } from '@/lib/sync/draft';
import { DEFAULT_OVERHANG_IN, NOT_CONFIGURED_MESSAGE, pitchText, roofFigures, roundFt, type RoofPick, type RoofResult } from '@/lib/roof/lookup';
import type { ApplyChoices } from '@/lib/roof/apply';
import { addNote, addRows, replaceRowsQuestion, type AddJob, type AddRow, type MaterialInfo } from '@/lib/roof/checklist';
import { openQuestions, roofStructures, startFaces, structureRoles } from '@/lib/roof/structures';
import type { SourceInfo } from '@/lib/roof/sources';
import { wallDefaults, type WallSetup } from '@/lib/roof/walls';
import { useAreaPick, useHouseLookup, useSavedHouse, type HouseLookup } from '@/lib/offline/roofLookup';
import { setWallSetup, useWallSetup } from '@/lib/offline/wallSetup';
import { withTrace } from '@/lib/roof/trace';
import { withBuildings } from '@/lib/roof/buildings';
import { num } from '@/lib/format';
import { Button, Check, cx, HousePlus, Icon, IconButton, Satellite, Segmented, SignLabel, X } from '@/components/daymark';
import { useOnline } from '../hooks';
import { sourceInfo, useModalSheet, useRoofConfigured } from './RoofLookup';
import { BlockedLink, HouseReadout, ShareMenu, sqftValue, TakeoffBody, TakeoffDock, TARGETS, useTakeoff, type Takeoff } from './RoofTakeoff';
import { lowerRoofBlock } from './roof/StructuresList';
import { WallSteppers } from './roof/WallSteppers';

/** The checklist's id, for the dock's "why not" link. */
export const ADD_ID = 'roof-add-to-estimate';

/** What "Fill" hands the Areas step: the lookup, the choices, the rows and the ones ticked, and where the numbers come from. */
export interface HouseAdd {
  result: RoofResult;
  choices: ApplyChoices;
  rows: AddRow[];
  ticked: ReadonlySet<AddJob>;
  source: SourceInfo;
}

/**
 * The card's words and button. With a lookup on the phone it opens with no signal; a new one needs
 * a connection (and the lookup switched on). A quote that is out or signed says so instead.
 */
export function houseButton(o: { online: boolean; address: string | null; configured: boolean; saved: boolean; running: boolean; refusal: string | null; summary: string | null }): {
  label: string;
  disabled: boolean;
  text: string;
  why: boolean;
} {
  const add = 'Add to estimate';
  const look = 'Look up the house';
  if (o.refusal) return { label: o.saved ? add : look, disabled: !o.saved, text: o.refusal, why: true };
  if (!o.address) return { label: look, disabled: true, text: 'Add the street, city, state and ZIP on the Customer step to look the house up.', why: true };
  if (o.running) return { label: add, disabled: false, text: 'Looking up the house…', why: false };
  if (o.saved) return { label: add, disabled: false, text: o.summary ?? 'Looked up. Tap to fill the areas from it.', why: false };
  if (!o.online) return { label: look, disabled: true, text: 'No signal. Looking up the house needs a connection.', why: true };
  if (!o.configured) return { label: look, disabled: true, text: NOT_CONFIGURED_MESSAGE, why: true };
  return { label: look, disabled: false, text: 'One lookup fills the attic, garage, walls and rim joist.', why: false };
}

/** The house's numbers as the card says them: "Attic floor 1,450 · Roof deck 1,620 · Pitch 6/12 · a lower roof to answer". */
export function houseSummary(h: Pick<HouseLookup, 'last' | 'roles' | 'faces' | 'overhangIn'> & Partial<Pick<HouseLookup, 'rakeIn' | 'trace' | 'buildings'>>): string | null {
  const google = h.last?.result;
  if (!google) return null;
  // The outline traced on the photo in place of Google's, and the buildings kept that count as living space (P2-B).
  const r = withTrace(google, h.trace ?? null, h.buildings ?? []);
  const structures = roofStructures(r);
  const roles = structureRoles(r, structures, h.roles);
  const overhangIn = h.overhangIn ?? DEFAULT_OVERHANG_IN;
  const f = withBuildings(roofFigures(r, { overhangIn, rakeIn: h.rakeIn ?? null, ...(h.faces.house ?? startFaces(r, structures, roles, 'house')) }), h.buildings ?? [], 'attic', overhangIn, r);
  const open = openQuestions(structures, roles).length;
  return [
    `Attic floor ${sqftValue(f.floorSqft)}`,
    `Roof deck ${sqftValue(f.deckSqft)}`,
    f.mainPitch === null ? null : `Pitch ${pitchText(f.mainPitch)}`,
    open ? (open === 1 ? 'a lower roof to answer' : `${open} lower roofs to answer`) : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The card at the top of the Areas step. */
export function HouseCard({ estimateId, address, refusal, onOpen }: { estimateId: string; address: string | null; refusal: string | null; onOpen: () => void }) {
  const head = useId();
  const online = useOnline();
  const state = useHouseLookup(estimateId, address);
  // The house's lookup saved on the phone opens with no signal too (as an area's button).
  useSavedHouse(estimateId, address, online);
  const configured = useRoofConfigured(online && Boolean(address));
  const summary = useMemo(() => houseSummary(state), [state]);
  const b = houseButton({ online, address, configured, saved: Boolean(state.last), running: Boolean(state.running), refusal, summary });
  return (
    <section aria-labelledby={head} data-house-card className="plate space-y-3 p-4">
      <h2 id={head} className="flex items-center gap-2 text-[19px] leading-tight font-extrabold text-ink">
        <Icon icon={Satellite} />
        House from above
      </h2>
      <p className={cx('text-[15px] leading-snug', b.why ? 'font-bold text-ink-2' : 'font-semibold text-ink-2')}>{b.text}</p>
      <Button size="lg" block icon={state.last ? HousePlus : Satellite} disabled={b.disabled} onClick={onOpen}>
        {b.label}
      </Button>
    </section>
  );
}

/** The house's choices for the pass: the house's, the garage's and the wall run's faces with the overhang, and the walls' setup. */
export function houseApplyChoices(t: Pick<Takeoff, 'result' | 'houseChoices' | 'structures' | 'roles'> & { state: Pick<HouseLookup, 'faces'> & Partial<Pick<HouseLookup, 'buildings'>> }, setup: WallSetup): ApplyChoices | null {
  if (!t.result || !t.houseChoices) return null;
  const faces = (c: { excluded: readonly number[]; unmatchedOut: boolean }) => ({ excluded: [...c.excluded], unmatchedOut: c.unmatchedOut });
  return {
    overhangIn: t.houseChoices.overhangIn,
    rakeIn: t.houseChoices.rakeIn,
    house: faces(t.houseChoices),
    garage: faces(t.state.faces.garage ?? startFaces(t.result, t.structures, t.roles, 'garage')),
    wallFaces: faces(t.state.faces.walls ?? startFaces(t.result, t.structures, t.roles, 'walls')),
    wallSetup: setup,
    ...(t.state.buildings?.length ? { buildings: t.state.buildings } : {}),
  };
}

/**
 * The wall run the walls and the rim joist go round (the wall run's own faces), with the buildings
 * kept that count in it (living space), as the Walls and Rim joist rows fill it: their steppers'
 * lines say this run. Rounded feet, or null with no outline.
 */
export function checklistRunFt(result: RoofResult, choices: ApplyChoices): number | null {
  const own = roofFigures(result, { overhangIn: choices.overhangIn, rakeIn: choices.rakeIn, ...(choices.wallFaces ?? choices.house) });
  const run = withBuildings(own, choices.buildings ?? [], 'walls', choices.overhangIn, result).wallRunFt;
  return run === null ? null : roundFt(run);
}

/** What each row fills, as its title: "Attic floor" (or "Roof deck"), "Garage ceiling", "Walls", "Rim joist", "Crawlspace floor". */
const ROW_TITLE: Record<AddJob, string> = { attic: 'Attic floor', garage: 'Garage ceiling', walls: 'Walls', rim_joist: 'Rim joist', crawlspace: 'Crawlspace floor' };
const rowTitle = (row: AddRow) => (row.job === 'attic' && row.pick === 'deck' ? 'Roof deck' : ROW_TITLE[row.job]);

/** A row's number: its square feet, or a wall run waiting for its height ("112 ft run"); a dash with none. */
function rowValue(row: AddRow): { gauge: string; unit: string | null } {
  if (!row.number.ok) return { gauge: '—', unit: null };
  if (row.sqft !== null && row.sqft > 0) return { gauge: num(row.sqft), unit: 'sq ft' };
  if ('wallRunFt' in row.number) return { gauge: num(row.number.wallRunFt), unit: 'ft run' };
  return { gauge: '—', unit: null };
}

/** The checklist under the question: one row per area the lookup can fill (exported for its render test). */
export function AddChecklist({
  rows,
  ticked,
  setup,
  runFt,
  onTick,
  onPick,
  onSetup,
}: {
  rows: readonly AddRow[];
  ticked: ReadonlySet<AddJob>;
  setup: WallSetup;
  runFt: number | null;
  onTick: (job: AddJob, on: boolean) => void;
  onPick: (pick: RoofPick) => void;
  onSetup: (change: Partial<WallSetup>) => void;
}) {
  const head = useId();
  return (
    <section id={ADD_ID} tabIndex={-1} aria-labelledby={head} className="plate space-y-3 p-3.5 outline-none">
      <div className="space-y-1">
        <h3 id={head} className="text-[18px] leading-snug font-extrabold text-ink">
          Add to estimate
        </h3>
        <p className="text-[15px] leading-snug font-medium text-ink-2">Each area ticked is filled from this lookup, or made. A size already there is replaced only if you say so.</p>
      </div>
      <ul className="divide-y divide-line overflow-hidden rounded-control border-[length:var(--bw)] border-solid border-edge">
        {rows.map((row) => {
          const on = ticked.has(row.job);
          const value = rowValue(row);
          return (
            <li key={row.job} data-add-row={row.job}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                disabled={!row.number.ok}
                onClick={() => onTick(row.job, !on)}
                className={cx(
                  'flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left transition-colors duration-[var(--t-quick)] focus-visible:-outline-offset-[5px] disabled:cursor-not-allowed',
                  on ? 'bg-hivis-wash' : 'bg-surface enabled:hover:bg-sunken',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cx(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border-[length:var(--bw)] border-solid',
                    on ? 'border-hivis-edge bg-hivis text-on-hivis' : 'border-edge bg-surface',
                  )}
                >
                  {on ? <Icon icon={Check} size="s" /> : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[17px] leading-snug font-bold text-ink">{rowTitle(row)}</span>
                  <span className="block text-[15px] leading-snug font-medium text-ink-2 [overflow-wrap:anywhere]">{row.areaId ? `Fills ${row.areaName}` : `New area: ${row.areaName}`}</span>
                  {row.replaces !== null ? <span className="block text-[15px] leading-snug font-bold text-warn">Has {num(row.replaces)} sq ft now</span> : null}
                  {!row.number.ok ? <span className="block text-[15px] leading-snug font-semibold text-ink-2">{row.number.reason}</span> : null}
                </span>
                <span className="flex shrink-0 items-baseline gap-1">
                  <span className="gauge-m text-[22px] leading-none text-ink">{value.gauge}</span>
                  {value.unit ? <SignLabel size={11}>{value.unit}</SignLabel> : null}
                </span>
              </button>
              {on && row.job === 'attic' ? (
                <div className="bg-hivis-wash px-3 pb-3">
                  <Segmented
                    size="s"
                    label="Number for the attic"
                    value={row.pick}
                    onChange={onPick}
                    options={[
                      { value: 'floor', label: 'Attic floor' },
                      { value: 'deck', label: 'Roof deck' },
                    ]}
                  />
                </div>
              ) : null}
              {on && (row.job === 'walls' || row.job === 'rim_joist') ? (
                <div className="bg-hivis-wash px-3 pb-3">
                  <WallSteppers job={row.job} setup={setup} runFt={runFt} onChange={onSetup} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const FILL_KEY = (rows: readonly AddRow[], ticked: ReadonlySet<AddJob>) =>
  rows
    .filter((x) => ticked.has(x.job))
    .map((x) => `${x.job}:${x.pick}:${x.sqft}:${x.replaces}`)
    .join('|');

/** The sheet: the house's takeoff and the checklist, with "Fill 3 areas" in the dock. */
export function HouseSheet({
  draft,
  address,
  refusal = null,
  material = null,
  onAdd,
  onClose,
}: {
  draft: EstimateDraft;
  /** The address to look up (complete; see lookupAddress). */
  address: string;
  /** Why this estimate takes no numbers (its quote is out, or it is signed): Fill waits and says so. */
  refusal?: string | null;
  /** The option picked and the option recipes: a spray-foam attic starts on the roof deck. */
  material?: MaterialInfo | null;
  onAdd: (u: HouseAdd) => void;
  onClose: () => void;
}) {
  const t = useTakeoff({ estimateId: draft.id, areaId: null, address, job: 'attic' });
  const online = useOnline();
  const { state, result, f } = t;
  // The walls and the rim joist start on the stories Google's heights give the house (contract 1.3).
  const google = t.google;
  const startSetup = useMemo(() => wallDefaults(google), [google]);
  const setup = useWallSetup(draft.id, address, startSetup);

  // Opening the sheet looks the house up, unless this visit already did (or is doing) it, on any
  // area, or it just failed (then the error shows with Try again, rather than paying again unasked).
  useEffect(() => {
    if (!state.running && !state.last && !state.error) t.start();
    // Only on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const dialog = useRef<HTMLDivElement>(null);
  useModalSheet(dialog, onClose);

  // The attic's number: the estimator's own choice here, or the attic area's (its sheet), else the job and material.
  const atticArea = draft.areas.find((a) => a.jobType === 'attic') ?? draft.areas.find((a) => a.jobType === 'commercial');
  const areaPick = useAreaPick(atticArea?.id ?? '');
  const [atticPick, setAtticPick] = useState<RoofPick | null>(null);
  const { houseChoices, structures, roles } = t;
  const savedFaces = state.faces;
  const kept = state.buildings;
  const choices = useMemo(() => houseApplyChoices({ result, houseChoices, state: { faces: savedFaces, buildings: kept }, structures, roles }, setup), [result, houseChoices, savedFaces, kept, structures, roles, setup]);
  // The wall run the walls and the rim joist go round, as their rows fill it.
  const runFt = useMemo(() => (result && choices ? checklistRunFt(result, choices) : null), [result, choices]);
  const rows = useMemo(
    () => (result && choices ? addRows(draft, result, choices, { structures, roles }, { material, atticPick: atticPick ?? (atticArea ? areaPick : null) }) : []),
    [draft, result, choices, structures, roles, material, atticPick, atticArea, areaPick],
  );
  // The estimator's own ticks over the defaults (which follow the answers: a lower roof answered Garage ticks the Garage of a new estimate).
  const [ticks, setTicks] = useState<Partial<Record<AddJob, boolean>>>({});
  const ticked = useMemo(() => new Set(rows.filter((x) => x.number.ok && (ticks[x.job] ?? x.checked)).map((x) => x.job)), [rows, ticks]);
  const count = ticked.size;
  const question = replaceRowsQuestion(rows, ticked);
  const key = FILL_KEY(rows, ticked);
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const asking = question !== null && askedFor === key;

  const blocked = refusal
    ? { text: refusal, target: null }
    : t.needsConfirm
      ? { text: 'Check the house first: tap Right house.', target: TARGETS.house }
      : (lowerRoofBlock(t) ?? (count === 0 ? { text: 'Tick an area to fill.', target: ADD_ID } : null));
  const fill = () => {
    if (!result || !choices || blocked) return;
    onAdd({ result, choices, rows, ticked, source: sourceInfo(t) });
  };

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label="House from above"
      tabIndex={-1}
      className="fixed inset-0 z-50 m-0 flex flex-col overflow-y-auto overscroll-contain bg-canvas text-ink outline-none [--photo-room:460px]"
    >
      <div data-sheet-head className="sticky top-0 z-10 border-b-[length:var(--bw-x)] border-solid border-rule bg-surface" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-2.5">
          <IconButton icon={X} label="Close" onClick={onClose} />
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-2 text-[22px] leading-tight font-extrabold tracking-[-0.01em]">
              <Icon icon={Satellite} />
              House from above
            </h2>
            <p className="truncate text-[15px] font-semibold text-ink-2">{draft.property.street.trim() || address}</p>
          </div>
          {/* New lookup needs a connection; the lookup on screen (saved on the phone) works without one. */}
          <ShareMenu data={t.data} busy={Boolean(state.running)} onNewLookup={result && online ? () => t.start({ pin: t.last?.pin ?? null, fresh: true }) : null} />
        </div>
      </div>

      <div className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 pt-4 pb-6">
        <TakeoffBody
          t={t}
          mode="house"
          label={address}
          steps={{ onMeasure: onClose }}
          extra={
            rows.length ? (
              <AddChecklist
                rows={rows}
                ticked={ticked}
                setup={setup}
                runFt={runFt}
                onTick={(job, on) => setTicks((prev) => ({ ...prev, [job]: on }))}
                onPick={setAtticPick}
                onSetup={(c) => setWallSetup(draft.id, address, c, startSetup)}
              />
            ) : null
          }
        />
      </div>

      <TakeoffDock
        t={t}
        position="sticky"
        readout={f ? <HouseReadout t={t} /> : null}
        blocked={blocked ? <BlockedLink text={blocked.text} target={blocked.target} /> : asking ? question : null}
        note={addNote(rows, ticked)}
      >
        {asking ? (
          <div className="grid grid-cols-2 gap-3">
            <Button size="lg" onClick={() => setAskedFor(null)}>
              Cancel
            </Button>
            <Button variant="primary" size="lg" onClick={fill}>
              Replace
            </Button>
          </div>
        ) : (
          <Button
            variant="primary"
            size="lg"
            block
            icon={HousePlus}
            disabled={Boolean(blocked) || count === 0}
            onClick={() => {
              if (blocked) return;
              if (question !== null) setAskedFor(key);
              else fill();
            }}
          >
            {count === 0 ? 'Nothing ticked' : `Fill ${count} ${count === 1 ? 'area' : 'areas'}`}
          </Button>
        )}
      </TakeoffDock>
    </div>
  );
}
