'use client';
// Google's aerial photo with the roof drawn on it, the place where faces are found and switched.
// The photo under the lines is Google's own (contract 1.3), the one the roof was measured on, placed
// by its outer edges, so the lines sit on the roof; the map photo (Static Maps, another product that
// can sit 1 to 3 m off) is behind it for the rest of the lot (dimmed) and for picking another roof,
// and is the whole photo when there is none (a v1.2 answer, or it didn't load). The frame says which
// is under the lines (data-base) and tells the parent, for the date in the source line.
// Two views, chosen in the photo's corner (Faces | Edges):
//   Faces (the Insulation view, the default): the outline on a thin casing, each face washed faintly
//     with its square feet on a pill (its share of the floor inside the walls, so the faces counted
//     add up to the attic floor in the dock), faces left out hatched, a lower roof that needs an
//     answer outlined in hi-vis with its one number ("520?", as the question says it), and a part
//     answered Garage washed with a dotted edge and its garage ceiling on its pill ("Garage 520":
//     counted in the Garage area, not left out). A face's number is on its pill while its part of
//     the roof is open in the list.
//   Edges: each roof edge in its colour on an ink casing and drawn its own way (solid, heavier,
//     dashes or dots, so the edges are told apart without colour too), with its length on it, and
//     the map key in a strip at the foot of the photo ("Map key"), each type with its line.
// A chip says north and the scale ("N↑ · 25 ft"). On a short frame (a small phone) the controls and
// chips sit in one strip along its foot and the roof is fitted above it, so none covers the roof.
// While the house check is open, Google's point
// (or the spot tapped) is marked with a callout clear of the chips. Tapping a face counts it or
// leaves it out (the parent says so in a toast, with Undo); two fingers zoom (up to 3 times past
// the fit) and, once zoomed, one finger pans; a double tap zooms in, or back to the fit. Page
// scroll keeps working while the photo is at its fit. While the estimator picks the right roof the
// zoom stays, the photo pans, the pills step aside, and a tap marks that spot.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react';
import { floorPerGround, MAP_SIZE, mapFrame, roundFt, roundSqft, type EdgeType, type LatLng, type RoofResult } from '@/lib/roof/lookup';
import { EDGE_INFO, edgeFeet, presentEdges } from '@/lib/roof/roofing';
import { cased, edgeColor, edgeLine, faceAt, MAP_COLORS, MAP_LINES, mapShapes, satelliteUrl, svgPoints, type MapShapes, type Pt } from '@/lib/roof/draw';
import { SCREEN_HATCH } from '@/lib/roof/mapStyle';
import { atFit, clampView, fitView, frameToPhoto, MAX_ZOOM, panView, photoToFrame, viewBox, zoomAt, type MapView } from '@/lib/roof/mapView';
import { num } from '@/lib/format';
import { pillFaces, pillText, placeEdgeLabels, placePills, type Pill } from '@/lib/roof/labels';
import type { RoofStructure, StructureRoles } from '@/lib/roof/structures';
import { photoShown, scaleBar, type PhotoShown } from '@/lib/roof/photo';
import { feet } from '@/lib/format';
import { cx, Icon, LoaderCircle, Segmented } from '@/components/daymark';
import { useOnline } from '../../hooks';
import { PHOTO_FRAME, type Picking } from './useTakeoff';

export type MapLayer = 'faces' | 'edges';

const LAYERS = [
  { value: 'faces' as const, label: 'Faces' },
  { value: 'edges' as const, label: 'Edges' },
];

/** A tap moves less than this (px); a second tap this soon (ms) and this near is a double tap. */
const TAP_SLOP = 8;
const DOUBLE_MS = 280;
const DOUBLE_PX = 32;
/** A finger this near a face (px) still hits it: small faces are hard to hit. */
const HIT_PAD = 12;

/**
 * Where the face pills and corner chips sit don't need to be exact on every frame of a pinch: the
 * pills are laid out again at quarter steps of zoom.
 */
const quarter = (z: number) => Math.max(1, Math.round(z * 4) / 4);

