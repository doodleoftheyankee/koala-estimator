// What a line of work sold in ServiceMinder is called on a screen the customer or the crew reads: the
// crew's field tech sheet (lib/jobs/techSheet.ts) and the printed proposal (lib/proposals/print.ts),
// alike. A ticket's part says what the office's price list calls it ("Sales", "Closed Cell 2" LP"); a
// line under a catch-all part ("Sales": it says nothing) is titled by what it is, its spot's name when
// that says the work ("Bath fans", "Attic insulation"; never for taking the old insulation out), else
// the first clause of its words; a line under a part two lines share (which says the work, not where)
// by its place ("Rim joists", "Crawl space"); either way the line's words when another line already has
// that name. The ticket's part is kept beside it (ticketAs: "On the ticket as Sales"). The same lines,
// words and amounts: only the heading. Pure.
import { isCatchAllPart } from './crewPrices';
import { QUANTITY_IN_WORDS } from '@/lib/proposals/scope';
import { PLACE_LABELS, spotTitle, spotWords, type WorkSpot } from './workSpots';

const QUANTITY = new RegExp(`\\s*${QUANTITY_IN_WORDS.source}`, 'gi');

/** A line's words as a title: its first clause, with no amount ("Weatherstrip the front door"); null with none. */
export function wordsTitle(words: string | null): string | null {
  const first = (words ?? '').split(/[,;:]|\.(?:\s|$)/)[0]!.replace(QUANTITY, '').replace(/\s+/g, ' ').trim();
  return first ? first[0]!.toUpperCase() + first.slice(1) : null;
}

/** What titling needs of a line: its title (the ticket's part, to start), what the ticket calls it, its words, its spot, and whether it is crossed out. */
export interface TitledLine {
  title: string;
  ticketAs: string | null;
  words: string | null;
  spot: WorkSpot | null;
  struck: boolean;
}

/**
 * Titles the lines under a ticket's catch-all part, or under a part two lines to do share, by what
 * they are (see the top); a line crossed out keeps its part. Each renamed line keeps its part as
 * ticketAs; the others are as they were.
 */
export function titleLines<D extends TitledLine>(drafts: readonly D[]): D[] {
  const same = (t: string) => spotWords(t);
  const todo = drafts.filter((d) => !d.struck);
  const catchAll = drafts.map((d) => !d.struck && isCatchAllPart(d.title));
  const shared = drafts.map((d, i) => !d.struck && !catchAll[i] && todo.filter((o) => same(o.title) === same(d.title)).length > 1);
  // The name each line would take from its spot (null: none that says it).
  const name = drafts.map((d, i) => (catchAll[i] ? spotTitle(d.title, d.words) : shared[i] && d.spot ? PLACE_LABELS[d.spot] : null));
  const renames = drafts.map((d, i) => (catchAll[i] || shared[i]) && (name[i] !== null || wordsTitle(d.words) !== null));
  // What each line would be called: a line kept as it is, by its own title.
  const called = drafts.map((d, i) => (renames[i] ? (name[i] ?? null) : d.title));
  return drafts.map((d, i) => {
    if (!renames[i]) return d;
    const label = name[i] ?? null;
    const taken = label !== null && called.some((t, j) => j !== i && t !== null && same(t) === same(label));
    const title = (label && !taken ? label : wordsTitle(d.words)) ?? label ?? d.title;
    return title === d.title ? d : { ...d, title, ticketAs: d.title };
  });
}
