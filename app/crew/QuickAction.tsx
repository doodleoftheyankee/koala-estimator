'use client';
// The job screen's main action, kept on the first screen. The tech sheet's band (the logo, the title,
// the house drawing and its legend) fills most of a phone's first screen, so Start job or Complete job
// (the card under the band) can sit below the fold or under the tab bar. While that button is not fully
// on screen, between the Back bar and the tab bar, the Back bar carries a short one ("Start",
// "Complete"): a tap scrolls to the card, where the answer (or why it cannot be done now: no signal,
// actuals still to fill in) shows, and does what it says. Named apart from the card's own button, so a
// screen reader and a test tell the two apart.
import { useEffect, useState } from 'react';
import { buttonClass, buttonStyle } from '@/components/daymark';
import type { CrewJob } from '@/lib/jobs/crew';

/** The width from which the shell shows no tab bar (Tailwind's lg, as AppShell's lg:hidden). */
const WIDE_SCREEN = '(min-width: 64rem)';

export type Busy = null | 'start' | 'undo' | 'complete';

/** The whole of a box (r) is between top and bottom (half a pixel of rounding either way). */
export function fullyShown(r: { top: number; bottom: number }, top: number, bottom: number): boolean {
  return r.top >= top - 0.5 && r.bottom <= bottom + 0.5;
}

/**
 * Where the phone's tab bar starts, from the top of the screen: the bottom of the screen when there is
 * none, it has no box (from 1024 px its lg:hidden class hides it, display: none, while it keeps no hidden
 * attribute: its top then reads 0, which would leave no room between the bars), or it is off the screen.
 */
export function tabBarTop(bar: { getClientRects(): { length: number }; getBoundingClientRect(): { top: number } } | null, viewportHeight: number): number {
  if (!bar || bar.getClientRects().length === 0) return viewportHeight;
  const top = bar.getBoundingClientRect().top;
  return top > 0 && top < viewportHeight ? top : viewportHeight;
}

/** The screen less the Back bar (its height off the top) and the tab bar (from its top down), as an IntersectionObserver margin. */
export function shownMargin(headerHeight: number, barTop: number, viewportHeight: number): string {
  const px = (n: number) => (n > 0 ? `-${Math.ceil(n)}px` : '0px');
  return `${px(headerHeight)} 0px ${px(viewportHeight - barTop)} 0px`;
}

/**
 * Whether an element is fully on screen between the Back bar (header) and the tab bar (none from 1024
 * px). True until the browser says, and where it cannot (no IntersectionObserver): the card's button is
 * then the one. Watched again when the screen changes size or crosses 1024 px (the tab bar comes or goes).
 */
export function useFullyShown(el: HTMLElement | null, header: HTMLElement | null): boolean {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    if (!el || typeof IntersectionObserver === 'undefined') return;
    let io: IntersectionObserver | null = null;
    const watch = () => {
      io?.disconnect();
      const top = header?.getBoundingClientRect().height ?? 0;
      const barTop = tabBarTop(document.querySelector('[data-shell-tabbar]:not([hidden])'), window.innerHeight);
      io = new IntersectionObserver(
        (entries) => {
          const e = entries[entries.length - 1];
          if (!e) return;
          setShown(e.isIntersecting && (e.rootBounds ? fullyShown(e.boundingClientRect, e.rootBounds.top, e.rootBounds.bottom) : e.intersectionRatio >= 0.999));
        },
        { rootMargin: shownMargin(top, barTop, window.innerHeight), threshold: [0, 1] },
      );
      io.observe(el);
    };
    // After the layout settles: a resize fires before it, and the tab bar comes or goes at 1024 px.
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(watch);
    };
    const wide = window.matchMedia?.(WIDE_SCREEN);
    watch();
    window.addEventListener('resize', later);
    wide?.addEventListener('change', later);
    return () => {
      cancelAnimationFrame(frame);
      io?.disconnect();
      window.removeEventListener('resize', later);
      wide?.removeEventListener('change', later);
    };
  }, [el, header]);
  return shown;
}

/**
 * The Back bar's Start or Complete: hi-vis, 48 px. With no signal, or while one is under way, it is
 * greyed (aria-disabled, never disabled): a tap still scrolls to the card, which says why.
 */
export function QuickAction({ status, online, busy, onAct }: { status: CrewJob['status']; online: boolean; busy: Busy; onAct: () => void }) {
  if (status !== 'scheduled' && status !== 'in_progress') return null;
  const off = !online || busy !== null;
  const label = busy === 'start' ? 'Starting…' : busy === 'complete' ? 'Completing…' : busy === 'undo' ? 'Undoing…' : status === 'scheduled' ? 'Start' : 'Complete';
  return (
    <button
      type="button"
      aria-disabled={off || undefined}
      onClick={onAct}
      className={buttonClass({ variant: 'primary', size: 'sm', disabled: off }, 'shrink-0')}
      style={buttonStyle('primary', off)}
      data-testid="quick-action"
    >
      {label}
    </button>
  );
}
