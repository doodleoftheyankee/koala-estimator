import 'server-only';
// The automatic update on the live server: its dependencies (Koala's database with the server's
// client, ServiceMinder's host, the key secret), the run started when someone opens the app, and the
// reads the pages need (the status for the owner and the office; the key's last 4 characters and the
// ServiceMinder user for the owner only, read with the server's client because no signed-in user can
// read the connection table).
import type { SupabaseClient } from '@supabase/supabase-js';
import { after } from 'next/server';
import { serverEnv } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase/admin';
import { supabaseProposalStore } from '@/lib/proposals/sync';
import { SOURCE } from '../serviceminder';
import { runServiceMinderSync, supabaseSyncStore, type RunDeps } from './run';
import { parseSyncState, SYNC_STATE_COLUMNS, type SyncStatus } from './status';

export function productionSyncDeps(): RunDeps {
  const db = createAdminClient();
  return {
    store: supabaseSyncStore(db),
    apiBase: serverEnv.serviceMinderApiUrl(),
    keySecret: serverEnv.serviceMinderKeySecret(),
    // ServiceMinder's proposals, read in the same update (lib/proposals/sync.ts).
    proposals: { store: supabaseProposalStore(db) },
  };
}

/** This server asks the database whether an update is due at most once a minute. */
export const OPEN_CHECK_EVERY_MS = 60_000;
let lastOpenCheck = 0;

/** For the tests: forget when this server last asked. */
export function resetOpenCheck(): void {
  lastOpenCheck = 0;
}

/**
 * Someone signed in opened a staff page (StaffShell: never an app's background download, which runs
 * every minute whether or not anyone looks): after the page is sent, run an update if one is due (the
 * database decides: automatic updates on, the last success over an hour old, no run already going).
 * Never slows the page, never throws, and never runs on a deployment other than production
 * (serverEnv.serviceMinderSyncHere).
 */
export function startAutoSync(now: number = Date.now()): boolean {
  // Only the production deployment runs updates: a preview shares its database.
  if (!serverEnv.serviceMinderSyncHere()) return false;
  if (now - lastOpenCheck < OPEN_CHECK_EVERY_MS) return false;
  lastOpenCheck = now;
  try {
    after(async () => {
      try {
        await runServiceMinderSync('open', productionSyncDeps());
      } catch {
        // Recorded by the run itself where it can be; nothing to tell the person who opened a page.
      }
    });
    return true;
  } catch {
    // Outside a request (a test, a build): nothing to start.
    return false;
  }
}

/** The status for the owner and the office (RLS: anyone else reads no row). */
export async function loadSyncStatus(db: SupabaseClient): Promise<{ status: SyncStatus | null; error: string | null }> {
  try {
    const r = await db.from('appointment_sync_state').select(SYNC_STATE_COLUMNS).eq('source', SOURCE).maybeSingle();
    if (r.error) return { status: null, error: r.error.message };
    return { status: parseSyncState(r.data), error: null };
  } catch (e) {
    return { status: null, error: e instanceof Error ? e.message : String(e) };
  }
}

export interface ConnectionSummary {
  last4: string;
  userId: string;
  savedAt: string;
}

/** The owner's view of the saved connection: the key's last 4 characters, never the key. Call only for the owner. */
export async function loadConnectionSummary(): Promise<{ connection: ConnectionSummary | null; error: string | null }> {
  try {
    const r = await createAdminClient().from('serviceminder_connection').select('key_last4, sm_user_id, saved_at').maybeSingle();
    if (r.error) return { connection: null, error: r.error.message };
    const d = r.data as { key_last4: string; sm_user_id: string; saved_at: string } | null;
    return { connection: d ? { last4: d.key_last4, userId: d.sm_user_id, savedAt: d.saved_at } : null, error: null };
  } catch (e) {
    return { connection: null, error: e instanceof Error ? e.message : String(e) };
  }
}