/** The frame's size on screen, kept up to date. */
function useFrameSize() {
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

/**
 * What the map draws a face as: counted, left out, a lower roof waiting for "what is under it?",
 * or (over the house) a part answered Garage, which the Garage area counts.
 */
type FaceState = 'in' | 'out' | 'ask' | 'garage';
/** The states drawn as one pill for the whole part (the question's size, the garage ceiling). */
const WHOLE: ReadonlySet<FaceState> = new Set<FaceState>(['ask', 'garage']);

/** A frame shorter than this (px) is a small phone's: the chips go in one strip along its foot. */
const SHORT_FRAME = 240;
/** The strip's height with its margins (px): a 44 px control and 6 px either side. */
const STRIP_PX = 56;

const NO_PARTS: ReadonlyMap<string, number> = new Map();
const NO_RINGS: readonly (readonly LatLng[])[] = [];

export function RoofMap({
  result,
  excluded,
  structures,
  roles,
  garageView = false,
  partSqft = NO_PARTS,
  overhangIn,
  layer,
  onLayer,
  picking,
  showPin,
  numbered,
  highlight,
  onTap,
  onFace,
  onBase,
  others = NO_RINGS,
}: {
  result: RoofResult;
  /** This area's faces left out. */
  excluded: readonly number[];
  structures: readonly RoofStructure[];
  roles: StructureRoles;
  /** A garage area's photo: its faces are counted or left out like any (no Garage drawing). */
  garageView?: boolean;
  /**
   * Each part's one number (lib/roof/structures partFloorSqft, by structure id): the pill of a lower
   * roof waiting for its answer ("520?") and of a part answered Garage ("Garage 520").
   */
  partSqft?: ReadonlyMap<string, number>;
  /** The overhang chosen: each face's pill is its share of the floor inside the walls at it. */
  overhangIn: number;
  layer: MapLayer;
  onLayer: (l: MapLayer) => void;
  picking: Picking;
  /** The house check is open: mark where Google put the address (or the spot tapped). */
  showPin: boolean;
  /** Faces whose numbers go on their pills (the parts open in the list). */
  numbered: ReadonlySet<number>;
  /** A face picked out: its row in the list was touched, or it was just tapped here. */
  highlight: number | null;
  /** A spot tapped on the photo while picking the right roof. */
  onTap: (p: LatLng) => void;
  /** A face tapped on the photo (not while picking). */
  onFace: (n: number) => void;
  /** Which photo is under the lines: Google's own, or the map photo (for the source line's date). */
  onBase?: (shown: PhotoShown) => void;
  /** Other buildings kept with the house (P2-B): their outlines, dashed. */
  others?: readonly (readonly LatLng[])[];
}) {
  const shapes: MapShapes = useMemo(() => mapShapes(result, excluded), [result, excluded]);
  const frameView = useMemo(() => mapFrame(result.center, shapes.zoom), [result.center, shapes.zoom]);
  // The map photo, and Google's own photo when the lookup brought one.
  const [loaded, setLoaded] = useState<'loading' | 'ok' | 'failed'>('loading');
  // A lookup opened from the phone with no signal (P1-B): the photo needs one; the lines and numbers don't.
  const online = useOnline();
  const [orthoLoaded, setOrthoLoaded] = useState<'loading' | 'ok' | 'failed'>('loading');
  const ortho = result.photo && shapes.photo ? { src: result.photo.src, box: shapes.photo } : null;
  const base: PhotoShown = ortho && orthoLoaded !== 'failed' ? photoShown(result) : 'map';
  const baseLoaded = base === 'solar' ? orthoLoaded : loaded;
  useEffect(() => onBase?.(base), [base, onBase]);
  const hatch = `hatch-${useId().replace(/:/g, '')}`;
  const [frameRef, frameSize] = useFrameSize();
  const W = frameSize.w;
  const picks = picking !== 'off';
  // Before the frame is measured, a square stands in (nothing is drawn on the photo until it loads).
  const aspect = W > 0 && frameSize.h > 0 ? frameSize.h / W : 1;

  // A short frame keeps its chips in a strip along its foot, and the roof is fitted above it.
  const short = frameSize.h > 0 && frameSize.h < SHORT_FRAME;
  const stripShare = short ? STRIP_PX / frameSize.h : 0;
  // The view: the fit (the roof filling the frame), or where the estimator zoomed and panned to.
  // Picking the right roof may zoom out to the whole photo, to reach a neighbour's roof.
  const fit = useMemo(() => fitView(shapes.box, aspect, stripShare), [shapes.box, aspect, stripShare]);
  const minS = picks ? 1 : fit.s;
  const maxS = fit.s * MAX_ZOOM;
  const [user, setUser] = useState<MapView | null>(null);
  const view = user ? clampView(user, aspect, minS, maxS) : fit;
  const vb = viewBox(view, aspect);
  /** Screen pixels per unit of the 640 frame. */
  const S = W > 0 ? (W / MAP_SIZE) * view.s : 0;
  const zoomed = view.s > fit.s * 1.01;
  const canPan = zoomed || picks;

  // Each face: counted, left out, or waiting for an answer; and the part of the roof it is in.
  const out = useMemo(() => new Set(excluded), [excluded]);
  const partOf = useMemo(() => new Map(structures.flatMap((s) => s.faces.map((n) => [n, s] as const))), [structures]);
  const faceState = (n: number): FaceState => {
    const s = partOf.get(n);
    const role = s ? roles[s.id] : undefined;
    if (role === 'unanswered') return 'ask';
    if (!out.has(n)) return 'in';
    return role === 'garage' && !garageView ? 'garage' : 'out';
  };
  const asking = structures.filter((s) => roles[s.id] === 'unanswered').flatMap((s) => s.faces);
  const garageFaces = garageView ? [] : structures.filter((s) => roles[s.id] === 'garage').flatMap((s) => s.faces.filter((n) => out.has(n)));

  // The pills, laid out for this zoom (at quarter steps).
  const layoutScale = W > 0 ? (W / MAP_SIZE) * fit.s * quarter(view.s / fit.s) : 0;
  const numberedKey = [...numbered].sort((a, b) => a - b).join(',');
  // At the fit, the pills keep out from under the chips in the photo's corners (zoomed in, the
  // photo moves under them, and the estimator moves it).
  const anyOutNow = shapes.faces.some((f) => faceState(f.n) === 'out');
  const zonesKey = !user && W > 0 ? chipZones(W, frameSize.h, shapes.edges.length > 0, anyOutNow && layer === 'faces', short).map((z) => [z.x0, z.y0, z.x1, z.y1].map((v) => Math.round(v)).join(' ')).join('|') : '';
  const stateKey = result.segments.map((s) => `${s.n}${faceState(s.n)}`).join(' ');
  const pills: Pill[] = useMemo(() => {
    if (!layoutScale || layer !== 'faces') return [];
    const states = new Map(stateKey.split(' ').map((x) => [Number(x.replace(/\D+$/, '')), x.replace(/^\d+/, '') as FaceState]));
    const shown = new Set(numberedKey ? numberedKey.split(',').map(Number) : []);
    const group = (n: number) => `${partOf.get(n)?.id ?? `f${n}`}:${states.get(n) ?? 'in'}`;
    // A part waiting for its answer, or answered Garage, has one pill for all its faces. Each face's
    // pill is its share of the floor inside the walls (the faces counted add up to the attic floor).
    const faces = pillFaces(result, shapes, group, floorPerGround(result, overhangIn)).map((f) => (WHOLE.has(states.get(f.n) ?? 'in') ? { ...f, whole: true } : f));
    const fitBox = viewBox(fit, aspect);
    const perPx = fitBox.w / Math.max(1, W);
    const avoid = zonesKey
      ? zonesKey.split('|').map((z) => {
          const [x0, y0, x1, y1] = z.split(' ').map(Number) as [number, number, number, number];
          return { x0: fitBox.x + x0 * perPx, y0: fitBox.y + y0 * perPx, x1: fitBox.x + x1 * perPx, y1: fitBox.y + y1 * perPx };
        })
      : [];
    // The numbers go on the pills of the parts open in the list, where they fit: a pill that has no
    // room once it carries its numbers keeps just its square feet rather than leaving the photo. A
    // garage's pill says "Garage 490" (what the Garage area counts, as the dock does), or just
    // "Garage" where that has no room: it is the garage's key on the photo.
    const lay = (plain: ReadonlySet<number>, brief: ReadonlySet<number>) =>
      placePills(faces, {
        scale: layoutScale,
        outline: shapes.outline,
        avoid,
        format: (value, ns) => {
          const nums = ns.some((n) => plain.has(n)) ? [] : ns.filter((n) => shown.has(n));
          const ask = ns.some((n) => states.get(n) === 'ask');
          const lead = nums.length ? `${nums.join('+')} · ` : '';
          // A whole part's pill says the part's one number (as its question, row and the Garage area do).
          const part = WHOLE.has(states.get(ns[0]!) ?? 'in') ? partSqft.get(partOf.get(ns[0]!)?.id ?? '') : undefined;
          if (states.get(ns[0]!) === 'garage' && part !== undefined) return ns.some((n) => brief.has(n)) ? `${lead}Garage` : `${lead}Garage ${num(roundSqft(part))}`;
          return `${lead}${pillText(part ?? value)}${ask ? '?' : ''}`;
        },
      });
    const none = new Set<number>();
    let plain: ReadonlySet<number> = none;
    let L = lay(none, none);
    if (shown.size) {
      const plainLayout = lay(new Set(faces.map((f) => f.n)), none);
      const lost = L.hidden.filter((n) => !plainLayout.hidden.includes(n));
      if (lost.length) {
        const lostGroups = new Set(lost.map(group));
        plain = new Set(faces.filter((f) => lostGroups.has(f.group ?? '')).map((f) => f.n));
        L = lay(plain, none);
      }
    }
    const garageLost = new Set(faces.filter((f) => states.get(f.n) === 'garage' && L.hidden.includes(f.n)).map((f) => f.group ?? ''));
    if (garageLost.size) {
      const brief = new Set(faces.filter((f) => garageLost.has(f.group ?? '')).map((f) => f.n));
      L = lay(new Set([...plain, ...brief]), brief);
    }
    return L.pills;
  }, [layoutScale, layer, result, shapes, partOf, stateKey, numberedKey, zonesKey, fit, aspect, W, partSqft, overhangIn]);
  const edgeLabels = useMemo(
    () => (layoutScale && layer === 'edges' ? placeEdgeLabels(shapes.edges.map((e, i) => ({ key: `e${String(i).padStart(3, '0')}`, pts: e.pts, text: feet(roundFt(e.ft)) })), { scale: layoutScale }) : []),
    [layoutScale, layer, shapes.edges],
  );

  // Gestures: pointers on the frame, followed on the window until they lift (usePanZoom). It reads
  // what it needs from here when a pointer moves, not when it was set up.
  const live = useRef({ view, aspect, minS, maxS, canPan, fit, picks, S, onTap, onFace, shapes, frameView });
  useLayoutEffect(() => {
    live.current = { view, aspect, minS, maxS, canPan, fit, picks, S, onTap, onFace, shapes, frameView };
  });
  usePanZoom(frameRef, live, setUser);

  /** The picking button: a keyboard press (no pointer) marks the middle of the frame. */
  const keyTap = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (e.detail !== 0) return; // a pointer's tap is handled by the gesture (it may have been a pan)
    const p = frameToPhoto(view, aspect, 0.5, 0.5);
    onTap(frameView.toLatLng(p.x, p.y));
  };

  const C = MAP_COLORS;
  const outline = cased(MAP_LINES.screen.outline);
  const mark = cased(MAP_LINES.screen.mark);
  const unit = (px: number) => (S > 0 ? px / S : 0);
  const pillUnit = (px: number) => (layoutScale > 0 ? px / layoutScale : 0);
  const numbers: CSSProperties = { fontFamily: 'var(--f-num)', fontStretch: '85%' };
  const marker = typeof picking === 'object' ? frameView.toPx(picking) : null;
  // The lines go on once the photo under them is there (or failed to come), never over an empty frame.
  const ready = baseLoaded !== 'loading' && W > 0;
  const hasEdges = shapes.edges.length > 0;
  const showEdges = layer === 'edges' && hasEdges;
  const anyOut = anyOutNow;
  const highlighted = highlight !== null ? shapes.faces.find((f) => f.n === highlight) : undefined;

  const frameStyle: CSSProperties = { touchAction: canPan ? 'none' : 'pan-y' };
  // The photos are one plane, the 640 frame, moved and scaled as the view is.
  const planeStyle: CSSProperties = {
    transformOrigin: '0 0',
    transform: `scale(${view.s}) translate(${(-vb.x / MAP_SIZE) * 100}%, ${(-vb.y / MAP_SIZE) * 100}%)`,
  };
  const share = (v: number) => `${(v / MAP_SIZE) * 100}%`;
  // Google's own photo is the base: the rest of the map photo around it is dimmed (not while picking another roof).
  const veil = ready && base === 'solar' && ortho && orthoLoaded === 'ok' && !picks;

  return (
    <div className="plate overflow-hidden">
      <div
        ref={frameRef}
        data-testid="roof-frame"
        data-base={base}
        style={frameStyle}
        data-zoomed={zoomed ? 'true' : undefined}
        className={cx('relative z-[1] w-full overflow-hidden bg-frame select-none', picks ? 'aspect-square' : PHOTO_FRAME, canPan && 'cursor-grab active:cursor-grabbing')}
      >
        <div className="pointer-events-none absolute top-0 left-0 aspect-square w-full" style={planeStyle}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a private, signed-in proxy image */}
          <img
            src={satelliteUrl(result)}
            alt={`Aerial photo of ${result.address ?? 'the house'} with the roof outline and ${showEdges ? 'the roof edges with their lengths' : "each face's square feet"}`}
            width={640}
            height={640}
            draggable={false}
            className="absolute inset-0 h-full w-full max-w-none"
            onLoad={() => setLoaded('ok')}
            onError={() => setLoaded('failed')}
          />
          {ortho && orthoLoaded !== 'failed' ? (
            // Google's own photo, inline with the lookup, where its outer edges are on the map photo.
            // eslint-disable-next-line @next/next/no-img-element -- an inline picture, placed by its bounds
            <img
              src={ortho.src}
              alt=""
              data-testid="roof-orthophoto"
              draggable={false}
              decoding="async"
              className="absolute max-w-none"
              style={{ left: share(ortho.box.x0), top: share(ortho.box.y0), width: share(ortho.box.x1 - ortho.box.x0), height: share(ortho.box.y1 - ortho.box.y0) }}
              onLoad={() => setOrthoLoaded('ok')}
              onError={() => setOrthoLoaded('failed')}
            />
          ) : null}
        </div>
        {/* The lines go on once the photo is there (or failed to come), never over an empty frame. */}
        {ready ? (
          <svg viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
            <defs>
              <pattern id={hatch} patternUnits="userSpaceOnUse" width={unit(SCREEN_HATCH.gap)} height={unit(SCREEN_HATCH.gap)} patternTransform="rotate(45)">
                <line x1="0" y1="0" x2="0" y2={unit(SCREEN_HATCH.gap)} stroke={C.hatch} strokeWidth={unit(SCREEN_HATCH.width)} />
              </pattern>
            </defs>
            {veil ? (
              <path
                data-veil
                d={`M0 0H${MAP_SIZE}V${MAP_SIZE}H0Z M${ortho.box.x0} ${ortho.box.y0}H${ortho.box.x1}V${ortho.box.y1}H${ortho.box.x0}Z`}
                fillRule="evenodd"
                fill={C.casing}
                fillOpacity={0.45}
              />
            ) : null}
            {shapes.faces.map((face) => {
              const st = faceState(face.n);
              if (st === 'garage')
                return (
                  <g key={`f${face.n}`} data-face={face.n} data-state="garage">
                    <polygon points={svgPoints(face.pts)} fill={C.garage} stroke={C.casing} strokeWidth={MAP_LINES.screen.side + 2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                    <polygon points={svgPoints(face.pts)} fill="none" stroke={C.light} strokeWidth={MAP_LINES.screen.side + 0.5} strokeDasharray="2 3" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                  </g>
                );
              return st === 'out' ? (
                <g key={`f${face.n}`} data-face={face.n} data-state="out">
                  <polygon points={svgPoints(face.pts)} fill={C.leftOut} />
                  <polygon points={svgPoints(face.pts)} fill={`url(#${hatch})`} />
                </g>
              ) : (
                <polygon
                  key={`f${face.n}`}
                  data-face={face.n}
                  data-state={st}
                  points={svgPoints(face.pts)}
                  fill={C.faceFill}
                  stroke={showEdges ? 'none' : C.faceSide}
                  strokeWidth={MAP_LINES.screen.side}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
            {shapes.outline.map((ring, i) => (
              <g key={`o${i}`} data-outline={i}>
                <polygon points={svgPoints(ring)} fill="none" stroke={C.casing} strokeWidth={outline.casing} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                <polygon points={svgPoints(ring)} fill="none" stroke={C.light} strokeWidth={outline.line} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              </g>
            ))}
            {others.map((ring, i) => {
              const pts = ring.map((p) => frameView.toPx(p));
              return (
                <g key={`b${i}`} data-other-building={i}>
                  <polygon points={svgPoints(pts)} fill="none" stroke={C.casing} strokeWidth={outline.casing} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                  <polygon points={svgPoints(pts)} fill="none" stroke={C.light} strokeWidth={outline.line} strokeDasharray="6 4" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                </g>
              );
            })}
            {showEdges
              ? shapes.edges.map((e, i) => {
                  // Its colour, and its own line (solid, heavier, dashes or dots) for telling it apart without colour.
                  const line = edgeLine(e.type, MAP_LINES.screen.edge);
                  return (
                    <g key={`e${i}`} data-edge={e.type}>
                      <polyline points={svgPoints(e.pts)} fill="none" stroke={C.casing} strokeWidth={line.casing} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                      <polyline
                        points={svgPoints(e.pts)}
                        fill="none"
                        stroke={edgeColor(e.type)}
                        strokeWidth={line.line}
                        strokeDasharray={line.dash?.join(' ')}
                        strokeLinecap={line.cap}
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  );
                })
              : null}
            {/* A lower roof waiting for an answer: dashed hi-vis, so the question under the photo points at it. */}
            {!picks
              ? shapes.faces
                  .filter((f) => asking.includes(f.n))
                  .map((f) => (
                    <g key={`a${f.n}`} data-asking={f.n}>
                      <polygon points={svgPoints(f.pts)} fill="none" stroke={C.casing} strokeWidth={mark.casing} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                      <polygon points={svgPoints(f.pts)} fill="none" stroke={C.mark} strokeWidth={mark.line} strokeDasharray="6 4" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                    </g>
                  ))
              : null}
            {highlighted && !picks ? (
              <g data-highlight={highlighted.n}>
                <polygon points={svgPoints(highlighted.pts)} fill="rgba(212,245,60,0.18)" stroke={C.casing} strokeWidth={mark.casing} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                <polygon points={svgPoints(highlighted.pts)} fill="none" stroke={C.mark} strokeWidth={mark.line} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              </g>
            ) : null}
            {!picks
              ? pills.map((p) => {
                  const st = faceState(p.faces[0]!);
                  const w = pillUnit(p.w);
                  const h = pillUnit(p.h);
                  const fill = st === 'ask' ? C.mark : st === 'out' ? C.light : C.casing;
                  const ink = st === 'in' || st === 'garage' ? C.light : C.casing;
                  return (
                    <g key={p.key} data-pill={p.key} data-faces={p.faces.join(' ')} data-state={st}>
                      <rect
                        x={p.at.x - w / 2}
                        y={p.at.y - h / 2}
                        width={w}
                        height={h}
                        rx={h / 2}
                        fill={fill}
                        fillOpacity={st === 'in' ? 0.88 : 0.95}
                        stroke={st === 'garage' ? C.light : C.casing}
                        strokeWidth={st === 'garage' ? 1.5 : 1}
                        strokeDasharray={st === 'garage' ? '2 2' : undefined}
                        vectorEffect="non-scaling-stroke"
                      />
                      <text x={p.at.x} y={p.at.y} textAnchor="middle" dominantBaseline="central" fontSize={pillUnit(13.5)} fontWeight={800} fill={ink} style={numbers}>
                        {p.text}
                      </text>
                    </g>
                  );
                })
              : null}
            {showEdges && !picks
              ? edgeLabels.map((l) => (
                  <g key={l.key} data-edge-label={l.text}>
                    <rect x={l.at.x - pillUnit(l.w) / 2} y={l.at.y - pillUnit(l.h) / 2} width={pillUnit(l.w)} height={pillUnit(l.h)} rx={pillUnit(4)} fill={C.casing} fillOpacity={0.9} />
                    <text x={l.at.x} y={l.at.y} textAnchor="middle" dominantBaseline="central" fontSize={pillUnit(12.5)} fontWeight={800} fill={C.light} style={numbers}>
                      {l.text}
                    </text>
                  </g>
                ))
              : null}
          </svg>
        ) : null}
        {ready && showPin && !picks ? <PinCallout at={photoToFrame(view, aspect, shapes.point)} w={W} h={frameSize.h} tapped={result.precision === 'PIN'} hasLayers={hasEdges} leftOut={anyOut && !showEdges} short={short} /> : null}
        {ready && marker ? <SpotMarker at={photoToFrame(view, aspect, marker)} w={W} h={frameSize.h} /> : null}
        {picks ? (
          <button type="button" aria-label="Tap the right roof on the photo" onClick={keyTap} className="absolute inset-0 h-full w-full cursor-crosshair bg-transparent" data-testid="roof-photo-tap" />
        ) : null}
        {/* Picking the right roof: the photo is the thing being chosen, so it gets the hi-vis ring (with its ink edge). */}
        {picking === 'tap' ? (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 z-[2]"
            style={{
              boxShadow: 'inset 0 0 0 2px var(--hivis-edge), inset 0 0 0 6px var(--hivis), inset 0 0 0 8px var(--hivis-edge)',
            }}
          />
        ) : null}
        {short ? (
          // A small phone: the controls and chips in one strip along the foot (the scale chip with
          // the hatch's key in it), the roof fitted above it.
          <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 z-[3] flex items-end justify-between gap-1.5">
            <ScaleChip result={result} s={view.s} w={W} inline leftOut={ready && anyOut && !showEdges && !picks} />
            {hasEdges && !picks ? (
              <div data-no-gesture className="pointer-events-auto ml-auto shadow-[0_2px_8px_rgba(0,0,0,0.35)]">
                <Segmented label="Show on the photo" size="s" value={layer} onChange={onLayer} options={LAYERS} />
              </div>
            ) : null}
          </div>
        ) : (
          <>
            {hasEdges && !picks ? (
              <div data-no-gesture className="absolute top-2.5 right-2.5 z-[3] shadow-[0_2px_8px_rgba(0,0,0,0.35)]">
                <Segmented label="Show on the photo" size="s" value={layer} onChange={onLayer} options={LAYERS} />
              </div>
            ) : null}
            <ScaleChip result={result} s={view.s} w={W} />
            {ready && anyOut && !showEdges && !picks ? <LeftOutChip /> : null}
          </>
        )}
        {baseLoaded === 'loading' ? (
          <span aria-hidden className="pointer-events-none absolute right-2.5 bottom-2.5 z-[2] inline-flex h-9 items-center gap-1.5 rounded-[8px] border-2 border-solid border-frame bg-on-frame px-2.5 text-[14px] font-extrabold text-frame">
            <Icon icon={LoaderCircle} size="xs" className="animate-spin motion-reduce:animate-none" />
            Photo
          </span>
        ) : baseLoaded === 'failed' ? (
          <p className="pointer-events-none absolute inset-x-4 bottom-14 z-[2] text-center text-[16px] font-bold text-on-frame">
            {online ? "The aerial photo didn't load." : 'No signal: the aerial photo needs one.'} The numbers are still good.
          </p>
        ) : null}
      </div>
      {showEdges && !picks ? <MapLegend result={result} leftOut={anyOut} garage={garageFaces.length > 0} /> : null}
    </div>
  );
}

interface Live {
  view: MapView;
  aspect: number;
  minS: number;
  maxS: number;
  canPan: boolean;
  fit: MapView;
  picks: boolean;
  S: number;
  onTap: (p: LatLng) => void;
  onFace: (n: number) => void;
  shapes: MapShapes;
  frameView: { toLatLng: (x: number, y: number) => LatLng };
}

/**
 * Pinch-zoom, pan, taps and double taps on the photo's frame, with pointer events (a finger, a pen
 * or a mouse) and a trackpad pinch. One finger pans only when `canPan` (zoomed in, or picking the
 * right roof), so the page scrolls under a finger while the photo is at its fit. A tap is a face
 * tapped (after a moment, so a double tap isn't two taps), or the spot picked while picking.
 */
function usePanZoom(frameRef: RefObject<HTMLDivElement | null>, live: RefObject<Live>, setUser: (v: MapView | null) => void) {
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const pointers = new Map<number, Pt>();
    let start = new Map<number, Pt>();
    let from: MapView = live.current.view;
    let t0 = 0;
    let moved = false;
    let pinched = false;
    let lastTap: { t: number; x: number; y: number } | null = null;
    let pending: ReturnType<typeof setTimeout> | null = null;
    const box = () => el.getBoundingClientRect();
    const share = (x: number, y: number) => {
      const b = box();
      return { fx: (x - b.left) / b.width, fy: (y - b.top) / b.height, b };
    };

    const tap = (x: number, y: number) => {
      const L = live.current;
      const { fx, fy } = share(x, y);
      const p = frameToPhoto(L.view, L.aspect, fx, fy);
      if (L.picks) {
        L.onTap(L.frameView.toLatLng(p.x, p.y));
        return;
      }
      const now = Date.now();
      if (lastTap && now - lastTap.t < DOUBLE_MS * 1.4 && Math.hypot(x - lastTap.x, y - lastTap.y) < DOUBLE_PX) {
        // A double tap: in, around that spot; or back to the fit.
        lastTap = null;
        if (pending) clearTimeout(pending);
        pending = null;
        setUser(atFit(L.view, L.fit) ? zoomAt(L.view, L.aspect, 2, fx, fy, L.minS, L.maxS) : null);
        return;
      }
      lastTap = { t: now, x, y };
      if (pending) clearTimeout(pending);
      pending = setTimeout(() => {
        pending = null;
        const n = faceAt(L.shapes.faces, p, HIT_PAD / Math.max(L.S, 1e-6));
        if (n !== null) live.current.onFace(n);
      }, DOUBLE_MS);
    };

    const move = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const L = live.current;
      const b = box();
      const ids = [...start.keys()].filter((id) => pointers.has(id));
      if (ids.length >= 2) {
        const a0 = start.get(ids[0]!)!;
        const b0 = start.get(ids[1]!)!;
        const a1 = pointers.get(ids[0]!)!;
        const b1 = pointers.get(ids[1]!)!;
        const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y);
        if (d0 < 1) return;
        const d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
        const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
        const m1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
        const zoomed = zoomAt(from, L.aspect, d1 / d0, (m0.x - b.left) / b.width, (m0.y - b.top) / b.height, L.minS, L.maxS);
        setUser(panView(zoomed, L.aspect, (m1.x - m0.x) / b.width, (m1.y - m0.y) / b.height, L.minS, L.maxS));
        moved = true;
        return;
      }
      const id = ids[0];
      if (id === undefined) return;
      const p0 = start.get(id)!;
      const p1 = pointers.get(id)!;
      if (Math.hypot(p1.x - p0.x, p1.y - p0.y) > TAP_SLOP) moved = true;
      if (moved && L.canPan) setUser(panView(from, L.aspect, (p1.x - p0.x) / b.width, (p1.y - p0.y) / b.height, L.minS, L.maxS));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      pointers.clear();
    };
    const up = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      if (pointers.size) {
        // One finger of a pinch lifted: the other pans on from here.
        start = new Map(pointers);
        from = live.current.view;
        return;
      }
      const isTap = !moved && !pinched && Date.now() - t0 < 600;
      stop();
      if (isTap) tap(e.clientX, e.clientY);
    };
    const cancel = () => stop();
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // The Faces | Edges control is a control, not the photo.
      if (e.target instanceof Element && e.target.closest('[data-no-gesture]')) return;
      if (!pointers.size) {
        t0 = Date.now();
        moved = false;
        pinched = false;
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', cancel);
      } else pinched = true;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      // A new pointer starts over from where the view is (one finger pans, two pinch).
      start = new Map(pointers);
      from = live.current.view;
    };
    // A trackpad pinch (or Ctrl + wheel) zooms on a computer; a plain wheel scrolls the page.
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const L = live.current;
      const { fx, fy } = share(e.clientX, e.clientY);
      setUser(zoomAt(L.view, L.aspect, Math.exp(-e.deltaY * 0.01), fx, fy, L.minS, L.maxS));
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('wheel', wheel);
      stop();
      if (pending) clearTimeout(pending);
    };
  }, [frameRef, live, setUser]);
}

