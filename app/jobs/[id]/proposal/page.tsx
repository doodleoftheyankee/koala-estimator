// The printed ServiceMinder proposal of a job (linked from the job page's "Sold in ServiceMinder" card:
// Print proposal), for the owner and the office: the job page's own roles. A crew is told whose page it
// is (no-access) and a visitor signed out goes to sign in, as everywhere. The same data path as the sold
// card (lib/proposals/data.ts loadJobSold), laid out by lib/proposals/print.ts: never a line
// ServiceMinder marks internal, never Koala's own costs or margins (the job's actuals are not shown).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { Banner, ButtonLink } from '@/components/daymark';
import { PageHeader } from '@/components/shell';
import { nyDate } from '@/lib/jobs/dates';
import { loadJobSold } from '@/lib/proposals/data';
import { printProposal } from '@/lib/proposals/print';
import { loadQuoteSettings } from '@/lib/quotes/settings';
import { requireRole } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';
import { loadJob } from '../../data';
import { ProposalPrint } from './ProposalPrint';

export const metadata: Metadata = { title: 'Print proposal' };

export default async function ProposalPrintPage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole('owner', 'office');
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  const db = await createClient();
  const { job, error } = await loadJob(db, id);
  if (!job && !error) notFound();
  if (!job) {
    return (
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 md:px-6">
        <PageHeader back={{ href: `/jobs/${id}`, label: 'Back to the job' }} title="This proposal did not load" />
        <Banner
          tone="bad"
          title="Could not load this job"
          action={
            <ButtonLink href={`/jobs/${id}/proposal`} size="sm" prefetch={false}>
              Try again
            </ButtonLink>
          }
        >
          {error}
        </Banner>
      </main>
    );
  }
  const [sold, branding] = await Promise.all([
    job.bookings.length ? loadJobSold(db, job.id) : Promise.resolve(null),
    // The franchise's name, logo and contact details for the header and the footer; left off when unreadable.
    loadQuoteSettings(db).then(
      (s) => s.branding,
      () => null,
    ),
  ]);
  const model = sold && !sold.error ? printProposal(nyDate(new Date()), sold) : null;
  return <ProposalPrint jobId={job.id} job={{ customer: job.customer.name, address: job.address }} branding={branding} model={model} error={sold?.error ?? null} />;
}
