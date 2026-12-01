// How the roof is drawn on the aerial photo, in one place for both renderers: the SVG on screen
// (app/field/measure/roof/RoofMap) and the canvas of the printed report (paintRoofMap in ./draw).
// Both take their colours and line widths from here, and both draw a line the same way (cased:
// the casing first, wider on each side, then the colour), so the screen and the paper cannot drift
// apart. Pure constants and arithmetic (draw.test.ts checks them against app/globals.css).
import type { EdgeType } from './lookup';

/**
 * The colours on the aerial photo (Daymark "Roof map colours"). Coloured lines on a photo can't
 * meet contrast by themselves, because lawn and shingles vary, so every line is drawn on an ink
 * casing, the way roads are drawn on maps, and each colour stands out from the casing. The same
 * values as the --e-* tokens in app/globals.css, which are the same in every theme (the photo is
 * a photo in dark mode too). Step and headwall flashing (not in DIRECTION.md) are --e-step and
 * --e-headwall: the old pink and green, kept apart from the others. The eave has its own blue, so
 * an eave is never taken for the white outline it runs along.
 */
export const MAP_COLORS = {
  /**
   * The casing under every line, and the face number discs (on paper): a face's number is white on
   * an ink disc; a face left out gets an ink-outlined white disc instead.
   */
  casing: '#0C0E10',
  /** The roof outline, the face numbers and the ring around their discs. */
  light: '#FFFFFF',
  /** Each edge type. A pitch break is also dashed (EDGE_INFO.break.dash). */
  edges: { ridge: '#FF453A', hip: '#FF9F0A', valley: '#2FD0FF', eave: '#6B8CFF', rake: '#C58BFF', step: '#FF7AD0', headwall: '#4CD07D', break: '#FFE14D' } satisfies Record<EdgeType, string>,
  /** Faces left out: ink shading under the white hatch. */
  leftOut: 'rgba(12,14,16,0.55)',
  /**
   * Faces of a part answered Garage, over the house: a lighter ink wash with a dotted white edge
   * (no hatch, which means left out), and a "Garage 520" pill: counted in the Garage area, not here.
   */
  garage: 'rgba(12,14,16,0.3)',
  hatch: 'rgba(255,255,255,0.8)',
  /** Each face counted, in the Insulation view: a faint white wash, so the faces read as parts. */
  faceFill: 'rgba(255,255,255,0.06)',
  /** The sides between faces, in the Insulation view. */
  faceSide: 'rgba(255,255,255,0.55)',
  /** A face picked out (tapped on the photo, or its row in the list), and a lower roof waiting for an answer. */
  mark: '#D4F53C',
} as const;

/** The colour of an edge type on the photo and in its key. */
export const edgeColor = (type: EdgeType): string => MAP_COLORS.edges[type];

/** A line on its casing: `width` of colour, with `casing` more of ink on each side. */
export interface LineStyle {
  width: number;
  casing: number;
}

/** The two strokes that draw a cased line: the casing (drawn first) and the colour on top. */
export const cased = (l: LineStyle) => ({ casing: l.width + 2 * l.casing, line: l.width });

/**
 * Line widths. On screen they are CSS pixels whatever the zoom (the SVG draws them with
 * non-scaling strokes). The Insulation view is calm: a thin outline on a thin casing and the faces'
 * sides as hairlines; the Edges view draws each edge a little heavier. On paper they are units of
 * the 640 photo frame for a picture about 3 inches wide.
 */
export const MAP_LINES = {
  screen: {
    outline: { width: 1.5, casing: 1.25 },
    edge: { width: 2.5, casing: 1.5 },
    /** The sides between faces (no casing). */
    side: 1,
    /** A face picked out, or a lower roof waiting for an answer (dashed). */
    mark: { width: 3, casing: 1.5 },
  },
  print: {
    outline: { width: 4, casing: 2 },
    edge: { width: 5.6, casing: 2.4 },
    hatch: 2,
    hatchGap: 11,
    /** A face number's disc radius, its font size and its ring. */
    label: 17,
    font: 19,
    ring: 3,
    /** Dashes (a pitch break) are this much longer on paper than on screen. */
    dash: 1.6,
  },
} as const satisfies { screen: { outline: LineStyle; edge: LineStyle; mark: LineStyle; side: number }; print: { outline: LineStyle; edge: LineStyle } & Record<string, unknown> };

/** The hatch on a face left out, on screen: a line this wide every this many pixels. */
export const SCREEN_HATCH = { width: 2, gap: 9 } as const;