/**
 * North and the scale in one chip: "N↑ · 25 ft" over a bar that long on the photo as shown (`w`:
 * the frame's width). `inline`: in the short frame's strip rather than in the corner.
 */
function ScaleChip({ result, s, w, inline = false, leftOut = false }: { result: RoofResult; s: number; w: number; inline?: boolean; leftOut?: boolean }) {
  const bar = w ? scaleBar(result, s, (inline ? 32 : 56) / w) : null;
  if (!bar || !w) return null;
  return (
    <span
      role="img"
      aria-label={`North is up. Scale: the bar is ${feet(bar.feet)}`}
      className={cx(
        'pointer-events-none z-[2] flex h-8 shrink-0 items-center gap-2 rounded-[8px] border-2 border-solid border-frame bg-on-frame px-2 text-frame',
        !inline && 'absolute bottom-2.5 left-2.5',
      )}
    >
      <span className="gauge-m text-[14px] leading-none whitespace-nowrap">
        {inline ? '' : 'N↑ · '}
        {feet(bar.feet)}
      </span>
      <span className="block h-1.5 shrink-0 border-2 border-t-0 border-solid border-frame bg-[linear-gradient(90deg,var(--frame)_50%,transparent_50%)]" style={{ width: bar.share * w }} />
      {leftOut ? (
        <span className="flex items-center gap-1.5 border-l-2 border-solid border-frame pl-2 text-[13.5px] font-extrabold whitespace-nowrap">
          <HatchSwatch />
          Left out
        </span>
      ) : null}
    </span>
  );
}

