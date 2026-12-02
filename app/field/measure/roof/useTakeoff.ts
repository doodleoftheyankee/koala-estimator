'use client';
// One house's lookup and the numbers from it (the lookups themselves live in lib/offline/roofLookup),
// for an area's sheet or the Roof lookup page, and the small helpers the takeoff's parts share.
// The parts take only the values they show and the actions they offer (narrow props); a part that
// owns one piece of the house's state reads it with useHouseSelect instead.
import { useCallback, useMemo, useState } from 'react';
import { DEFAULT_OVERHANG_IN, FACE_GROUPS, faceGroup, roofFigures, roundSqft, type FaceGroup, type LatLng, type RoofChoices, type RoofFigures, type RoofJob, type RoofResult } from '@/lib/roof/lookup';
import { DEFAULT_WASTE, takeoffData, type TakeoffData } from '@/lib/roof/roofing';
import { paperChecks, roofConfidence, type Confidence } from '@/lib/roof/confidence';
import { asksAbout, facesWithRole, openQuestions, roofStructures, startFaces, structureRoles, type RoofStructure, type StructureRole, type StructureRoles } from '@/lib/roof/structures';
import { addBuildingByPin, confirmHouse, selectChecks, selectRake, setLookupRoles, setLookupTrace, startRoofLookup, useHouseLookup, viewerName, type FaceChoices, type HouseLookup, type RoofLookup } from '@/lib/offline/roofLookup';
import { photoOnly, sameRing, startRing, traceCrosses, withTrace, type TracedOutline } from '@/lib/roof/trace';
import { withBuildings, type AddedBuilding } from '@/lib/roof/buildings';
import { num } from '@/lib/format';

/** Square feet as the takeoff shows them: rounded to ten ("1,970"); a dash when there is none. */
export const sqftValue = (n: number | null | undefined) => (n === null || n === undefined ? '—' : num(roundSqft(n)));

/**
 * The photo's frame (and the lookup's stand-in for it): square, but never so tall that the house
 * check and the dock's numbers leave the first screen on a short phone. The screen around it sets
 * --photo-room, the height of everything else on that first screen (the page's tab bar and dock,
 * or the sheet's header and dock); --photo-extra is room for something the house check shows only
 * sometimes (the hazard when Google found another house than the one typed), so "Right house"
 * stays on the first screen then too.
 */
export const PHOTO_FRAME = 'aspect-square max-h-[max(180px,calc(100svh_-_var(--photo-room,460px)_-_var(--photo-extra,0px)))]';

/** Room the address hazard takes in the house check ("Google found 12 Elkton Rd, not 878."), with its gap. */
export const HAZARD_ROOM = '[--photo-extra:84px]';
/**
 * Room the lower-roof question takes over the house check it replaces under the photo (its words and
 * three answers are taller than the folded check), so its answers stay above the dock on a 390x844 phone.
 */
export const QUESTION_ROOM = '[--photo-extra:64px]';

/** Wrong house: off, waiting for a tap on the photo, or a spot tapped and waiting for "Look up". */
export type Picking = 'off' | 'tap' | LatLng;
/** What a spot tapped on the photo is for: the right house instead (Wrong house), or another building to add (P2-B). */
export type PickMode = 'house' | 'building';

/**
 * Where tracing started: the outline it started on, and what Done does while no corner has moved
 * ("Keep Google's outline": nothing is saved), or null when there is nothing to keep (a photo with
 * no outline: the outline drawn is saved as it is).
 */
export interface TraceStart {
  ring: LatLng[];
  keep: string | null;
}

/** Where tracing starts: the outline traced before, else Google's outline, else a rectangle at the house. */
export function traceStart(google: Pick<RoofResult, 'outline' | 'center'>, trace: TracedOutline | null): TraceStart {
  const keep = trace ? 'Keep the outline' : google.outline.some((o) => o.length >= 3) ? "Keep Google's outline" : null;
  return { ring: startRing(google, trace), keep };
}

/**
 * What Done does with the outline being traced: wait (fewer than 3 corners, or sides that cross),
 * keep what was there (no corner moved from where tracing started: nothing saved, no "traced by",
 * no house check, the numbers as they were), or save it.
 */
