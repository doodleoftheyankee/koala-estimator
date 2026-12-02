'use client';
// The roof takeoff for one house, shared by the area sheet ("Look up from the address") and the
// Roof lookup page, in the Daymark field register: one decision screen. This file only puts the
// parts in order; each part is in ./roof and takes just what it shows. Top to bottom:
//
//   1. The lookup running (roof/LookupSkeleton: the photo's stand-in, the seconds, one line), or
//      failed (roof/LookupError: what happened, the next steps, among them Use my location: the
//      roof where the phone is, looked up for this house as a tapped roof is). A running lookup
//      hides the earlier result, so no stale number (or enabled Use) is ever on screen.
//   2. The aerial photo with the outline and each face's square feet (Faces), or the roof edges
//      (Edges), on Google's own photo when the lookup brought one; tapping a face counts it or
//      leaves it out, with Undo in a toast (roof/RoofMap). A toast never sits over what the dock
//      waits for (the house check, a lower roof to answer), and it goes with its lookup
//      (useTakeoffToast).
//   3. How far to trust it, with the house check in place: "Right house" / "Tap the right roof"
//      (roof/ConfidenceRow). Its heading is the result's: focus goes there after a lookup.
//   4. The lower-roof question, while a lower roof has no answer ("what is under it?": Garage,
//      Living space, Leave out; roof/StructuresList).
//   5. What the screen adds there (House from above's "Add to estimate" checklist, P1-D).
//   6. Adjust: the eaves overhang (and the rakes'), the roof's parts and faces, what to check on
//      site with the on-site checklist, Insulation details (gable ends, rim joist, baffles, vents)
//      and where the numbers come from, with New lookup (roof/AdjustPlate).
//
// The numbers and the one action are in the dock at the bottom of the screen (roof/ReadoutDock),
// which the sheet and the page each fill: the page with the attic floor, roof deck and pitch and
// "Start an estimate here", the sheet with "Which number to use" and "Use 1,970 sq ft". Print,
// Copy summary and New lookup are in the ⋯ menu (roof/ShareMenu). No number here is typed in:
// each comes from lib/roof. The house's lookup comes from roof/useTakeoff (lib/offline/roofLookup).
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { confirmHouse, restoreLookupChoices, traceOnly } from '@/lib/offline/roofLookup';
import { failureKind } from '@/lib/roof/failure';
import { photoOnly } from '@/lib/roof/trace';
import { faceGroup, JOB_WORDS, roofFigures, usesWallRun, whenText, type LatLng } from '@/lib/roof/lookup';
import { facesWithRole, partFloorSqft, type StructureRole } from '@/lib/roof/structures';
import type { HouseFigures } from '@/lib/roof/buildings';
import { Button, cx, PenTool, Satellite, useToast, type ToastInput } from '@/components/daymark';
import { satelliteUrl } from '@/lib/roof/draw';
import type { PhotoShown } from '@/lib/roof/photo';
import { RoofReport, type ReportSource } from './RoofReport';
import { faceTap, HAZARD_ROOM, QUESTION_ROOM, statusText, toastQuiet, toastScope, type FailedSteps, type HouseRef, type Takeoff } from './roof/useTakeoff';
import { LookupSkeleton } from './roof/LookupSkeleton';
import { LookupError } from './roof/LookupError';
import { useFindMe } from './roof/useFindMe';
import { RoofMap, type MapLayer } from './roof/RoofMap';
import { ConfidenceRow, goTo, onSiteItems, TARGETS } from './roof/ConfidenceRow';
import { SourceLine } from './roof/ReadoutDock';
import { AdjustPlate } from './roof/AdjustPlate';
import { OutlineEditor } from './roof/OutlineEditor';
import { OutlinePlate } from './roof/OutlinePlate';
import { answerToastText, LowerRoofQuestion, numberWords, StructuresList } from './roof/StructuresList';
import { useOnline } from '../hooks';

// What the area sheet, the Roof lookup page and Measure's pitch photo use from here.
export { sqftValue, statusText, useTakeoff, type FailedSteps, type Picking, type Takeoff } from './roof/useTakeoff';
export { Section, Tile } from './roof/AdjustPlate';
export { BlockedLink, HouseReadout, TakeoffDock } from './roof/ReadoutDock';
export { ShareMenu } from './roof/ShareMenu';
export { TARGETS } from './roof/ConfidenceRow';

/** No house figures yet (nothing looked up): the buildings' subtotals start from nothing. */
const NO_FIGURES: HouseFigures = { floorSqft: 0, excludedSqft: 0, footprintSqft: 0, wallOverhangM: 0 };

