import type { Metadata } from 'next';
import { Banner } from '@/components/daymark';
import { PageHeader } from '@/components/shell';
import { formatYmd, nyDate } from '@/lib/jobs/dates';
import { saysPrivate } from '@/lib/garage/messages';
import { requireRole } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';
import { MessagesCard, ScreenCard, type GarageMessage, type ScreenState } from './GarageScreenForm';

export const metadata: Metadata = { title: 'Garage screen' };

// The TV in the garage (docs/garage-screen.md). The owner makes the link and picks what shows; the
// office only sees and changes the messages. The link's hash cannot be read by anyone signed in, so the
// owner's row says when a link was made, never which.
export default async function GarageScreenPage() {
  const profile = await requireRole('owner', 'office');
  const owner = profile.role === 'owner';
  const db = await createClient();
  const [screen, messages] = await Promise.all([
    owner ? db.from('garage_screen').select('is_on, show_last_name, show_street, link_made_at').maybeSingle() : null,
    db.from('garage_messages').select('id, body, last_day').order('created_at').order('id'),
  ]);
  const row = screen?.data as { is_on: boolean; show_last_name: boolean; show_street: boolean; link_made_at: string | null } | null | undefined;
  const state: ScreenState = {
    linkMade: row?.link_made_at ? formatYmd(nyDate(row.link_made_at)) : null,
    on: row?.is_on ?? false,
    lastName: row?.show_last_name ?? true,
    street: row?.show_street ?? true,
  };
  const today = nyDate(new Date());
  const list: GarageMessage[] = ((messages.data ?? []) as Array<{ id: string; body: string; last_day: string | null }>).map((m) => ({
    id: m.id,
    body: m.body,
    lastDay: m.last_day ? formatYmd(m.last_day, today) : null,
    ended: m.last_day !== null && m.last_day < today,
    hidden: saysPrivate(m.body),
  }));

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 md:px-6">
      <PageHeader
        title="Garage screen"
        description={
          owner
            ? 'Show today’s jobs on a TV in the garage. Anyone with the link can see the screen, so share it only with your team. It never shows prices or phone numbers.'
            : 'The messages that run along the bottom of the TV in the garage. The owner looks after the TV’s link.'
        }
      />
      {screen?.error ? (
        <Banner tone="bad" title="The garage screen’s settings did not load.">
          Reload the page to try again.
        </Banner>
      ) : owner ? (
        <ScreenCard state={state} />
      ) : null}
      {messages.error ? (
        <Banner tone="bad" title="The messages did not load.">
          Reload the page to try again.
        </Banner>
      ) : (
        <MessagesCard messages={list} today={today} />
      )}
    </main>
  );
}
