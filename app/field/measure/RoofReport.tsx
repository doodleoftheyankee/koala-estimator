'use client';
// The printed roof takeoff: one letter page, on paper colours, put straight onto <body> so that in
// print it is the only thing shown (app/globals.css hides the rest of the app while it is there).
// It is made only for paper (P1-G): nothing of it is on the page until a print, so a face toggle
// never renders it or paints its photo. Print in the ⋯ menu (readyForPaper) puts it on with the
// house's numbers as they are then and waits for its photo before the print dialog; the browser's
// own print (beforeprint, which can't wait) puts it on at once, painting the photo from the copy
// already loaded. After the print (afterprint) it goes again. The aerial photo is painted with the
// outline, the edges and the face numbers onto a canvas and kept as an image, because a page's own
// drawing doesn't always print.
// Daymark on paper: ink on white (print is always the Day theme), gauge numerals for the numbers,
// sign labels for the heads, and the photo's lines on their ink casing, as on screen.
import { memo, useEffect, useRef, useState, type Ref } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { pitchText, roundFt, roundSqft, type EdgeType, type RoofResult } from '@/lib/roof/lookup';
import { buildingsText, COMPANY, EDGES_NOT_MEASURED, oneDecimal, overhangUsed, REPORT_FOOTER, reportFaceColumns, squaresLabel, type TakeoffData, type TakeoffFace } from '@/lib/roof/roofing';
import { checkedWords } from '@/lib/roof/insulation';
import { edgeColor, edgeLine, MAP_COLORS, mapShapes, paintRoofMap, satelliteUrl } from '@/lib/roof/draw';
import { num } from '@/lib/format';

const comma = (n: number) => num(n);
const sqft = (n: number | null) => (n === null ? '–' : `${comma(roundSqft(n))} sq ft`);
/** The printed photo is 960 pixels square: sharp at about 3 inches wide. */
const PHOTO_PX = 960;

/** What the report shows: the house's numbers, its lookup and the faces left out, as they are when it is printed. */
export interface ReportSource {
  data: TakeoffData;
  result: RoofResult;
  excluded: readonly number[];
}

/** A satellite photo, loading or loaded, once per house (the map shows the same one, so it usually comes from the browser's cache). */
interface Photo {
  img: HTMLImageElement;
  state: 'loading' | 'loaded' | 'failed';
  loaded: Promise<HTMLImageElement | null>;
}
const photos = new Map<string, Photo>();
function satellitePhoto(url: string): Photo {
  const had = photos.get(url);
  if (had) return had;
  const img = new Image();
  const photo: Photo = { img, state: 'loading', loaded: Promise.resolve(null) };
  photo.loaded = new Promise((resolve) => {
    img.onload = () => {
      photo.state = 'loaded';
      resolve(img);
    };
    img.onerror = () => {
      photo.state = 'failed';
      resolve(null);
    };
  });
  img.src = url;
  // A few houses at most.
  if (photos.size >= 4) photos.delete(photos.keys().next().value!);
  photos.set(url, photo);
  return photo;
}

/** Everything the painted photo depends on (Google's own photo too, contract 1.3, when the lookup brought one). */
const photoKey = (s: ReportSource) => `${satelliteUrl(s.result)}|${s.result.photo ? `${s.result.photo.src.length}:${s.result.photo.src.slice(-24)}` : ''}|${s.result.edges.length}|${s.excluded.join(',')}`;

/** Google's own photo of the house (contract 1.3), loading or loaded, or null when the lookup brought none. */
const ownPhoto = (s: ReportSource): Photo | null => (s.result.photo ? satellitePhoto(s.result.photo.src) : null);

/**
 * The photo with the outline, edges and face numbers painted on, as an image; null when the browser
 * won't let us copy it. Google's own photo (`own`) is painted where it sits, over the map photo,
 * under the lines.
 */
