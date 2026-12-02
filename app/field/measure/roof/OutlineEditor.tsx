'use client';
// The roof map's edit mode (P2-B): the outline on the aerial photo, to correct where Google got it
// wrong (trees over the roof, a new addition, a garage it missed) or to trace a house Google has no
// roof data for. Drag a corner to move it: it snaps to a corner of Google's outline within reach,
// and a magnifier in the frame's far corner shows the photo under the finger (the size label over
// the photo steps aside meanwhile; the view starts with room for it above the outline). Tap a side to add a
// corner there; hold a corner to take it away (an outline keeps at least 3). With a keyboard, a
// corner takes the arrow keys and Delete. Each side's length is on it, and the area and the length
// round go to the dock as they change: both from the photo's own scale (lib/roof/trace).
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { mapFrame, mapZoom, FT_PER_M, MAP_SIZE, type LatLng, type RoofResult } from '@/lib/roof/lookup';
import { MAP_COLORS, mapShapes, satelliteUrl } from '@/lib/roof/draw';
import { fitView, viewBox } from '@/lib/roof/mapView';
import { MAX_TRACE_CORNERS, sideLengthsM, snapTarget, traceCrosses, traceSizeText } from '@/lib/roof/trace';
import { num } from '@/lib/format';
import { PHOTO_FRAME } from './useTakeoff';

/** A finger that moves this far (screen px) is dragging, not tapping. */
const SLOP = 8;
/** Holding a corner this long (ms) without moving takes it away. */
const HOLD_MS = 550;
/** How near (screen px) a finger must be to a corner or a side: a full 44 px target. */
const REACH = { touch: 22, mouse: 12 } as const;
/** A dragged corner snaps to a corner of Google's outline this near (screen px). */
const SNAP_PX = 12;
/** The magnifier: its radius (screen px) and how much it enlarges. */
const LOUPE_PX = 56;
const LOUPE_ZOOM = 3;
/** Arrow keys move a corner this far (photo frame units, about 15 cm at the closest zoom). */
const KEY_STEP = 1;
/** The size label over the top of the photo: how far down it reaches (screen px), with a little room under it. */
const SIZE_LABEL_PX = 54;

type Pt = { x: number; y: number };

interface Press {
  pointerId: number;
  x: number;
  y: number;
  /** The corner under the finger when it went down, or -1. */
  corner: number;
  /** Frame units from the finger to that corner, so the corner doesn't jump to the finger. */
  off: Pt;
  moved: boolean;
  held: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

/** The frame's size on screen, kept up to date. */
function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const r = el.getBoundingClientRect();
      setSize((s) => (Math.abs(s.w - r.width) < 0.5 && Math.abs(s.h - r.height) < 0.5 ? s : { w: r.width, h: r.height }));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/** The side nearest `p` within `reach` (frame units): its index and the spot on it, or null. */
function sideAt(pts: readonly Pt[], p: Pt, reach: number): { index: number; at: Pt } | null {
  let best: { index: number; at: Pt } | null = null;
  let bestD = reach;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (!len2) continue;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
    const at = { x: a.x + t * dx, y: a.y + t * dy };
    const d = Math.hypot(at.x - p.x, at.y - p.y);
    if (d <= bestD && t > 0.05 && t < 0.95) {
      bestD = d;
      best = { index: i, at };
    }
  }
  return best;
}

