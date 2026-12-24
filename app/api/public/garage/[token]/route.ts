// The garage TV's board, asked for once a minute (docs/garage-screen.md). No sign-in: the link's code is
// the key. A code that is wrong, replaced or turned off gets one and the same answer.
import { NextResponse } from 'next/server';
import { readGarageScreen } from '@/lib/garage/read';

export const dynamic = 'force-dynamic';

const HEADERS = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const answer = await readGarageScreen(token);
  if (answer.state === 'off') return NextResponse.json({ state: 'off' }, { status: 404, headers: HEADERS });
  if (answer.state === 'down') return NextResponse.json({ state: 'down' }, { status: 503, headers: { ...HEADERS, 'Retry-After': '60' } });
  return NextResponse.json(answer, { headers: HEADERS });
}
