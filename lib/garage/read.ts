import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { hashQuoteToken, isWellFormedToken } from '@/lib/quotes/token';
import { buildBoard, type GarageBoard } from './board';
import { buildId } from './refresh';
import { garageReadSchema } from './wire';

/** off: not a link that works now (never made, replaced or turned off: all the same). down: Koala could not look. */
export type GarageAnswer = { state: 'on'; board: GarageBoard } | { state: 'off' } | { state: 'down' };

/**
 * The board for a link's code. One database call (garage_screen_read), with the server's own key: it
 * reads what Koala already has, and starts no ServiceMinder update and no lookup. Neither the code nor
 * the board is ever logged.
 */
export async function readGarageScreen(token: string, now = new Date()): Promise<GarageAnswer> {
  if (!isWellFormedToken(token)) return { state: 'off' };
  try {
    const { data, error } = await createAdminClient({ retry: false }).rpc('garage_screen_read', { p_token_hash: hashQuoteToken(token) }).abortSignal(AbortSignal.timeout(12_000));
    if (error) {
      console.error('garage screen: the read failed', error.code);
      return { state: 'down' };
    }
    const read = garageReadSchema.safeParse(data);
    if (!read.success) {
      console.error('garage screen: an answer of another shape', read.error.issues.slice(0, 3).map((i) => `${i.code} at ${i.path.join('.')}`));
      return { state: 'down' };
    }
    return read.data.on ? { state: 'on', board: buildBoard(read.data, now, buildId(process.env)) } : { state: 'off' };
  } catch (e) {
    console.error('garage screen: the read failed', e instanceof Error ? e.name : 'unknown');
    return { state: 'down' };
  }
}