/** The hatch of a face left out, as its key shows it. */
function HatchSwatch() {
  return (
    <span
      aria-hidden
      className="inline-block h-3.5 w-5 shrink-0 rounded-[3px]"
      style={{ background: `repeating-linear-gradient(-45deg, ${MAP_COLORS.light} 0 3px, ${MAP_COLORS.casing} 3px 5px)`, boxShadow: `0 0 0 1.5px ${MAP_COLORS.casing}` }}
    />
  );
}

/** What the hatch means, in the Faces view, when a face is left out (`inline`: in the short frame's strip). */
function LeftOutChip({ inline = false }: { inline?: boolean }) {
  return (
    <span
      className={cx(
        'pointer-events-none z-[2] inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border-2 border-solid border-frame bg-on-frame px-2 text-[13.5px] font-extrabold whitespace-nowrap text-frame',
        !inline && 'absolute right-2.5 bottom-2.5',
      )}
    >
      <HatchSwatch />
      Left out
    </span>
  );
}

/**
 * The corners the chips take on a frame w x h (px from its top left), which the pills (at the fit)
 * and the pin's callout keep out of: Faces | Edges at the top right, north and the scale at the
 * bottom left, and "Left out" at the bottom right; on a short frame, the strip along its foot.
 */
function chipZones(w: number, h: number, hasLayers: boolean, leftOut: boolean, short = false) {
  if (short) return [{ x0: 0, y0: h - STRIP_PX, x1: w, y1: h }];
  return [
    ...(hasLayers ? [{ x0: w - 166, y0: 0, x1: w, y1: 60 }] : []),
    { x0: 0, y0: h - 46, x1: 150, y1: h },
    ...(leftOut ? [{ x0: w - 116, y0: h - 46, x1: w, y1: h }] : []),
  ];
}

