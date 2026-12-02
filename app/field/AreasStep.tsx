'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { codeMinimumR, JOB_TYPES, ACCESS_LEVELS, type PricingBundle } from '@/lib/pricing';
import { areaSchema, hasDepthField, newArea, withJobType, type AreaDraft, type EstimateDraft } from '@/lib/sync/draft';
import { ACCESS_HINTS, ACCESS_LABELS, JOB_TYPE_LABELS, num } from '@/lib/format';
import { Alert, Badge, Button, Card, Chips, Field, Input, Select, Textarea, Toggle } from '@/components/ui';
import { NumberInput } from '@/components/NumberInput';
import { Button as DmButton, Ruler, useToast } from '@/components/daymark';
import type { LocalEstimate } from '@/lib/offline/db';
import type { Update } from './EstimateEditor';
import type { FixTarget } from '@/lib/field/fix';
import { measuredSqft, measurementSummary, newMeasurementFor, type MeasureField, type Measurement } from '@/lib/measure/measure';
import { satelliteHint } from '@/lib/measure/satellite';
import { measurementChecks, withMeasurement } from '@/lib/field/measuring';
import { MeasureSheet } from './measure/MeasureSheet';
import { AreaPhotos, useRemotePhotos } from './measure/AreaPhotos';
import { removeAreaPhotos } from '@/lib/offline/photos';
import { PhotoRead } from './measure/PhotoRead';
import { EXISTING_MATERIALS, type StoredPhotoRead, type Suggestion } from '@/lib/ai/photoRead';
import { currentRFromDepth, withExistingChange } from '@/lib/pricing/rPerInch';
import { lookupAddress, roofFigures, ROOF_LOOKUP_JOBS } from '@/lib/roof/lookup';
import { applyBlocked, applyLookup, appliedToast, areaParts, undoApply } from '@/lib/roof/apply';
import { ADD_JOBS, addedToast, addToEstimate, defaultPick, undoAdd, type MaterialInfo } from '@/lib/roof/checklist';
import { RoofLookupButton, RoofLookupSheet, type RoofUse } from './measure/RoofLookup';
import { HouseCard, HouseSheet, type HouseAdd } from './measure/HouseFromAbove';
import { SourceTag } from './measure/roof/SourceTag';
import { sourceCurrent } from '@/lib/roof/sources';
import { areaPick, selectOverhang, selectRoles, selectTrace, useHouseSelect, type HouseLookup } from '@/lib/offline/roofLookup';
import { houseFaces, traceMeasurement, traceSeedsMeasure, withTrace } from '@/lib/roof/trace';

const EXISTING = EXISTING_MATERIALS;
/** The house's last satellite lookup (for useHouseSelect: the object the store holds). */
const selectLast = (h: HouseLookup) => h.last;
/** The house areas' faces saved for it, or null (for useHouseSelect). */
const selectHouseFaces = (h: HouseLookup) => h.faces.house ?? null;
/** Areas whose Measure starts on an outline traced on the photo (the house's floor or roof). */
const TRACED_JOBS: ReadonlySet<string> = new Set(['attic', 'crawlspace', 'commercial']);
const CAVITY_DEPTHS = [
  { value: '3.5', label: '2×4 (3.5")' },
  { value: '5.5', label: '2×6 (5.5")' },
  { value: '7.25', label: '2×8 (7.25")' },
  { value: '9.25', label: '2×10 (9.25")' },
] as const;

