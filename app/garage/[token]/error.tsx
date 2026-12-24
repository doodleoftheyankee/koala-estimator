'use client';
import { useEffect } from 'react';
import { Notice } from '@/components/garage/OffScreen';

/** Something broke on the page: nobody is at the TV to reload it, so it does that itself. */
export default function GarageError() {
  useEffect(() => {
    document.documentElement.dataset.garage = 'started';
    const t = setTimeout(() => window.location.reload(), 60_000);
    return () => clearTimeout(t);
  }, []);
  return <Notice title="One moment…" />;
}
