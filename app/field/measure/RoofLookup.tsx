'use client';
// "Look up from the address": the roof takeoff for an area, in the Daymark field register. The
// Roof Takeoff service finds the house on Google's aerial photo and measures the roof. The sheet
// opens on the photo and the house check ("Right house" / "Tap the right roof"); the rest of the
// body is RoofTakeoff's (how far to trust it, Adjust). The dock at the bottom holds the number the
// area needs, live: readout tiles for an attic ("Which number to use": attic floor or roof deck,
// the chosen one hi-vis), one reading for a crawlspace floor, a garage ceiling or a wall run, and
// Use, repeating the chosen value ("Use 1,970 sq ft"); when Use has to wait, why, as a link to what
// is open. The ⋯ menu in the header has Print or save PDF, Copy summary and New lookup. Nothing
// changes in the estimate until Use, which hands the area the lookup, the choices and where the
// number comes from (the lookup, how far to trust it, who checked the house, the roof's parts): the
// area puts the number in through lib/roof/apply (the one path, which never changes a sent or signed
// quote) and keeps its source (lib/roof/sources). The button's number and the one put in both come
// from apply's lookupNumber. With no signal, a house whose lookup is saved on the phone still opens
// ("Open saved lookup", P1-B): the check, the lower-roof question and Use all work offline; only a
// new lookup needs a connection.
//
// P1-D: a rim joist takes the band length (the wall run × floors) at 1 ft high, and exterior walls
// can take their height and stories here (the steppers under the number: "Wall area ≈ run ×
// height"); both go into Measure as before. The attic starts on the roof deck for spray foam (the
// job and its material). When the area already has square feet that Use would change, it asks
// first ("Replace" or "Keep").
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { AreaDraft } from '@/lib/sync/draft';
import type { Measurement } from '@/lib/measure/measure';
import { JOB_WORDS, LEFT_OUT_TOO_BIG, NOT_CONFIGURED_MESSAGE, roofJob, roundFt, usesWallRun, whenText, type RoofChoices, type RoofFigures, type RoofJob, type RoofPick, type RoofResult } from '@/lib/roof/lookup';
import { lookupNumber, replacesSqft, sqftAfter, TRACE_FIRST, type ApplyChoices, type LookupNumber } from '@/lib/roof/apply';
import { defaultPick, type MaterialInfo } from '@/lib/roof/checklist';
import type { SourceInfo } from '@/lib/roof/sources';
import { DEFAULT_WALL_SETUP, wallDefaults, type WallSetup } from '@/lib/roof/walls';
import type { AddedBuilding } from '@/lib/roof/buildings';
import { roofLookupService, selectChecks, setAreaPick, useAreaPick, useHouseLookup, useSavedHouse } from '@/lib/offline/roofLookup';
import { setWallSetup, useWallSetup } from '@/lib/offline/wallSetup';
import { num } from '@/lib/format';
import { Button, cx, Icon, IconButton, LiveNumber, ReadoutTiles, Satellite, SignLabel, TriangleAlert, X } from '@/components/daymark';
import { useOnline } from '../hooks';
import { BlockedLink, ShareMenu, sqftValue, TakeoffBody, TakeoffDock, TARGETS, useTakeoff, type Takeoff } from './RoofTakeoff';
import { CHECK_FACES, rangeText, shownSqft } from './roof/ReadoutDock';
import { lowerRoofBlock } from './roof/StructuresList';
import { WallSteppers } from './roof/WallSteppers';

/**
 * What Use hands the area: the lookup, the house's (and a garage's) face choices with the overhang,
 * the number chosen, and what the area keeps about where it came from. The area applies it with
 * lib/roof/apply's applyLookup.
 */
export interface RoofUse {
  result: RoofResult;
  choices: ApplyChoices;
  pick: RoofPick;
  source: SourceInfo;
}

