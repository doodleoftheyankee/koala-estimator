// Small rules of the garage screen's picture, apart from React so they can be tested. Pure.
import { weekday, type GarageBoard, type GarageCard } from './board';

/**
 * The cards in the places they have now: a job that changed stays where it is while its page is up, one
 * that left goes, a new one comes last. The board's own order comes back at the next page change.
 */
export function keepPlaces(shown: readonly string[], cards: readonly GarageCard[]): GarageCard[] {
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const kept = shown.flatMap((k) => byKey.get(k) ?? []);
  const there = new Set(shown);
  return [...kept, ...cards.filter((c) => !there.has(c.key))];
}

/** How a page of cards is laid out: few jobs get big cards. */
export type Layout = 'one' | 'two' | 'four' | 'six';
export function layoutFor(cards: number): Layout {
  return cards <= 1 ? 'one' : cards === 2 ? 'two' : cards <= 4 ? 'four' : 'six';
}

/** A time as it is drawn: a long window ("8:30–10:30 AM") in two lines, so the name beside it has room. */
export function timeLines(time: string): string[] {
  const dash = time.indexOf('–') + 1;
  return time.length > 8 && dash > 0 ? [time.slice(0, dash), time.slice(dash)] : [time];
}

/** How many letters of a last name fit on one line at full size: with no time beside it, a short one, a long window. */
const NAME_FITS = { one: [17, 12, 12], two: [29, 22, 22], four: [15, 12, 12], six: [21, 13, 12], few: [15, 12, 12], wide: [19, 12, 12], row: [14, 14, 14] } as const;
/**
 * A title that is drawn smaller, on two lines: a street ("1907 Old Brickmore Pike", when no last name leads),
 * and a last name of several parts where it does not fit on one. (One long word cannot take two lines.)
 */
export function longTitle(title: string, where: keyof typeof NAME_FITS, time: string | null): boolean {
  if (title.length <= 12 || !/[\s-]/.test(title)) return false;
  return /\d/.test(title) || title.length > NAME_FITS[where][!time ? 0 : timeLines(time).length > 1 ? 2 : 1];
}

/** What to load: five lines at most, the last one "+n more" when there are more. */
export const LOAD_LINES = 5;
/**
 * How many of the next day's jobs the panel beside the cards names; the rest are its "+n more" line (one
 * line is worth more as a job than as "+1 more"). The heights are garage.module.css's, in the picture's units.
 */
export function nextRows(jobs: number, load: GarageBoard['load'], week: boolean): number {
  const [row, more] = [97, 62];
  let space = (week ? 5 : 7) * row;
  if (load) {
    const lines = load.lines.length > LOAD_LINES ? (LOAD_LINES - 1) * 52 + 42 : load.lines.length * 52;
    // The rail, less the gap, this panel's title and border, and the load panel.
    space = 786 - 22 - 64 - (80 + lines + (load.signedOnly ? 42 : 0));
  }
  return jobs * row <= space ? jobs : Math.floor((space - more) / row);
}

/** "Today's jobs"; with a board of a day that is over (no internet past midnight), "Thursday's jobs". */
export function boardTitle(boardDay: string, today: string): string {
  return boardDay === today ? 'Today’s jobs' : `${weekday(boardDay)}’s jobs`;
}

/** Where the whole picture sits, step by step: a small slow walk, so no edge burns into the panel. */
export const SHIFT_MS = 3 * 60_000;
const STEPS = [
  [0, 0],
  [4, 2],
  [6, 0],
  [4, -3],
  [0, -5],
  [-4, -3],
  [-6, 0],
  [-4, 3],
  [0, 5],
] as const;
export const shiftAt = (step: number): readonly [number, number] => STEPS[step % STEPS.length]!;

/** What an answer of the server means: anything but Koala's own words is an error, never "off". */
export function readAnswer(status: number, body: unknown): 'on' | 'off' | 'error' {
  const b = body as { state?: unknown; board?: { day?: unknown; cards?: unknown } } | null;
  if (status === 404 && b?.state === 'off') return 'off';
  if (status === 200 && b?.state === 'on' && typeof b.board?.day === 'string' && Array.isArray(b.board.cards)) return 'on';
  return 'error';
}
