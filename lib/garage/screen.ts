// Small rules of the garage screen's picture, apart from React so they can be tested. Pure.
import { weekday, type GarageCard } from './board';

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