/** What the area keeps about the lookup on screen (lib/roof/sources): who checked the house only when someone did. */
export function sourceInfo(t: Pick<Takeoff, 'last' | 'confidence' | 'state' | 'structures' | 'roles'>): SourceInfo {
  return {
    lookupId: t.last?.lookupId ?? '',
    confidence: t.confidence?.level ?? 'check',
    confirmedBy: t.state.confirmed ? (t.state.check?.byName ?? null) : null,
    structures: t.structures,
    roles: t.roles,
    // The on-site checklist goes with the number (P1-F).
    checks: selectChecks(t.state),
  };
}

/** Whether the lookup is switched on on the server (asked only when it could be used). */
export function useRoofConfigured(ask: boolean): boolean {
  const [configured, setConfigured] = useState(true);
  useEffect(() => {
    // navigator.onLine too: the first render after a page opens offline still says online.
    if (!ask || !navigator.onLine) return;
    let live = true;
    void roofLookupService().then((r) => live && setConfigured(r.configured));
    return () => {
      live = false;
    };
  }, [ask]);
  return configured;
}

const LOOK_UP = 'Look up from the address';

/**
 * The area's lookup button: its words, whether it can be used, and the line under it (why not, in
 * bold). With no signal only a lookup saved on the phone opens ("Open saved lookup"); a new lookup
 * needs a connection. With the lookup switched off on the server, a saved one still opens.
 */
export function lookupButton(o: { online: boolean; address: string | null; configured: boolean; saved: boolean; running: boolean; street: string; lookedUpAt: string | null; now?: Date }): {
  label: string;
  disabled: boolean;
  text: string;
  why: boolean;
} {
  const street = o.street.trim();
  const when = o.lookedUpAt ? whenText(new Date(o.lookedUpAt), o.now) : null;
  if (!o.online) {
    return o.saved
      ? { label: 'Open saved lookup', disabled: false, text: `No signal. Opens the lookup of ${street} saved on this phone${when ? ` (${when})` : ''}.`, why: false }
      : { label: LOOK_UP, disabled: true, text: 'No signal. The satellite lookup needs a connection.', why: true };
  }
  if (!o.address) return { label: LOOK_UP, disabled: true, text: 'Fill in the street, city, state and ZIP first (Customer step).', why: true };
  if (!o.configured && !o.saved) return { label: LOOK_UP, disabled: true, text: NOT_CONFIGURED_MESSAGE, why: true };
  const text = o.running
    ? `Looking up ${street}…`
    : o.saved
      ? `Looked up ${street}${when ? ` ${when}` : ''}. Tap to see it again.`
      : `Measures ${street} from Google's aerial photo: attic floor, roof deck and wall run.`;
  return { label: LOOK_UP, disabled: false, text, why: false };
}

/** The button under Measure on an area, with why it can't be used yet. */
export function RoofLookupButton({ estimateId, address, street, onOpen }: { estimateId: string; address: string | null; street: string; onOpen: () => void }) {
  const online = useOnline();
  const state = useHouseLookup(estimateId, address);
  // The house's lookup saved on the phone (with no signal, the same house's from elsewhere): it opens offline.
  useSavedHouse(estimateId, address, online);
  // Ask the server whether the lookup is on only when it could be used (signal and an address).
  const configured = useRoofConfigured(online && Boolean(address));
  const b = lookupButton({ online, address, configured, saved: Boolean(state.last), running: Boolean(state.running), street, lookedUpAt: state.last?.lookedUpAt ?? null });
  return (
    <div className="space-y-1.5">
      <Button size="lg" block icon={Satellite} disabled={b.disabled} onClick={onOpen}>
        {b.label}
      </Button>
      <p className={cx('text-[15px] leading-snug', b.why ? 'font-bold text-ink-2' : 'font-medium text-ink-2')}>{b.text}</p>
    </div>
  );
}

/**
 * What Use would put into this area, or why it can't yet (apply's lookupNumber, so the button's
 * number is the one the area gets). `parts` is the button's words around the number: the square
 * feet, or for a wall run with no height yet the run ("Use 184 ft as the wall run"). `got`: the
 * number itself, for what it would replace.
 */
