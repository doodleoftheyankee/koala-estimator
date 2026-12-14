// A tap on a menu link that the app opens itself (a Next link) must never "do nothing". The app
// asks the server for the new page in the background and shows it only once it has it: on a slow
// phone connection, or when the server is slow to answer the first time, the tap looked dead (the
// owner's Schedule tab, Dec 2026, while the same address opened fine typed in). So a menu tap shows
// that it is working at once (ShellLink), and when the page has not changed a few seconds later
// the browser loads it the plain way, as a typed-in address does. One tap is followed at a time: a
// later tap replaces the earlier one's fallback.

/** How long a menu tap waits for the app to open the page before the browser loads it itself. */
export const MENU_NAV_FALLBACK_MS = 4000;

/** The parts of `window` the fallback uses (a test passes its own). */
export interface MenuNavWindow {
  location: { pathname: string; search: string; assign: (url: string) => void };
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
}

let pending: { id: unknown; win: MenuNavWindow } | null = null;

/** True when a link to `href` would open the page already shown (nothing to wait for). */
export function opensCurrentPage(href: string, location: Pick<MenuNavWindow['location'], 'pathname' | 'search'>): boolean {
  const [path, query = ''] = href.split('?');
  return path === location.pathname && (query ? `?${query}` : '') === location.search;
}

/**
 * After a menu tap the app opens itself: if the page shown is still the one the tap was made on
 * when MENU_NAV_FALLBACK_MS has passed, load `href` the plain way. Returns whether it is waiting.
 */
export function armMenuFallback(href: string, win: MenuNavWindow = window as unknown as MenuNavWindow, ms = MENU_NAV_FALLBACK_MS): boolean {
  clearMenuFallback();
  if (opensCurrentPage(href, win.location)) return false;
  const from = win.location.pathname + win.location.search;
  const id = win.setTimeout(() => {
    pending = null;
    if (win.location.pathname + win.location.search === from) win.location.assign(href);
  }, ms);
  pending = { id, win };
  return true;
}

/** The page changed (or another tap took over): nothing to fall back to. */
export function clearMenuFallback(): void {
  if (!pending) return;
  pending.win.clearTimeout(pending.id);
  pending = null;
}