export function AreasStep({
  draft,
  update,
  bundle,
  ownerId,
  focus,
  startOpen = null,
  stored = null,
}: {
  draft: EstimateDraft;
  update: Update;
  bundle: PricingBundle | null;
  ownerId: string;
  /** Where a Fix button from the Send checklist sent the estimator: this area opens (and its measuring sheet). */
  focus?: FixTarget | null;
  /** The area to have open when the step first shows (the link "Start an estimate here" opens); else the last one. */
  startOpen?: string | null;
  /**
   * The estimate as stored on the phone (its status and sync state). A satellite lookup never
   * changes a quote that is out or signed (lib/roof/apply); the stored copy says so even when the
   * form's copy lags a save (a sent quote edited by hand is stored as a new draft).
   */
  stored?: { status: EstimateDraft['status']; syncState: LocalEstimate['syncState'] } | null;
}) {
  const remotePhotos = useRemotePhotos(draft.id);
  const focusArea = focus?.step === 'areas' && focus.areaId && draft.areas.some((a) => a.id === focus.areaId) ? focus : null;
  const linked = startOpen && draft.areas.some((a) => a.id === startOpen) ? startOpen : null;
  const [open, setOpen] = useState<string | null>(focusArea?.areaId ?? linked ?? draft.areas.at(-1)?.id ?? null);
  const [measuring, setMeasuring] = useState<string | null>(focusArea?.open === 'measure' && draft.measurements[focusArea.areaId!] ? focusArea.areaId! : null);
  // "Finish measuring" opens the sheet with the cursor in the part to finish (review B flow-B12).
  const [measureField, setMeasureField] = useState<MeasureField | null>(focusArea?.open === 'measure' ? (focusArea.field ?? null) : null);
  const [lookingUp, setLookingUp] = useState<string | null>(null);
  // House from above (P1-D): its sheet open, what its last pass could not do, and the area to bring into view after it.
  const [house, setHouse] = useState(false);
  const [houseDone, setHouseDone] = useState<string | null>(null);
  const [landOn, setLandOn] = useState<string | null>(null);
  // What the last Use did to an area (or why it did nothing), under its Look up button.
  const [roofDone, setRoofDone] = useState<{ areaId: string; text: string; ok: boolean } | null>(null);
  const toast = useToast();
  // The toast of the last Use or Fill (its Undo is for this step). A lookup sheet opened over the
  // step takes it away, so it never covers that sheet's "Right house" (it stays 8 s otherwise).
  const areaToast = useRef<number | null>(null);
  const clearAreaToast = () => {
    if (areaToast.current !== null) toast.dismiss(areaToast.current);
    areaToast.current = null;
  };
  // Leaving the step (to the Customer step, say, and back to look up another address) takes it too.
  useEffect(() => {
    const own = areaToast;
    return () => {
      if (own.current !== null) toast.dismiss(own.current);
    };
  }, [toast]);
  // The stored copy as it is when Undo is tapped (a toast outlives this render).
  const storedNow = useRef(stored);
  useEffect(() => {
    storedNow.current = stored;
  }, [stored]);
  const address = lookupAddress(draft.property);
  // Why Use waits on this estimate (signed, or its quote is out), in words for before Use is tapped.
  const roofRefusal = applyBlocked(stored ?? draft, stored?.syncState);
  // What will be installed (the option picked, the option recipes): a spray-foam attic starts on the roof deck.
  const material: MaterialInfo | null = bundle ? { selectedTier: draft.selectedTier, templates: bundle.snapshot.tierTemplates } : null;
  // Measure shows the satellite's footprint and main pitch when this house was looked up (P1-E).
  const lastLookup = useHouseSelect(draft.id, address, selectLast);
  // With the outline traced on the photo (P2-B) in place of Google's.
  const traced = useHouseSelect(draft.id, address, selectTrace);
  const satellite = useMemo(() => satelliteHint(lastLookup ? withTrace(lastLookup.result, traced) : undefined), [lastLookup, traced]);
  /**
   * A new measurement for an area: an attic on the roof deck starts on the Roofline (the number picked
   * in its lookup sheet, else spray foam: the existing material or the option's recipe, as the sheet's default).
   */
  // An outline traced on the photo (P2-B) starts Measure on it, as a custom outline: inside the walls
  // for a floor, the whole roof with the pitch for the Roofline. Only when the area counts all of it
  // (no part left out, no shared wall: traceSeedsMeasure); and it is only Measure's starting point
  // (`seeded`): the area's size stays as it was until the estimator changes it in Measure or taps Use.
  const overhangIn = useHouseSelect(draft.id, address, selectOverhang);
  const savedHouseFaces = useHouseSelect(draft.id, address, selectHouseFaces);
  const savedRoles = useHouseSelect(draft.id, address, selectRoles);
  const freshMeasurement = (id: string, jobType: AreaDraft['jobType']): { m: Measurement; seeded: boolean } => {
    const area = draft.areas.find((a) => a.id === id) ?? null;
    const pick = areaPick(id) ?? defaultPick(area, undefined, material);
    if (traced && lastLookup && TRACED_JOBS.has(jobType)) {
      const house = withTrace(lastLookup.result, traced);
      if (traceSeedsMeasure(house, houseFaces(house, savedHouseFaces, savedRoles))) {
        const pitch = roofFigures(lastLookup.result, { overhangIn, excluded: [], unmatchedOut: false }).mainPitch;
        return { m: traceMeasurement(traced.ring, { jobType, overhangIn, mode: pick === 'deck' && pitch !== null ? 'roofline' : 'floor', pitch }), seeded: true };
      }
    }
    return { m: newMeasurementFor(jobType, pick), seeded: false };
  };
  // A measurement Measure opened on that isn't the area's yet (the traced outline): it becomes the
  // area's with the first change in Measure, or Use; closed without either, the area is as it was.
  const [seed, setSeed] = useState<{ areaId: string; m: Measurement } | null>(null);

  const add = (jobType: AreaDraft['jobType']) => {
    const a = newArea(jobType);
    update((d) => ({ ...d, areas: [...d.areas, a] }));
    setOpen(a.id);
  };
  const set = (id: string, patch: Partial<AreaDraft>) =>
    update((d) => ({ ...d, areas: d.areas.map((a) => (a.id === id ? { ...a, ...patch } : a)) }));
  const remove = (id: string) => {
    void removeAreaPhotos(id);
    update((d) => {
      return {
        ...d,
        areas: d.areas.filter((a) => a.id !== id),
        measurements: without(d.measurements, id),
        photoReads: without(d.photoReads, id),
        roofSources: without(d.roofSources ?? {}, id),
      };
    });
  };

  /**
   * Saves the measurement; once it's complete, its net becomes the area's square feet. One that
   * breaks takes back the size it gave (L26), so the area is not priced until it is finished.
   */
  const setMeasurement = (id: string, m: Measurement) => update((d) => withMeasurement(d, id, m));
  const unfinished = new Map(measurementChecks(draft).map((c) => [c.areaId, c]));
  const openMeasure = (id: string, field: MeasureField | null = null) => {
    if (!draft.measurements[id]) {
      const fresh = freshMeasurement(id, draft.areas.find((a) => a.id === id)?.jobType ?? 'attic');
      if (fresh.seeded) setSeed({ areaId: id, m: fresh.m });
      else setMeasurement(id, fresh.m);
    }
    setRoofDone(null);
    setMeasureField(field);
    setMeasuring(id);
  };
  const removeMeasurement = (id: string) =>
    update((d) => {
      return { ...d, measurements: without(d.measurements, id) };
    });
  const measuringArea = measuring ? draft.areas.find((a) => a.id === measuring) : undefined;
  const measuringSeed = measuringArea && !draft.measurements[measuringArea.id] && seed?.areaId === measuringArea.id ? seed.m : null;
  const measuringNow = measuringArea ? (draft.measurements[measuringArea.id] ?? measuringSeed) : null;

  const setPhotoRead = (id: string, r: StoredPhotoRead) => update((d) => ({ ...d, photoReads: { ...d.photoReads, [id]: r } }));
  const decide = (id: string, key: string, decision: 'applied' | 'dismissed') =>
    update((d) => {
      const r = d.photoReads[id];
      return r ? { ...d, photoReads: { ...d.photoReads, [id]: { ...r, decisions: { ...r.decisions, [key]: decision } } } } : d;
    });
  /** Applies one suggestion from a photo read: area fields, or the measurement (cutouts). */
  const applySuggestion = (id: string, s: Suggestion) => {
    if (s.patch) set(id, s.patch);
    if (s.measurement) setMeasurement(id, s.measurement);
  };
  /**
   * Uses a satellite lookup (lib/roof/apply, the one path the Roof lookup page's Start takes too):
   * the area's square feet, or the wall run in its measurement, and where it came from (its source
   * tag; the prep notes stay the estimator's own). The area comes into view with what was set, and a
   * toast offers Undo (the square feet, the measurement and the source as they were). A quote that
   * is out or signed takes nothing and says why.
   */
  const applyRoof = (id: string, u: RoofUse) => {
    const now = new Date();
    const lock = () => ({ syncState: storedNow.current?.syncState ?? null, stored: storedNow.current ?? null, source: u.source, now });
    const targets = [{ areaId: id, pick: u.pick }];
    const res = applyLookup(draft, u.result, u.choices, targets, lock());
    setLookingUp(null);
    const done = res.applied[0];
    const before = areaParts(draft, id);
    const after = areaParts(res.draft, id);
    if (!done || !before || !after) {
      setRoofDone({ areaId: id, text: res.message, ok: false });
      return;
    }
    update((d) => applyLookup(d, u.result, u.choices, targets, lock()).draft);
    setRoofDone({ areaId: id, text: done.text, ok: true });
    areaToast.current = toast.show({
      message: appliedToast(done),
      undo: () => {
        update((d) => undoApply(d, before, after, lock()));
        setRoofDone((cur) => (cur?.areaId === id ? null : cur));
      },
    });
  };
  /**
   * House from above's "Fill": the ticked areas filled (or made) from the one lookup, in one pass
   * through lib/roof/apply (lib/roof/checklist addToEstimate; never into a quote that is out or
   * signed). The first area filled opens and comes into view, and one toast offers Undo (the areas
   * made go, the others get back what they had). Areas made get the same ids in both passes.
   */
  const addHouse = (u: HouseAdd) => {
    const now = new Date();
    const pool = ADD_JOBS.map(() => crypto.randomUUID());
    const ids = () => {
      let i = 0;
      return () => pool[i++] ?? crypto.randomUUID();
    };
    const lock = () => ({ syncState: storedNow.current?.syncState ?? null, stored: storedNow.current ?? null });
    const res = addToEstimate(draft, u.result, u.choices, u.rows, u.ticked, { ...lock(), source: u.source, now, uuid: ids() });
    setHouse(false);
    if (!res.applied.length) {
      setHouseDone(res.message);
      return;
    }
    update((d) => addToEstimate(d, u.result, u.choices, u.rows, u.ticked, { ...lock(), source: u.source, now, uuid: ids() }).draft);
    setHouseDone(res.skipped.length ? res.skipped.map((x) => x.reason).join(' ') : null);
    setRoofDone(null);
    if (res.open) {
      setOpen(res.open);
      setLandOn(res.open);
    }
    const before = draft;
    areaToast.current = toast.show({ message: addedToast(res.applied, res.draft), undo: () => update((d) => undoAdd(d, before, res.draft, res.applied, lock())) });
  };
  // After House from above's pass, the area it opened comes into view under the header, its header focused.
  useEffect(() => {
    if (!landOn) return;
    const frame = requestAnimationFrame(() => {
      const el = document.getElementById(`area-${landOn}`);
      if (!el) return;
      // Under the editor's sticky header (its name and steps).
      const top = document.querySelector('header.sticky')?.getBoundingClientRect().bottom ?? 0;
      window.scrollBy(0, el.getBoundingClientRect().top - top - 12);
      el.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
      setLandOn(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [landOn]);
  // After Use (each one sets a new line), that line comes into view, with Look up above it and Square feet below.
  useEffect(() => {
    if (!roofDone) return;
    const frame = requestAnimationFrame(() => document.getElementById(`area-${roofDone.areaId}-roof`)?.scrollIntoView({ block: 'center' }));
    return () => cancelAnimationFrame(frame);
  }, [roofDone]);
  const lookingUpArea = lookingUp ? draft.areas.find((a) => a.id === lookingUp) : undefined;
  const codeFor = (jobType: AreaDraft['jobType']) => (bundle ? codeMinimumR(bundle.snapshot, jobType) : null);

  return (
    <>
      <HouseCard
        estimateId={draft.id}
        address={address}
        refusal={roofRefusal}
        onOpen={() => {
          clearAreaToast();
          setHouse(true);
        }}
      />
      {houseDone ? (
        // The toast announces a pass; one that left something out says why here.
        <div role="status">
          <Alert tone="amber">{houseDone}</Alert>
        </div>
      ) : null}
      {draft.areas.map((a) => {
        const valid = areaSchema.safeParse(a).success;
        const codeR = bundle ? codeMinimumR(bundle.snapshot, a.jobType) : null;
        const expanded = open === a.id;
        return (
          <Card key={a.id} id={`area-${a.id}`}>
            {/* At least 48 px tall, the Daymark minimum, even when its summary fits on one line (release review C FLOW-11). */}
            <button type="button" className="flex min-h-12 w-full items-center justify-between gap-2 text-left" onClick={() => setOpen(expanded ? null : a.id)} aria-expanded={expanded}>
              <span className="min-w-0">
                <span className="block truncate font-semibold">{a.name}</span>
                <span className="block text-sm text-slate-600">
                  {JOB_TYPE_LABELS[a.jobType]} · {a.sqft ? `${num(a.sqft)} sq ft${draft.measurements[a.id] ? ', measured' : ''}` : unfinished.has(a.id) ? '0 sq ft, measuring not finished' : 'no size yet'} · R-{a.currentR} → {a.targetR ? `R-${a.targetR}` : codeR ? `code R-${codeR}` : 'code'}
                </span>
              </span>
              {valid ? <Badge tone="green">Ready</Badge> : <Badge tone="amber">Incomplete</Badge>}
            </button>

            {expanded ? (
              <div className="mt-4 space-y-4">
                <Field label="Area name">
                  <Input value={a.name} onChange={(e) => set(a.id, { name: e.target.value })} />
                </Field>
                <Field label="Job type" group>
                  <Chips label="Job type" value={a.jobType} onChange={(v) => set(a.id, withJobType({ jobType: a.jobType, depthIn: a.depthIn }, v))} options={JOB_TYPES.map((j) => ({ value: j, label: JOB_TYPE_LABELS[j] }))} />
                </Field>
                {unfinished.has(a.id) ? (
                  <Alert tone="amber">
                    <span className="block">{unfinished.get(a.id)!.label}</span>
                    <Button size="sm" variant="secondary" className="mt-2" onClick={() => openMeasure(a.id, fieldOf(unfinished.get(a.id)!.fix.target))}>
                      {unfinished.get(a.id)!.fix.label}
                    </Button>
                  </Alert>
                ) : null}
                <MeasureButton measurement={draft.measurements[a.id]} sqft={a.sqft} onOpen={() => openMeasure(a.id)} onUseMeasured={(sqft) => set(a.id, { sqft })} />
                {ROOF_LOOKUP_JOBS.has(a.jobType) ? (
                  <RoofLookupButton
                    estimateId={draft.id}
                    address={address}
                    street={draft.property.street}
                    onOpen={() => {
                      setRoofDone(null);
                      clearAreaToast();
                      setLookingUp(a.id);
                    }}
                  />
                ) : null}
                {roofDone?.areaId === a.id ? (
                  // The toast announces a Use; a lookup that put nothing in says why here.
                  <div id={`area-${a.id}-roof`} role={roofDone.ok ? undefined : 'status'}>
                    <Alert tone={roofDone.ok ? 'green' : 'amber'}>{roofDone.text}</Alert>
                  </div>
                ) : null}
                {(() => {
                  // Where the number came from, while the area still has it (a number typed over it isn't the satellite's).
                  const source = draft.roofSources?.[a.id];
                  return source && sourceCurrent(source, a, draft.measurements[a.id]) ? <SourceTag source={source} jobType={a.jobType} /> : null;
                })()}
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Square feet">
                    <NumberInput id={`area-${a.id}-sqft`} value={a.sqft || null} onValue={(v) => set(a.id, { sqft: v ?? 0 })} placeholder="0" />
                  </Field>
                  <Field label="Target R" hint={codeR ? `Blank = tier default (code R-${codeR})` : 'Blank = tier default'}>
                    <NumberInput value={a.targetR} onValue={(v) => set(a.id, { targetR: v && v > 0 ? v : null })} placeholder={codeR ? `R-${codeR}` : ''} />
                  </Field>
                </div>

                {/* The material gets the whole row on phones, so a long name ("Blown fiberglass") is never cut. */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Existing insulation">
                    <Select
                      value={a.existingMaterial ?? 'None'}
                      onChange={(e) => set(a.id, withExistingChange(a, { existingMaterial: e.target.value === 'None' ? null : e.target.value }))}
                    >
                      {EXISTING.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Existing depth (in)">
                    <NumberInput value={a.existingDepthIn} onValue={(v) => set(a.id, withExistingChange(a, { existingDepthIn: v }))} />
                  </Field>
                </div>
                <Field
                  label="Current R-value"
                  hint={(() => {
                    const fromDepth = currentRFromDepth(a.existingMaterial, a.existingDepthIn);
                    if (fromDepth === null) return 'Fills in from the type and depth. Use the label if there is one.';
                    return a.currentR === fromDepth
                      ? `From ${num(a.existingDepthIn ?? 0, 1)} in of ${(a.existingMaterial ?? '').toLowerCase()}. Use the label if there is one.`
                      : `${num(a.existingDepthIn ?? 0, 1)} in of ${(a.existingMaterial ?? '').toLowerCase()} is about R-${fromDepth}.`;
                  })()}
                  group
                >
                  <div className="flex items-start gap-2">
                    <NumberInput aria-label="Current R-value" className="w-24" value={a.currentR} onValue={(v) => set(a.id, { currentR: v ?? 0 })} />
                    <Chips label="Common R-values" value={String(a.currentR)} onChange={(v) => set(a.id, { currentR: Number(v) })} options={['0', '11', '19', '30'].map((r) => ({ value: r, label: `R-${r}` }))} />
                  </div>
                </Field>
                {a.existingMaterial === 'Vermiculite' ? (
                  <Alert tone="red">
                    Vermiculite may contain asbestos. Do not disturb it. Note it below; the office decides on testing before any work is quoted.
                  </Alert>
                ) : null}

                {hasDepthField(a.jobType) ? (
                  <Field
                    label="Cavity depth"
                    hint={
                      a.jobType === 'walls'
                        ? 'Caps how much insulation fits, with what is already there. With no depth, a wall is priced as a 2×4 (3.5").'
                        : 'Caps how much insulation fits, with what is already there. Leave blank for open areas.'
                    }
                    group
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Chips label="Framing" value={a.depthIn === null ? null : (String(a.depthIn) as (typeof CAVITY_DEPTHS)[number]['value'])} onChange={(v) => set(a.id, { depthIn: Number(v) })} options={CAVITY_DEPTHS} />
                      {a.depthIn !== null ? (
                        <Button size="sm" variant="ghost" onClick={() => set(a.id, { depthIn: null })}>
                          Clear
                        </Button>
                      ) : null}
                    </div>
                  </Field>
                ) : null}

                <Field label="Access" group>
                  <Chips label="Access difficulty" value={a.accessLevel} onChange={(v) => set(a.id, { accessLevel: v })} options={ACCESS_LEVELS.map((l) => ({ value: l, label: ACCESS_LABELS[l] }))} />
                  <span className="mt-1 block text-xs text-slate-500">{ACCESS_HINTS[a.accessLevel]}</span>
                </Field>

                <Toggle
                  checked={a.removalNeeded}
                  onChange={(v) => set(a.id, { removalNeeded: v })}
                  label="Remove old insulation"
                  hint="Required removal on every option (damaged, wet, rodent, or customer request)."
                />

                <AreaPhotos estimateId={draft.id} areaId={a.id} ownerId={ownerId} remote={remotePhotos.photos} onRemoteDeleted={remotePhotos.reload} />
                <PhotoRead
                  context={{ estimateId: draft.id, yearBuilt: draft.property.yearBuilt, codeR: codeFor(a.jobType) }}
                  area={a}
                  measurement={draft.measurements[a.id]}
                  stored={draft.photoReads[a.id]}
                  remote={remotePhotos.photos}
                  onRead={(r) => setPhotoRead(a.id, r)}
                  onApply={(s) => applySuggestion(a.id, s)}
                  onDecide={(key, decision) => decide(a.id, key, decision)}
                />

                <Field label="Prep notes / obstructions">
                  <Textarea rows={2} value={a.prepNotes ?? ''} onChange={(e) => set(a.id, { prepNotes: e.target.value || null })} />
                </Field>

                <div className="flex justify-between">
                  <Button variant="danger" size="sm" onClick={() => remove(a.id)}>
                    Delete area
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setOpen(null)}>
                    Done
                  </Button>
                </div>
              </div>
            ) : null}
          </Card>
        );
      })}

      {measuringArea && measuringNow ? (
        <MeasureSheet
          key={measuringArea.id}
          focusField={measureField}
          area={measuringArea}
          measurement={measuringNow}
          onChange={(m) => {
            setSeed(null);
            setMeasurement(measuringArea.id, m);
          }}
          onUse={measuringSeed ? () => setMeasurement(measuringArea.id, measuringSeed) : undefined}
          replaces={measuringSeed && measuringArea.sqft > 0 ? measuringArea.sqft : null}
          onRemove={() => {
            setSeed(null);
            removeMeasurement(measuringArea.id);
            setMeasuring(null);
          }}
          onClose={() => {
            setSeed(null);
            setMeasuring(null);
          }}
          satellite={satellite}
        />
      ) : null}

      {lookingUpArea && address ? (
        <RoofLookupSheet
          area={lookingUpArea}
          measurement={draft.measurements[lookingUpArea.id]}
          estimateId={draft.id}
          address={address}
          refusal={roofRefusal}
          material={material}
          onApply={(u) => applyRoof(lookingUpArea.id, u)}
          onClose={() => setLookingUp(null)}
          // "Measure by hand" after a failed lookup opens Measure for this area straight away.
          onMeasure={() => {
            setLookingUp(null);
            openMeasure(lookingUpArea.id);
          }}
        />
      ) : null}

      {house && address ? <HouseSheet draft={draft} address={address} refusal={roofRefusal} material={material} onAdd={addHouse} onClose={() => setHouse(false)} /> : null}

      <Card id="add-area">
        <h2 className="mb-2 font-semibold">Add an area</h2>
        <div className="grid grid-cols-2 gap-2">
          {JOB_TYPES.map((j) => (
            <Button key={j} variant="secondary" className="px-3! whitespace-nowrap" onClick={() => add(j)}>
              + {JOB_TYPE_LABELS[j]}
            </Button>
          ))}
        </div>
      </Card>
    </>
  );
}

/** The Measure sheet part a "Finish measuring" fix names, if any. */
function fieldOf(t: FixTarget): MeasureField | null {
  return t.step === 'areas' && t.open === 'measure' ? (t.field ?? null) : null;
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
}

/** Opens the measuring tools; shows what was measured and whether the square feet still match. */
export function MeasureButton({
  measurement,
  sqft,
  onOpen,
  onUseMeasured,
}: {
  measurement: Measurement | undefined;
  sqft: number;
  onOpen: () => void;
  onUseMeasured: (sqft: number) => void;
}) {
  const measured = measurement ? measuredSqft(measurement) : null;
  const differs = measured !== null && Math.round(sqft) !== measured;
  return (
    <div className="space-y-2">
      <DmButton size="lg" block icon={Ruler} onClick={onOpen}>
        {measurement ? 'Edit measurement' : 'Measure this area'}
      </DmButton>
      {measurement ? (
        <p className="text-sm text-slate-600">
          {measurementSummary(measurement)} · {measured === null ? 'not finished' : `${num(measured)} sq ft net`}
        </p>
      ) : (
        <p className="text-xs text-slate-500">Shapes, cutouts, roof pitch and wall heights. Or type the square feet below.</p>
      )}
      {differs ? (
        <Alert tone="amber">
          <p>Square feet ({num(sqft)}) don&apos;t match the measurement ({num(measured)}).</p>
          {/* A 48 px button under the sentence, not a link-sized word inside it (review B flow-B11). */}
          <DmButton size="sm" className="mt-2" onClick={() => onUseMeasured(measured)}>
            Use {num(measured)}
          </DmButton>
        </Alert>
      ) : null}
    </div>
  );
}