function usableFor(
  result: RoofResult,
  choices: RoofChoices,
  houseChoices: RoofChoices,
  job: RoofJob,
  pick: RoofPick,
  source: SourceInfo,
  area: { sqft: number; measurement: Measurement | undefined },
  setup: WallSetup,
  buildings: readonly AddedBuilding[] = [],
): { use: RoofUse; parts: [string, string, string]; got: Extract<LookupNumber, { ok: true }> } | { reason: string } {
  const faces = (c: RoofChoices) => ({ excluded: c.excluded, unmatchedOut: c.unmatchedOut });
  // The garage has faces of its own; every other area takes the house's (the wall run its own, as this sheet's).
  const apply: ApplyChoices = {
    overhangIn: choices.overhangIn,
    rakeIn: choices.rakeIn,
    house: faces(job === 'garage' ? houseChoices : choices),
    garage: job === 'garage' ? faces(choices) : null,
    ...(usesWallRun(job) ? { wallSetup: setup } : {}),
    ...(buildings.length ? { buildings } : {}),
  };
  const got = lookupNumber(result, apply, job, pick);
  if (!got.ok) return { reason: got.reason };
  const parts: [string, string, string] =
    'wallRunFt' in got && got.heightFt === null ? ['Use', num(got.wallRunFt), 'ft as the wall run'] : ['Use', num(sqftAfter(got, { sqft: area.sqft }, area.measurement)), 'sq ft'];
  return { use: { result, choices: apply, pick, source }, parts, got };
}

/** "Use 1,970 sq ft", the number in gauge numerals; one text run, so it is also the button's name. */
function UseLabel({ parts }: { parts: [string, string, string] }) {
  return (
    <span>
      {parts[0]} <span className="gauge-m text-[26px] leading-none">{parts[1]}</span> {parts[2]}
    </span>
  );
}

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * What Tab moves through while the sheet is open, in order: the sheet's controls that are shown and
 * in the tab order (not a radio group's other options), then a toast's buttons (its Undo).
 */
export function tabOrder(sheet: HTMLElement): HTMLElement[] {
  const toast = [...document.querySelectorAll<HTMLElement>('[data-toast-region] button:not([disabled])')];
  return [...sheet.querySelectorAll<HTMLElement>(FOCUSABLE), ...toast].filter((el) => el.tabIndex >= 0 && !el.closest('[role=menu]') && (el.offsetParent !== null || el.getClientRects().length > 0));
}

/**
 * A full-screen sheet's modal behaviour (the area's Roof lookup, House from above): focus moves in
 * when it opens and back to what opened it when it closes; the page behind it doesn't scroll;
 * Escape closes it; Tab stays inside it and reaches a toast's Undo too (toasts sit above the
 * sheet's dock but outside the sheet, components/daymark/Toast, so the order is kept here).
 */
export function useModalSheet(dialog: RefObject<HTMLDivElement | null>, onClose: () => void): void {
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
      if (opener?.isConnected) opener.focus();
    };
    // Only on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const box = dialog.current;
      if (e.key !== 'Tab' || !box) return;
      const items = tabOrder(box);
      if (!items.length) return;
      // From an open menu (which closes on Tab), Tab goes on from its ⋯ button.
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const menu = active?.closest('[role=menu]');
      const from = menu ? box.querySelector<HTMLElement>(`[aria-controls="${menu.id}"]`) : active;
      const at = from ? items.indexOf(from) : -1;
      e.preventDefault();
      const next = at === -1 ? (e.shiftKey ? items.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + items.length) % items.length;
      items[next]!.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [dialog]);
}

/**
 * The dock's question before Use replaces square feet the area has (P1-D): the area's size now and
 * the new one, with Keep and Replace. Its words: "Attic has 1,530 sq ft. Replace it with 1,370?"
 */
