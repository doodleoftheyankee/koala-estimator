'use client';
// What a link that does not work shows, whatever the reason: nothing about jobs. It looks again every
// five minutes, so turning the screen on again needs nobody at the TV.
import { useEffect } from 'react';
import { OFF_RECHECK_MS } from '@/lib/garage/refresh';
import { readAnswer } from '@/lib/garage/screen';
import { KOALA_LOGO_SRC } from '@/lib/brand';
import s from './garage.module.css';

export function OffScreen() {
  useEffect(() => {
    document.documentElement.dataset.garage = 'started';
    const token = /^\/garage\/([A-Za-z0-9_-]{43})\/?$/.exec(window.location.pathname)?.[1];
    if (!token) return;
    const t = setInterval(async () => {
      try {
        const res = await fetch(`/api/public/garage/${token}`, { cache: 'no-store', credentials: 'omit' });
        if (readAnswer(res.status, await res.json()) === 'on') window.location.reload();
      } catch {
        // No internet: look again next time.
      }
    }, OFF_RECHECK_MS);
    return () => clearInterval(t);
  }, []);
  return (
    <Notice title="This screen is off.">Ask the owner for the new link.</Notice>
  );
}

export function Notice({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <main className={s.root}>
      <div className={s.notice}>
        <span className={s.plate}>
          {/* eslint-disable-next-line @next/next/no-img-element -- one small file, on a page kept simple for a TV's browser */}
          <img src={KOALA_LOGO_SRC} alt="Koala Insulation" width={200} height={144} />
        </span>
        <h1>{title}</h1>
        {children ? <p>{children}</p> : null}
      </div>
    </main>
  );
}
