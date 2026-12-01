'use client';
// The roof's parts (lib/roof/structures): the main roof, each lower roof, a porch or flat roof, and
// the parts of the outline with no roof data. Two pieces of the takeoff:
//   LowerRoofQuestion  the card under the confidence row while a lower roof has no answer yet:
//                      "Lower roof · 520 sq ft inside the walls: what is under it?" [Garage]
//                      [Living space] [Leave out]. Until it is answered the lower roof is out of
//                      the house's numbers, and Use and Start wait. A part is known by one number
//                      everywhere (its pill on the photo, the question, its row, the dock's line,
//                      the toast, the Garage area): its floor inside the walls (partFloorSqft).
//   StructuresList     under Adjust ("Roof faces"): one row per part with one switch (all its faces
//                      on or off for this area), what is under it (a chip), and at most one hint.
//                      Opening a part shows what is under it (to change the answer) and today's
//                      face rows with their switches ("Face 3: over the attic"), the accessible way
//                      to do what a tap on the photo does. Touching a face row picks the face out on
//                      the photo, and a face tapped on the photo is picked out here.
import { useId, type ReactNode } from 'react';
import { facing, floorPerGround, JOB_WORDS, offersUnmatched, pitchText, roofFigures, roundFt, roundSqft, usesWallRun, type RoofChoices, type RoofFigures, type RoofJob, type RoofResult } from '@/lib/roof/lookup';
import { asksAbout, insideWalls, LOWER_ROOF_ANSWERS, lowerRoofQuestion, partFloorSqft, ROLE_WORDS, structureLine, type RoofStructure, type StructureRole, type StructureRoles } from '@/lib/roof/structures';
import { feet, num } from '@/lib/format';
import { Button, ChevronDown, cx, Icon, Segmented, SectionHead, SwitchTrack, Tag, type TagTone } from '@/components/daymark';
import { TARGETS } from './ConfidenceRow';
import { sqftValue } from './useTakeoff';

// A rim joist goes round the walls: its switches count a part's walls, as the wall run's do.
const switchWord = (job: RoofJob) => (usesWallRun(job) ? 'Count its walls' : job === 'garage' ? 'Part of the garage' : `Over the ${JOB_WORDS[job].space}`);

/** How a part's answer looks as a chip. */
const ROLE_TONE: Record<StructureRole, TagTone> = { attic: 'line', living: 'line', garage: 'line', out: 'draft', unanswered: 'warn' };

type FaceChoices = Pick<RoofChoices, 'excluded' | 'unmatchedOut'>;

/** The faces with one part all on (or all off), the rest as they are. */
export function withPart(choices: FaceChoices, s: Pick<RoofStructure, 'kind' | 'faces'>, on: boolean): FaceChoices {
  if (s.kind === 'unmatched') return { excluded: [...choices.excluded], unmatchedOut: !on };
  const mine = new Set(s.faces);
  const rest = choices.excluded.filter((n) => !mine.has(n));
  return { excluded: on ? rest : [...rest, ...s.faces], unmatchedOut: choices.unmatchedOut };
}

/** A part's state in this area: all its faces counted, none, or some ("2 of 3 faces"). */
export function partState(choices: FaceChoices, s: Pick<RoofStructure, 'kind' | 'faces'>): 'on' | 'off' | 'some' {
  if (s.kind === 'unmatched') return choices.unmatchedOut ? 'off' : 'on';
  const kept = s.faces.filter((n) => !choices.excluded.includes(n)).length;
  return kept === s.faces.length ? 'on' : kept ? 'some' : 'off';
}

/** This area's number in words for a toast: "attic floor 1,710", "wall run 108 ft". */
export function numberWords(job: RoofJob, f: RoofFigures): string {
  if (usesWallRun(job)) return `wall run ${f.wallRunFt === null ? '—' : feet(roundFt(f.wallRunFt))}`;
  return `${JOB_WORDS[job].number.toLowerCase()} ${sqftValue(f.floorSqft)}`;
}

/**
 * A lower roof waiting for an answer, as the dock's chip: "+520 sq ft lower roof?", its one number
 * (its floor inside the walls, as the question and its pill say it), which it adds to the attic or
 * crawlspace floor as living space ("+76 ft lower roof?" for a wall run). In a garage area it is
 * counted already (it is likely the garage), so it asks that instead.
 */
