// The chosen option's lines as the customer's proposal page lists them under the house drawing
// (app/q/[token]): each line of work numbered from 1 in the quote's own order, on the spot of the house
// its area and words name (lib/jobs/workSpots.ts reads "Attic" + "Blown Cellulose to R-49 ..." as the
// attic, "Basement rim joist" + "Closed-Cell Spray Foam ..." as the rim joists); a job line (travel and
// setup, a minimum job charge, a price change: the pricing writes them with no area) has no number and
// no spot. A line of work whose area and words name no place the drawing has (a commercial area, a
// shop office, a warehouse mezzanine) keeps its number, with no marker: the area says where, so the
// material never does (workSpot's { fromMaterial: false }: a commercial area's "Blown Fiberglass to R-30"
// is not the attic's, in any option).
//
// It only reads the quote's items (hard rule 1): the same words, the same amounts, the same order.
// Nothing is renamed, added up or left out. Pure; the page runs it in the customer's browser too.
import { houseLegend, spotMarkers, type LegendChip, type LegendLine, type SpotMarker } from '@/lib/house/markers';
import { spotTitle, workSpot, type SpotRules } from '@/lib/jobs/workSpots';
import type { QuoteOptionDoc } from './model';

type Item = QuoteOptionDoc['items'][number];

/** A quote line's part is its area, which says where: the material alone never puts it on a spot. */
const AREA_SAYS_WHERE: SpotRules = { fromMaterial: false };

export interface QuoteWorkLine extends LegendLine {
  /** Work (numbered, on a spot when its words say one), or a job line (travel, minimum, a price change). */
  kind: 'work' | 'job';
  /** The area the line is for, as the quote names it; null for a job line. */
  area: string | null;
  /** The quote's own words for the line. */
  description: string;
  /** The quote's own amount for the line (a price change can be negative). */
  price: number;
}

/**
 * A job line: one the pricing marks travel, minimum or adjustment, or (a quote sent before lines had a
 * kind, when every line was work) one with no area.
 */
const isJobLine = (i: Item): boolean => (i.kind !== undefined && i.kind !== 'work') || !i.areaName?.trim();

/** The option's lines, numbered and placed. */
export function quoteWorkLines(items: readonly Item[]): QuoteWorkLine[] {
  let n = 0;
  return items.map((i, at): QuoteWorkLine => {
    const area = i.areaName?.trim() || null;
    if (isJobLine(i)) return { key: `i${at}`, n: null, kind: 'job', area: null, description: i.description, price: i.price, spot: null, spotName: null, title: i.description };
    return {
      key: `i${at}`,
      n: ++n,
      kind: 'work',
      area,
      description: i.description,
      price: i.price,
      spot: workSpot(area, i.description, AREA_SAYS_WHERE),
      spotName: spotTitle(area, i.description, AREA_SAYS_WHERE),
      // A line off the drawing is named in the legend by its area ("Commercial area"), its words being long.
      title: area ?? i.description,
    };
  });
}

/** The option's lines with the drawing's markers and its legend. */
export function quoteHouse(items: readonly Item[]): { lines: QuoteWorkLine[]; markers: SpotMarker[]; legend: LegendChip[] } {
  const lines = quoteWorkLines(items);
  const markers = spotMarkers(lines);
  return { lines, markers, legend: houseLegend(lines, markers) };
}