/**
 * Everything about the house on screen: the lookup running or failed, the photo, how far to trust
 * it with the house check, the lower-roof question, Adjust, and the print report. The dock with
 * the numbers is the screen's own (TakeoffDock). `layout="split"` puts the photo beside the rest
 * on wide screens (the page on a desktop). `mode`: an area's sheet, the Roof lookup page, or the
 * whole house in an estimate (House from above, whose areas share the overhang); `extra` goes
 * between the question and Adjust (its checklist).
 */
export function TakeoffBody({
  t,
  mode,
  label,
  layout = 'column',
  steps = {},
  extra = null,
}: {
  t: Takeoff;
  mode: 'area' | 'page' | 'house';
  label: string;
  layout?: 'column' | 'split';
  steps?: FailedSteps;
  extra?: ReactNode;
}) {
  const { state, last, result, choices, f, job } = t;
  const house: HouseRef = useMemo(() => ({ estimateId: t.estimateId, address: t.address }), [t.estimateId, t.address]);
  const toast = useTakeoffToast(toastScope({ address: t.address, lookupId: last?.lookupId ?? null, running: Boolean(state.running), needsConfirm: t.needsConfirm, picking: t.picking }));
  // The photo's view (Faces or Edges), the face picked out on it and in the list, and the parts open in the list.
  const [layer, setLayer] = useState<MapLayer>('faces');
  const [highlight, setHighlight] = useState<number | null>(null);
  // A face picked out stays so for a few seconds (long enough to find it on the photo or in the list).
  useEffect(() => {
    if (highlight === null) return;
    const timer = setTimeout(() => setHighlight(null), 5000);
    return () => clearTimeout(timer);
  }, [highlight]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const wide = useWide(layout === 'split');
  const running = Boolean(state.running);
  // No signal: the lookup on screen works as ever (saved on the phone, P1-B); only a new one waits.
  const online = useOnline();

  // After a lookup (or Stop, which takes its own button away), focus goes to the result's heading,
  // or to Look up when there is no result; also when another saved lookup is opened. Not when a
  // screen opens on one it already had.
  const heading = useRef<HTMLHeadingElement>(null);
  const lookUpButton = useRef<HTMLButtonElement>(null);
  const lookupId = last?.lookupId ?? null;
  const seen = useRef({ lookupId, running });
  useEffect(() => {
    const ended = seen.current.running && !running;
    if (!running && !state.error && (ended || (lookupId && lookupId !== seen.current.lookupId))) (heading.current ?? lookUpButton.current)?.focus();
    seen.current = { lookupId, running };
  }, [lookupId, running, state.error]);

  // Kept the same while the house and its lookup are, like the parts given them (P1-G).
  const { start, estimateId, address } = t;
  const pin = last?.pin ?? null;
  const newLookup = useCallback(() => start({ pin, fresh: true }), [start, pin]);
  const confirm = useCallback(() => confirmHouse(estimateId, address), [estimateId, address]);
  // The house check reads only these from the numbers, so a face toggle leaves it be.
  const mainPitch = f?.mainPitch ?? null;
  const wallRunRough = f?.wallRunRough ?? false;
  const unmatchedSqft = f?.unmatchedSqft ?? 0;
  const unmatchedOut = f?.unmatchedOut ?? false;
  const checkFigures = useMemo(() => ({ mainPitch, wallRunRough, unmatchedSqft, unmatchedOut }), [mainPitch, wallRunRough, unmatchedSqft, unmatchedOut]);
  // The printed report reads the house's numbers only as it is printed (P1-G): through a reader
  // that stays the same, so a face toggle doesn't render it or paint its photo.
  const paperReady = Boolean(!running && result && last && t.data && t.houseChoices);
  const forPaper = useRef<ReportSource | null>(null);
  useEffect(() => {
    forPaper.current = paperReady && result && t.data && t.houseChoices ? { data: t.data, result, excluded: t.houseChoices.excluded } : null;
  });
  const readPaper = useCallback(() => forPaper.current, []);
  // Use my location, after a failed lookup: the roof where the phone is, for this house (as a roof
  // tapped on the photo is). Offered only where the browser can say where the phone is.
  const me = useFindMe();
  const [located, setLocated] = useState<LatLng | null>(null);
  const lookUpHere = async () => {
    const pin = await me.find();
    if (!pin) return;
    setLocated(pin);
    t.start({ pin });
  };
  // No roof data (P2-B): the photo where Google found the house (contract 1.3), or where the phone is,
  // to trace the outline on; tracing starts as soon as the photo is there.
  const traceNext = useRef(false);
  const failedPlace = state.error?.place ?? null;
  const noRoofData = Boolean(state.error && failureKind(state.error) === 'no_roof_data');
  const traceHere = async () => {
    const place = failedPlace ?? (await me.find().then((p) => (p ? { address: null, point: p, precision: 'PIN' } : null)));
    if (!place) return;
    traceNext.current = true;
    traceOnly(estimateId, address, place);
  };
  const failedSteps: FailedSteps = {
    ...steps,
    onUseLocation: steps.onUseLocation ?? (me.available ? () => void lookUpHere() : undefined),
    onTrace: noRoofData && (failedPlace || me.available) ? () => void traceHere() : undefined,
  };
  const { tracer } = t;
  useEffect(() => {
    if (!traceNext.current || !last || last.lookupId !== '' || !photoOnly(last.result)) return;
    traceNext.current = false;
    tracer.start();
  }, [last, tracer]);
  // A new lookup leaves "Location is off…" behind.
  const clearLocation = me.clear;
  useEffect(() => {
    if (running) clearLocation();
  }, [running, clearLocation]);
  const failedPin = state.failed?.pin ?? null;
  // Which photo the map shows under the lines (Google's own, or the map photo when it has none or it
  // didn't load), for the date in the source line: per lookup.
  const [base, setBase] = useState<{ id: string | null; shown: PhotoShown } | null>(null);
  const onBase = useCallback((shown: PhotoShown) => setBase((prev) => (prev?.id === lookupId && prev.shown === shown ? prev : { id: lookupId, shown })), [lookupId]);
  const shownPhoto = base?.id === lookupId ? base.shown : undefined;
  const shown = !running && result && f && choices && last && t.confidence;
  /** What the face choices and answers were, for Undo. */
  const was = () => ({ faces: state.faces, roles: state.roles });

  // A face tapped on the photo: counted or left out, said in a toast with the number it gives (Undo
  // puts it back). A face of a lower roof nobody has answered goes to the question instead, and a tap
  // that changes what a lower roof is answers the whole part, as the question would (faceTap).
  const tapFace = (n: number) => {
    if (!result || !choices) return;
    const tap = faceTap(t.structures, t.roles, choices, n, faceGroup(job));
    setHighlight(n);
    if (tap.kind === 'ask') {
      goTo(TARGETS.question);
      return;
    }
    if (tap.kind === 'role') {
      answer(tap.id, tap.role);
      return;
    }
    const before = was();
    t.setFaces({ excluded: tap.excluded });
    const next = roofFigures(result, { ...choices, excluded: tap.excluded });
    if (toastQuiet({ needsConfirm: t.needsConfirm, picking: t.picking, openAfter: t.open.length })) return;
    toast({ message: `Face ${n} ${tap.on ? 'left out' : 'counted'} · ${numberWords(job, next)}`, undo: () => restoreLookupChoices(t.estimateId, t.address, before) });
  };
  // A lower roof answered (the question card, its row under Adjust, or a tap on the photo): said in a
  // toast with its one number and the number it gives, unless the dock still waits for something
  // above it (the house check, another lower roof), which the toast would cover.
  const answer = (id: string, role: StructureRole) => {
    if (!result || !choices) return;
    const before = was();
    const s = t.structures.find((x) => x.id === id);
    t.setRole(id, role);
    const next = roofFigures(result, { ...choices, ...facesWithRole(t.structures, choices, id, role, faceGroup(job)) });
    const openAfter = t.open.filter((x) => x.id !== id).length;
    if (!s || toastQuiet({ needsConfirm: t.needsConfirm, picking: t.picking, openAfter })) return;
    toast({ message: answerToastText(result, s, role, choices, job, next), undo: () => restoreLookupChoices(t.estimateId, t.address, before) });
  };
  const numbered = new Set(t.structures.filter((x) => expanded.has(x.id)).flatMap((x) => x.faces));
  // Each part's one number (its floor inside the walls: the Garage area's ceiling for it), for its
  // pill on the photo while it waits for its answer or is answered Garage.
  const overhangIn = choices?.overhangIn ?? null;
  const partSqft = useMemo(() => {
    const m = new Map<string, number>();
    if (!result || overhangIn === null) return m;
    for (const s of t.structures) if (s.kind !== 'main') m.set(s.id, partFloorSqft(result, s, overhangIn));
    return m;
  }, [result, overhangIn, t.structures]);
  // The hazard for another house sits between the photo and "Right house": the photo makes room for
  // it, so the house check stays on the first screen (not beside the photo on a desktop).
  const hazard = !wide && t.picking === 'off' && t.needsConfirm && Boolean(t.confidence?.mismatch);
  // Tracing (P2-B): Google's outline corners to snap to, the other buildings drawn on the photo, and
  // this area's number from the house alone (the first of the buildings' subtotals).
  const google = t.google;
  const snapCorners = useMemo(() => (google ? thinRing([...google.outline].sort((a, b) => b.length - a.length)[0] ?? [], 160) : []), [google]);
  const buildingRings = useMemo(() => t.buildings.map((b) => b.ring), [t.buildings]);
  const houseFigures = useMemo(() => (result && choices ? roofFigures(result, choices) : NO_FIGURES), [result, choices]);
  // Once the house needs no check, an open lower-roof question takes its place under the photo (Arranged).
  const questionFirst = !t.needsConfirm && t.open.length > 0 && t.picking === 'off';

  return (
    <>
      <p role="status" className="sr-only">
        {statusText(state, label)}
      </p>
      {/* Outside the status line (which stays empty), until the estimator does something else. */}
      {state.stopped && !running ? <p className="text-[16px] font-bold text-ink-2">{last ? `Lookup stopped: showing the lookup from ${whenText(new Date(last.lookedUpAt))}.` : 'Lookup stopped.'}</p> : null}

      {running ? <LookupSkeleton house={house} label={label} /> : null}
      {!running && state.error ? (
        <LookupError
          error={state.error}
          failed={state.failed}
          label={label}
          steps={failedSteps}
          hasPhoto={Boolean(result)}
          located={Boolean(failedPin && located && failedPin.lat === located.lat && failedPin.lng === located.lng)}
          locating={me.busy}
          locationError={me.error}
          onRetry={(o) => t.start(o)}
          onTapRoof={() => t.setPicking('tap')}
        />
      ) : null}
      {!running && !state.error && !result ? (
        <div className="plate space-y-3 p-4">
          <p className="text-[17px] font-semibold text-ink">Look up {label} on Google&apos;s aerial photo.</p>
          <Button ref={lookUpButton} variant="primary" size="lg" block icon={Satellite} onClick={() => t.start()}>
            Look up
          </Button>
        </div>
      ) : null}

      {shown ? (
        <Arranged
          wide={wide}
          questionFirst={questionFirst}
          photo={
            <div id={TARGETS.photo} tabIndex={-1} className={cx('outline-none', hazard && HAZARD_ROOM, questionFirst && !wide && QUESTION_ROOM)}>
              {t.tracing && t.google ? (
                <OutlineEditor result={t.google} ring={t.tracing} snap={snapCorners} onChange={tracer.move} />
              ) : (
              <RoofMap
                key={last.lookupId}
                result={result}
                excluded={choices.excluded}
                structures={t.structures}
                roles={t.roles}
                garageView={job === 'garage'}
                partSqft={partSqft}
                overhangIn={choices.overhangIn}
                layer={layer}
                onLayer={setLayer}
                picking={t.picking}
                showPin={t.needsConfirm}
                numbered={numbered}
                highlight={highlight}
                onTap={(p) => t.setPicking(p)}
                onFace={tapFace}
                onBase={onBase}
                others={buildingRings}
              />
              )}
              {photoOnly(result) && !t.tracing ? (
                <div className="plate mt-3 space-y-2.5 p-3.5">
                  <p className="text-[16px] leading-snug font-bold text-ink">No roof data here: trace the house&apos;s outline on the photo.</p>
                  <Button variant="primary" block icon={PenTool} onClick={tracer.start}>
                    Trace it on the photo
                  </Button>
                </div>
              ) : null}
            </div>
          }
          confidence={
            <ConfidenceRow
              result={result}
              f={checkFigures}
              job={job}
              confidence={t.confidence!}
              confirmed={state.confirmed}
              check={state.check}
              needsConfirm={t.needsConfirm}
              tracing={Boolean(t.tracing)}
              picking={t.picking}
              busy={running}
              pitchInDock={mode === 'page'}
              heading={heading}
              onPick={t.setPicking}
              onConfirm={confirm}
            />
          }
          question={t.picking === 'off' ? <LowerRoofQuestion open={t.open} result={result} choices={choices} job={job} onAnswer={answer} /> : null}
          extra={t.picking === 'off' ? extra : null}
          adjust={
            <AdjustPlate
              house={house}
              result={result}
              f={f}
              choices={choices}
              structures={t.structures}
              number={usesWallRun(job) ? null : JOB_WORDS[job].number}
              faces={
                <>
                {result.segments.length ? (
                  <StructuresList
                    result={result}
                    f={f}
                    choices={choices}
                    job={job}
                    structures={t.structures}
                    roles={t.roles}
                    expanded={expanded}
                    onExpand={(id, open) =>
                      setExpanded((prev) => {
                        const next = new Set(prev);
                        if (open) next.add(id);
                        else next.delete(id);
                        return next;
                      })
                    }
                    highlight={highlight}
                    onHighlight={setHighlight}
                    onFaces={(c, n) => {
                      t.setFaces(c);
                      if (n !== undefined) setHighlight(n);
                    }}
                    onRole={answer}
                  />
                ) : null}
                {t.google ? (
                  <OutlinePlate
                    house={house}
                    google={t.google}
                    trace={t.trace}
                    buildings={t.buildings}
                    job={job}
                    overhangIn={choices.overhangIn}
                    houseFigures={houseFigures}
                    numbers={result}
                    online={online}
                    busy={running}
                    building={t.building}
                    // Editing starts on the photo, at the top: it comes into view (it was off the
                    // screen above Adjust, so the first drag missed it).
                    tracer={{
                      ...tracer,
                      start: () => {
                        tracer.start();
                        goTo(TARGETS.photo);
                      },
                    }}
                    onPickBuilding={() => {
                      t.setPicking('tap', 'building');
                      goTo(TARGETS.photo);
                    }}
                  />
                ) : null}
                </>
              }
              onSite={onSiteItems(result, f, mode === 'area' ? job : 'attic')}
              checklist={mode !== 'area' || job === 'attic'}
              everyArea={mode !== 'page'}
              source={<SourceLine result={result} last={last} busy={running} offline={!online} onNewLookup={newLookup} shown={shownPhoto} />}
              tracing={t.tracing}
            />
          }
        />
      ) : null}
      {paperReady && result ? <RoofReport read={readPaper} photoUrl={satelliteUrl(result)} /> : null}
    </>
  );
}

/**
 * The takeoff's toasts: shown as any toast, and closed again when `scope` changes (toastScope: a new
 * lookup, another house, the house check opening again, picking the right roof) or the takeoff
 * closes. Only its own toast is closed: the area's "Square feet 1,970 from satellite" after Use stays.
 */
function useTakeoffToast(scope: string): (t: ToastInput) => void {
  const toast = useToast();
  const mine = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (mine.current !== null) toast.dismiss(mine.current);
      mine.current = null;
    },
    [scope, toast],
  );
  return useCallback(
    (t: ToastInput) => {
      mine.current = toast.show(t);
    },
    [toast],
  );
}

