// The old demo's estimates (seeded on 2026-10-20 by the demo seed, since removed): every id started
// de000000-. They were deleted from production for good. The server refuses to save one
// (app/api/sync/route.ts: sync_upsert_estimate creates an estimate that is missing, so a phone's copy
// would bring it back), and a phone drops any copy it still holds (lib/offline/db.ts
// purgeDemoEstimates, and the refusal itself). Shared by server and client.

/** The start of every old demo estimate's id. */
export const DEMO_ESTIMATE_PREFIX = 'de000000-';

/** Is this the id of one of the old demo's estimates (deleted from production)? */
export function isDemoEstimateId(id: unknown): boolean {
  return typeof id === 'string' && id.toLowerCase().startsWith(DEMO_ESTIMATE_PREFIX);
}

/** What the server says when a phone sends one. */
export const DEMO_ESTIMATE_ERROR = 'This is an estimate from the old demo. The demo was removed, so it can’t be saved.';
