// Whether the printed proposal's band (ProposalPrint.tsx) is the paper's cover page. On paper
// (app/globals.css, @media print) the cover is one Letter page at most: the band is no taller than the
// page inside its margins, and the house drawing gives up height to whatever else the band holds (a
// legend of several rows, a customer's name or address on two lines, the franchise's details under its
// logo), down to 2in. The band is a cover whenever that leaves the drawing its 2in: the rest of this
// band (its own words, as long as they are) and its legend are worked out at the paper's width, and
// what is left of the page is the drawing's. Only a legend too long for that is refused a cover: the
// band is then a heading, as with no house, its legend starts the next page whole (as long as it fits
// one) rather than leave a row or two of it under the drawing, and the work follows it there.
//
// The heights are worked out from the text itself at the paper's width: each letter at its width in
// the quiet register's fonts as Chromium lays them out (Atkinson Hyperlegible Next, its digits
// Archivo), lines broken where the browser breaks them (at spaces, after a hyphen, anywhere in a word
// longer than the line), each line a little short of full, and a margin on top: never less than
// Chromium lays the band out, and never a row of chips more. Pure: the server renders the page.
import { numberRuns, type LegendChip } from '@/lib/house/markers';

/** The page inside its half-inch margins: 7.5in by 10in, in CSS px (96 to the inch). */
export const PAGE_PX = { width: 720, height: 960 } as const;
/** The band's width inside its padding (2rem each side). */
export const BAND_PX = PAGE_PX.width - 2 * 32;
/** The legend is as wide as the band. */
export const PAPER_LEGEND_PX = BAND_PX;
/** The smallest the drawing gets on a cover: 2in. */
export const MIN_DRAWING_PX = 192;
/** Kept spare on a cover, over the heights worked out: about half a line of a chip's name. */
export const COVER_SPARE_PX = 12;