export function traceDone(ring: readonly LatLng[] | null, from: TraceStart | null): 'wait' | 'keep' | 'save' {
  if (!ring || ring.length < 3 || traceCrosses(ring)) return 'wait';
  return from?.keep && sameRing(ring, from.ring) ? 'keep' : 'save';
}

/** What the spot being picked becomes: nothing while tracing (the outline editor has the photo), else as asked. */
export function nextPick(
  prev: { lookupId: string; at: 'tap' | LatLng; mode: PickMode } | null,
  at: Picking,
  mode: PickMode | undefined,
  lookupId: string | null,
  tracing: boolean,
): { lookupId: string; at: 'tap' | LatLng; mode: PickMode } | null {
  if (tracing) return prev;
  return at === 'off' || lookupId === null ? null : { lookupId, at, mode: mode ?? prev?.mode ?? 'house' };
}

/** Tracing the outline on the photo (P2-B): start (from the outline traced, else Google's), move, then Done or Cancel. */
export interface Tracer {
  start: () => void;
  move: (ring: LatLng[]) => void;
  /**
   * Keeps the outline (and, the estimator having drawn it on the house, checks the house). With no
   * corner moved, keeps what was there instead (nothing saved). False when it can't be kept yet.
   */
  finish: () => boolean;
  cancel: () => void;
  /** Back to Google's outline. */
  useGoogle: () => void;
  /** The traced outline was checked on site (its size measured or seen): it no longer lowers the confidence. */
  setChecked: (checked: boolean) => void;
}

/** The house a part reads and changes in the lookup store: the estimate (none on the page) and its address. */
export interface HouseRef {
  estimateId: string | null;
  address: string;
}

export interface Takeoff {
  estimateId: string | null;
  areaId: string | null;
  /** The address this house is looked up by (the store's key). */
  address: string;
  job: RoofJob;
  state: HouseLookup;
  last: RoofLookup | null;
  /**
   * The lookup's result as the numbers use it: Google's, with the outline traced on the photo in
   * place of Google's when there is one (lib/roof/trace withTrace).
   */
  result: RoofResult | null;
  /** Google's own result (the outline as Google traced it), for tracing again from it. */
  google: RoofResult | null;
  /** The outline traced on the photo (P2-B), or null. */
  trace: TracedOutline | null;
  /** Other buildings kept with the house (P2-B); `f` counts the ones that count for this job. */
  buildings: AddedBuilding[];
  /** The choices for this area's faces (a garage has its own). */
  choices: RoofChoices | null;
  f: RoofFigures | null;
  /** The house's choices, for the report and the summary (whatever the area). */
  houseChoices: RoofChoices | null;
  wastePct: number;
  data: TakeoffData | null;
  /** The roof's parts (main roof, lower roofs, porch, parts with no roof data). */
  structures: RoofStructure[];
  /** What is under each part (the estimator's answers over the defaults), by structure id. */
  roles: StructureRoles;
  /** The lower roofs still waiting for "what is under it?": Use and Start wait for them. */
  open: RoofStructure[];
  /** How far to trust the numbers: a level, its reasons and the band (lib/roof/confidence). */
  confidence: Confidence | null;
  /** "Right house" is needed before Use and Start (placed roughly, a tapped roof, or another house than typed). */
  needsConfirm: boolean;
  picking: Picking;
  /** Whether the spot being picked is the right house or another building (P2-B). */
  pickMode: PickMode;
  setPicking: (p: Picking, mode?: PickMode) => void;
  /** The outline being traced on the photo, while tracing (P2-B), else null. */
  tracing: LatLng[] | null;
  /** Where that tracing started, and what Done keeps while no corner has moved; null when not tracing. */
  tracingFrom: TraceStart | null;
  tracer: Tracer;
  /** Adds the roof at a spot tapped on the photo as another building (P2-B); says how it went. */
  addBuilding: (pin: LatLng) => void;
  /** Adding another building by a tap: busy, and what came of it. */
  building: { busy: boolean; note: string | null };
  start: (o?: { pin?: LatLng | null; fresh?: boolean }) => void;
  /**
   * Changes this area's faces. Turning on a face of a lower roof that was answered answers it again
   * (living space over the house; the garage in a garage area), turning on all of an unanswered
   * one's faces answers it, and turning every face of one off in a house area leaves it out; the
   * other areas' faces follow the answer (faceChange), so the answer and the switches never
   * disagree and no face counts in the house and the garage at once.
   */
  setFaces: (c: Partial<Pick<RoofChoices, 'excluded' | 'unmatchedOut'>>) => void;
  /** Answers "what is under it?" for one of the roof's parts; its faces follow, in every area. */
  setRole: (id: string, role: StructureRole) => void;
}

