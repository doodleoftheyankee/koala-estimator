'use client';
// Shape input for a measurement or cutout: preset picker (rectangle, L, T, U, custom), a drawing
// with every side labelled, and the length boxes. Custom outlines are sketched on a tap grid:
// tap corners in order; drag a corner to move it (a magnifier shows it under the finger); once the
// outline is closed, tap a side to add a corner; hold a corner to delete it.
import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { PRESET_DIMS, SHAPE_NAMES, solveShape, type CustomShape, type Point, type ShapeInput, type ShapeKind, type SolvedShape } from '@/lib/measure/geometry';
import { layoutShape } from '@/lib/measure/layout';
import { addCorner, moveCorner, outlineCrosses, removeCorner, sketchHit, snapPoint, SKETCH_FT, SKETCH_SQUARES } from '@/lib/measure/sketch';
import { formatFeet, parseFeet } from '@/lib/measure/units';
import { num } from '@/lib/format';
import { Button, CHOSEN_STYLE, cx, Field, Icon, Input, onRovingKeys, TriangleAlert } from '@/components/daymark';

const ICONS: Record<ShapeKind, string> = {
  rect: 'M4 6h16v12H4z',
  L: 'M4 4h8v8h8v8H4z',
  T: 'M3 4h18v7h-6v9H9v-9H3z',
  U: 'M3 4h6v9h6V4h6v16H3z',
  custom: 'M4 18l3-12 7 3 6-4-2 15z',
};

/**
 * A length box that accepts 24'6", 24.5, 294" or "24 6". It turns red when it can't read the
 * length once the estimator has left it (or the sheet shows every problem: `showInvalid`); the
 * reason is in words in the sheet's list of what to finish.
 */
export function LengthInput({
  label,
  value,
  onChange,
  placeholder = `e.g. 24'6"`,
  showInvalid = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  showInvalid?: boolean;
}) {
  const [left, setLeft] = useState(false);
  const bad = (left || showInvalid) && value.trim() !== '' && parseFeet(value) === null;
  return (
    <Field label={label}>
      <Input
        type="text"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="next"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => setLeft(true)}
        aria-invalid={bad}
        className="placeholder:text-base"
      />
    </Field>
  );
}

/** The labelled outline drawing. */
export function ShapePreview({ shape, empty, compact }: { shape: SolvedShape | null; empty: string; compact?: boolean }) {
  const layout = shape ? layoutShape(shape) : null;
  return (
    <svg
      viewBox="0 0 320 240"
      className={cx('block w-full rounded-control border-solid border-[length:var(--bw)] border-line bg-sunken', compact && 'max-h-44')}
      role="img"
      aria-label={shape ? `Outline, ${Math.round(shape.area)} square feet` : empty}
    >
      {layout ? (
        <>
          <path d={layout.path} className="fill-hivis-wash stroke-ink" strokeWidth={3} strokeLinejoin="round" />
          {layout.labels.map((l, i) => (
            <text
              key={i}
              x={l.x.toFixed(1)}
              y={l.y.toFixed(1)}
              textAnchor="middle"
              dominantBaseline="middle"
              transform={l.vertical ? `rotate(-90 ${l.x.toFixed(1)} ${l.y.toFixed(1)})` : undefined}
              className={cx('stroke-sunken', l.lettered ? 'fill-ink font-extrabold' : 'fill-ink-2 font-semibold')}
              style={{ fontSize: 13, paintOrder: 'stroke', strokeWidth: 4 }}
            >
              {l.text}
            </text>
          ))}
        </>
      ) : (
        <text x={160} y={120} textAnchor="middle" className="fill-ink-2" style={{ fontSize: 15 }}>
          {empty}
        </text>
      )}
    </svg>
  );
}

/**
 * Rectangle, L, T, U, Custom: five cells in one row. "Rectangle" gets the widest cell so it fits at
 * 15 px on a 375 px phone, even inside a cutout (about 81 px of a 311 px row).
 */
