// The house: a cutaway of a home with a koala on the roof (the approved design's drawing, drawn inline,
// so it is there with no signal), with a numbered marker on each spot where the work is. Two screens
// draw it: the crew's field tech sheet (app/crew/TechSheet.tsx, its numbers the work order's) and the
// customer's proposal (app/q/[token], the chosen option's lines; app/jobs/[id]/proposal, the printed
// ServiceMinder proposal). lib/house/markers.ts numbers the markers and lib/jobs/workSpots.ts says where
// a line goes: the attic, the air sealing, the rim joists, the attic stairs, the bath fans, the baffles
// at the eaves, the walls, the kneewalls, the crawl space, the basement walls and the garage. A second
// line on the same spot sits on the spot's second place; more sit beside, clear of every other marker
// and inside the drawing (placeMarkers), so every number can be read against its list. The drawing's
// colours are the --house-* tokens (the same in every theme, on its own light plate, like a photo); the
// markers take the band's (--band, --on-band) and stand out while their line is pointed at (hot): hi-vis
// on the crew's tech sheet; on the customer's pages, whose one hi-vis element is the sign button, the
// band's colours turned over (hotLook band: a light marker with a band edge and a band number). The
// picture is decoration for a screen reader: the legend and the list say the same in words.
import { useId, type CSSProperties } from 'react';
import type { WorkSpot } from '@/lib/jobs/workSpots';

const c = (name: string) => `var(--house-${name})`;
const fill = (name: string): CSSProperties => ({ fill: c(name) });
const stroke = (name: string, width: number, extra: CSSProperties = {}): CSSProperties => ({ fill: 'none', stroke: c(name), strokeWidth: width, ...extra });

type Anchor = { x: number; y: number; leader?: readonly [number, number, number, number] };

/**
 * Where each spot's markers sit on the drawing (its viewBox), the first line's first: a spot off the
 * house (the eaves, the rim joists outside the wall) has a leader line to it.
 */
export const SPOT_ANCHORS: Record<WorkSpot, readonly Anchor[]> = {
  attic: [{ x: 400, y: 186 }, { x: 340, y: 196 }, { x: 460, y: 200 }],
  air_sealing: [{ x: 430, y: 300 }, { x: 380, y: 334 }],
  rim_joist: [{ x: 124, y: 398, leader: [146, 398, 178, 397] }, { x: 520, y: 397 }],
  attic_stairs: [{ x: 560, y: 314 }],
  bath_fan: [{ x: 330, y: 298 }, { x: 284, y: 330 }],
  baffles: [{ x: 124, y: 206, leader: [146, 214, 210, 232] }, { x: 676, y: 206, leader: [654, 214, 590, 232] }],
  walls: [{ x: 588, y: 362 }, { x: 198, y: 300 }],
  kneewall: [{ x: 276, y: 226 }, { x: 524, y: 226 }],
  crawl_space: [{ x: 400, y: 440 }, { x: 320, y: 440 }],
  basement_walls: [{ x: 216, y: 440 }, { x: 584, y: 440 }],
  garage: [{ x: 665, y: 360 }, { x: 665, y: 312 }],
};

const R = 22;
/** Centres at least this far apart: a clear ring between two markers, so no number is covered. */
const GAP = 2 * R + 6;
/** Where a marker's centre may be: the whole marker inside the drawing (its viewBox 90 50 620 430). */
const BOUNDS = { x0: 90 + R + 2, x1: 710 - R - 2, y0: 50 + R + 2, y1: 480 - R - 2 };
/** The ways to step out from a spot for a further line: beside it first, then above and below. */
const STEPS = [0, 180, 330, 210, 30, 150, 300, 240, 60, 120, 270, 90].map((deg) => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)] as const);

export type PlacedMarker = { n: number; spot: WorkSpot; x: number; y: number; leader: readonly [number, number, number, number] | null };

/** A leader from a marker at (x, y) to a spot's point off the house (none when the marker is on it). */
function leaderTo(x: number, y: number, to: readonly [number, number, number, number] | undefined): PlacedMarker['leader'] {
  if (!to) return null;
  const [tx, ty] = [to[2], to[3]];
  const d = Math.hypot(tx - x, ty - y);
  return d > R + 6 ? [Math.round(x + ((tx - x) / d) * R), Math.round(y + ((ty - y) / d) * R), tx, ty] : null;
}

