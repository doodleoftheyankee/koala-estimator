'use client';
// The house's wall height, stories and rim-joist floors (lib/roof/walls) for this visit, shared by
// every area of the estimate (the Walls and Rim joist sheets, and House from above's checklist),
// like the overhang. Kept in memory only: once used, they are in each area's Measure.
import { useSyncExternalStore } from 'react';
import { DEFAULT_WALL_SETUP, wallSetup, type WallSetup } from '@/lib/roof/walls';
import { houseKey } from './roofLookup';

const setups = new Map<string, WallSetup>();
const listeners = new Set<() => void>();

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/**
 * The house's wall setup right now (outside React). `defaults`: where it starts before the estimator
 * sets it (lib/roof/walls wallDefaults: the stories Google's heights give the house).
 */
export function houseWallSetup(estimateId: string | null, address: string, defaults: WallSetup = DEFAULT_WALL_SETUP): WallSetup {
  return setups.get(houseKey(estimateId, address)) ?? defaults;
}

/** The house's wall setup; re-renders when it changes. `defaults` must be the same object while it is the same (memoise it). */
export function useWallSetup(estimateId: string | null, address: string | null, defaults: WallSetup = DEFAULT_WALL_SETUP): WallSetup {
  return useSyncExternalStore(
    subscribe,
    () => (address ? houseWallSetup(estimateId, address, defaults) : defaults),
    () => defaults,
  );
}

/** Changes part of the house's wall setup (kept in range), starting from `defaults` the first time. */
export function setWallSetup(estimateId: string | null, address: string, change: Partial<WallSetup>, defaults: WallSetup = DEFAULT_WALL_SETUP): void {
  const key = houseKey(estimateId, address);
  setups.set(key, wallSetup({ ...(setups.get(key) ?? defaults), ...change }));
  listeners.forEach((fn) => fn());
}
