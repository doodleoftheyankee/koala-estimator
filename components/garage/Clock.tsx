'use client';
import { useEffect, useState } from 'react';
import { clockText } from '@/lib/garage/board';
import s from './garage.module.css';

/** The big clock, in New York time by the server's clock (`offset`: how far the TV's own is off). */
export function Clock({ start, offset }: { start: string; offset: number | null }) {
  const [now, setNow] = useState(() => new Date(start));
  useEffect(() => {
    if (offset === null) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const at = Date.now() + offset;
      setNow(new Date(at));
      timer = setTimeout(tick, 60_000 - (at % 60_000) + 20);
    };
    tick();
    return () => clearTimeout(timer);
  }, [offset]);
  const { time, half } = clockText(now);
  return (
    <p className={s.clock} data-testid="garage-clock">
      {time}
      <span className={s.half}>{half}</span>
    </p>
  );
}