/**
 * Where each marker sits: the first lines of a spot on its anchors (fixed places, clear of each
 * other); each further line on the nearest place beside its spot that is clear of every marker already
 * placed and inside the drawing (stepping out ring by ring), with a leader to the spot when the spot is
 * off the house. Pure, so the drawing is the same on every phone.
 */
export function placeMarkers(markers: ReadonlyArray<{ n: number; spot: WorkSpot; slot: number }>): PlacedMarker[] {
  const placed = new Map<number, PlacedMarker>();
  const all = () => [...placed.values()];
  const inBounds = (x: number, y: number) => x >= BOUNDS.x0 && x <= BOUNDS.x1 && y >= BOUNDS.y0 && y <= BOUNDS.y1;
  const nearest = (x: number, y: number) => all().reduce((d, p) => Math.min(d, Math.hypot(p.x - x, p.y - y)), Infinity);
  for (const m of markers) {
    const a = SPOT_ANCHORS[m.spot][m.slot];
    if (a) placed.set(m.n, { n: m.n, spot: m.spot, x: a.x, y: a.y, leader: a.leader ?? null });
  }
  for (const m of markers) {
    if (placed.has(m.n)) continue;
    const anchors = SPOT_ANCHORS[m.spot];
    let at: { x: number; y: number; from: Anchor } | null = null;
    for (let ring = 1; ring <= 6 && !at; ring++) {
      for (const from of anchors) {
        const hit = STEPS.map(([dx, dy]) => ({ x: Math.round(from.x + dx * GAP * ring), y: Math.round(from.y + dy * GAP * ring) })).find(
          (p) => inBounds(p.x, p.y) && nearest(p.x, p.y) >= GAP,
        );
        if (hit) {
          at = { ...hit, from };
          break;
        }
      }
    }
    if (!at) {
      // A drawing full near the spot: the clearest place left anywhere on it.
      const from = anchors[0]!;
      let best = { x: from.x, y: from.y, score: -Infinity };
      for (let x = BOUNDS.x0; x <= BOUNDS.x1; x += 8)
        for (let y = BOUNDS.y0; y <= BOUNDS.y1; y += 8) {
          const score = Math.min(nearest(x, y), GAP) * 1000 - Math.hypot(x - from.x, y - from.y);
          if (score > best.score) best = { x, y, score };
        }
      at = { x: best.x, y: best.y, from };
    }
    placed.set(m.n, { n: m.n, spot: m.spot, x: at.x, y: at.y, leader: leaderTo(at.x, at.y, at.from.leader) });
  }
  return markers.map((m) => placed.get(m.n)!);
}

/** How the marker whose line is pointed at looks: hi-vis (the tech sheet), or the band's colours turned over (the customer's pages). */
export type HotLook = 'hivis' | 'band';
const MARKER = {
  off: { fill: 'var(--band)', edge: 'var(--on-band)', number: 'var(--on-band)' },
  hivis: { fill: 'var(--hivis)', edge: 'var(--hivis-edge)', number: 'var(--on-hivis)' },
  band: { fill: 'var(--on-band)', edge: 'var(--band)', number: 'var(--band)' },
} as const;

