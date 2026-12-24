'use client';
// The ticker along the bottom (lib/garage/ticker.ts has its rules). Each item is an element of its own,
// put behind the one before it and moved by the browser (Web Animations, transform only, on one shared
// clock), then taken away once it has passed: about ten at a time, however long the TV is on. New data
// changes only what comes next.
import { useEffect, useRef, useState } from 'react';
import { needsNext, nextItem, placeNext, positionAfter, type Placed, type TickerItem } from '@/lib/garage/ticker';
import s from './garage.module.css';

const SPEED = 120; // in the picture's own units (a 1920-wide screen) a second
const AHEAD = 400;
const LOOK_MS = 500;
const SHOW_MS = 8_000;

const LABEL: Partial<Record<TickerItem['kind'], string>> = { news: 'Just in', message: 'Shop note' };
const STATUS_CLASS = { scheduled: s.tScheduled, in_progress: s.tProgress, done: s.tDone } as const;

function element(item: TickerItem): HTMLElement {
  const el = document.createElement('div');
  el.className = `${s.item} ${item.status ? STATUS_CLASS[item.status] : ''}`;
  el.dataset.id = item.id;
  const label = LABEL[item.kind];
  if (label) {
    const tag = document.createElement('span');
    tag.className = s.itemLabel!;
    tag.textContent = label;
    el.append(tag);
  }
  // What people typed goes in as text, never as HTML.
  const text = document.createElement('span');
  text.textContent = item.text;
  const diamond = document.createElement('span');
  diamond.className = s.diamond!;
  el.append(text, diamond);
  return el;
}

export function Ticker({ items, resetKey, reduced }: { items: readonly TickerItem[]; resetKey: string; reduced: boolean }) {
  const view = useRef<HTMLDivElement>(null);
  const round = useRef(items);
  useEffect(() => {
    round.current = items;
  }, [items]);

  useEffect(() => {
    const box = view.current;
    if (!box || reduced || typeof box.animate !== 'function') return;
    let last: Placed | null = null;
    let lastId: string | null = null;
    let pos = 0;
    let begin = 0;
    let looked = 0;
    let width = 0;
    let speed = 0;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    const clock = () => Number(document.timeline?.currentTime ?? performance.now());
    const clear = () => {
      for (const el of Array.from(box.children)) for (const a of el.getAnimations()) a.cancel();
      box.replaceChildren();
      last = null;
    };
    const restart = () => {
      clear();
      begin = clock();
      width = box.clientWidth;
      speed = (SPEED * box.clientHeight) / 96; // the bar is 96 units high
    };
    const look = () => {
      const now = clock();
      // A tab that slept, or a clock that jumped: begin again from the right edge rather than catch up.
      if (now - looked > 2_000 + LOOK_MS || now < looked) restart();
      looked = now;
      if (document.hidden || !width) return;
      let guard = 0;
      while (needsNext(last, now - begin, speed, width, (AHEAD * speed) / SPEED) && guard++ < 30) {
        pos = positionAfter(round.current, lastId, pos);
        const next = nextItem(round.current, pos);
        if (!next) return;
        pos = next.at;
        lastId = next.item.id;
        const el = element(next.item);
        box.append(el);
        const w = el.getBoundingClientRect().width;
        const placed = placeNext(last, now - begin, speed, width, w);
        last = placed;
        const from = placed.x - ((now - begin) / 1000) * speed;
        const move = el.animate([{ transform: `translate3d(${from}px,0,0)` }, { transform: `translate3d(${-w}px,0,0)` }], { duration: ((from + w) / speed) * 1000, easing: 'linear', fill: 'both' });
        move.startTime = now;
        move.onfinish = () => el.remove();
      }
    };
    const resized = () => {
      restart();
      looked = clock();
      look();
    };
    // Wait for the fonts, so an item is as wide as it will be drawn (three seconds at most).
    void Promise.race([document.fonts?.ready, new Promise((r) => setTimeout(r, 3_000))]).then(() => {
      if (stopped) return;
      resized();
      timer = setInterval(look, LOOK_MS);
    });
    window.addEventListener('resize', resized);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener('resize', resized);
      clear();
    };
  }, [reduced, resetKey]);

  return (
    <footer className={s.ticker} data-testid="garage-ticker">
      <p className={s.tickerLabel}>
        <span>Koala</span> <span>Garage</span>
      </p>
      {reduced ? (
        <div key="calm" className={s.line} aria-hidden="true" data-testid="garage-line">
          <Fading key={resetKey} items={items} />
        </div>
      ) : (
        // The moving items are put here by hand (above), so React draws nothing of its own inside.
        <div key="moving" ref={view} className={s.line} aria-hidden="true" data-testid="garage-line" />
      )}
    </footer>
  );
}

/** For a TV set to less motion: one item at a time, changing with a slow fade. */
function Fading({ items }: { items: readonly TickerItem[] }) {
  const [at, setAt] = useState(0);
  const count = items.length;
  useEffect(() => {
    if (count < 2) return;
    const t = setInterval(() => setAt((i) => i + 1), SHOW_MS);
    return () => clearInterval(t);
  }, [count]);
  const item = count ? items[at % count]! : null;
  if (!item) return null;
  return (
    <div key={at} className={`${s.item} ${s.fading} ${item.status ? STATUS_CLASS[item.status] : ''}`}>
      {LABEL[item.kind] ? <span className={s.itemLabel}>{LABEL[item.kind]}</span> : null}
      <span>{item.text}</span>
    </div>
  );
}
