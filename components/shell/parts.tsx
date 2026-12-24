'use client';
// Pieces shared by the app shell and its account menu.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import type { Role } from '@/lib/pricing';
import { initials, type NavIcon, type NavItem } from '@/lib/nav';
import { cx } from '../daymark/cx';
import { useToast } from '../daymark/Toast';
import { armMenuFallback, clearMenuFallback } from './menuNav';
import { Briefcase, CalendarCheck, ChartColumn, FileText, Files, Hammer, HardHat, ListChecks, Palette, Satellite, Search, Settings, Smartphone, Tv, Users, Wind, type LucideIcon } from '../daymark/icons';

export interface ShellProfile {
  fullName: string;
  email: string | null;
  role: Role;
  /** Signs in with their name and PIN: the account menu offers "Change my PIN". */
  pinLogin?: boolean;
}

/** The franchise's own details, read from its settings (never typed into the app). */
export interface ShellOrg {
  company: string | null;
  phone: string | null;
}

export const NAV_ICONS: Record<NavIcon, LucideIcon> = {
  estimates: FileText,
  allEstimates: Files,
  field: Smartphone,
  roof: Satellite,
  blowerDoor: Wind,
  jobs: Hammer,
  crew: HardHat,
  appointments: CalendarCheck,
  pricing: Settings,
  rebates: ListChecks,
  quoteCheck: Search,
  business: Briefcase,
  insights: ChartColumn,
  garage: Tv,
  team: Users,
  design: Palette,
};

// ---------------------------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------------------------

function subscribeOnline(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}
export function useShellOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}

/**
 * A menu link. Pages that open with no signal (the field and crew app shells) are plain page
 * loads so the service worker can serve its saved copy; the rest are Next links. With no signal, a
 * page that needs one says so instead of opening a browser error. A Next link's tap shows at once
 * that the page is opening (aria-busy, a pulse), and if the page has not changed a few seconds later
 * the browser loads it itself, as a typed-in address does (./menuNav.ts): a tap never does nothing.
 */
export function ShellLink({
  item,
  current,
  className,
  children,
  onNavigate,
}: {
  item: NavItem;
  current: boolean;
  className?: string;
  children: ReactNode;
  onNavigate?: () => void;
}) {
  const toast = useToast();
  const pathname = usePathname();
  // The page a tap was made on, while the app opens the new one (pending until the page changes).
  const [tappedOn, setTappedOn] = useState<string | null>(null);
  const pending = tappedOn !== null && tappedOn === pathname;
  // The page changed: the app opened it, so the plain load is not needed.
  useEffect(() => clearMenuFallback(), [pathname]);
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (!item.offline && typeof navigator !== 'undefined' && navigator.onLine === false) {
      e.preventDefault();
      onNavigate?.(); // close the menu sheet first: a modal sheet would cover the message
      toast.show({ tone: 'bad', message: `No signal. ${item.label} needs internet. Your work in the field app is saved on this phone.` });
      return;
    }
    onNavigate?.();
    // A new tab or window (a modifier key, a middle click) leaves this page as it is.
    if (!item.offline && !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      if (armMenuFallback(item.href)) setTappedOn(pathname);
    }
  };
  const shared = {
    className: cx(className, pending && 'motion-safe:animate-pulse'),
    onClick,
    'aria-current': current ? ('page' as const) : undefined,
    'aria-busy': pending || undefined,
  };
  return item.offline ? (
    <a href={item.href} {...shared}>
      {children}
    </a>
  ) : (
    <Link href={item.href} prefetch={false} {...shared}>
      {children}
    </Link>
  );
}

export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full border-[length:var(--bw)] border-solid border-edge bg-surface font-extrabold text-ink"
      style={{ width: size, height: size, fontSize: size * 0.4 }}
    >
      {initials(name)}
    </span>
  );
}
