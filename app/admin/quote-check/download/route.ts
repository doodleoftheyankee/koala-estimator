// GET /admin/quote-check/download: the quotes of the chosen period as a CSV file. Owner only.
import { businessDate } from '@/lib/format';
import { quotesCsv } from '@/lib/quoteCheck/csv';
import { loadQuotes } from '@/lib/quoteCheck/data';
import { parsePeriod } from '@/lib/quoteCheck/period';
import { authorize } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { error } = await authorize('owner');
  if (error) return error;
  const today = businessDate(new Date())!;
  const period = parsePeriod(Object.fromEntries(new URL(request.url).searchParams), today);
  const r = await loadQuotes(await createClient(), period);
  const headers = { 'cache-control': 'private, no-store' };
  if (r.error) return new Response(`${r.error}\n`, { status: 502, headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' } });
  const name = period.key === 'all' ? `quote-check-every-quote-${today}.csv` : `quote-check-${period.from}-to-${period.through}.csv`;
  return new Response(quotesCsv(r.quotes, r.settings, r), { headers: { ...headers, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"` } });
}