export function replaceQuestion(name: string, had: number, next: number | null): string {
  return `${name.trim() || 'This area'} has ${num(had)} sq ft. Replace it${next === null || next <= 0 ? '' : ` with ${num(next)}`}?`;
}

/** Keep and Replace, side by side in the dock (both full tap targets). */
export function ReplaceButtons({ had, onKeep, onReplace }: { had: number; onKeep: () => void; onReplace: () => void }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Button size="lg" onClick={onKeep}>
        Keep {num(had)}
      </Button>
      <Button variant="primary" size="lg" onClick={onReplace}>
        Replace
      </Button>
    </div>
  );
}

export function RoofLookupSheet({
  area,
  measurement,
  estimateId,
  address,
  refusal = null,
  material = null,
  onApply,
  onClose,
  onMeasure,
}: {
  area: AreaDraft;
  measurement: Measurement | undefined;
  estimateId: string;
  /** The address to look up (complete; see lookupAddress). */
  address: string;
  /** Why this estimate takes no numbers (its quote is out, or it is signed): Use waits and says so. */
  refusal?: string | null;
  /** The option picked and the option recipes: a spray-foam attic starts on the roof deck. */
  material?: MaterialInfo | null;
  onApply: (u: RoofUse) => void;
  onClose: () => void;
  /**
   * "Measure by hand" after a failed lookup: open Measure for this area. Without it the button
   * closes the sheet, back to the area and its Measure button.
   */
  onMeasure?: () => void;
}) {
  const job: RoofJob = roofJob(area.jobType) ?? 'attic';
  const t = useTakeoff({ estimateId, areaId: area.id, address, job });
  const online = useOnline();
  const { state, result, f, choices } = t;
  const chosen = useAreaPick(area.id);
  // The job and its material decide (spray foam: the roof deck) until the estimator picks.
  const pick: RoofPick = job === 'attic' ? (chosen ?? defaultPick(area, measurement, material)) : 'floor';
  // The house's wall height, stories and rim-joist floors (every area of the estimate shares them),
  // starting on the stories Google's heights give the house (contract 1.3).
  const google = t.google;
  const startSetup = useMemo(() => wallDefaults(google), [google]);
  const setup = useWallSetup(estimateId, address, startSetup);

  // Opening the sheet looks the house up, unless this visit already did (or is doing) it, on any
  // area, or it just failed (then the error shows with Try again, rather than paying again unasked).
  useEffect(() => {
    if (!state.running && !state.last && !state.error) t.start();
    // Only on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dialog = useRef<HTMLDivElement>(null);
  useModalSheet(dialog, onClose);

  const use = result && choices && t.houseChoices ? usableFor(result, choices, t.houseChoices, job, pick, sourceInfo(t), { sqft: area.sqft, measurement }, setup, t.buildings) : null;
  // Square feet the area has that Use would change: asked first (P1-D). Asked for this number only.
  const replaces = use && 'use' in use ? replacesSqft(use.got, area, measurement) : null;
  const useKey = use && 'use' in use ? use.parts.join(' ') : null;
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const asking = replaces !== null && askedFor !== null && askedFor === useKey;
  // A quote that is out or signed first (nothing on screen changes that), then the house, then a
  // lower roof nobody has answered ("+520 sq ft lower roof?"), then the area's own reason.
  const blocked = refusal
    ? { text: refusal, target: null }
    : t.needsConfirm
      ? { text: 'Check the house first: tap Right house.', target: TARGETS.house }
      : (lowerRoofBlock(t) ?? (use && 'reason' in use ? { text: use.reason, target: /roof face/.test(use.reason) ? TARGETS.faces : use.reason === TRACE_FIRST ? TARGETS.photo : null } : null));
  const ready = !blocked && use && 'use' in use ? use : null;
  const note =
    job === 'rim_joist'
      ? 'Fills the band length in Measure, at 1 ft high.'
      : job === 'walls'
        ? setup.heightFt === null
          ? 'Fills the wall run in Measure; you add the wall height.'
          : 'Fills the wall run and height in Measure.'
        : 'Fills Square feet and keeps where it came from.';

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={`Roof lookup for ${area.name}`}
      tabIndex={-1}
      className="fixed inset-0 z-50 m-0 flex flex-col overflow-y-auto overscroll-contain bg-canvas text-ink outline-none [--photo-room:460px]"
    >
      <div data-sheet-head className="sticky top-0 z-10 border-b-[length:var(--bw-x)] border-solid border-rule bg-surface" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-2.5">
          <IconButton icon={X} label="Close" onClick={onClose} />
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-2 text-[22px] leading-tight font-extrabold tracking-[-0.01em]">
              <Icon icon={Satellite} />
              Roof lookup
            </h2>
            <p className="truncate text-[15px] font-semibold text-ink-2">{area.name}</p>
          </div>
          {/* New lookup needs a connection; the lookup on screen (saved on the phone) works without one. */}
          <ShareMenu data={t.data} busy={Boolean(state.running)} onNewLookup={result && online ? () => t.start({ pin: t.last?.pin ?? null, fresh: true }) : null} />
        </div>
      </div>

      <div className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 pt-4 pb-6">
        <TakeoffBody t={t} mode="area" label={address} steps={{ onMeasure: onMeasure ?? onClose }} />
      </div>

      <TakeoffDock
        t={t}
        position="sticky"
        readout={
          f ? (
            <div className="space-y-3">
              <SheetNumbers t={t} f={f} job={job} pick={pick} setup={setup} onPick={(p) => setAreaPick(area.id, p)} />
              {usesWallRun(job) ? (
                <WallSteppers job={job} setup={setup} runFt={f.wallRunFt === null ? null : roundFt(f.wallRunFt)} onChange={(c) => setWallSetup(estimateId, address, c, startSetup)} />
              ) : null}
            </div>
          ) : null
        }
        blocked={blocked ? <BlockedLink text={blocked.text} target={blocked.target} /> : asking && ready ? replaceQuestion(area.name, replaces!, sqftAfter(ready.got, area, measurement)) : null}
        note={note}
      >
        {asking && ready ? (
          <ReplaceButtons had={replaces!} onKeep={() => setAskedFor(null)} onReplace={() => onApply(ready.use)} />
        ) : (
          // Never a bare "Use": the button says what it would put in, or that there is nothing yet.
          <Button
            variant="primary"
            size="lg"
            block
            disabled={!ready}
            onClick={() => {
              if (!ready) return;
              if (replaces !== null) setAskedFor(useKey);
              else onApply(ready.use);
            }}
          >
            {use && 'use' in use ? <UseLabel parts={use.parts} /> : 'Nothing to use yet'}
          </Button>
        )}
      </TakeoffDock>
    </div>
  );
}

/**
 * The attic sheet's two numbers as screen readers hear them: "Attic floor 1,900 square feet, roof
 * deck 2,090 square feet."; when the parts left out add up to more than the whole roof, that there
 * are none, and why.
 */
export function numbersSpoken(f: Pick<RoofFigures, 'floorSqft' | 'deckSqft'> & Partial<Pick<RoofFigures, 'overLeftOut'>>): string {
  if (f.overLeftOut) return `No attic floor or roof deck: ${LEFT_OUT_TOO_BIG.charAt(0).toLowerCase()}${LEFT_OUT_TOO_BIG.slice(1)}`;
  return `Attic floor ${sqftValue(f.floorSqft)} square feet, roof deck ${f.deckSqft === null ? 'none' : `${sqftValue(f.deckSqft)} square feet`}.`;
}

/**
 * The number the area takes, in the dock. An attic chooses between two readout tiles ("Which number
 * to use", the chosen one hi-vis); a crawlspace, garage or wall run has one reading. Live: a change flashes and screen readers hear it. At Low confidence a tile shows the
 * range the number may be in (Use keeps the number itself).
 */
export function SheetNumbers({ t, f, job, pick, setup = DEFAULT_WALL_SETUP, onPick }: { t: Pick<Takeoff, 'confidence'>; f: RoofFigures; job: RoofJob; pick: RoofPick; setup?: WallSetup; onPick: (p: RoofPick) => void }) {
  // The parts left out add up to more than the whole roof: a dash and "Check the faces", never a bare 0
  // (the dock's line says why, as a link to the faces).
  const none = f.overLeftOut;
  if (job === 'attic') {
    const floor = none ? '—' : sqftValue(f.floorSqft);
    const deck = none ? '—' : sqftValue(f.deckSqft);
    const floorRange = none ? null : rangeText(t, f.floorSqft);
    const deckRange = none ? null : rangeText(t, f.deckSqft);
    return (
      // The pitch is beside the photo (the house check's line); two tiles fill a phone's dock. Screen
      // readers hear a change as one whole sentence (each number with its name and unit), not a bare number.
      <div>
        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {numbersSpoken(f)}
        </p>
        <ReadoutTiles
          label="Which number to use"
          value={pick}
          onChange={onPick}
          size="m"
          className="gap-2.5"
          options={[
            {
              value: 'floor',
              label: 'Attic floor',
              meaning: none ? CHECK_FACES : floorRange ? `About ${floorRange}` : 'Blown-in',
              gauge: <LiveNumber value={none ? null : shownSqft(f.floorSqft)} text={floor} />,
              unit: none ? undefined : 'sq ft',
            },
            {
              value: 'deck',
              label: 'Roof deck',
              meaning: none ? CHECK_FACES : deckRange ? `About ${deckRange}` : 'Spray foam',
              gauge: <LiveNumber value={none ? null : shownSqft(f.deckSqft)} text={deck} />,
              unit: none || f.deckSqft === null ? undefined : 'sq ft',
            },
          ]}
        />
      </div>
    );
  }
  const garageEmpty = job === 'garage' && f.facesKept === 0 && f.floorSqft === 0;
  // Along the walls: the wall run, or a rim joist's band (the run × floors with one).
  const walls = usesWallRun(job);
  const feet = f.wallRunFt === null ? null : roundFt(f.wallRunFt) * (job === 'rim_joist' ? setup.rimFloors : 1);
  const value = walls ? (feet === null ? '—' : num(feet)) : garageEmpty || none ? '—' : sqftValue(f.floorSqft);
  // A garage with no faces on says why once, in the dock's blocked line (a link to the faces), not here too.
  const hint: ReactNode =
    none && !walls
      ? CHECK_FACES
      : job === 'crawlspace'
        ? 'The house footprint inside the walls. Leave out the garage and porch.'
        : job === 'garage'
          ? garageEmpty
            ? null
            : 'From the roof faces turned on below.'
          : job === 'rim_joist'
            ? 'The wall run × floors. A garage or porch on a slab has none.'
          : 'Porch and garage walls count unless their faces are off.';
  return (
    <div data-readout aria-live="polite" aria-atomic="true" className="flex items-end justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <SignLabel tone="ink">{JOB_WORDS[job].number}</SignLabel>
        {hint ? <span className="block text-[14.5px] leading-snug font-semibold text-ink-2">{hint}</span> : null}
        {walls && f.wallRunRough ? (
          <span className="flex items-center gap-1.5 text-[14.5px] font-bold text-warn">
            <Icon icon={TriangleAlert} size="xs" />
            Rough: from the building&apos;s size
          </span>
        ) : null}
      </div>
      <span className="flex shrink-0 items-baseline gap-1.5">
        <span className="gauge-m text-[34px] leading-none text-ink">
          <LiveNumber value={walls ? feet : none ? null : shownSqft(f.floorSqft)} text={value} />
        </span>
        {value === '—' ? null : <SignLabel tone="ink">{walls ? 'feet' : 'square feet'}</SignLabel>}
      </span>
    </div>
  );
}