/**
 * One house's lookup and the numbers from it, for an area (job) or the Roof lookup page ('attic').
 * `near` names the house on paper when a roof was tapped on the photo (default: the address).
 */
export function useTakeoff({ estimateId, areaId, address, job, near = address }: { estimateId: string | null; areaId: string | null; address: string; job: RoofJob; near?: string | null }): Takeoff {
  const group = faceGroup(job);
  const state = useHouseLookup(estimateId, address);
  const last = state.last;
  const google = last?.result ?? null;
  // The outline traced on the photo, in place of Google's (P2-B): every number follows it.
  const trace = state.trace;
  const buildings = state.buildings;
  // A building kept with the house that the trace takes in is the building's (counted by its answer).
  const result = useMemo(() => (google ? withTrace(google, trace, buildings) : null), [google, trace, buildings]);
  const overhangIn = state.overhangIn ?? DEFAULT_OVERHANG_IN;
  // The rakes' own overhang (null: as far as the eaves): every number follows it (lib/roof/insulation).
  const rakeIn = selectRake(state);
  // The roof's parts and what is under each: a lower roof starts "not answered", out of the numbers.
  const structures = useMemo(() => (result ? roofStructures(result) : []), [result]);
  const saved = state.roles;
  const roles = useMemo(() => (result ? structureRoles(result, structures, saved) : {}), [result, structures, saved]);
  const open = useMemo(() => openQuestions(structures, roles), [structures, roles]);
  // Kept stable while nothing changes, so the report's photo is painted again only when it should be.
  // With nothing saved, the faces follow the answers (a garage area starts on the garage).
  const savedFaces = state.faces[group];
  const choices: RoofChoices | null = useMemo(
    () => (result ? { overhangIn, rakeIn, ...(savedFaces ?? startFaces(result, structures, roles, group)) } : null),
    [result, overhangIn, rakeIn, savedFaces, structures, roles, group],
  );
  // With the other buildings kept with the house that count for this job (a detached garage in a Garage area).
  const f = useMemo(() => (result && choices ? withBuildings(roofFigures(result, choices), buildings, job, overhangIn, result) : null), [result, choices, buildings, job, overhangIn]);
  const savedHouse = state.faces.house;
  const houseChoices: RoofChoices | null = useMemo(
    () => (result ? { overhangIn, rakeIn, ...(savedHouse ?? startFaces(result, structures, roles, 'house')) } : null),
    [result, overhangIn, rakeIn, savedHouse, structures, roles],
  );
  const wastePct = state.wastePct ?? DEFAULT_WASTE;
  const checks = selectChecks(state);
  const confirmed = state.confirmed;
  // The typed address (the page's box, or the estimate's) against Google's: another house is a reason to check.
  const confidence = useMemo(() => (result ? roofConfidence(result, { confirmed, typed: near, structures, roles, overhangIn }) : null), [result, confirmed, near, structures, roles, overhangIn]);
  const data = useMemo(() => {
    if (!result || !houseChoices || !last) return null;
    // The report's "Check on site" is the house's, in its words for paper, and says first what the
    // screen still asks: another house than typed, and a lower roof nobody has answered.
    const warnings = paperChecks(result, houseChoices, { confirmed, mismatch: confidence?.mismatch ?? null, structures, open });
    // With the other buildings kept with the house, as the dock counts them (Copy summary and the report say the same numbers).
    return takeoffData(result, houseChoices, wastePct, new Date(last.lookedUpAt), { warnings, near, unanswered: open.flatMap((s) => s.faces), checks, buildings });
  }, [result, houseChoices, wastePct, last, confirmed, near, confidence, structures, open, checks, buildings]);
  // Kept for the result it was started on, so a new result ends it.
  const [pickFor, setPickFor] = useState<{
    lookupId: string;
    at: 'tap' | LatLng;
    mode: PickMode;
  } | null>(null);
  const picked = pickFor && last && pickFor.lookupId === last.lookupId ? pickFor : null;
  const picking: Picking = picked ? picked.at : 'off';
  const pickMode: PickMode = picked?.mode ?? 'house';
  // The actions are kept the same while what they act on is (P1-G): a part that takes only these
  // and values a face toggle doesn't change (the house check, the source line) doesn't render again.
  const lookupId = last?.lookupId ?? null;
  // Tracing the outline on the photo (P2-B), for the lookup it was started on.
  const [traceFor, setTraceFor] = useState<{ lookupId: string; ring: LatLng[]; from: TraceStart } | null>(null);
  const traced = traceFor && last && traceFor.lookupId === last.lookupId ? traceFor : null;
  const tracing = traced?.ring ?? null;
  const tracingFrom = traced?.from ?? null;
  // While tracing, the photo is the outline editor's: "Tap the right roof" waits until Done or Cancel.
  const tracingNow = tracing !== null;
  const setPicking = useCallback((at: Picking, mode?: PickMode) => setPickFor((prev) => nextPick(prev, at, mode, lookupId, tracingNow)), [lookupId, tracingNow]);
  const confirmed0 = state.confirmed;
  const tracer: Tracer = useMemo(
    () => ({
      start: () => {
        if (!google || lookupId === null) return;
        setPickFor(null);
        const from = traceStart(google, trace);
        setTraceFor({ lookupId, ring: from.ring, from });
      },
      move: (ring) => setTraceFor((t) => (t ? { ...t, ring } : t)),
      finish: () => {
        const ring = tracing;
        const done = traceDone(ring, tracingFrom);
        if (done === 'wait' || !ring) return false;
        // Opened and kept as it was: what was there stays (nothing saved, no check, no "traced by").
        if (done === 'keep') {
          setTraceFor(null);
          return true;
        }
        setLookupTrace(estimateId, address, { ring, by: viewerName(), at: new Date().toISOString(), checked: false });
        // The estimator drew it on the house they mean: that is the house check.
        if (!confirmed0) confirmHouse(estimateId, address);
        setTraceFor(null);
        return true;
      },
      cancel: () => setTraceFor(null),
      useGoogle: () => setLookupTrace(estimateId, address, null),
      setChecked: (checked) => {
        if (trace) setLookupTrace(estimateId, address, { ...trace, checked });
      },
    }),
    [google, lookupId, trace, tracing, tracingFrom, estimateId, address, confirmed0],
  );
  const [building, setBuilding] = useState<{ busy: boolean; note: string | null }>({ busy: false, note: null });
  const addBuilding = useCallback(
    (pin: LatLng) => {
      setBuilding({ busy: true, note: null });
      void addBuildingByPin({ estimateId, areaId, address }, pin).then((r) => setBuilding({ busy: false, note: r.ok ? `${r.building.name} added.` : r.message }));
    },
    [estimateId, areaId, address],
  );
  const start = useCallback(
    (o: { pin?: LatLng | null; fresh?: boolean } = {}) =>
      startRoofLookup({
        estimateId,
        areaId,
        address,
        pin: o.pin ?? null,
        fresh: o.fresh,
      }),
    [estimateId, areaId, address],
  );
  const allFaces = state.faces;
  const setFaces = useCallback(
    (c: Partial<Pick<RoofChoices, 'excluded' | 'unmatchedOut'>>) => {
      if (!choices) return;
      const next: FaceChoices = { excluded: c.excluded ?? choices.excluded, unmatchedOut: c.unmatchedOut ?? choices.unmatchedOut };
      const change = faceChange(structures, roles, allFaces, group, choices, next);
      setLookupRoles(estimateId, address, change.answers, change.faces);
    },
    [choices, structures, roles, allFaces, group, estimateId, address],
  );
  const setRole = useCallback(
    (id: string, role: StructureRole) => setLookupRoles(estimateId, address, { [id]: role }, facesForRole(structures, allFaces, id, role)),
    [estimateId, address, structures, allFaces],
  );
  return {
    estimateId,
    areaId,
    address,
    job,
    state,
    last,
    result,
    google,
    trace,
    buildings,
    choices,
    f,
    houseChoices,
    wastePct,
    data,
    structures,
    roles,
    open,
    confidence,
    // A house with no roof data is checked by tracing it on the photo (P2-B), not asked first.
    needsConfirm: Boolean(confidence?.needsConfirm) && !(result && photoOnly(result)),
    picking,
    pickMode,
    setPicking,
    tracing,
    tracingFrom,
    tracer,
    addBuilding,
    building,
    start,
    setFaces,
    setRole,
  };
}