const ARROWS = { up: '↑', down: '↓', left: '←', right: '→' } as const;

/**
 * Where Google placed the address (or the spot that was tapped), while the house check is open:
 * a ring on the spot and a callout beside it, placed clear of the corner chips. Off the frame, the
 * ring waits at the edge with an arrow toward it.
 */
function PinCallout({ at, w, h, tapped, hasLayers, leftOut, short }: { at: Pt; w: number; h: number; tapped: boolean; hasLayers: boolean; leftOut: boolean; short: boolean }) {
  const inset = 14;
  let x = at.x * w;
  let y = at.y * h;
  let arrow: keyof typeof ARROWS | null = null;
  if (x < inset || x > w - inset || y < inset || y > h - inset) {
    const dx = x < inset ? x - inset : x > w - inset ? x - (w - inset) : 0;
    const dy = y < inset ? y - inset : y > h - inset ? y - (h - inset) : 0;
    arrow = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down';
    x = Math.min(w - inset, Math.max(inset, x));
    y = Math.min(h - inset, Math.max(inset, y));
  }
  const zones = chipZones(w, h, hasLayers, leftOut, short);
  // The ring stays out from under a chip: moved to the chip's inner edge (with an arrow if it had to move far).
  for (const z of zones) {
    if (x > z.x0 && x < z.x1 && y > z.y0 && y < z.y1) {
      const ups = [y - z.y0, z.y1 - y, x - z.x0, z.x1 - x];
      const k = ups.indexOf(Math.min(...ups));
      if (k === 0) y = z.y0 - 8;
      else if (k === 1) y = z.y1 + 8;
      else if (k === 2) x = z.x0 - 8;
      else x = z.x1 + 8;
      arrow ??= k === 0 ? 'down' : k === 1 ? 'up' : k === 2 ? 'right' : 'left';
    }
  }
  const text = `${tapped ? 'You tapped here' : "Google's pin"}${arrow ? ` ${ARROWS[arrow]}` : ''}`;
  const bw = text.length * 7.6 + 18;
  const bh = 26;
  // Beside the ring, in the first of these spots clear of the frame's edges and the chips (else the least covered one).
  const covered = (bx: number, by: number) => {
    const off = Math.max(0, 4 - bx) + Math.max(0, 4 - by) + Math.max(0, bx + bw - (w - 4)) + Math.max(0, by + bh - (h - 4));
    const under = zones.reduce((sum, z) => sum + Math.max(0, Math.min(bx + bw, z.x1) - Math.max(bx, z.x0)) * Math.max(0, Math.min(by + bh, z.y1) - Math.max(by, z.y0)), 0);
    return off * 100 + under;
  };
  const tries: Array<[number, number]> = [
    [x + 12, y - 12 - bh],
    [x - 12 - bw, y - 12 - bh],
    [x - bw / 2, y - 16 - bh],
    [x + 12, y + 12],
    [x - 12 - bw, y + 12],
    [x + 16, y - bh / 2],
    [x - 16 - bw, y - bh / 2],
    [x - bw / 2, y - 44 - bh],
  ];
  const [bx, by] = tries.find(([a, b]) => covered(a, b) === 0) ?? [...tries].sort((a, b) => covered(...a) - covered(...b))[0]!;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-[2]">
      <span className="absolute block h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-solid border-white bg-frame shadow-[0_0_0_2px_var(--frame)]" style={{ left: x, top: y }} />
      <span
        className="absolute flex items-center rounded-[7px] border-2 border-solid border-frame bg-on-frame px-2 text-[13.5px] font-extrabold whitespace-nowrap text-frame"
        style={{ left: Math.max(4, Math.min(w - bw - 4, bx)), top: Math.max(4, Math.min(h - bh - 4, by)), height: bh }}
      >
        {text}
      </span>
    </div>
  );
}

