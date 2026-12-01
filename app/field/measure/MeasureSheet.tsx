'use client';
// Full-screen measuring for one estimate area (the AtticScan tools). Every change is saved to the
// draft as it happens; when the measurement is complete its net becomes the area's square feet.
//
// What is left to finish shows once the estimator has left a box in that part of the sheet, or
// tapped Done (the first Done on an unfinished measurement shows what is missing; the next one
// closes), and straight away when the sheet opens on a measurement started before. A new, empty
// measurement opens with no warnings.
//
// When the estimate has a satellite lookup, its footprint and main pitch are shown, the pitch is
// one tap away, and "Pitch from a photo" says when the photo disagrees with it.
import { useEffect, useRef, useState, type FocusEvent } from 'react';
import type { AreaDraft } from '@/lib/sync/draft';
import { computeMeasurement, CUTOUT_NAMES, measurementEmpty, MEASURE_MODES, MODE_INFO, newCutout, pitchFactor, type MeasureField, type Measurement } from '@/lib/measure/measure';
import { degreesSuggestion, pitchFieldError, readPitch } from '@/lib/measure/units';
import type { SatelliteHint } from '@/lib/measure/satellite';
import { num } from '@/lib/format';
import { Banner, Button, Camera, Card, Chip, cx, Field, GaugeNumber, Icon, Input, Ruler, Satellite, Segmented, SwitchRow } from '@/components/daymark';
import { LengthInput, ShapeEditor } from './ShapeEditor';
import { PitchPhotoSheet } from './PitchPhoto';

const sq = (n: number) => num(Math.round(n));

function factorText(pitch: string): string {
  const p = readPitch(pitch);
  return p?.ok ? `×${pitchFactor(p.rise).toFixed(3)}` : '';
}

/** "6.93/12" for "30°". */
function degreesRise(degrees: string): string {
  const p = readPitch(degrees);
  return p?.ok ? `${Math.round(p.rise * 100) / 100}/12` : '';
}

/** The two pitch fields, by the words the photo sheet uses for them. */
const PITCH_FIELDS = { pitch: 'roof pitch', pitch2: 'second pitch' } as const;
type PitchField = keyof typeof PITCH_FIELDS;

/** A pitch field with its pitch factor (or, once shown, why the pitch isn't taken) under it, then "Pitch from a photo". */
function PitchInput({
  label,
  value,
  placeholder,
  field,
  error,
  satellite,
  onChange,
  onPhoto,
}: {
  label: string;
  value: string;
  placeholder: string;
  field: PitchField;
  /** The short note under the box, once this part shows its problems. */
  error: string | null;
  /** The satellite's main pitch to offer ("6/12"), or null. */
  satellite: string | null;
  onChange: (v: string) => void;
  onPhoto: () => void;
}) {
  // A bare number read as a very steep roof (or refused as steeper than 24/12) offers its degrees reading.
  const asDegrees = degreesSuggestion(value);
  const factor = factorText(value);
  return (
    <div className="space-y-2">
      <Field
        label={label}
        error={error}
        hint={
          factor ? (
            <>
              Pitch factor <span className="font-num text-[17px] font-extrabold tabular-nums text-ink">{factor}</span>
            </>
          ) : null
        }
      >
        {/* A text keyboard: a pitch takes "/" and degrees ("30°" or "30 deg"), which a number pad can't type. */}
        <Input value={value} placeholder={placeholder} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-invalid={!!error} onChange={(e) => onChange(e.target.value)} />
      </Field>
      {satellite && value.trim() !== satellite ? (
        <Chip icon={Satellite} className="w-full justify-center" onClick={() => onChange(satellite)}>
          Use {satellite} from the satellite
        </Chip>
      ) : null}
      {asDegrees ? (
        <Button variant="secondary" block onClick={() => onChange(asDegrees)}>
          Use {asDegrees} ({degreesRise(asDegrees)})
        </Button>
      ) : null}
      <Button variant="secondary" block icon={Camera} onClick={onPhoto} aria-label={`Pitch from a photo, for the ${PITCH_FIELDS[field]}`}>
        Pitch from a photo
      </Button>
    </div>
  );
}

/** When the sheet shows problems: only parts left by the estimator, everything but a drawing in progress, or everything. */
type Reveal = 'touched' | 'opened' | 'done';