export function OutlineEditor({
  result,
  ring,
  snap,
  onChange,
}: {
  /** The lookup whose photo the outline is traced on (its map photo, and Google's own over it when there is one). */
  result: RoofResult;
  /** The outline as it is now. */
  ring: readonly LatLng[];
  /** Corners a dragged corner snaps to (Google's outline), or none. */
  snap: readonly LatLng[];
  onChange: (ring: LatLng[]) => void;
}) {
  const zoom = mapZoom(result.box);
  const frame = useMemo(() => mapFrame(result.center, zoom), [result.center, zoom]);
  const pts = ring.map((p) => frame.toPx(p));
  const snaps = useMemo(() => snap.map((p) => frame.toPx(p)), [snap, frame]);
  const ortho = useMemo(() => {
    const box = mapShapes(result, []).photo;
    return result.photo && box ? { src: result.photo.src, box } : null;
  }, [result]);
  const [frameRef, size] = useSize();
  const aspect = size.w > 0 && size.h > 0 ? size.h / size.w : 1;
  // The view is set once, around the outline as tracing starts (and Google's), so the photo holds still under the finger.
  const [fitBox] = useState(() => {
    const all = [...pts, ...snaps];
    const xs = all.map((p) => p.x);
    const ys = all.map((p) => p.y);
    const pad = 24;
    return all.length ? { x0: Math.min(...xs) - pad, y0: Math.min(...ys) - pad, x1: Math.max(...xs) + pad, y1: Math.max(...ys) + pad } : null;
  });
  // Room above the outline for the size label over the top of the photo, so no corner or side length
  // starts under it (a short phone's frame is under 200 px tall).
  const labelRoom = size.h > 0 ? Math.min(0.4, SIZE_LABEL_PX / size.h) : 0;
  const view = useMemo(() => fitView(fitBox, aspect, 0, labelRoom), [fitBox, aspect, labelRoom]);
  const vb = viewBox(view, aspect);
  /** Frame units per screen pixel. */
  const perPx = size.w > 0 ? vb.w / size.w : 1;
  const [drag, setDrag] = useState<number | null>(null);
  const press = useRef<Press | null>(null);
  const clip = `trace-loupe-${useId().replace(/:/g, '')}`;
  const latest = useRef({ ring, onChange });
  useEffect(() => {
    latest.current = { ring, onChange };
  });
  useEffect(
    () => () => {
      if (press.current?.timer) clearTimeout(press.current.timer);
    },
    [],
  );

  const toLatLng = (p: Pt) => frame.toLatLng(p.x, p.y);
  const setPoints = (next: Pt[]) => onChange(next.map(toLatLng));
  const removeAt = (i: number) => {
    const now = latest.current.ring;
    if (now.length <= 3) return;
    latest.current.onChange(now.filter((_, j) => j !== i));
  };

  const locate = (e: ReactPointerEvent<SVGSVGElement>) => {
    const ctm = e.currentTarget.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y, reach: (e.pointerType === 'mouse' ? REACH.mouse : REACH.touch) * perPx };
  };

  const end = () => {
    if (press.current?.timer) clearTimeout(press.current.timer);
    press.current = null;
    setDrag(null);
  };

  const down = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (press.current) return;
    const at = locate(e);
    if (!at) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // A pointer already gone can't be captured; the tap still counts where it lands.
    }
    const corner = snapTarget(at, pts.map((p, i) => ({ ...p, i })), at.reach)?.i ?? -1;
    const p: Press = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, corner, off: { x: 0, y: 0 }, moved: false, held: false, timer: null };
    if (corner >= 0) {
      p.off = { x: pts[corner]!.x - at.x, y: pts[corner]!.y - at.y };
      p.timer = setTimeout(() => {
        const cur = press.current;
        if (!cur || cur !== p || cur.moved) return;
        cur.held = true;
        cur.timer = null;
        removeAt(corner);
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
    const raw = { x: at.x + p.off.x, y: at.y + p.off.y };
    const to = snapTarget(raw, snaps, SNAP_PX * perPx) ?? raw;
    setPoints(pts.map((q, i) => (i === p.corner ? { x: to.x, y: to.y } : q)));
  };

  const up = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = press.current;
    if (!p || e.pointerId !== p.pointerId) return;
    const tapped = !p.moved && !p.held && p.corner < 0;
    const at = tapped ? locate(e) : null;
    end();
    if (!at || pts.length >= MAX_TRACE_CORNERS) return;
    // A tap on a side adds a corner there.
    const side = sideAt(pts, at, at.reach);
    if (side) setPoints([...pts.slice(0, side.index + 1), side.at, ...pts.slice(side.index + 1)]);
  };

  const key = (i: number) => (e: ReactKeyboardEvent<SVGGElement>) => {
    const d: Record<string, Pt> = { ArrowLeft: { x: -KEY_STEP, y: 0 }, ArrowRight: { x: KEY_STEP, y: 0 }, ArrowUp: { x: 0, y: -KEY_STEP }, ArrowDown: { x: 0, y: KEY_STEP } };
    if (d[e.key]) {
      e.preventDefault();
      setPoints(pts.map((q, j) => (j === i ? { x: q.x + d[e.key]!.x, y: q.y + d[e.key]!.y } : q)));
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeAt(i);
    }
  };

  const crossed = traceCrosses(ring);
  const sides = sideLengthsM(ring);
  const C = MAP_COLORS;
  const u = (px: number) => px * perPx;
  const path = pts.length ? `M${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}Z` : '';
  // The magnifier sits in the frame's corner farthest from the corner being dragged.
  const dragged = drag !== null ? pts[drag] : undefined;
  const loupe = dragged
    ? {
        cx: dragged.x < vb.x + vb.w / 2 ? vb.x + vb.w - u(LOUPE_PX + 6) : vb.x + u(LOUPE_PX + 6),
        cy: dragged.y < vb.y + vb.h / 2 ? vb.y + vb.h - u(LOUPE_PX + 6) : vb.y + u(LOUPE_PX + 6),
        r: u(LOUPE_PX),
      }
    : null;
  const photo = (
    <>
      <image href={satelliteUrl(result)} x={0} y={0} width={MAP_SIZE} height={MAP_SIZE} preserveAspectRatio="none" />
      {ortho ? <image href={ortho.src} x={ortho.box.x0} y={ortho.box.y0} width={ortho.box.x1 - ortho.box.x0} height={ortho.box.y1 - ortho.box.y0} preserveAspectRatio="none" /> : null}
    </>
  );

  return (
    <div className="plate overflow-hidden">
      <div ref={frameRef} data-testid="outline-editor" data-corners={ring.length} className={`relative w-full overflow-hidden bg-frame select-none ${PHOTO_FRAME}`}>
        <svg
          viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full touch-none"
          style={{ WebkitTouchCallout: 'none', WebkitUserSelect: 'none' }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={end}
          onContextMenu={(e) => e.preventDefault()}
          role="group"
          aria-label={`The outline on the aerial photo, ${ring.length} corners: drag a corner to move it, tap a side to add one, hold a corner to take it away`}
        >
          {photo}
          <path d={path} fill="rgba(212,245,60,0.16)" stroke={C.casing} strokeWidth={u(6)} strokeLinejoin="round" />
          <path d={path} fill="none" stroke={crossed ? C.mark : C.light} strokeWidth={u(2.5)} strokeDasharray={crossed ? `${u(6)} ${u(4)}` : undefined} strokeLinejoin="round" />
          {snaps.map((p, i) => (
            <circle key={`s${i}`} cx={p.x} cy={p.y} r={u(3)} fill={C.light} fillOpacity={0.7} />
          ))}
          {pts.map((a, i) => {
            const b = pts[(i + 1) % pts.length]!;
            const ft = Math.round((sides[i] ?? 0) * FT_PER_M);
            const text = `${num(ft)} ft`;
            const w = u(10 + text.length * 7.5);
            const h = u(22);
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            // A side shorter on screen than its own label keeps none (it sat under the two corners).
            if (Math.hypot(b.x - a.x, b.y - a.y) < w) return null;
            return (
              <g key={`l${i}`} data-trace-side={i} aria-hidden>
                <rect x={mx - w / 2} y={my - h / 2} width={w} height={h} rx={h / 2} fill={C.casing} fillOpacity={0.9} />
                <text x={mx} y={my} textAnchor="middle" dominantBaseline="central" fontSize={u(13)} fontWeight={800} fill={C.light} style={{ fontFamily: 'var(--f-num)' }}>
                  {text}
                </text>
              </g>
            );
          })}
          {pts.map((p, i) => (
            <g key={`c${i}`} data-trace-corner={i} role="button" tabIndex={0} aria-label={`Corner ${i + 1} of ${pts.length}: arrow keys move it, Delete takes it away`} onKeyDown={key(i)} className="outline-none focus-visible:[&>circle:last-child]:stroke-[var(--hivis)]">
              <circle cx={p.x} cy={p.y} r={u(REACH.touch)} fill="transparent" />
              <circle cx={p.x} cy={p.y} r={u(drag === i ? 11 : 8)} fill={C.mark} stroke={C.casing} strokeWidth={u(2.5)} />
            </g>
          ))}
          {loupe && dragged ? (
            <g data-testid="trace-loupe" aria-hidden>
              <clipPath id={clip}>
                <circle cx={loupe.cx} cy={loupe.cy} r={loupe.r} />
              </clipPath>
              <circle cx={loupe.cx} cy={loupe.cy} r={loupe.r} fill={C.casing} />
              <g clipPath={`url(#${clip})`}>
                <g transform={`translate(${loupe.cx} ${loupe.cy}) scale(${LOUPE_ZOOM}) translate(${-dragged.x} ${-dragged.y})`}>
                  {photo}
                  <path d={path} fill="none" stroke={C.light} strokeWidth={u(2.5) / LOUPE_ZOOM} strokeLinejoin="round" />
                  <circle cx={dragged.x} cy={dragged.y} r={u(4) / LOUPE_ZOOM} fill={C.mark} stroke={C.casing} strokeWidth={u(1.5) / LOUPE_ZOOM} />
                </g>
              </g>
              <circle cx={loupe.cx} cy={loupe.cy} r={loupe.r} fill="none" stroke={C.light} strokeWidth={u(3)} />
            </g>
          ) : null}
        </svg>
        {/* Out of the way while a corner is dragged (the magnifier can sit in that corner; the dock says the size as it changes). */}
        <p aria-live="polite" data-trace-size className={`pointer-events-none absolute top-2.5 left-2.5 z-[2] rounded-[8px] border-2 border-solid border-frame bg-on-frame px-2.5 py-1 text-[15px] font-extrabold text-frame ${drag !== null ? 'invisible' : ''}`}>
          {traceSizeText(ring)}
        </p>
      </div>
      <p className="px-3.5 py-2.5 text-[15px] leading-snug font-semibold text-ink-2">
        {crossed ? 'These sides cross. Move a corner so they don’t.' : 'Drag a corner to move it. Tap a side to add a corner; hold a corner to take it away.'}
      </p>
    </div>
  );
}
