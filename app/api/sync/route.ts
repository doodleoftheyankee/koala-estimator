import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { priceEstimate } from '@/lib/pricing';
import { computeDeviationFlags } from '@/lib/learning/deviation';
import { linkAppointmentEstimate } from '@/lib/server/appointmentLink';
import { authorize } from '@/lib/server/auth';
import { loadPricingBundle } from '@/lib/server/bundle';
import { createClient } from '@/lib/supabase/server';
import { fieldsPushWouldErase, missingDraftFields, OUTDATED_APP_ERROR, type StoredEstimate } from '@/lib/sync/compat';
import { priceableAreas, syncableDraftSchema, toEstimateInput } from '@/lib/sync/draft';
import { buildSyncPayload } from '@/lib/sync/payload';
import type { SyncResponse } from '@/lib/sync/protocol';

/**
 * The demo history's estimates all had ids starting de000000- (the demo seed, removed). They were
 * deleted from production, and sync_upsert_estimate creates an estimate that is missing, so a phone
 * still holding a demo copy would bring it back: refused, whatever else the draft holds.
 */
const DEMO_ESTIMATE_ID = /^de000000-/i;
const DEMO_ESTIMATE_ERROR = 'This is an estimate from the old demo. The demo was removed, so it can’t be saved.';

const bodySchema = z.object({
  mutationId: z.uuid(),
  baseRowVersion: z.number().int().positive().nullable(),
  draft: z.unknown(),
});

/**
 * Applies one offline estimate edit. The server always re-prices with the current active
 * pricing bundle; the phone's numbers are never trusted. Idempotent on mutationId.
 */
export async function POST(request: NextRequest) {
  const { profile, error } = await authorize('owner', 'office', 'estimator');
  if (error) return error;

  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ status: 'invalid', error: 'Malformed sync request' } satisfies SyncResponse, { status: 400 });
  const draftId = (body.data.draft as { id?: unknown } | null)?.id;
  if (typeof draftId === 'string' && DEMO_ESTIMATE_ID.test(draftId)) {
    console.warn('[sync] refused a demo estimate', { estimateId: draftId, userId: profile.userId, mutationId: body.data.mutationId });
    return NextResponse.json({ status: 'invalid', error: DEMO_ESTIMATE_ERROR } satisfies SyncResponse, { status: 409 });
  }
  const parsed = syncableDraftSchema.safeParse(body.data.draft);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    return NextResponse.json({ status: 'invalid', error: msg } satisfies SyncResponse, { status: 422 });
  }
  const draft = parsed.data;

  const supabase = await createClient();

  // A phone on an older build sends drafts without the fields it does not know; the schema above
  // has defaulted them to {}. Never let that erase what a newer build saved (lib/sync/compat.ts).
  // Only such drafts cost the extra read.
  if (missingDraftFields(body.data.draft).length) {
    const { data: stored, error: readError } = await supabase
      .from('estimates')
      .select('status, client_doc')
      .eq('id', draft.id)
      .maybeSingle();
    if (readError) {
      return NextResponse.json({ status: 'error', error: `Could not read the estimate: ${readError.message}` } satisfies SyncResponse, { status: 500 });
    }
    if (fieldsPushWouldErase(body.data.draft, stored as StoredEstimate | null).length) {
      return NextResponse.json({ status: 'invalid', error: OUTDATED_APP_ERROR } satisfies SyncResponse, { status: 409 });
    }
  }

  let payload;
  let bundleHash: string;
  try {
    const bundle = await loadPricingBundle(supabase);
    bundleHash = bundle.hash;
    const input = { ...toEstimateInput(draft), areas: priceableAreas(draft) };
    const priced = priceEstimate(input, bundle.snapshot, bundle.coefficientSet);
    const flags = computeDeviationFlags(priced, input, bundle);
    payload = buildSyncPayload(draft, priced, bundle, { pricedOffline: draft.bundleHash !== bundle.hash, flags });
  } catch (e) {
    return NextResponse.json({ status: 'error', error: `Could not price: ${(e as Error).message}` } satisfies SyncResponse, { status: 500 });
  }

  const { data, error: rpcError } = await supabase.rpc('sync_upsert_estimate', {
    p_mutation_id: body.data.mutationId,
    p_base_row_version: body.data.baseRowVersion,
    p_payload: payload,
  });
  if (rpcError) {
    const forbidden = rpcError.code === '42501' || /row-level security/i.test(rpcError.message);
    return NextResponse.json(
      { status: 'error', error: forbidden ? 'You do not have access to this estimate.' : rpcError.message } satisfies SyncResponse,
      { status: forbidden ? 403 : 500 },
    );
  }

  const result = data as { status: 'applied' | 'conflict' | 'locked'; row_version: number; server_doc?: unknown };
  if (result.status === 'applied') {
    // Started from a booked visit: link the visit to the estimate (only while the visit has none).
    // Never part of the sync's answer: a link that fails is logged and the next sync tries again.
    await linkAppointmentEstimate(supabase, draft.appointmentId, draft.id);
    return NextResponse.json({ status: 'applied', rowVersion: result.row_version, bundleHash, repriced: draft.bundleHash !== bundleHash } satisfies SyncResponse);
  }
  return NextResponse.json(
    { status: result.status, rowVersion: result.row_version, serverDoc: result.server_doc ?? null } satisfies SyncResponse,
    { status: 409 },
  );
}
