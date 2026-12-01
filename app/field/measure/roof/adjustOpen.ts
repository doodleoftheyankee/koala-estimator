'use client';
// Whether Adjust is open: closed at first, so the result is about a screen and a half (the photo,
// how far to trust it, the question and the dock), and as the estimator left it after that, for
// every lookup and sheet in this tab (a per-tab convenience in sessionStorage; nothing depends on it).
import { useSyncExternalStore } from 'react';

const KEY = 'koala.roof.adjustOpen';
let open: boolean | null = null;
const listeners = new Set<() => void>();

function read(): boolean {
  if (open === null) {
    try {
      open = sessionStorage.getItem(KEY) === '1';
    } catch {
      open = false;
    }
  }
  return open;
}

export function setAdjustOpen(next: boolean): void {
  open = next;
  try {
    sessionStorage.setItem(KEY, next ? '1' : '0');
  } catch {
    // No storage (a private window): it stays as set for this page.
  }
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useAdjustOpen(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