function paintPhoto(s: ReportSource, img: HTMLImageElement | null, own: HTMLImageElement | null = null): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = PHOTO_PX;
  const g = canvas.getContext('2d');
  if (!g) return null;
  // The face numbers in the app's number face (Archivo).
  const font = getComputedStyle(document.body).getPropertyValue('--f-num').trim() || undefined;
  paintRoofMap(g, PHOTO_PX, mapShapes(s.result, s.excluded), img, { font, photo: own });
  try {
    return canvas.toDataURL('image/jpeg', 0.86);
  } catch {
    // A photo the browser won't let us copy: the report goes without it.
    return null;
  }
}

/** The report on screen's way to get onto paper (one takeoff is on screen at a time). */
let getReady: (() => Promise<void>) | null = null;

/**
 * Print in the ⋯ menu, before window.print(): puts the report on the page with the house's numbers
 * as they are now and its photo painted (and decoded), so the print dialog captures all of it.
 * Nothing to wait for when no report is on screen.
 */
export async function readyForPaper(): Promise<void> {
  await getReady?.();
}

/**
 * The report's numbers beside the photo, in pairs: the insulation numbers first, the roofing ones
 * (kept for the roofer), the main pitch, then gable-end walls, rim joist and baffles (P1-F). Three
 * more cells is one more row, which the photo beside them has room for: a 24-face house still
 * prints on one page.
 */
export function reportNumbers(data: TakeoffData): Array<[string, string, boolean?]> {
  const n = data.insulation;
  return [
    ['Attic floor', sqft(data.atticFloorSqft), true],
    ['Roof surface', sqft(data.roofSqft), true],
    ['Roof deck over the attic (spray foam)', sqft(data.deckSqft)],
    ['Footprint (to the drip edge)', sqft(data.footprintSqft)],
    ['Wall run', data.wallRunFt === null ? '–' : `${comma(roundFt(data.wallRunFt))} ft${data.wallRunRough ? ' (rough)' : ''}`],
    ...(data.lowSlopeSqft > 0 ? [['Low slope (under 2/12, not shingles)', sqft(data.lowSlopeSqft)] as [string, string]] : []),
    [squaresLabel(data), data.squares === null ? '–' : oneDecimal(data.squares)],
    [`Order with ${data.wastePct}% waste`, data.order ? `${data.order.text} sq · ${comma(data.order.bundles)} bundles` : data.roofSqft !== null ? 'No shingle area' : '–'],
    ['Main pitch', data.mainPitch === null ? '–' : pitchText(data.mainPitch)],
    ['Gable-end walls', n.gableEnds === null ? '–' : n.gableEnds.count ? `${n.gableEnds.count} · ${sqft(n.gableEnds.sqft)}` : 'None'],
    [`Rim joist (${n.floors} ${n.floors === 1 ? 'floor' : 'floors'})`, n.rimFt === null ? '–' : `${comma(roundFt(n.rimFt))} ft`],
    [`Baffles (rafters ${n.rafterIn}" apart)`, n.baffles === null ? '–' : comma(n.baffles)],
  ];
}

/** The line under the numbers: how the attic floor was worked out, the attic vents, what is "about", and what was checked on site. */
export function reportNote(data: TakeoffData): string {
  const n = data.insulation;
  const others = buildingsText(data);
  const parts = [`Attic floor: ${data.atticNote}`, ...(others ? [`${others}.`] : []), 'Roof surface: every face along the slope, overhangs included.'];
  if (n.ventSqft) parts.push(`Attic vents (net free area): ${tenths(n.ventSqft.at150)} sq ft at 1/150, or ${tenths(n.ventSqft.at300)} sq ft at 1/300.`);
  if (n.gableEnds?.count || n.baffles) parts.push('Gable ends and baffles are about: from the roof edges.');
  const checked = checkedWords(data.checks);
  if (checked) parts.push(checked);
  return parts.join(' ');
}

const tenths = (v: number) => (Math.round(v * 10) / 10).toFixed(1);

/**
 * The report, only while printing. `read` gives the house's numbers as they are (it is stable, so a
 * face toggle doesn't render this); `photoUrl` is the house's satellite photo, loaded once here so
 * the browser's own print can paint it at once.
 */