/** The spot tapped while picking the right roof: a hi-vis target. */
function SpotMarker({ at, w, h }: { at: Pt; w: number; h: number }) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute z-[2] block h-11 w-11 -translate-x-1/2 -translate-y-1/2 rounded-full"
      style={{
        left: at.x * w,
        top: at.y * h,
        boxShadow: 'inset 0 0 0 2px var(--hivis-edge), inset 0 0 0 6px var(--hivis), inset 0 0 0 8px var(--hivis-edge)',
      }}
    >
      <span className="absolute top-1/2 left-1/2 block h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-solid border-[var(--hivis-edge)] bg-[var(--hivis)]" />
    </span>
  );
}

/** A line swatch for the map key: the colour on its ink casing (dashed for a pitch break). */
export function Swatch({ color, thin }: { color: string; thin?: boolean }) {
  return (
    <span
      aria-hidden
      className={cx('inline-block w-6 shrink-0 rounded-full', thin ? 'h-1.5' : 'h-2.5')}
      style={{
        background: color,
        boxShadow: `0 0 0 2px ${MAP_COLORS.casing}`,
      }}
    />
  );
}

/** An edge type's key: a short piece of its line as the photo draws it (its colour on the casing, and its dashes or weight). */
export function EdgeSwatch({ type }: { type: EdgeType }) {
  const line = edgeLine(type, MAP_LINES.screen.edge);
  return (
    <svg aria-hidden data-edge-key={type} width={30} height={12} viewBox="0 0 30 12" className="shrink-0">
      <line x1={3} y1={6} x2={27} y2={6} stroke={MAP_COLORS.casing} strokeWidth={line.casing} strokeLinecap="round" />
      <line x1={3} y1={6} x2={27} y2={6} stroke={edgeColor(type)} strokeWidth={line.line} strokeDasharray={line.dash?.join(' ')} strokeLinecap={line.cap} />
    </svg>
  );
}

