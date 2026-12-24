// The ticker along the bottom of the garage screen: what it says, and how it moves. Pure.
//
// Motion: every item is its own element on one long line that never ends. The next item starts where
// the one before it ends, so there is no seam where the list begins again and new data changes only
// what is still to come: an item already moving is never touched.

export type TickerKind = 'news' | 'job' | 'next' | 'week' | 'message';
export interface TickerItem {
  /** The same words have the same id: a job whose status changed is a new item. */
  id: string;
  kind: TickerKind;
  text: string;
  /** A job's status, so the ticker can mark it as the cards do. */
  status?: 'scheduled' | 'in_progress' | 'done';
}

/** How many of the day's items run between two messages. */
export const ITEMS_PER_MESSAGE = 4;

/** One round of the ticker: news first, then the day; a message after every four, each at least once. */
export function tickerRound(items: readonly TickerItem[], messages: readonly TickerItem[]): TickerItem[] {
  const out: TickerItem[] = [];
  let m = 0;
  items.forEach((item, i) => {
    out.push(item);
    if ((i + 1) % ITEMS_PER_MESSAGE === 0 && messages.length) out.push(messages[m++ % messages.length]!);
  });
  while (m < messages.length) out.push(messages[m++]!);
  return out;
}

/** The item after `last` in the round there is now: a job that left, or whose status changed, is not said again. */
export function nextItem(round: readonly TickerItem[], at: number): { item: TickerItem; at: number } | null {
  if (!round.length) return null;
  const i = at >= round.length || at < 0 ? 0 : at;
  return { item: round[i]!, at: i + 1 };
}

/** Where to go on in a new round after `lastId`: the item after it, or the start when it is gone. */
export function positionAfter(round: readonly TickerItem[], lastId: string | null, at: number): number {
  if (lastId === null) return 0;
  if (at > 0 && round[at - 1]?.id === lastId) return at;
  const i = round.findIndex((x) => x.id === lastId);
  return i < 0 ? 0 : i + 1;
}

export interface Placed {
  /** Where the item's left edge is at time 0 of the line, in pixels: it moves left by `speed` a second. */
  x: number;
  width: number;
}

/** Where the next item starts: right behind the last one, or at the right edge when the line ran dry. */
export function placeNext(last: Placed | null, nowMs: number, speed: number, viewWidth: number, width: number): Placed {
  const travelled = (nowMs / 1000) * speed;
  const edge = viewWidth + travelled;
  return { x: last ? Math.max(edge, last.x + last.width) : edge, width };
}

/** True when the end of the last item is near enough to the right edge that the next one is needed. */
export function needsNext(last: Placed | null, nowMs: number, speed: number, viewWidth: number, ahead: number): boolean {
  if (!last) return true;
  return last.x + last.width - (nowMs / 1000) * speed < viewWidth + ahead;
}