/** Every group's saved faces with one part's answer applied (a group with none saved follows the answers by itself). */
export function facesForRole(structures: readonly RoofStructure[], saved: Partial<Record<FaceGroup, FaceChoices>>, id: string, role: StructureRole): Partial<Record<FaceGroup, FaceChoices>> {
  const faces: Partial<Record<FaceGroup, FaceChoices>> = {};
  for (const g of FACE_GROUPS) {
    const had = saved[g];
    if (had) faces[g] = facesWithRole(structures, had, id, role, g);
  }
  return faces;
}

/**
 * What a change of one area's faces does to the house: this group's faces as changed, the answers
 * the change gives (answersFromFaces), and every other group's saved faces following those answers
 * as an answer from the question would (setRole), so a part turned into the garage leaves the
 * attic, and one turned into living space leaves the garage: no face counts in both.
 */
export function faceChange(
  structures: readonly RoofStructure[],
  roles: StructureRoles,
  saved: Partial<Record<FaceGroup, FaceChoices>>,
  group: FaceGroup,
  before: FaceChoices,
  next: FaceChoices,
): { answers: Record<string, StructureRole>; faces: Partial<Record<FaceGroup, FaceChoices>> } {
  const answers = answersFromFaces(structures, roles, before.excluded, next.excluded, group);
  const faces: Partial<Record<FaceGroup, FaceChoices>> = { [group]: next };
  for (const g of FACE_GROUPS) {
    let c = saved[g];
    if (g === group || !c) continue;
    for (const [id, role] of Object.entries(answers)) c = facesWithRole(structures, c, id, role, g);
    faces[g] = c;
  }
  return { answers, faces };
}