function ShapePicker({ kind, onPick }: { kind: ShapeKind; onPick: (k: ShapeKind) => void }) {
  return (
    <div
      role="radiogroup"
      aria-label="Shape"
      onKeyDown={(e) => onRovingKeys(e)}
      className="grid grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))_minmax(0,1.2fr)] gap-1"
    >
      {(Object.keys(SHAPE_NAMES) as ShapeKind[]).map((k) => {
        const on = k === kind;
        return (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onPick(k)}
            style={on ? CHOSEN_STYLE : undefined}
            className={cx(
              'flex min-h-14 min-w-0 flex-col items-center justify-center gap-0.5 rounded-control px-0.5 text-[15px] leading-tight font-bold transition-colors duration-[var(--t-quick)] focus-visible:-outline-offset-[6px]',
              on ? 'focus-visible:outline-[var(--on-chosen)]' : 'border-solid border-[length:var(--bw)] border-line-strong bg-surface text-ink hover:bg-sunken',
            )}
          >
            <svg viewBox="0 0 24 24" className="h-6 w-6 shrink-0 fill-none stroke-current" strokeWidth={2} strokeLinejoin="round" aria-hidden="true">
              <path d={ICONS[k]} />
            </svg>
            <span data-shape-label className="max-w-full whitespace-nowrap">
              {SHAPE_NAMES[k].replace('-shape', '')}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function ShapeEditor({
  shape,
  onChange,
  compact,
  showErrors = false,
}: {
  shape: ShapeInput;
  onChange: (s: ShapeInput) => void;
  compact?: boolean;
  /** The sheet shows every problem: unreadable lengths are red without being left first. */
  showErrors?: boolean;
}) {
  const solved = solveShape(shape);
  return (
    <div className="space-y-3">
      <ShapePicker kind={shape.kind} onPick={(kind) => onChange({ ...shape, kind, custom: kind === 'custom' ? (shape.custom ?? { points: [], closed: false, sides: [] }) : shape.custom })} />

      <ShapePreview shape={solved.ok ? solved.shape : null} empty={shape.kind === 'custom' ? 'Draw the outline below' : 'Enter the sizes'} compact={compact} />
      <p className="min-h-6 text-center text-[15px] font-bold text-ink">{solved.ok ? `${num(Math.round(solved.shape.area))} sq ft · perimeter ${formatFeet(solved.shape.perimeter)}` : ''}</p>

      {shape.kind === 'custom' ? (
        <CustomGrid shape={shape} onChange={onChange} showErrors={showErrors} />
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {PRESET_DIMS[shape.kind].map(({ key, label }) => (
            <LengthInput
              key={key}
              label={`${key} · ${label}`}
              value={shape.dims[key] ?? ''}
              showInvalid={showErrors}
              onChange={(v) => onChange({ ...shape, dims: { ...shape.dims, [key]: v } })}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// The grid: 24 squares of 2 ft (a 48 ft sketch area), 300 units across, with 6 units of margin.
const GRID = 300;
const CELL = GRID / SKETCH_SQUARES;
const toScreen = (p: Point): Point => [(p[0] / SKETCH_FT) * CELL, GRID - (p[1] / SKETCH_FT) * CELL];
const toFeet = (x: number, y: number): Point => [(x / CELL) * SKETCH_FT, ((GRID - y) / CELL) * SKETCH_FT];
/** How close a finger (or a mouse) has to be to a corner or side to take it, in screen pixels. */
const REACH = { touch: 22, mouse: 12 };
/** A finger that moves this far (screen pixels) is dragging, not tapping. */
const SLOP = 8;
/** Holding a corner this long (ms) without moving deletes it. */
const HOLD_MS = 550;
/** The magnifier: radius and zoom, in grid units. */
const LOUPE_R = 46;
const LOUPE_ZOOM = 2.5;

/** What the instruction line can say. All of them share one box, as tall as the longest, so the grid never moves. */
const SAYS = {
  start: `Tap the corners in order. One square = ${SKETCH_FT} ft. The sketch sets the shape; your typed lengths set the size.`,
  drawing: 'Keep tapping corners. Tap the first (hollow) corner again to close. Drag a corner to move it.',
  closed: "Type each side's real length below; blank sides use the sketch. Drag a corner to move it, tap a side to add one, hold a corner to delete it.",
  crossed: "These sides cross. Drag a corner or tap Undo so they don't.",
} as const;
type Say = keyof typeof SAYS;

interface Press {
  pointerId: number;
  x: number;
  y: number;
  /** The corner under the finger when it went down (drag or hold), or -1. */
  corner: number;
  /** Feet from the finger to that corner, so the corner doesn't jump to the finger. */
  off: Point;
  moved: boolean;
  held: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * Tap corners on a grid to sketch the outline, then type each side's real length. The sketch
 * only sets directions and proportions; blank sides fall back to their sketched length.
 */
function CustomGrid({ shape, onChange, showErrors }: { shape: ShapeInput; onChange: (s: ShapeInput) => void; showErrors: boolean }) {
  const custom: CustomShape = shape.custom ?? { points: [], closed: false, sides: [] };
  const [confirmClear, setConfirmClear] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const press = useRef<Press | null>(null);
  const clipId = `loupe-${useId().replace(/:/g, '')}`;
  // The latest shape for the hold timer, which fires after this render.
  const latest = useRef({ custom, shape, onChange });
  useEffect(() => {
    latest.current = { custom, shape, onChange };
  });
  useEffect(() => () => {
    if (press.current?.timer) clearTimeout(press.current.timer);
  }, []);
  const set = (c: CustomShape) => onChange({ ...shape, custom: c });

  const pts = custom.points.map(toScreen);
  const crossed = outlineCrosses(custom.points, custom.closed);
  const say: Say = crossed ? 'crossed' : custom.closed ? 'closed' : custom.points.length ? 'drawing' : 'start';

  const close = () => {
    if (custom.points.length < 3) return;
    set({ ...custom, closed: true, sides: custom.points.map((_, i) => custom.sides[i] ?? '') });
  };

  /** Where the pointer is, in grid units and in feet, and how far the finger reaches, in feet. */
  const locate = (e: ReactPointerEvent<SVGSVGElement>) => {
    const ctm = e.currentTarget.getScreenCTM();
    if (!ctm) return null;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    const reachPx = e.pointerType === 'mouse' ? REACH.mouse : REACH.touch;
    const scale = Math.hypot(ctm.a, ctm.b) || 1;
    return { x: pt.x, y: pt.y, feet: toFeet(pt.x, pt.y), reach: (reachPx / scale / CELL) * SKETCH_FT };
  };

  const end = () => {
    if (press.current?.timer) clearTimeout(press.current.timer);
    press.current = null;
    setDrag(null);
  };

  const down = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (press.current) return; // one finger at a time
    const at = locate(e);
    if (!at) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // A pointer that is already gone can't be captured; the tap still counts where it lands.
    }
    const hit = sketchHit(custom.points, custom.closed, at.feet, at.reach);
    const corner = hit?.kind === 'corner' ? hit.index : -1;
    const p: Press = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, corner, off: [0, 0], moved: false, held: false, timer: null };
    if (corner >= 0) {
      const c = custom.points[corner]!;
      p.off = [c[0] - at.feet[0], c[1] - at.feet[1]];
      // Hold a corner to delete it.
      p.timer = setTimeout(() => {
        const cur = press.current;
        if (!cur || cur !== p || cur.moved) return;
        cur.held = true;
        cur.timer = null;
        const { custom: now, shape: s, onChange: change } = latest.current;
        change({ ...s, custom: removeCorner(now, corner) });
        navigator.vibrate?.(15);
      }, HOLD_MS);
    }
    press.current = p;
  };

  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = press.current;
    if (!p || e.pointerId !== p.pointerId || p.held) return;
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < SLOP) return;
    if (!p.moved) {
      p.moved = true;
      if (p.timer) clearTimeout(p.timer);
      p.timer = null;
      if (p.corner >= 0) setDrag(p.corner);
    }
    if (p.corner < 0) return;
    const at = locate(e);
    if (!at) return;
    const to = snapPoint([at.feet[0] + p.off[0], at.feet[1] + p.off[1]]);
    const next = moveCorner(custom, p.corner, to);
    if (next !== custom) set(next);
  };

  const up = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = press.current;
    if (!p || e.pointerId !== p.pointerId) return;
    const tapped = !p.moved && !p.held;
    const at = tapped ? locate(e) : null;
    end();
    if (!at) return;
    const spot = snapPoint(at.feet);
    const on = custom.points.findIndex((q) => q[0] === spot[0] && q[1] === spot[1]);
    if (on >= 0) {
      // A tap on the first corner closes the outline.
      if (on === 0 && !custom.closed && custom.points.length >= 3) close();
      return;
    }
    if (custom.closed) {
      // A tap on a side adds a corner there (on the side, at the nearest grid point).
      const hit = sketchHit(custom.points, true, at.feet, at.reach);
      if (hit?.kind === 'edge') {
        const next = addCorner(custom, hit.index, snapPoint(hit.at));
        if (next !== custom) set(next);
      }
      return;
    }
    set({ ...custom, points: [...custom.points, spot] });
  };

  const sideCount = custom.closed ? pts.length : Math.max(pts.length - 1, 0);
  const outline = pts.length > 1 ? pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join(' ') + (custom.closed ? 'Z' : '') : null;

  /** The grid, the outline and its corners: drawn on the grid and again, larger, in the magnifier. */
  const drawing = (inLoupe: boolean) => (
    <>
      {Array.from({ length: SKETCH_SQUARES + 1 }, (_, i) => (
        <g key={i} className={i % 5 === 0 ? 'stroke-line-strong' : 'stroke-line'} strokeWidth={(i % 5 === 0 ? 1.2 : 0.5) / (inLoupe ? LOUPE_ZOOM : 1)}>
          <line x1={i * CELL} y1={0} x2={i * CELL} y2={GRID} />
          <line x1={0} y1={i * CELL} x2={GRID} y2={i * CELL} />
        </g>
      ))}
      {outline ? (
        <path
          d={outline}
          className={cx(crossed ? 'stroke-warn' : 'stroke-ink', custom.closed ? 'fill-hivis-wash' : 'fill-none')}
          fillOpacity={0.7}
          strokeWidth={3 / (inLoupe ? LOUPE_ZOOM : 1)}
          strokeLinejoin="round"
        />
      ) : null}
      {pts.map((p, i) => (
        <circle
          key={i}
          data-corner={inLoupe ? undefined : i}
          cx={p[0]}
          cy={p[1]}
          r={(i === 0 ? 7 : drag === i ? 8 : 5) / (inLoupe ? LOUPE_ZOOM : 1)}
          className={i === 0 ? 'fill-surface stroke-ink' : 'fill-ink stroke-surface'}
          strokeWidth={(i === 0 ? 3 : 1.5) / (inLoupe ? LOUPE_ZOOM : 1)}
        />
      ))}
    </>
  );

  // The magnifier sits in the grid corner farthest from the corner being dragged.
  const dragged = drag !== null ? pts[drag] : undefined;
  const loupe = dragged ? { cx: dragged[0] < GRID / 2 ? GRID - LOUPE_R - 4 : LOUPE_R + 4, cy: dragged[1] < GRID / 2 ? GRID - LOUPE_R - 4 : LOUPE_R + 4 } : null;

  return (
    <div className="space-y-3">
      {/* Every message stacked in one cell: the box is as tall as the longest, so the grid below never jumps. */}
      <div className="grid text-[15px] leading-snug">
        {(Object.keys(SAYS) as Say[]).map((k) => (
          <p
            key={k}
            aria-hidden={k !== say}
            aria-live={k === say ? 'polite' : undefined}
            data-grid-says={k === say ? k : undefined}
            className={cx(
              'col-start-1 row-start-1 flex items-start gap-2',
              k !== say && 'invisible',
              k === 'crossed' ? 'font-bold text-ink' : 'font-medium text-ink-2',
            )}
          >
            {k === 'crossed' ? <Icon icon={TriangleAlert} size="s" className="mt-0.5 text-warn" /> : null}
            <span>{SAYS[k]}</span>
          </p>
        ))}
      </div>
      <svg
        viewBox="-6 -6 312 312"
        data-testid="shape-grid"
        data-corners={custom.points.length}
        className="block w-full touch-none rounded-control border-solid border-[length:var(--bw)] border-line-strong bg-surface select-none"
        style={{ WebkitTouchCallout: 'none', WebkitUserSelect: 'none' }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={end}
        onContextMenu={(e) => e.preventDefault()}
        aria-label="Drawing grid: tap corners in order"
      >
        {drawing(false)}
        {Array.from({ length: sideCount }, (_, i) => {
          const a = pts[i]!,
            b = pts[(i + 1) % pts.length]!;
          const mx = (a[0] + b[0]) / 2,
            my = (a[1] + b[1]) / 2;
          return (
            <g key={`s${i}`} aria-hidden>
              <circle cx={mx} cy={my} r={9} className="fill-ink" />
              <text x={mx} y={my} textAnchor="middle" dominantBaseline="central" className="fill-on-ink font-bold" style={{ fontSize: 11 }}>
                {i + 1}
              </text>
            </g>
          );
        })}
        {loupe && dragged ? (
          <g data-testid="grid-loupe" aria-hidden>
            <clipPath id={clipId}>
              <circle cx={loupe.cx} cy={loupe.cy} r={LOUPE_R} />
            </clipPath>
            <circle cx={loupe.cx} cy={loupe.cy} r={LOUPE_R} className="fill-surface" />
            <g clipPath={`url(#${clipId})`}>
              <g transform={`translate(${loupe.cx} ${loupe.cy}) scale(${LOUPE_ZOOM}) translate(${-dragged[0]} ${-dragged[1]})`}>{drawing(true)}</g>
              <line x1={loupe.cx - LOUPE_R} y1={loupe.cy} x2={loupe.cx - 6} y2={loupe.cy} className="stroke-ink" strokeWidth={1} />
              <line x1={loupe.cx + 6} y1={loupe.cy} x2={loupe.cx + LOUPE_R} y2={loupe.cy} className="stroke-ink" strokeWidth={1} />
              <line x1={loupe.cx} y1={loupe.cy - LOUPE_R} x2={loupe.cx} y2={loupe.cy - 6} className="stroke-ink" strokeWidth={1} />
              <line x1={loupe.cx} y1={loupe.cy + 6} x2={loupe.cx} y2={loupe.cy + LOUPE_R} className="stroke-ink" strokeWidth={1} />
            </g>
            <circle cx={loupe.cx} cy={loupe.cy} r={LOUPE_R} className="fill-none stroke-ink" strokeWidth={3} />
          </g>
        ) : null}
      </svg>
      <div className="grid grid-cols-3 gap-2">
        <Button
          variant="secondary"
          className="px-2"
          disabled={custom.points.length === 0}
          onClick={() =>
            custom.closed
              ? set({ ...custom, closed: false })
              : set({ ...custom, points: custom.points.slice(0, -1), sides: custom.sides.slice(0, custom.points.length - 1) })
          }
        >
          {custom.closed ? 'Reopen' : 'Undo'}
        </Button>
        <Button
          variant={confirmClear ? 'danger' : 'secondary'}
          className="px-2"
          disabled={custom.points.length === 0}
          onClick={() => {
            if (!confirmClear) return setConfirmClear(true);
            setConfirmClear(false);
            set({ points: [], closed: false, sides: [] });
          }}
          onBlur={() => setConfirmClear(false)}
        >
          {confirmClear ? 'Tap to clear' : 'Clear'}
        </Button>
        <Button variant="secondary" className="px-2" disabled={custom.closed || custom.points.length < 3} onClick={close}>
          Close
        </Button>
      </div>
      {custom.closed ? (
        <div className="grid grid-cols-2 gap-3">
          {custom.points.map((p, i) => {
            const q = custom.points[(i + 1) % custom.points.length]!;
            return (
              <LengthInput
                key={i}
                label={`Side ${i + 1}`}
                value={custom.sides[i] ?? ''}
                showInvalid={showErrors}
                placeholder={`sketch: ${formatFeet(Math.hypot(q[0] - p[0], q[1] - p[1]))}`}
                onChange={(v) => set({ ...custom, sides: custom.points.map((_, j) => (j === i ? v : (custom.sides[j] ?? ''))) })}
              />
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