// Each character's width at 1px, in thousandths of an em: the printable ASCII characters (space to
// tilde) in the quiet register's text, at the weights the band uses (600: the legend and the contact
// line; 800: the customer's name and the company; lighter text is counted at 800 too, generously).
// Measured in Chromium with the app's fonts; a letter with an accent counts as its letter, and any other
// character as a full em.
const ASCII_600 = [
  303, 298, 362, 730, 604, 953, 727, 195, 324, 324, 485, 598, 252, 369, 253, 314, 575, 576, 576, 576, 577, 575, 576, 567, 576, 575, 253, 253, 564, 617, 564, 526, 780, 683, 634, 639, 683, 589, 562, 711,
  699, 415, 546, 654, 548, 848, 710, 737, 617, 747, 639, 604, 607, 687, 646, 885, 666, 662, 615, 333, 424, 344, 573, 391, 274, 544, 587, 490, 586, 555, 359, 582, 565, 285, 284, 536, 294, 870, 565, 569,
  587, 591, 377, 497, 360, 559, 532, 746, 545, 522, 492, 370, 249, 370, 543,
];
const ASCII_800 = [
  330, 315, 430, 820, 618, 993, 726, 234, 351, 351, 486, 595, 299, 377, 300, 332, 625, 625, 625, 625, 626, 625, 625, 616, 625, 625, 300, 300, 577, 611, 577, 577, 784, 725, 659, 654, 700, 613, 574, 731,
  709, 434, 585, 681, 558, 878, 733, 756, 647, 766, 668, 618, 640, 688, 687, 910, 713, 719, 624, 352, 464, 352, 596, 412, 310, 561, 613, 507, 612, 576, 403, 610, 585, 326, 302, 587, 337, 899, 585, 591,
  613, 612, 415, 526, 398, 580, 585, 789, 589, 578, 527, 400, 266, 400, 529,
];
const OTHER: Readonly<Record<string, readonly [number, number]>> = { '’': [259, 285], '‘': [259, 285], '“': [430, 470], '”': [430, 470], '–': [502, 497], '—': [830, 834], '·': [277, 318] };
type Weight = 600 | 800;
const charEm = (c: string, weight: Weight): number => {
  const code = c.charCodeAt(0);
  if (code >= 32 && code < 127) return (weight === 800 ? ASCII_800 : ASCII_600)[code - 32]! / 1000;
  const other = OTHER[c];
  return other ? other[weight === 800 ? 1 : 0] / 1000 : 1;
};
/** A text as its letters: an accented letter as its plain letter (its accent takes no width). */
const lettersOf = (text: string) => [...text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')];
const widthOf = (text: string, px: number, weight: Weight) => lettersOf(text).reduce((w, c) => w + charEm(c, weight), 0) * px;

/** A line is counted this full at most: kerning, rounding and the browser's own choices of where to break never leave it fuller. */
const FILL = 0.97;

/**
 * How many lines a text takes in a box `width` px wide: broken at its spaces and after a hyphen that
 * a letter follows (never before a number, as the browser), and a word longer than the line anywhere
 * in it (overflow-wrap: anywhere). With the widest line it takes, for a box that is only as wide as it.
 */
export function textLines(text: string, px: number, width: number, weight: Weight): { lines: number; widest: number } {
  const room = width * FILL;
  const space = charEm(' ', weight) * px;
  let lines = 1;
  let x = 0;
  let widest = 0;
  const newLine = () => {
    widest = Math.max(widest, x);
    lines += 1;
    x = 0;
  };
  for (const word of text.split(/[ \t\r\n]+/).filter(Boolean)) {
    word.split(/(?<=-)(?=[^\d-])/).forEach((piece, i) => {
      const w = widthOf(piece, px, weight);
      const gap = i === 0 && x > 0 ? space : 0;
      if (x + gap + w <= room) {
        x += gap + w;
        return;
      }
      if (x > 0) newLine();
      if (w <= room) {
        x = w;
        return;
      }
      for (const c of lettersOf(piece)) {
        const cw = charEm(c, weight) * px;
        if (x > 0 && x + cw > room) newLine();
        x += cw;
      }
    });
  }
  return { lines, widest: Math.max(widest, x) };
}

// A chip as HouseLegend draws it (components/house/HouseLegend.tsx): padding 6 px left and 12 px right,
// 8 px between its numbers and its name, 6 px above and below; badges 26 px, 4 px apart, in a column at
// most 7.25rem wide; its name at 15 px (weight 600) on 22.5 px lines. Chips sit 8 px apart, in rows 8 px apart.
const FRAME = 6 + 8 + 12;
const PAD_Y = 12;
const BADGE = 26;
const BADGE_GAP = 4;
const NUMBERS_MAX = 116;
const NAME_PX = 15;
const NAME_LINE = 22.5;
const GAP = 8;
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
  // Its name's width, and a pixel for the browser's rounding (kerning only ever takes width off).
  const name = widthOf(chip.label, NAME_PX, 600) + 1;
  // A name wider than the rest of the row wraps inside its chip, and the chip takes the whole row.
  const room = PAPER_LEGEND_PX - FRAME - numbers;
  const nameLines = name <= room ? 1 : Math.max(2, textLines(chip.label, NAME_PX, room, 600).lines);
  return { w: nameLines === 1 ? FRAME + numbers + name : PAPER_LEGEND_PX, h: PAD_Y + Math.max(lines * BADGE + (lines - 1) * BADGE_GAP, nameLines * NAME_LINE) };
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

/** The band's own words, as ProposalPrint prints them. */
export interface BandWords {
  /** The franchise's name and its contact line beside the logo; null for both when its settings could not be read. */
  company: string | null;
  contact: string | null;
  customer: string;
  address: string | null;
  /** "ServiceMinder proposal 70001 · Accepted November 28, 2026". */
  number: string;
}

// The band besides its words and its drawing (ProposalPrint.tsx, at the paper's width): its padding
// (24 px above, 28 below), the logo's plate (56 px and 8 px each side), the title 20 px under it (40 px
// on 1.05 lines), the customer 8 px under that and the number 8 px under the customer, the drawing's
// 24 px and the legend's 14 px margins. A line of the customer's or the address (17 px) is 25.5 px, of
// the number (15 px) 22.5 px; the company (17 px) 25.5 px and the contact line (14.5 px) 21.75 px.
const BAND_FRAME = 24 + 28 + 20 + 42 + 8 + 8 + 24 + 14;
const LOGO_ROW = 56 + 2 * 8;
/** The widest logo's plate: its image 10rem at most, and 14 px each side. */
const LOGO_PLATE = 160 + 2 * 14;
const ROW_GAP = 16;
const TEXT_LINE = 25.5;
const NUMBER_LINE = 22.5;
const CONTACT_LINE = 21.75;

/** The band's height on Letter paper without its drawing and legend: its own words, as long as they are. */
export function bandRestOnPaper(words: BandWords): number {
  const lines = (text: string | null, px: number, width = BAND_PX) => (text ? textLines(text, px, width, 800) : { lines: 0, widest: 0 });
  // The franchise's name and contact line sit beside the logo when they fit there on one line each,
  // else under it, as wide as the band.
  let logoRow = LOGO_ROW;
  if (words.company || words.contact) {
    const beside = BAND_PX - LOGO_PLATE - ROW_GAP;
    const company = lines(words.company, 17);
    const contact = lines(words.contact, 14.5);
    const fits = company.lines <= 1 && contact.lines <= 1 && Math.max(company.widest, contact.widest) <= beside * FILL;
    const block = (c: number, k: number) => c * TEXT_LINE + k * CONTACT_LINE;
    logoRow = fits ? Math.max(LOGO_ROW, block(company.lines, contact.lines)) : LOGO_ROW + ROW_GAP + block(company.lines, contact.lines);
  }
  const customer = lines(`For ${words.customer}`, 17).lines + lines(words.address, 17).lines;
  return BAND_FRAME + logoRow + customer * TEXT_LINE + Math.max(1, lines(words.number, 15).lines) * NUMBER_LINE;
}

/** The tallest legend a cover of this band holds: the page, less the rest of the band, a 2in drawing and the spare. */
export function coverLegendRoom(words: BandWords): number {
  return PAGE_PX.height - bandRestOnPaper(words) - MIN_DRAWING_PX - COVER_SPARE_PX;
}

/** The band is the paper's cover: the house is drawn, and its legend leaves the drawing its 2in on one page. */
export function bandIsCover(markers: readonly unknown[], legend: readonly LegendChip[], words: BandWords): boolean {
  return markers.length > 0 && legendHeightOnPaper(legend) <= coverLegendRoom(words);
}
