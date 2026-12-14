// A menu tap the app opens itself falls back to a plain page load when the page has not changed a
// few seconds later (the owner's Schedule tab "did nothing" on a phone, Dec 2026).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { armMenuFallback, clearMenuFallback, MENU_NAV_FALLBACK_MS, opensCurrentPage, type MenuNavWindow } from './menuNav';

function fakeWindow(pathname: string, search = ''): MenuNavWindow & { assigned: string[] } {
  const assigned: string[] = [];
  return {
    assigned,
    location: { pathname, search, assign: (url: string) => void assigned.push(url) },
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  };
}

afterEach(() => {
  clearMenuFallback();
  vi.useRealTimers();
});

describe('a menu tap never does nothing', () => {
  it('loads the page the plain way when the app has not opened it in time', () => {
    vi.useFakeTimers();
    const win = fakeWindow('/estimates');
    expect(armMenuFallback('/appointments', win)).toBe(true);
    vi.advanceTimersByTime(MENU_NAV_FALLBACK_MS - 1);
    expect(win.assigned).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(win.assigned).toEqual(['/appointments']);
  });

  it('does nothing more once the app opened the page', () => {
    vi.useFakeTimers();
    const win = fakeWindow('/estimates');
    armMenuFallback('/appointments', win);
    win.location.pathname = '/appointments';
    vi.advanceTimersByTime(MENU_NAV_FALLBACK_MS);
    expect(win.assigned).toEqual([]);
  });

  it('is called off when the page changes (the link clears it)', () => {
    vi.useFakeTimers();
    const win = fakeWindow('/estimates');
    armMenuFallback('/appointments', win);
    clearMenuFallback();
    vi.advanceTimersByTime(MENU_NAV_FALLBACK_MS * 2);
    expect(win.assigned).toEqual([]);
  });

  it('follows only the latest tap', () => {
    vi.useFakeTimers();
    const win = fakeWindow('/estimates');
    armMenuFallback('/appointments', win);
    vi.advanceTimersByTime(MENU_NAV_FALLBACK_MS - 500);
    armMenuFallback('/jobs', win);
    vi.advanceTimersByTime(MENU_NAV_FALLBACK_MS);
    expect(win.assigned).toEqual(['/jobs']);
  });

  it('never reloads the page already shown', () => {
    vi.useFakeTimers();
    const win = fakeWindow('/appointments');
    expect(armMenuFallback('/appointments', win)).toBe(false);
    vi.advanceTimersByTime(MENU_NAV_FALLBACK_MS * 2);
    expect(win.assigned).toEqual([]);
    // A list filtered by its address is another page: the menu's plain address opens the whole list.
    expect(opensCurrentPage('/appointments', { pathname: '/appointments', search: '?range=week' })).toBe(false);
    expect(opensCurrentPage('/jobs', { pathname: '/jobs/abc', search: '' })).toBe(false);
  });
});
