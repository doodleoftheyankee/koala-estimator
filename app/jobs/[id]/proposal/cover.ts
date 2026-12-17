// Whether the printed proposal's band (ProposalPrint.tsx) is the paper's cover page. On paper
// (app/globals.css, @media print) the cover is one Letter page at most: the band is no taller than the
// page inside its margins, and the house drawing gives up height to whatever else the band holds (a
// legend of several rows, a customer's name or address on two lines), down to 2in. A legend so long
// that a cover could not hold it with that drawing is never made one: the band is then a heading, as
// with no house, its legend runs on to the next page and the work follows it there.
//
// The legend's height on paper is worked out from its chips at the paper's width, generously (a
// little wider letters than the font's, a name's last line never full), so a legend a cover cannot hold
// is never taken for one that it can. Pure: the server renders the page.
import { numberRuns, type LegendChip } from '@/lib/house/markers';

/** The legend's width on Letter paper: 7.5in inside the half-inch margins, less the band's 2rem each side. */
export const PAPER_LEGEND_PX = 720 - 2 * 32;
/**
 * The tallest legend a cover holds, in CSS px (96 to the inch). The page inside its margins is 960 px; the
 * rest of the band (its padding, the logo row, the title, the customer and address, the proposal's
 * number, the drawing's top margin) takes about 300 px, or 400 px with a name and an address on two lines
 * each, and the drawing at least 2in (192 px): 300 px for the legend leaves the band room to spare.
 */
export const COVER_LEGEND_PX = 300;

// A chip as HouseLegend draws it (components/house/HouseLegend.tsx): padding 6 px left and 12 px right,
// 8 px between its numbers and its name, 6 px above and below; badges 26 px, 4 px apart, in a column at
// most 7.25rem wide; its name at 15 px on 22.5 px lines. Chips sit 8 px apart, in rows 8 px apart.
const FRAME = 6 + 8 + 12;
const PAD_Y = 12;
const BADGE = 26;
const BADGE_GAP = 4;
const NUMBERS_MAX = 116;
const NAME_LINE = 22.5;
const GAP = 8;
/** A letter of a name at 15 px: a little wider than the font's average (about 7 px), so long names are never under-counted. */
const LETTER = 8;
/** A run of numbers ("1–12") in a pill: its 8 px padding each side and a numeral's width (about 9 px) per character. */
const runWidth = (from: number, to: number) => (from === to ? BADGE : Math.max(BADGE, 16 + 9 * `${from}–${to}`.length));

/** One chip's width and height on paper. */
function chipSize(chip: LegendChip): { w: number; h: number } {
  let lines = 1;
  let line = 0;
  let numbers = 0;
  for (const r of numberRuns(chip.numbers)) {
    const w = runWidth(r.from, r.to);
    if (line && line + BADGE_GAP + w > NUMBERS_MAX) {
      lines += 1;
      line = w;
    } else line += (line ? BADGE_GAP : 0) + w;
    numbers = Math.max(numbers, line);
  }
  const name = LETTER * chip.label.length;
  // A name wider than the row wraps inside its chip; words leave a line short of full, so count each line 85% full.
  const room = PAPER_LEGEND_PX - FRAME - numbers;
  const nameLines = name <= room ? 1 : Math.ceil(name / (room * 0.85));
  return { w: Math.min(PAPER_LEGEND_PX, FRAME + numbers + name), h: PAD_Y + Math.max(lines * BADGE + (lines - 1) * BADGE_GAP, nameLines * NAME_LINE) };
}

/** The legend's height on Letter paper, its chips wrapping into rows as the browser lays them out. */
export function legendHeightOnPaper(legend: readonly LegendChip[]): number {
  let height = 0;
  let row: { w: number; h: number } | null = null;
  for (const chip of legend) {
    const c = chipSize(chip);
    if (row && row.w + GAP + c.w <= PAPER_LEGEND_PX) row = { w: row.w + GAP + c.w, h: Math.max(row.h, c.h) };
    else {
      if (row) height += row.h + GAP;
      row = { ...c };
    }
  }
  return row ? height + row.h : 0;
}

/** The band is the paper's cover: the house is drawn, and its legend leaves the drawing room on one page. */
export function bandIsCover(markers: readonly unknown[], legend: readonly LegendChip[]): boolean {
  return markers.length > 0 && legendHeightOnPaper(legend) <= COVER_LEGEND_PX;
}