const noSubscribe = () => () => undefined;
const WIDE = '(min-width: 1024px)';
/** True on a desktop-wide screen (1024px and up), where the page puts the photo beside the numbers. */
function useWide(enabled: boolean): boolean {
  return useSyncExternalStore(
    enabled ? subscribeWide : noSubscribe,
    () => enabled && window.matchMedia(WIDE).matches,
    () => false,
  );
}
function subscribeWide(cb: () => void) {
  const q = window.matchMedia(WIDE);
  q.addEventListener('change', cb);
  return () => q.removeEventListener('change', cb);
}

/**
 * The takeoff's parts in order. On a phone (and in the sheet): the photo, how far to trust it
 * with the house check right under it (the first decision, where the photo is first seen), the
 * lower-roof question, then Adjust. Once the house needs no check, an open lower-roof question
 * takes its place right under the photo (`questionFirst`): what Use and Start wait for is always
 * the first thing under the photo, the reasons after it. Wide: the photo (its map key is in it) in
 * a column that stays in view, beside the rest.
 */
function Arranged({
  wide,
  questionFirst,
  photo,
  confidence,
  question,
  extra,
  adjust,
}: {
  wide: boolean;
  questionFirst: boolean;
  photo: ReactNode;
  confidence: ReactNode;
  question: ReactNode;
  extra: ReactNode;
  adjust: ReactNode;
}) {
  const [first, second] = questionFirst ? [question, confidence] : [confidence, question];
  if (wide) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-8">
        <div className="sticky top-4 space-y-3">{photo}</div>
        <div className="space-y-5">
          {first}
          {second}
          {extra}
          {adjust}
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <div className="space-y-3">
        {photo}
        {first}
      </div>
      {second}
      {extra}
      {adjust}
    </div>
  );
}

/** Every k-th corner of a ring, at most `max` (corners to snap to). */
function thinRing<T>(ring: readonly T[], max: number): T[] {
  if (ring.length <= max) return [...ring];
  const k = Math.ceil(ring.length / max);
  return ring.filter((_, i) => i % k === 0);
}