/**
 * The answers a change of faces gives, for the lower roofs (the parts asked about) whose faces it
 * changed. Only an explicit answer (the question, or the part's own Garage / Living space / Leave
 * out) answers a lower roof nobody has answered yet; turning on all of its faces does too (living
 * space over the house, the garage in a garage area), but not one face of it. Over the house, a face
 * of a part left out or answered Garage turned on means living space under it, and every face of a
 * living-space part off leaves it out. In a garage area, a face turned on means the garage. The wall
 * run's switches ("count its walls") answer nothing: a garage's walls are still a garage's.
 */
export function answersFromFaces(structures: readonly RoofStructure[], roles: StructureRoles, before: readonly number[], after: readonly number[], group: FaceGroup): Record<string, StructureRole> {
  const answers: Record<string, StructureRole> = {};
  if (group === 'walls') return answers;
  const was = new Set(before);
  const now = new Set(after);
  for (const s of structures) {
    if (!asksAbout(s) || !s.faces.some((n) => was.has(n) !== now.has(n))) continue;
    const role = roles[s.id];
    const turnedOn = s.faces.some((n) => was.has(n) && !now.has(n));
    const allOn = s.faces.every((n) => !now.has(n));
    const allOff = s.faces.every((n) => now.has(n));
    if (role === 'unanswered') {
      if (allOn) answers[s.id] = group === 'garage' ? 'garage' : 'living';
    } else if (group === 'garage') {
      if (turnedOn && role !== 'garage') answers[s.id] = 'garage';
    } else if (turnedOn && (role === 'out' || role === 'garage')) answers[s.id] = 'living';
    else if (allOff && (role === 'living' || role === 'attic')) answers[s.id] = 'out';
  }
  return answers;
}