export function HouseDrawing({
  markers,
  hot = null,
  hotLook = 'hivis',
}: {
  markers: ReadonlyArray<{ n: number; spot: WorkSpot; slot: number }>;
  hot?: number | null;
  hotLook?: HotLook;
}) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const ref = (name: string) => `url(#${id}-${name})`;
  return (
    <div className="relative aspect-[620/430] overflow-hidden rounded-[22px] bg-[var(--house-sky-2)]" data-testid="house-drawing">
      <svg viewBox="90 50 620 430" preserveAspectRatio="xMidYMid meet" className="absolute inset-0 block h-full w-full" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ stopColor: c('sky-1') }} />
            <stop offset="1" style={{ stopColor: c('sky-2') }} />
          </linearGradient>
          <linearGradient id={`${id}-leaf`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" style={{ stopColor: c('leaf-1') }} />
            <stop offset="1" style={{ stopColor: c('leaf-2') }} />
          </linearGradient>
          <pattern id={`${id}-fib`} width="8" height="8" patternUnits="userSpaceOnUse">
            <rect width="8" height="8" style={fill('fiber')} />
            <circle cx="2" cy="2" r="1.3" style={fill('fiber-dot')} />
            <circle cx="6" cy="6" r="1" style={fill('fiber-dot')} />
          </pattern>
          <pattern id={`${id}-foam`} width="6" height="6" patternUnits="userSpaceOnUse">
            <rect width="6" height="6" style={fill('foam')} />
            <circle cx="3" cy="3" r="1.2" style={fill('foam-dot')} />
          </pattern>
          <clipPath id={`${id}-attic`}>
            <polygon points="172,250 400,126 628,250" />
          </clipPath>
        </defs>

        {/* Sky and a eucalyptus branch */}
        <rect x="90" y="50" width="620" height="430" style={{ fill: ref('sky') }} />
        <path d="M90,84 C140,70 195,74 255,98" style={stroke('branch', 3, { strokeLinecap: 'round' })} />
        <g style={{ fill: ref('leaf') }}>
          <ellipse cx="112" cy="70" rx="13" ry="5" transform="rotate(-25 112 70)" />
          <ellipse cx="128" cy="88" rx="13" ry="5" transform="rotate(30 128 88)" />
          <ellipse cx="160" cy="66" rx="14" ry="5" transform="rotate(-20 160 66)" />
          <ellipse cx="182" cy="88" rx="14" ry="5" transform="rotate(28 182 88)" />
          <ellipse cx="214" cy="74" rx="13" ry="5" transform="rotate(-12 214 74)" />
          <ellipse cx="236" cy="100" rx="12" ry="5" transform="rotate(35 236 100)" />
        </g>

        {/* Ground, basement, the rim joist band of foam */}
        <rect x="90" y="400" width="620" height="80" style={fill('ground')} />
        <rect x="90" y="395" width="620" height="7" style={fill('grass')} />
        <rect x="180" y="402" width="440" height="68" style={fill('footing')} />
        <rect x="192" y="410" width="416" height="60" style={fill('basement')} />
        <rect x="180" y="390" width="440" height="13" style={{ fill: ref('foam'), stroke: c('foam-edge'), strokeWidth: 1.5 }} />

        {/* The living space: wall, window, sofa */}
        <rect x="180" y="250" width="440" height="141" style={fill('siding')} />
        <rect x="190" y="258" width="420" height="132" style={fill('room')} />
        <rect x="190" y="386" width="420" height="4" style={fill('floor')} />
        <rect x="214" y="286" width="56" height="52" rx="3" style={{ fill: c('glass'), stroke: c('wood'), strokeWidth: 4 }} />
        <path d="M242,286 V338 M214,312 H270" style={stroke('wood', 3)} />
        <rect x="222" y="340" width="96" height="20" rx="8" style={fill('sofa')} />
        <rect x="216" y="352" width="108" height="34" rx="9" style={fill('sofa-2')} />

        {/* The attic: blown insulation, baffles at the eaves, bath fan ducts, the stairs */}
        <polygon points="172,250 400,126 628,250" style={fill('attic')} />
        <rect x="172" y="216" width="456" height="34" style={{ fill: ref('fib') }} clipPath={ref('attic')} />
        <path d="M190,244 L246,213 M610,244 L554,213" style={stroke('foam-edge', 6, { strokeLinecap: 'round' })} />
        <path d="M306,250 C300,224 252,218 216,234 L184,252" style={stroke('duct', 8, { strokeLinecap: 'round' })} />
        <path d="M352,250 C348,220 280,206 230,226" style={stroke('duct', 8, { strokeLinecap: 'round' })} />
        <path d="M306,250 C300,224 252,218 216,234 L184,252 M352,250 C348,220 280,206 230,226" style={stroke('steel', 8, { strokeDasharray: '2 5' })} />
        <path d="M476,250 Q504,190 532,250 Z" style={fill('hatch')} />
        <path d="M504,221 V250" style={stroke('hatch-line', 2, { strokeDasharray: '3 3' })} />
        <rect x="180" y="247" width="440" height="11" style={fill('wood')} />
        <rect x="292" y="256" width="28" height="7" rx="2" style={fill('steel')} />
        <rect x="338" y="256" width="28" height="7" rx="2" style={fill('steel')} />
        <rect x="480" y="247" width="48" height="11" style={fill('roof')} />
        <path d="M486,258 L470,352 M522,258 L506,352" style={stroke('stair', 4, { strokeLinecap: 'round' })} />
        <path d="M483,276 H519 M480,296 H516 M477,316 H513 M474,336 H510" style={stroke('stair', 3)} />
        <circle cx="400" cy="263" r="6" style={fill('light')} />
        <rect x="560" y="257" width="24" height="5" style={fill('steel')} />
        <g style={{ fill: c('leaf-1'), stroke: c('seal-edge'), strokeWidth: 1.2 }}>
          <circle cx="206" cy="252" r="4" />
          <circle cx="262" cy="252" r="4" />
          <circle cx="400" cy="252" r="5" />
          <circle cx="446" cy="252" r="4" />
          <circle cx="572" cy="252" r="5" />
          <circle cx="604" cy="252" r="4" />
        </g>

        {/* An attached garage */}
        <polygon points="620,318 665,292 710,318" style={fill('roof')} />
        <rect x="624" y="316" width="82" height="80" style={fill('siding')} />
        <rect x="638" y="336" width="54" height="60" style={{ fill: c('footing'), stroke: c('steel'), strokeWidth: 2 }} />
        <path d="M638,351 H692 M638,366 H692 M638,381 H692" style={stroke('steel', 2)} />

        {/* The roof and its eaves */}
        <path d="M140,258 L400,110 L660,258" style={stroke('roof', 14, { strokeLinejoin: 'round', strokeLinecap: 'round' })} />
        <path d="M144,258 H182 M618,258 H656" style={stroke('roof', 5)} />
        <rect x="160" y="257" width="16" height="5" style={fill('steel')} />

        {/* A koala on the roof */}
        <g>
          <path d="M512,66 Q503,98 497,130" style={stroke('branch', 2.5)} />
          <g style={{ fill: ref('leaf') }}>
            <ellipse cx="516" cy="76" rx="9" ry="4" transform="rotate(-30 516 76)" />
            <ellipse cx="502" cy="88" rx="9" ry="4" transform="rotate(35 502 88)" />
            <ellipse cx="511" cy="102" rx="9" ry="4" transform="rotate(-25 511 102)" />
          </g>
          <ellipse cx="470" cy="124" rx="20" ry="24" style={fill('koala')} />
          <ellipse cx="474" cy="131" rx="10" ry="14" style={fill('koala-light')} />
          <ellipse cx="479" cy="147" rx="10" ry="5" style={fill('koala-dark')} />
          <circle cx="450" cy="80" r="12" style={fill('koala')} />
          <circle cx="483" cy="78" r="12" style={fill('koala')} />
          <circle cx="450" cy="80" r="6.5" style={fill('hatch-line')} />
          <circle cx="483" cy="78" r="6.5" style={fill('hatch-line')} />
          <circle cx="466" cy="94" r="19" style={fill('koala-face')} />
          <ellipse cx="468" cy="100" rx="5.5" ry="7.5" style={fill('roof')} />
          <circle cx="459" cy="91" r="2.3" style={fill('roof')} />
          <circle cx="477" cy="90" r="2.3" style={fill('roof')} />
          <path d="M484,118 Q494,112 500,104" style={stroke('koala-dark', 7, { strokeLinecap: 'round' })} />
        </g>

        {/* The work: a numbered marker on each spot */}
        {placeMarkers(markers).map((a) => {
          const on = hot === a.n;
          const look = MARKER[on ? hotLook : 'off'];
          return (
            <g key={a.n} data-marker={a.n} data-spot={a.spot} data-hot={on ? 'true' : undefined}>
              {a.leader ? <line x1={a.leader[0]} y1={a.leader[1]} x2={a.leader[2]} y2={a.leader[3]} style={{ stroke: c('leader'), strokeWidth: 2.5 }} /> : null}
              <circle cx={a.x} cy={a.y} r={R} style={{ fill: look.fill, stroke: look.edge, strokeWidth: on && hotLook === 'band' ? 4 : 3 }} />
              <text x={a.x} y={a.y + 1} textAnchor="middle" dominantBaseline="central" style={{ fill: look.number, font: '800 24px var(--f-num)' }}>
                {a.n}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