/**
 * The map key, in a strip at the foot of the photo in the Edges view: the outline, each edge type
 * on this roof with its feet, the shading of faces left out, and a garage's (counted in the Garage area).
 */
function MapLegend({ result, leftOut, garage }: { result: RoofResult; leftOut: boolean; garage: boolean }) {
  const ft = edgeFeet(result);
  const shaded = leftOut;
  const items: ReactNode[] = [];
  if (result.outline.length)
    items.push(
      <li key="outline" className="flex items-center gap-2">
        <Swatch color={MAP_COLORS.light} thin />
        Roof outline
      </li>,
    );
  for (const k of presentEdges(ft))
    items.push(
      <li key={k} className="flex items-center gap-2">
        <EdgeSwatch type={k} />
        <span>
          {EDGE_INFO[k].label} <b className="gauge-m text-[16px] whitespace-nowrap">{feet(roundFt(ft[k]))}</b>
        </span>
      </li>,
    );
  if (shaded)
    items.push(
      <li key="out" className="flex items-center gap-2">
        <span
          aria-hidden
          className="inline-block h-3.5 w-6 shrink-0 rounded-[3px]"
          style={{
            background: `repeating-linear-gradient(-45deg, ${MAP_COLORS.light} 0 3px, ${MAP_COLORS.casing} 3px 5px)`,
            boxShadow: `0 0 0 2px ${MAP_COLORS.light}`,
          }}
        />
        Left out
      </li>,
    );
  if (garage)
    items.push(
      <li key="garage" className="flex items-center gap-2">
        <span aria-hidden className="inline-block h-3.5 w-6 shrink-0 rounded-[3px] border-[1.5px] border-dotted border-white" style={{ background: MAP_COLORS.garage }} />
        Garage
      </li>,
    );
  if (!items.length) return null;
  return (
    <ul aria-label="Map key" className="grid grid-cols-2 gap-x-3 gap-y-2 bg-frame px-3 py-2.5 text-[14.5px] font-semibold text-on-frame sm:grid-cols-3">
      {items}
    </ul>
  );
}