export function MeasureSheet({
  area,
  measurement: m,
  onChange,
  onRemove,
  onClose,
  onUse,
  replaces = null,
  focusField = null,
  satellite = null,
}: {
  area: AreaDraft;
  measurement: Measurement;
  onChange: (m: Measurement) => void;
  onRemove: () => void;
  onClose: () => void;
  /**
   * A measurement the sheet opened on that isn't the area's yet (the outline traced on the photo):
   * Use makes it the area's (its net becomes the square feet). A change in the sheet does too, as
   * any change does; closed without either, the area is as it was.
   */
  onUse?: () => void;
  /** The area's square feet now, which that measurement would replace (said before Use); null when none. */
  replaces?: number | null;
  /** Opened by "Finish measuring": the part to finish, whose box gets the cursor (review B flow-B12). */
  focusField?: MeasureField | null;
  /** The estimate's satellite lookup, when it has one: its footprint and main pitch. */
  satellite?: SatelliteHint | null;
}) {
  const r = computeMeasurement(m);
  const set = (patch: Partial<Measurement>) => onChange({ ...m, ...patch });
  const isWalls = m.mode === 'walls';
  /** The pitch field "Pitch from a photo" is open for. */
  const [photoFor, setPhotoFor] = useState<PitchField | null>(null);

  // Problems show per part once the estimator leaves a box in it, all of them after Done, and all
  // at once when the sheet opens on a measurement started before (or from "Finish measuring").
  const [reveal, setReveal] = useState<Reveal>(() => (focusField || !measurementEmpty(m) ? 'opened' : 'touched'));
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set());
  const errorsRef = useRef<HTMLDivElement>(null);
  /** A custom outline still being drawn: its grid says what to do next, so the sheet doesn't (and nothing above the grid moves). */
  const drawing = (field: MeasureField) => {
    const s = field === 'shape' ? m.shape : field.startsWith('cutout:') ? m.cutouts.find((c) => `cutout:${c.id}` === field)?.shape : undefined;
    return s?.kind === 'custom' && !s.custom?.closed;
  };
  const shows = (field: MeasureField) => reveal === 'done' || (!drawing(field) && (reveal === 'opened' || touched.has(field)));
  const issues = r.issues.filter((i) => shows(i.field));
  /** A part counts as touched when the cursor leaves one of its boxes for somewhere outside it (A to B of one shape is not leaving). */
  const leave = (e: FocusEvent<HTMLDivElement>) => {
    if (!(e.target instanceof HTMLInputElement)) return;
    const part = e.target.closest('[data-measure-field]');
    const field = part?.getAttribute('data-measure-field');
    if (!part || !field || touched.has(field)) return;
    if (e.relatedTarget instanceof Node && part.contains(e.relatedTarget)) return;
    setTouched((t) => new Set(t).add(field));
  };
  /** Done: the first tap on an unfinished measurement with problems not shown yet shows them; otherwise it closes. */
  const done = () => {
    if (reveal !== 'done' && issues.length < r.issues.length && !measurementEmpty(m)) {
      setReveal('done');
      requestAnimationFrame(() => errorsRef.current?.scrollIntoView({ block: 'nearest' }));
      return;
    }
    if (onUse && r.net > 0 && !r.errors.length) onUse();
    onClose();
  };

  // "Finish measuring": the cursor goes to the box to finish (the one it can't read, else the first
  // empty one, else the first) in the part named, once, when the sheet opens.
  const sheetRef = useRef<HTMLDivElement>(null);
  const [toFocus] = useState(focusField);
  useEffect(() => {
    if (!toFocus) return;
    const part = sheetRef.current?.querySelector(`[data-measure-field="${CSS.escape(toFocus)}"]`);
    const boxes = part ? [...part.querySelectorAll<HTMLInputElement>('input:not([type=hidden]):not([type=checkbox])')] : [];
    const box = boxes.find((b) => b.getAttribute('aria-invalid') === 'true') ?? boxes.find((b) => !b.value.trim()) ?? boxes[0];
    if (!box) return;
    box.focus({ preventScroll: true });
    box.scrollIntoView({ block: 'center' });
  }, [toFocus]);

  // Behind the sheet the page shouldn't scroll; Escape closes it on a keyboard.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const finished = r.net > 0 && !r.errors.length;
  const pitchError = (field: PitchField) => (shows(field) ? pitchFieldError(m[field]) : null);
  return (
    <div
      ref={sheetRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Measure ${area.name}`}
      onBlur={leave}
      className="fixed inset-0 z-50 overflow-x-hidden overflow-y-auto overscroll-contain bg-canvas"
    >
      <div className="sticky top-0 z-10 border-b-[length:var(--bw)] border-solid border-edge bg-surface" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-4 py-2">
          <h2 className="flex min-w-0 items-center gap-2 text-lg font-extrabold text-ink">
            <Icon icon={Ruler} />
            <span className="truncate">{area.name}</span>
          </h2>
          <Button variant="main" className="shrink-0 px-4" onClick={done}>
            {finished ? `Use ${sq(r.net)} sq ft` : 'Done'}
          </Button>
        </div>
        <div className="mx-auto grid max-w-2xl grid-cols-[1fr_1fr_1.3fr] items-end gap-2 px-4 pb-3" aria-live="polite">
          <GaugeNumber label="Gross" value={sq(r.gross)} size="m" />
          <GaugeNumber label="Cutouts" value={r.cutouts ? `−${sq(r.cutouts)}` : '0'} size="m" />
          <GaugeNumber label="Net sq ft" value={sq(r.net)} size="l" className="rounded-control bg-hivis-wash px-3 py-1.5" />
        </div>
        {onUse ? (
          // Opened on the outline traced on the photo: nothing is the area's until Use (or a change here).
          <p data-measure-seed className="mx-auto max-w-2xl px-4 pb-3 text-[15px] leading-snug font-semibold text-ink-2">
            {replaces ? `${area.name.trim() || 'This area'} has ${sq(replaces)} sq ft. Use puts this outline's size in instead.` : "From the outline traced on the photo. Use puts its size in."}
          </p>
        ) : null}
      </div>

      <div className="mx-auto max-w-2xl space-y-4 px-4 py-4 pb-16">
        {satellite ? (
          <p data-testid="satellite-hint" className="flex w-fit max-w-full items-center gap-2 rounded-tag border-[length:var(--bw)] border-solid border-line-strong bg-surface px-3 py-1.5 text-[15px] font-bold text-ink">
            <Icon icon={Satellite} size="s" />
            <span className="min-w-0">{satellite.text}</span>
          </p>
        ) : null}
        {r.basis && !r.errors.length ? <p className="text-[15px] font-medium text-ink-2">{r.basis}</p> : null}
        {issues.length ? (
          <div ref={errorsRef} data-testid="measure-errors" className="scroll-mt-40 space-y-2">
            {issues.map((i) => (
              <Banner key={`${i.field}|${i.text}`} tone="warn" live={false}>
                {i.text}
              </Banner>
            ))}
          </div>
        ) : null}
        {r.notes.map((n) => (
          <Banner key={n} tone="info" live={false}>
            {n}
          </Banner>
        ))}

        <Card className="space-y-3">
          <Field label="Measure as" group hint={MODE_INFO[m.mode].hint}>
            <Segmented label="Measure as" value={m.mode} onChange={(mode) => set({ mode })} options={MEASURE_MODES.map((v) => ({ value: v, label: MODE_INFO[v].label }))} />
          </Field>
          <p className="text-[15px] text-ink-2">
            Lengths: type 24&apos;6&quot;, 24.5, 294&quot; — or <strong className="text-ink">24 6</strong> for 24 ft 6 in.
          </p>
        </Card>

        {m.mode === 'roofline' ? (
          <Card className="space-y-3">
            <h3 className="text-[17px] font-extrabold text-ink">Pitch</h3>
            <div data-measure-field="pitch">
              <PitchInput
                label="Roof pitch (rise / 12 or degrees)"
                value={m.pitch}
                placeholder="e.g. 6/12 or 30°"
                field="pitch"
                error={pitchError('pitch')}
                satellite={satellite?.pitch ?? null}
                onChange={(pitch) => set({ pitch })}
                onPhoto={() => setPhotoFor('pitch')}
              />
            </div>
            <SwitchRow checked={m.twoSlope} onChange={(twoSlope) => set({ twoSlope })} label="Two different slopes" />
            {m.twoSlope ? (
              <>
                <div data-measure-field="pitch2">
                  <PitchInput
                    label="Second pitch (rise / 12 or degrees)"
                    value={m.pitch2}
                    placeholder="e.g. 12/12 or 45°"
                    field="pitch2"
                    error={pitchError('pitch2')}
                    satellite={null}
                    onChange={(pitch2) => set({ pitch2 })}
                    onPhoto={() => setPhotoFor('pitch2')}
                  />
                </div>
                <div data-measure-field="splitPct">
                  <Field label="% of footprint at the first pitch">
                    <Input inputMode="decimal" value={m.splitPct} onChange={(e) => set({ splitPct: e.target.value })} />
                  </Field>
                </div>
              </>
            ) : null}
            <p className="text-[15px] text-ink-2">Roof area = footprint × √(1 + (rise/12)²). Nothing steeper than 24/12 (63°). Measure skylights on the roof surface.</p>
          </Card>
        ) : null}

        {isWalls ? (
          <Card className="space-y-3">
            <h3 className="text-[17px] font-extrabold text-ink">Walls</h3>
            <div data-measure-field="wallHeight">
              <LengthInput label="Average wall height" value={m.wallHeight} placeholder={`e.g. 8' or 3'6"`} showInvalid={shows('wallHeight')} onChange={(wallHeight) => set({ wallHeight })} />
            </div>
            <div data-measure-field="perimeter">
              <LengthInput label="Total wall length (optional)" value={m.perimeter} placeholder="Blank = perimeter of the outline below" showInvalid={shows('perimeter')} onChange={(perimeter) => set({ perimeter })} />
            </div>
          </Card>
        ) : null}

        {!(isWalls && m.perimeter.trim()) ? (
          <div data-measure-field="shape">
            <Card>
              <h3 className="mb-3 text-[17px] font-extrabold text-ink">{isWalls ? 'Outline (its perimeter is the wall length)' : m.mode === 'roofline' ? 'Footprint (plan view)' : 'Shape'}</h3>
              <ShapeEditor shape={m.shape} showErrors={shows('shape')} onChange={(shape) => set({ shape })} />
            </Card>
          </div>
        ) : null}

        <Card className="space-y-3">
          <h3 className="text-[17px] font-extrabold text-ink">{isWalls ? 'Windows, doors and vents' : 'Cutouts'}</h3>
          <p className="text-[15px] text-ink-2">{isWalls ? 'Openings subtracted from the wall area.' : 'Areas not getting insulation, subtracted from the gross.'}</p>
          {m.cutouts.map((c, i) => {
            const field: MeasureField = `cutout:${c.id}`;
            const cr = r.cutoutResults.find((x) => x.id === c.id);
            const patch = (p: Partial<typeof c>) => set({ cutouts: m.cutouts.map((x) => (x.id === c.id ? { ...x, ...p } : x)) });
            const problem = cr?.errors.length && shows(field) ? cr.errors[0] : null;
            return (
              <div key={c.id} data-measure-field={field} className="space-y-3 border-t-[length:var(--bw)] border-dashed border-line-strong pt-3">
                <div className="flex items-center gap-3">
                  <strong className="text-ink">#{i + 1}</strong>
                  <span className={cx('min-w-0 text-[15px] font-bold', problem ? 'text-warn' : 'text-ink-2')}>{problem ?? `${sq(cr?.area ?? 0)} sq ft`}</span>
                  <Button size="sm" variant="ghost" className="ml-auto shrink-0 text-bad!" onClick={() => set({ cutouts: m.cutouts.filter((x) => x.id !== c.id) })} aria-label={`Remove ${c.label}`}>
                    Remove
                  </Button>
                </div>
                <div className="grid grid-cols-[1fr_6rem] gap-3">
                  <Field label="Name">
                    <Input value={c.label} onChange={(e) => patch({ label: e.target.value })} />
                  </Field>
                  <Field label="How many">
                    <Input inputMode="numeric" value={c.qty} onChange={(e) => patch({ qty: e.target.value })} />
                  </Field>
                </div>
                <div className="flex flex-wrap gap-2">
                  {CUTOUT_NAMES[m.mode].map((name) => (
                    <Chip key={name} selected={c.label === name} className="px-3" onClick={() => patch({ label: name })}>
                      {name}
                    </Chip>
                  ))}
                </div>
                <ShapeEditor compact shape={c.shape} showErrors={shows(field)} onChange={(shape) => patch({ shape })} />
              </div>
            );
          })}
          <Button variant="secondary" block onClick={() => set({ cutouts: [...m.cutouts, newCutout(m.mode)] })}>
            {isWalls ? '+ Add window, door or vent' : '+ Add cutout'}
          </Button>
        </Card>

        <Button variant="danger" block onClick={onRemove}>
          Remove this measurement
        </Button>
      </div>

      {photoFor ? (
        <PitchPhotoSheet
          field={PITCH_FIELDS[photoFor]}
          satellite={photoFor === 'pitch' && satellite?.rise != null && satellite.pitch ? { rise: satellite.rise, text: satellite.pitch } : null}
          onUse={(pitch) => {
            set({ [photoFor]: pitch });
            setPhotoFor(null);
          }}
          onClose={() => setPhotoFor(null)}
        />
      ) : null}
    </div>
  );
}