export function lowerRoofChip(result: RoofResult, choices: RoofChoices, f: RoofFigures, s: Pick<RoofStructure, 'kind' | 'faces' | 'groundM2'>, job: RoofJob): string {
  if (job === 'garage') return 'Lower roof: is it the garage?';
  if (usesWallRun(job)) {
    const g = roofFigures(result, { ...choices, ...withPart(choices, s, true) });
    const d = f.wallRunFt === null || g.wallRunFt === null ? 0 : roundFt(g.wallRunFt) - roundFt(f.wallRunFt);
    return d > 0 ? `+${num(d)} ft lower roof?` : 'Lower roof?';
  }
  const d = roundSqft(partFloorSqft(result, s, choices.overhangIn));
  return d > 0 ? `+${num(d)} sq ft lower roof?` : 'Lower roof?';
}

/**
 * The toast after a part of the roof is answered: the part by its one number, the answer, and the
 * area's number it gives ("Lower roof (520 sq ft): Garage · attic floor 1,450").
 */
export function answerToastText(result: RoofResult, s: Pick<RoofStructure, 'name' | 'kind' | 'faces' | 'groundM2'>, role: StructureRole, choices: Pick<RoofChoices, 'overhangIn'>, job: RoofJob, next: RoofFigures): string {
  return `${s.name} (${num(roundSqft(partFloorSqft(result, s, choices.overhangIn)))} sq ft): ${ROLE_WORDS[role]} · ${numberWords(job, next)}`;
}

/**
 * Why Use and Start wait while a lower roof has no answer, with the chip, as a link to the
 * question; null when nothing is open.
 */
export function lowerRoofBlock(t: { open: readonly RoofStructure[]; result: RoofResult | null; choices: RoofChoices | null; f: RoofFigures | null; job: RoofJob }): { text: string; target: string } | null {
  const s = t.open[0];
  if (!s || !t.result || !t.choices || !t.f) return null;
  const more = t.open.length > 1 ? ` (${t.open.length} lower roofs)` : '';
  return { text: `${lowerRoofChip(t.result, t.choices, t.f, s, t.job)} Say what is under it${more}.`, target: TARGETS.question };
}

/**
 * The question for each lower roof nobody has answered yet: what is under it? One tap answers it
 * (and its faces follow, in every area of the estimate). Nothing shows once every one is answered.
 */