export const RoofReport = memo(function RoofReport({ read, photoUrl }: { read: () => ReportSource | null; photoUrl: string }) {
  const [paper, setPaper] = useState<{ source: ReportSource; photo: string | null } | null>(null);
  const img = useRef<HTMLImageElement>(null);
  const painted = useRef<{ key: string; url: string | null } | null>(null);
  useEffect(() => {
    satellitePhoto(photoUrl);
  }, [photoUrl]);
  useEffect(() => {
    let live = true;
    const remember = (s: ReportSource, url: string | null) => {
      painted.current = { key: photoKey(s), url };
      return url;
    };
    const kept = (s: ReportSource) => (painted.current?.key === photoKey(s) ? painted.current : null);
    // Now, when the photo has loaded (undefined while it is still loading).
    const paintNow = (s: ReportSource): string | null | undefined => {
      const k = kept(s);
      if (k) return k.url;
      const p = satellitePhoto(satelliteUrl(s.result));
      const o = ownPhoto(s);
      if (p.state === 'loading' || o?.state === 'loading') return undefined;
      return remember(s, paintPhoto(s, p.state === 'loaded' ? p.img : null, o?.state === 'loaded' ? o.img : null));
    };
    const paintSoon = async (s: ReportSource) => {
      const k = kept(s);
      if (k) return k.url;
      const [loaded, own] = await Promise.all([satellitePhoto(satelliteUrl(s.result)).loaded, ownPhoto(s)?.loaded ?? Promise.resolve(null)]);
      await document.fonts?.ready;
      return remember(s, paintPhoto(s, loaded, own));
    };
    const ready = async () => {
      const source = read();
      if (!source) return;
      const photo = await paintSoon(source);
      if (!live) return;
      flushSync(() => setPaper({ source, photo }));
      await img.current?.decode().catch(() => undefined);
    };
    getReady = ready;
    const before = () => {
      const source = read();
      if (!source) return;
      const now = paintNow(source);
      flushSync(() => setPaper({ source, photo: now ?? null }));
      // Still loading: it follows (on paper only if the print waits; Print in the ⋯ menu does).
      if (now === undefined) void paintSoon(source).then((photo) => live && setPaper((p) => (p?.source === source ? { source, photo } : p)));
    };
    const after = () => setPaper(null);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      live = false;
      if (getReady === ready) getReady = null;
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, [read]);
  if (!paper) return null;
  return <ReportPaper {...paper.source} photo={paper.photo} imgRef={img} />;
});

/** The report itself, on <body>. */
function ReportPaper({ data, result, excluded, photo, imgRef }: ReportSource & { photo: string | null; imgRef: Ref<HTMLImageElement> }) {
  const shaded = result.faces.some((f) => excluded.includes(f.n));
  const nums = reportNumbers(data);
  const columns = reportFaceColumns(data.faces.length);
  const perColumn = Math.ceil(data.faces.length / columns);
  const faceTables = Array.from({ length: columns }, (_, i) => data.faces.slice(i * perColumn, (i + 1) * perColumn)).filter((f) => f.length);
  return createPortal(
    <div id="roof-report" className="roof-report" data-testid="roof-report">
      <header className="mb-2.5 border-b-[3px] border-solid border-ink pb-1.5">
        <p className="sign-label text-ink [--sign-size:8pt]">{COMPANY} · Roof takeoff</p>
        <h1 className="mt-0.5 text-[17pt] leading-tight font-extrabold tracking-[-0.01em] [overflow-wrap:anywhere]">{data.title}</h1>
        <p className="text-[8.5pt] text-ink-2">
          Looked up {data.lookedUp}. {data.photo}.
        </p>
      </header>

      <div className="roof-report-top mb-2.5 grid grid-cols-[3.1in_minmax(0,1fr)] items-start gap-4 [break-inside:avoid]">
        <figure className="m-0 space-y-1">
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element -- a painted data URL
            <img ref={imgRef} src={photo} alt="Aerial photo with the roof outline, the roof edges and the face numbers" className="block aspect-square w-full max-w-[3.1in] rounded-[4px] bg-frame" />
          ) : (
            <div className="flex aspect-square w-full max-w-[3.1in] items-center justify-center rounded-[4px] bg-draft-fill text-[8pt] text-ink-2">Aerial photo not loaded</div>
          )}
          <figcaption className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[7.5pt] text-ink-2">
            {result.outline.length ? <LegendItem color={MAP_COLORS.light} label="Outline" /> : null}
            {data.edges.map((e) => (
              <EdgeLegendItem key={e.type} type={e.type} label={e.label} />
            ))}
            {shaded ? (
              <span className="inline-flex items-center gap-1">
                <i
                  className="inline-block h-2 w-3 rounded-[1px]"
                  style={{ background: `repeating-linear-gradient(135deg, ${MAP_COLORS.light} 0 1.5px, ${MAP_COLORS.casing} 1.5px 4px)`, boxShadow: `0 0 0 1px ${MAP_COLORS.casing}` }}
                />
                Not over the attic
              </span>
            ) : null}
          </figcaption>
        </figure>
        <dl className="m-0 grid grid-cols-2 gap-x-3.5 gap-y-1.5">
          {nums.map(([label, value, big]) => (
            <div key={label} className="border-t border-solid border-line pt-0.5">
              <dt className="text-[8pt] text-ink-2">{label}</dt>
              <dd className={big ? 'gauge text-[24pt] leading-tight text-ink' : 'gauge-m text-[13pt] text-ink'}>{value}</dd>
            </div>
          ))}
          <div className="col-span-2 text-[7.5pt] text-ink-2">{reportNote(data)}</div>
        </dl>
      </div>

      {data.warnings.length ? (
        <div className="relative mb-2 overflow-hidden rounded-[4px] border border-solid border-ink py-1 pr-2 pl-3 text-[8pt] [break-inside:avoid]">
          <span aria-hidden className="hatch absolute inset-y-0 left-0 w-1.5" />
          <p className="font-extrabold">Check on site:</p>
          {data.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </div>
      ) : null}

      {data.faces.length ? (
        // Not kept in one piece: a long list carries on onto a second page instead of leaving a gap.
        <section className="mb-2">
          <h2 className="sign-label mb-1 text-ink [--sign-size:9.5pt]">Roof faces</h2>
          <div className="roof-report-faces grid items-start gap-x-3" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }} data-columns={columns}>
            {faceTables.map((faces) => (
              <FacesTable key={faces[0]!.n} faces={faces} compact={columns > 1} />
            ))}
          </div>
        </section>
      ) : null}

      {data.edgesMeasured ? (
        <div className="roof-report-two mb-2 grid grid-cols-2 gap-4 [break-inside:avoid]">
          <section>
            <h2 className="sign-label mb-1 text-ink [--sign-size:9.5pt]">Roof edges</h2>
            <table className="w-full border-collapse text-[8.5pt] tabular-nums">
              <thead>
                <tr className="border-b-2 border-solid border-ink text-left text-[7.5pt] tracking-wide text-ink-2 uppercase">
                  <th className="px-1 py-0.5 font-semibold">Edge</th>
                  <th className="px-1 py-0.5 text-right font-semibold">Feet</th>
                </tr>
              </thead>
              <tbody>
                {data.edges.map((e) => (
                  <tr key={e.type} className="border-b border-solid border-line">
                    <td className="px-1 py-0.5">{e.label}</td>
                    <td className="px-1 py-0.5 text-right">{comma(roundFt(e.ft))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-0.5 text-[7.5pt] text-ink-2">Along the slope.</p>
          </section>
          <section>
            <h2 className="sign-label mb-1 text-ink [--sign-size:9.5pt]">Materials</h2>
            <table className="w-full border-collapse text-[8.5pt] tabular-nums">
              <thead>
                <tr className="border-b-2 border-solid border-ink text-left text-[7.5pt] tracking-wide text-ink-2 uppercase">
                  <th className="px-1 py-0.5 font-semibold">Item</th>
                  <th className="px-1 py-0.5 font-semibold">From</th>
                  <th className="px-1 py-0.5 text-right font-semibold">Feet</th>
                </tr>
              </thead>
              <tbody>
                {data.materials.map((m) => (
                  <tr key={m.item} className="border-b border-solid border-line">
                    <td className="px-1 py-0.5">{m.item}</td>
                    <td className="px-1 py-0.5">{m.from}</td>
                    <td className="px-1 py-0.5 text-right">{comma(m.ft)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-0.5 text-[7.5pt] text-ink-2">Rounded up to the next foot. Estimates from aerial data: check on site before ordering.</p>
          </section>
        </div>
      ) : (
        <section className="mb-2">
          <h2 className="sign-label mb-1 text-ink [--sign-size:9.5pt]">Roof edges</h2>
          <p className="text-[8.5pt] text-ink-2">{EDGES_NOT_MEASURED}</p>
        </section>
      )}

      <footer className="mt-2.5 flex flex-wrap justify-between gap-3 border-t-2 border-solid border-ink pt-1 text-[9pt] font-bold">
        <span>{REPORT_FOOTER}</span>
        <span className="font-medium text-ink-2">
          {COMPANY} · Overhang used: {overhangUsed(data)}
        </span>
      </footer>
    </div>,
    document.body,
  );
}

/** One table of roof faces; `compact` (side by side) uses shorter words. */
function FacesTable({ faces, compact }: { faces: readonly TakeoffFace[]; compact: boolean }) {
  return (
    <table className={`w-full border-collapse tabular-nums ${compact ? 'text-[7.5pt]' : 'text-[8.5pt]'}`}>
      <thead>
        <tr className="border-b-2 border-solid border-ink text-left text-[7.5pt] tracking-wide text-ink-2 uppercase">
          <th className="px-1 py-0.5 font-semibold">Face</th>
          <th className="px-1 py-0.5 font-semibold">Pitch</th>
          <th className="px-1 py-0.5 font-semibold">{compact ? 'Faces' : 'Direction'}</th>
          <th className="px-1 py-0.5 text-right font-semibold">{compact ? 'Sq ft' : 'Sq ft (along the slope)'}</th>
          <th className="px-1 py-0.5 font-semibold">{compact ? 'Attic' : 'Over the attic'}</th>
        </tr>
      </thead>
      <tbody>
        {faces.map((f) => (
          <tr key={f.n} className="border-b border-solid border-line">
            <td className="px-1 py-0.5">{f.n}</td>
            <td className="px-1 py-0.5">
              {f.pitch}
              {f.lowSlope ? (compact ? ' low' : ' (low slope)') : ''}
            </td>
            <td className="px-1 py-0.5">{compact ? f.direction.replace(/^faces /, '') : f.direction}</td>
            <td className="px-1 py-0.5 text-right">{comma(roundSqft(f.sqft))}</td>
            <td className="px-1 py-0.5">{f.unanswered ? (compact ? '?' : 'Not answered') : f.overAttic ? 'Yes' : 'No'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <i className="inline-block h-1.5 w-3.5 rounded-sm" style={{ background: color, boxShadow: `0 0 0 1px ${MAP_COLORS.casing}` }} />
      {label}
    </span>
  );
}

/** An edge type in the key: a short piece of its line as the photo is painted (colour, and dashes or weight). */
function EdgeLegendItem({ type, label }: { type: EdgeType; label: string }) {
  const line = edgeLine(type, { width: 2, casing: 1 });
  return (
    <span className="inline-flex items-center gap-1">
      <svg aria-hidden width={20} height={8} viewBox="0 0 20 8" className="shrink-0">
        <line x1={2} y1={4} x2={18} y2={4} stroke={MAP_COLORS.casing} strokeWidth={line.casing} strokeLinecap="round" />
        <line x1={2} y1={4} x2={18} y2={4} stroke={edgeColor(type)} strokeWidth={line.line} strokeDasharray={line.dash?.join(' ')} strokeLinecap={line.cap} />
      </svg>
      {label}
    </span>
  );
}