/**
 * What a face tapped on the photo does in an area. A face of a lower roof nobody has answered asks
 * the question instead ("what is under it?": only an answer answers it). A tap that changes what a
 * lower roof is (a part answered Garage or left out, tapped over the house; a part over the house,
 * tapped in a garage area) gives the whole part that answer, as the question would. Any other tap
 * counts the face or leaves it out.
 */
export type FaceTap = { kind: 'ask'; id: string } | { kind: 'role'; id: string; role: StructureRole } | { kind: 'face'; excluded: number[]; on: boolean };

export function faceTap(structures: readonly RoofStructure[], roles: StructureRoles, choices: Pick<RoofChoices, 'excluded'>, n: number, group: FaceGroup): FaceTap {
  const part = structures.find((s) => s.faces.includes(n));
  if (part && roles[part.id] === 'unanswered') return { kind: 'ask', id: part.id };
  const on = !choices.excluded.includes(n);
  const excluded = on ? [...choices.excluded, n] : choices.excluded.filter((x) => x !== n);
  const answer = part ? answersFromFaces(structures, roles, choices.excluded, excluded, group)[part.id] : undefined;
  if (part && answer && on === false) return { kind: 'role', id: part.id, role: answer };
  return { kind: 'face', excluded, on };
}

/**
 * Whether an answer or a face tapped on the photo is said in a toast with Undo. Not while the dock
 * still waits for something on screen above it (the house check, or a lower roof still to answer
 * after this change) or the estimator picks the right roof: the toast sits just above the dock and
 * would cover it ("Right house" on a 375 x 667 phone). The change shows in the dock's number, which
 * flashes and is announced, and an answer can be changed under Adjust.
 */
export function toastQuiet(t: { needsConfirm: boolean; picking: Picking; openAfter: number }): boolean {
  return t.needsConfirm || t.picking !== 'off' || t.openAfter > 0;
}

/**
 * What a toast from the takeoff belongs to: the house, the lookup on screen, and the screen it was
 * said on (the result shown, no house check, not picking). When this changes (a new lookup starts or
 * lands, another house, the house check opens again, the estimator picks the right roof) the toast
 * goes, so it never carries over into the next lookup or sits over the house check.
 */
export function toastScope(t: { address: string; lookupId: string | null; running: boolean; needsConfirm: boolean; picking: Picking }): string {
  const pick = t.picking === 'off' ? 'off' : t.picking === 'tap' ? 'tap' : `${t.picking.lat},${t.picking.lng}`;
  return JSON.stringify([t.address, t.lookupId, t.running, t.needsConfirm, pick]);
}

/** What screen readers hear about the lookup: its status only (not the seconds, not every number change). */
export function statusText(state: Pick<HouseLookup, 'running' | 'last'>, label: string): string {
  if (state.running) return state.running.pin ? 'Looking up the roof you tapped.' : `Looking up ${label}.`;
  if (state.last && photoOnly(state.last.result)) return 'No roof data here: trace the outline on the photo.';
  return state.last ? `Found the roof${state.last.reused ? ': a saved lookup' : ''}.` : '';
}

/**
 * The next steps a failed lookup can offer besides Try again (each screen has its own; which of
 * them a failure shows is lib/roof/failure's).
 */
export interface FailedSteps {
  /** Measure by hand instead: the sheet opens Measure for its area; the page starts an estimate at the address and opens Measure on its Attic. */
  onMeasure?: () => void;
  /** The page: put the cursor back in the address box. */
  onEditAddress?: () => void;
  /** Look up the roof where the phone is (only where the browser can say where it is). */
  onUseLocation?: () => void;
  /** No roof data: show the photo where the house is and trace its outline on it (P2-B). */
  onTrace?: () => void;
}