export function LowerRoofQuestion({
  open,
  result,
  choices,
  job,
  onAnswer,
}: {
  open: readonly RoofStructure[];
  result: RoofResult;
  choices: RoofChoices;
  job: RoofJob;
  onAnswer: (id: string, role: StructureRole) => void;
}) {
  const head = useId();
  if (!open.length) return null;
  return (
    <section id={TARGETS.question} tabIndex={-1} aria-labelledby={head} className="plate space-y-3 p-3.5 outline-none shadow-[inset_4px_0_0_var(--warn)]">
      {open.map((s, i) => {
        return (
          <div key={s.id} className={cx('space-y-2.5', i > 0 && 'border-t border-solid border-line pt-3')}>
            {/* Its one number (as on its pill, in the dock and in the Garage area), not also its size seen from above. */}
            <h3 id={i === 0 ? head : undefined} className="text-[17.5px] leading-snug font-extrabold text-ink">
              {lowerRoofQuestion(s, partFloorSqft(result, s, choices.overhangIn))}
            </h3>
            <p className="text-[15px] leading-snug font-medium text-ink-2">
              {job === 'garage' ? 'Dashed on the photo. This garage ceiling counts it until you answer.' : 'Dashed on the photo. It is out of the numbers until you answer.'}
            </p>
            {/* One line of answers, each on one line (wrapped, "Living space" made the card a line taller);
                on a very narrow phone they wrap to a second row rather than leave the card. */}
            <div className="flex flex-wrap gap-2 [&>*]:flex-auto">
              {LOWER_ROOF_ANSWERS.map((a) => (
                <Button key={a.role} size="sm" onClick={() => onAnswer(s.id, a.role)} className="px-2! text-[15px] whitespace-nowrap">
                  {a.label}
                </Button>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

export function StructuresList({
  result,
  f,
  choices,
  job,
  structures,
  roles,
  expanded,
  onExpand,
  highlight,
  onHighlight,
  onFaces,
  onRole,
}: {
  result: RoofResult;
  f: RoofFigures;
  /** This area's face choices (a garage has its own). */
  choices: RoofChoices;
  job: RoofJob;
  structures: readonly RoofStructure[];
  roles: StructureRoles;
  /** The parts open (their faces listed, and numbered on the photo). */
  expanded: ReadonlySet<string>;
  onExpand: (id: string, open: boolean) => void;
  /** The face picked out on the photo. */
  highlight: number | null;
  onHighlight: (n: number | null) => void;
  /** Turns faces on or off for this area (one face, or a whole part). */
  onFaces: (c: Partial<FaceChoices>, face?: number) => void;
  onRole: (id: string, role: StructureRole) => void;
}) {
  const total = result.segments.length;
  const segs = new Map(result.segments.map((s) => [s.n, s]));
  // A face's own numbers are its shares of the dock's two (as its pill on the photo): floor and roof deck.
  const per = floorPerGround(result, choices.overhangIn);
  const word = switchWord(job).toLowerCase();
  const parts = structures.filter((s) => (s.kind === 'unmatched' ? offersUnmatched(result, job) : s.faces.length > 0));
  return (
    <section aria-labelledby={TARGETS.faces} className="space-y-2.5">
      <SectionHead as="h3" id={TARGETS.faces} count={`${f.facesKept} of ${total}`}>
        Roof faces
      </SectionHead>
      <p className={cx('text-[15px] leading-snug', job === 'garage' && f.facesKept === 0 ? 'font-bold text-warn' : 'font-medium text-ink-2')}>{JOB_WORDS[job].facesHint}</p>
      <ul className="plate divide-y divide-solid divide-line overflow-hidden">
        {parts.map((s) => {
          const state = partState(choices, s);
          const role = roles[s.id];
          const open = expanded.has(s.id);
          const kept = s.faces.filter((n) => !choices.excluded.includes(n)).length;
          // At most one hint: the question still open, or which faces count.
          const hint = role === 'unanswered' ? { text: 'What is under it? Answer the question under the photo.', warn: true } : state === 'some' ? { text: `${kept} of ${s.faces.length} faces count.`, warn: false } : null;
          const lit = highlight !== null && s.faces.includes(highlight);
          return (
            <li key={s.id} data-part={s.id} className={cx(lit && 'shadow-[inset_5px_0_0_var(--hivis)]')}>
              <div className="flex items-stretch">
                <PartSwitch
                  on={state !== 'off'}
                  some={state === 'some'}
                  ariaLabel={s.kind === 'unmatched' ? `Parts with no roof data: ${word}` : `${s.name}: ${word}`}
                  onToggle={() => onFaces(withPart(choices, s, state !== 'on'))}
                  title={s.kind === 'unmatched' ? `Parts with no roof data (${sqftValue(f.unmatchedSqft)} sq ft)` : s.name}
                  chip={role && s.kind !== 'unmatched' ? <Tag tone={ROLE_TONE[role]}>{ROLE_WORDS[role]}</Tag> : null}
                  detail={
                    s.kind === 'unmatched' ? (
                      'Outline Google has no roof faces for: a carport or a flat part?'
                    ) : (
                      <>
                        {s.rise !== null && !s.flat ? `${pitchText(s.rise)} · ` : ''}
                        {structureLine({ ...s, name: '' }, partFloorSqft(result, s, choices.overhangIn)).replace(/^ · /, '')}
                        {s.flat && s.rise !== null ? (
                          <>
                            {' '}
                            <Tag tone="draft" className="ml-1 align-middle">{`${pitchText(s.rise)} · flat`}</Tag>
                          </>
                        ) : null}
                      </>
                    )
                  }
                  hint={hint}
                />
                {s.faces.length ? (
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={`roof-part-${s.id}`}
                    aria-label={`${s.name}: each face`}
                    onClick={() => onExpand(s.id, !open)}
                    className="flex w-14 shrink-0 items-center justify-center border-l border-solid border-line text-ink-2 hover:bg-sunken focus-visible:-outline-offset-4"
                  >
                    <Icon icon={ChevronDown} className={cx('transition-transform duration-[var(--t-quick)]', open && 'rotate-180')} />
                  </button>
                ) : null}
              </div>
              {open && s.faces.length ? (
                <div id={`roof-part-${s.id}`} className="space-y-2 border-t border-solid border-line bg-sunken/40 pt-2.5">
                  {s.kind !== 'main' && (asksAbout(s) || s.kind === 'porch' || s.kind === 'part') ? (
                    <div className="space-y-1.5 px-3.5 pb-1">
                      <p className="text-[15px] font-bold text-ink-2">What is under it?</p>
                      <Segmented
                        label={`${s.name}: what is under it?`}
                        size="s"
                        value={role === 'garage' || role === 'living' || role === 'out' ? role : role === 'attic' ? 'living' : null}
                        onChange={(r) => onRole(s.id, r)}
                        options={LOWER_ROOF_ANSWERS.map((a) => ({ value: a.role, label: a.label }))}
                      />
                    </div>
                  ) : null}
                  {/* Its faces one by one once it is answered: one face on is no answer to "what is under it?". */}
                  {role === 'unanswered' ? (
                    <p className="border-t border-solid border-line bg-surface px-3.5 py-3 text-[15px] leading-snug font-medium text-ink-2">Say what is under it first; then its faces can be switched one by one.</p>
                  ) : (
                    <ul className="divide-y divide-solid divide-line border-t border-solid border-line bg-surface">
                      {s.faces.map((n) => {
                        const seg = segs.get(n);
                        if (!seg) return null;
                        const on = !choices.excluded.includes(n);
                        return (
                          <FaceRow
                            key={n}
                            badge={String(n)}
                            on={on}
                            lit={highlight === n}
                            title={
                              <>
                                <span className="gauge-m text-[21px]">{pitchText(seg.rise)}</span> {facing(seg.azimuthDeg, seg.rise)}
                              </>
                            }
                            detail={`${insideWalls(seg.groundM2 * per)} · ${sqftValue(seg.areaM2 * per)} of roof deck`}
                            tag={seg.lowSlope ? 'Low slope' : null}
                            ariaLabel={`Face ${n}: ${word}`}
                            onFocus={() => onHighlight(n)}
                            onToggle={() => onFaces({ excluded: on ? [...choices.excluded, n] : choices.excluded.filter((x) => x !== n) }, n)}
                          />
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** A part of the roof as one big switch: its name and answer, its size, at most one hint. */
function PartSwitch({
  on,
  some,
  ariaLabel,
  title,
  chip,
  detail,
  hint,
  onToggle,
}: {
  on: boolean;
  some: boolean;
  ariaLabel: string;
  title: ReactNode;
  chip: ReactNode;
  detail: ReactNode;
  hint: { text: string; warn: boolean } | null;
  onToggle: () => void;
}) {
  const id = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on && !some}
      aria-label={ariaLabel}
      aria-describedby={id}
      onClick={onToggle}
      className="flex min-h-[76px] min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 text-left hover:bg-sunken focus-visible:-outline-offset-4"
    >
      <span id={id} className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cx('text-[17px] leading-tight font-extrabold', on ? 'text-ink' : 'text-ink-3')}>{title}</span>
          {chip}
        </span>
        <span className={cx('mt-0.5 block text-[15px] font-semibold', on ? 'text-ink-2' : 'text-ink-3')}>{detail}</span>
        {hint ? <span className={cx('mt-1 block text-[15px] leading-snug font-bold', hint.warn ? 'text-warn' : 'text-ink-2')}>{hint.text}</span> : null}
      </span>
      {/* Some faces on: the switch reads OFF with a "some" mark (it turns the whole part on), as screen readers hear it. */}
      <span className="relative">
        <SwitchTrack on={on && !some} />
        {some ? <span aria-hidden className="absolute -top-1.5 -right-1 rounded-full bg-ink px-1.5 font-num text-[11px] leading-[18px] font-bold text-on-ink">SOME</span> : null}
      </span>
    </button>
  );
}

function FaceRow({
  badge,
  on,
  lit,
  title,
  detail,
  tag,
  ariaLabel,
  onFocus,
  onToggle,
}: {
  badge: string;
  on: boolean;
  lit: boolean;
  title: ReactNode;
  detail: string;
  tag: string | null;
  ariaLabel: string;
  onFocus: () => void;
  onToggle: () => void;
}) {
  const id = useId();
  return (
    <li data-face-row={badge} className={cx(lit && 'shadow-[inset_5px_0_0_var(--hivis)]')}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={ariaLabel}
        aria-describedby={id}
        onClick={onToggle}
        onFocus={onFocus}
        onPointerEnter={(e) => e.pointerType === 'mouse' && onFocus()}
        className="flex min-h-[72px] w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-sunken focus-visible:-outline-offset-4"
      >
        <span
          aria-hidden
          className={cx('gauge-m flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[16px]', on ? 'bg-ink text-on-ink' : 'bg-surface text-ink shadow-[inset_0_0_0_2px_var(--ink)]')}
        >
          {badge}
        </span>
        <span id={id} className="min-w-0 flex-1">
          <span className={cx('block text-[17px] leading-tight font-extrabold', on ? 'text-ink' : 'text-ink-3')}>{title}</span>
          <span className={cx('block text-[15px] font-semibold', on ? 'text-ink-2' : 'text-ink-3')}>
            {detail}
            {tag ? (
              <>
                {' '}
                <Tag tone="draft" className="ml-1 align-middle">
                  {tag}
                </Tag>
              </>
            ) : null}
          </span>
        </span>
        <SwitchTrack on={on} />
      </button>
    </li>
  );
}
