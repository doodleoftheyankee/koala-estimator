'use client';
import { useEffect } from 'react';

export function ServiceWorkerRegistrar() {
  useEffect(() => {
    // The garage TV keeps nothing of Koala's on it (components/garage/GarageScreen.tsx).
    if (window.location.pathname.startsWith('/garage/')) return;
    if (!('serviceWorker' in navigator) || process.env.NODE_ENV !== 'production') return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => console.error('SW registration failed', err));
  }, []);
  return null;
}
