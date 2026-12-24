// The roof lookup a job's tech sheet shows (the Roof card: app/crew/RoofCard.tsx, lib/roof/jobRoof.ts).
// For everyone who can open the crew app; a crew only for a job of its own crew (the database's
// crew_job_roof_view decides, read with the caller's own session).
//
// GET  ?have=<stamp>: where the job's roof stands and, unless the phone already has it (have), its
//      card and what its small picture is painted from. Reads only: never a lookup, never a write.
// POST {have?, retry?}: the same, after making sure the job has its roof: a lookup its estimate
//      used, else the newest finished lookup of the same house, else ONE automatic lookup of the
//      job's own address (never an address from the request: the body cannot carry one). The rules
//      are the server's and the database's (lib/roof/jobRoof.ts, job_roof_claim): at most one automatic
//      lookup per job ever; never two at once for a job or a house; a failed try is remembered;
//      retry ("Try again") at most twice a day; no lookup for a job finished or cancelled or with no
//      full address; and it counts toward the caller's hourly limit like a lookup made with the tool.
//      This is the only lookup a crew can cause: POST /api/roof stays the owner's, the office's and
//      the estimators'.
// Every expected state answers 200 with { state } (a lookup that failed, an address missing, the
// lookup switched off), so a sheet opening never logs an error. 404: not a job the caller reads.
// The lookup goes on when the phone leaves (it is paid for by then): the next open shows it.
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { serverEnv } from '@/lib/env';
import { ensureJobRoof, readJobRoof, supabaseJobRoofStore, type JobRoofReply } from '@/lib/roof/jobRoof';
import { fetchTakeoff } from '@/lib/roof/takeoff';
import { authorize } from '@/lib/server/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// As POST /api/roof: longer than the wait on Roof Takeoff (lib/roof/lookup LOOKUP_TIMEOUT_MS, 75 s).
export const maxDuration = 90;

const ROLES = ['crew', 'owner', 'office', 'estimator'] as const;
const NO_STORE = { 'Cache-Control': 'no-store' };
const stamp = z.string().max(200);
// Strict: nothing but these. The address is the job's, on the server.
const bodySchema = z.strictObject({ have: stamp.nullable().optional(), retry: z.boolean().optional() });

const send = (reply: JobRoofReply) => NextResponse.json(reply.body, { status: reply.status, headers: NO_STORE });
const unknownJob = () => NextResponse.json({ error: 'This job is not on your list.' }, { status: 404, headers: NO_STORE });
const failed = (e: unknown) => {
  console.error('[roof] the roof of a job could not be read', e);
  return NextResponse.json({ error: 'Could not read the roof for this job.' }, { status: 500, headers: NO_STORE });
};

export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { error } = await authorize(...ROLES);
  if (error) return error;
  const { id } = await ctx.params;
  if (!z.guid().safeParse(id).success) return unknownJob();
  const have = stamp.safeParse(request.nextUrl.searchParams.get('have'));
  try {
    const store = supabaseJobRoofStore(await createClient(), createAdminClient());
    return send(await readJobRoof(store, { configured: serverEnv.roofTakeoffKey() !== null }, id, have.success ? have.data : null));
  } catch (e) {
    return failed(e);
  }
}

export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { profile, error } = await authorize(...ROLES);
  if (error) return error;
  const { id } = await ctx.params;
  if (!z.guid().safeParse(id).success) return unknownJob();
  const body = bodySchema.safeParse(await request.json().catch(() => ({})));
  if (!body.success) return NextResponse.json({ error: 'Send {"retry": true} or nothing.' }, { status: 400, headers: NO_STORE });
  const key = serverEnv.roofTakeoffKey();
  try {
    const store = supabaseJobRoofStore(await createClient(), createAdminClient());
    return send(
      await ensureJobRoof(
        store,
        {
          userId: profile.userId,
          configured: key !== null,
          // Not tied to the phone's request: a lookup under way is paid for, so it is finished and saved.
          lookUp: (address) => fetchTakeoff(address, { baseUrl: serverEnv.roofTakeoffUrl(), key: key ?? '' }),
        },
        id,
        { retry: body.data.retry === true, have: body.data.have ?? null },
      ),
    );
  } catch (e) {
    return failed(e);
  }
}
