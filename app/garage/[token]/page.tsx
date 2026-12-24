import { notFound } from 'next/navigation';
import { GarageScreen } from '@/components/garage/GarageScreen';
import { readGarageScreen } from '@/lib/garage/read';
import { buildId } from '@/lib/garage/refresh';

export const dynamic = 'force-dynamic';

/** The garage TV: the board comes with the page; then the page asks for it again about once a minute. */
export default async function GaragePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const now = new Date();
  const answer = await readGarageScreen(token, now);
  if (answer.state === 'off') notFound();
  return <GarageScreen token={token} initial={answer.state === 'on' ? answer.board : null} build={buildId(process.env)} startedAt={now.toISOString()} />;
}
