'use client';
// The garage TV (docs/garage-screen.md): today's jobs, what comes next, and the ticker. View only, no
// sign-in, and it runs for weeks: it asks for a new board about once a minute, one request at a time;
// keeps the last good one when the internet drops; and stops every timer it starts. It keeps nothing on
// the TV but, for one tab, which version it last reloaded for.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { boardFingerprint, CARDS_PER_PAGE, longDay, NEXT_CARDS, PAGE_MS, pageCount, type GarageBoard } from '@/lib/garage/board';
import { isBehind, isNight, nextDelay, REQUEST_TIMEOUT_MS, shouldReload, untilMidnight, untilNightlyReload, type ReloadMemory } from '@/lib/garage/refresh';
import { boardTitle, keepPlaces, layoutFor, readAnswer, SHIFT_MS, shiftAt } from '@/lib/garage/screen';
import { nyDate } from '@/lib/jobs/dates';
import { formatTime } from '@/lib/format';
import { KOALA_LOGO_SRC } from '@/lib/brand';
import { Clock } from './Clock';
import { JobCards } from './JobCards';
import { SidePanel, Week } from './SidePanel';
import { Ticker } from './Ticker';
import { OffScreen } from './OffScreen';
import s from './garage.module.css';

const RELOAD_KEY = 'koala.garage.reload';
let reloadMemory: ReloadMemory = { build: null, at: -Infinity };
function lastReload(): ReloadMemory {
  try {
    const v = JSON.parse(sessionStorage.getItem(RELOAD_KEY) ?? 'null') as ReloadMemory | null;
    if (v && typeof v.at === 'number') return v;
  } catch {
    // A TV browser that keeps nothing: this page's own memory has to do.
  }
  return reloadMemory;
}
function reload(build: string | null) {
  reloadMemory = { build: build ?? lastReload().build, at: Date.now() };
  try {
    sessionStorage.setItem(RELOAD_KEY, JSON.stringify(reloadMemory));
  } catch {
    // As above.
  }
  window.location.reload();
}

const MOTION = '(prefers-reduced-motion: reduce)';
const subscribeMotion = (cb: () => void) => {
  const m = window.matchMedia(MOTION);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};

export function GarageScreen({ token, initial, build, startedAt }: { token: string; initial: GarageBoard | null; build: string; startedAt: string }) {
  const [board, setBoard] = useState(initial);
  const [off, setOff] = useState(false);
  /** How far the TV's clock is behind the server's, in milliseconds; null until the page runs. */
  const [offset, setOffset] = useState<number | null>(null);
  const [behindSince, setBehindSince] = useState<number | null>(null);
  const [today, setToday] = useState(initial?.day ?? nyDate(startedAt));
  const [shift, setShift] = useState(0);
  const [idle, setIdle] = useState(false);
  const reduced = useSyncExternalStore(subscribeMotion, () => window.matchMedia(MOTION).matches, () => false);

  const cards = board?.cards ?? [];
  const pages = pageCount(cards.length);
  const [page, setPage] = useState(0);
  const [places, setPlaces] = useState<string[]>(() => cards.map((c) => c.key));
  const boardRef = useRef(board);
  /** A newer version is out: reload when the page of cards changes, or at once with one page. */
  const newVersion = useRef<string | null>(null);
  const pagesRef = useRef(pages);

  useEffect(() => {
    boardRef.current = board;
    pagesRef.current = pages;
  }, [board, pages]);

  // The one chain of requests.
  const first = useRef(initial !== null);
  useEffect(() => {
    document.documentElement.dataset.garage = 'started';
    let timer: ReturnType<typeof setTimeout> | undefined;
    let midnight: ReturnType<typeof setTimeout> | undefined;
    let running: AbortController | null = null;
    let stopped = false;
    let failures = 0;
    let reloadDue = false;
    let lastGood = first.current ? Date.now() : -Infinity;
    let off = first.current ? Date.parse(startedAt) - Date.now() : 0;
    const now = () => new Date(Date.now() + off);

    const plan = () => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(ask, nextDelay(now(), failures, Math.random()));
    };
    const say = () => {
      setToday(nyDate(now()));
      setBehindSince(Number.isFinite(lastGood) && isBehind(Date.now(), lastGood, failures, isNight(now())) ? lastGood + off : null);
    };
    async function ask() {
      if (stopped || running) return;
      const mine = (running = new AbortController());
      const timeout = setTimeout(() => mine.abort(), REQUEST_TIMEOUT_MS);
      let answer: 'on' | 'off' | 'error' = 'error';
      try {
        const res = await fetch(`/api/public/garage/${token}`, { cache: 'no-store', credentials: 'omit', signal: mine.signal });
        const body = (await res.json()) as { board: GarageBoard };
        answer = readAnswer(res.status, body);
        if (stopped) return;
        if (answer === 'on') {
          const fresh = body.board;
          failures = 0;
          lastGood = Date.now();
          off = Date.parse(fresh.now) - Date.now();
          setOffset((was) => (was !== null && Math.abs(was - off) < 2_000 ? was : off));
          if (!boardRef.current || boardFingerprint(boardRef.current) !== boardFingerprint(fresh)) {
            setBoard(fresh);
            if (pageCount(fresh.cards.length) === 1) setPlaces(fresh.cards.map((c) => c.key));
          }
          if (reloadDue) return reload(null);
          if (shouldReload(build, fresh.build, lastReload(), Date.now())) {
            if (pagesRef.current === 1) return reload(fresh.build);
            newVersion.current = fresh.build;
          }
        } else if (answer === 'off') setOff(true);
      } catch {
        // No internet, too slow, or not Koala's answer: the last good board stays.
      } finally {
        clearTimeout(timeout);
        running = null;
      }
      if (stopped || answer === 'off') return;
      if (answer === 'error') failures += 1;
      say();
      plan();
    }

    const atMidnight = () => {
      setToday(nyDate(now()));
      void ask();
      midnight = setTimeout(atMidnight, untilMidnight(new Date(now().getTime() + 1_000)) + 1_000);
    };
    const back = () => {
      if (!document.hidden) void ask();
    };
    queueMicrotask(() => {
      if (!stopped) setOffset(off);
    });
    if (first.current) plan();
    else void ask();
    midnight = setTimeout(atMidnight, untilMidnight(now()) + 500);
    const nightly = setTimeout(() => {
      reloadDue = true;
      void ask();
    }, untilNightlyReload(now(), Math.random()));
    // The note comes even while a request hangs.
    const watch = setInterval(say, 30_000);
    window.addEventListener('online', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      stopped = true;
      running?.abort();
      for (const t of [timer, midnight, nightly]) clearTimeout(t);
      clearInterval(watch);
      window.removeEventListener('online', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [token, build, startedAt]);

  // The pages of cards take turns; the board's own order comes back as one changes.
  useEffect(() => {
    if (pages < 2 || off) return;
    const t = setInterval(() => {
      if (newVersion.current) return reload(newVersion.current);
      setPlaces(boardRef.current?.cards.map((c) => c.key) ?? []);
      setPage((p) => p + 1);
    }, PAGE_MS);
    return () => clearInterval(t);
  }, [pages, off]);

  // Keep the screen awake (where the browser can), hide a still mouse pointer, walk against burn-in.
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const stay = async () => {
      if (document.hidden) return;
      try {
        lock = (await navigator.wakeLock?.request('screen')) ?? null;
        if (gone) void lock?.release();
      } catch {
        // Refused: the TV's own sleep setting decides.
      }
    };
    let still: ReturnType<typeof setTimeout>;
    const moved = () => {
      setIdle(false);
      clearTimeout(still);
      still = setTimeout(() => setIdle(true), 3_000);
    };
    void stay();
    still = setTimeout(() => setIdle(true), 3_000);
    const walk = setInterval(() => setShift((n) => n + 1), SHIFT_MS);
    document.addEventListener('visibilitychange', stay);
    window.addEventListener('mousemove', moved);
    return () => {
      gone = true;
      void lock?.release().catch(() => {});
      clearTimeout(still);
      clearInterval(walk);
      document.removeEventListener('visibilitychange', stay);
      window.removeEventListener('mousemove', moved);
    };
  }, []);

  if (off) return <OffScreen />;
  const placed = pages > 1 ? keepPlaces(places, cards) : cards;
  const at = page % pages;
  const shown = placed.slice(at * CARDS_PER_PAGE, (at + 1) * CARDS_PER_PAGE);
  const [dx, dy] = shiftAt(shift);
  const nothing = board !== null && cards.length === 0;
  return (
    <main className={`${s.root} ${idle ? s.idle : ''}`} data-testid="garage-screen">
      <div className={s.stage} style={{ transform: `translate(calc(${dx} * var(--u)), calc(${dy} * var(--u)))` }}>
        <header className={s.header}>
          <span className={s.plate}>
            {/* eslint-disable-next-line @next/next/no-img-element -- one small file, on a page kept simple for a TV's browser */}
            <img src={KOALA_LOGO_SRC} alt="Koala Insulation" width={200} height={144} />
          </span>
          <div className={s.titles}>
            <h1 className={s.title}>{board ? boardTitle(board.day, today) : 'Today’s jobs'}</h1>
            <p className={s.date}>{longDay(today)}</p>
          </div>
          {cards.length ? (
            <p className={s.score} data-testid="garage-score">
              <b>{board!.done}</b> of <b>{cards.length}</b> done
            </p>
          ) : null}
          <div className={s.clockBox}>
            <Clock start={startedAt} offset={offset} />
            {behindSince !== null ? (
              <p className={s.stale} data-testid="garage-stale">
                Last updated {formatTime(new Date(behindSince))}
              </p>
            ) : null}
          </div>
        </header>
        {board === null ? (
          <div className={s.wait}>
            <p>Connecting…</p>
          </div>
        ) : nothing ? (
          <NoJobs board={board} />
        ) : (
          <div className={s.body}>
            <section className={s.today} aria-label="Jobs">
              <div key={pages > 1 ? at : 'all'} className={`${s.page} ${pages > 1 ? s.turns : ''}`}>
                <JobCards cards={shown} layout={pages > 1 ? 'six' : layoutFor(shown.length)} />
              </div>
              {pages > 1 ? (
                <p className={s.dots} data-testid="garage-pages">
                  {Array.from({ length: pages }, (_, i) => (
                    <span key={i} className={i === at ? s.dotOn : s.dot} />
                  ))}
                  <span>
                    {at + 1} of {pages}
                  </span>
                </p>
              ) : null}
            </section>
            <SidePanel next={board.next} load={board.load} week={board.week} />
          </div>
        )}
        <Ticker items={board?.ticker ?? []} reduced={reduced} resetKey={board ? board.shown : ''} />
      </div>
    </main>
  );
}

function NoJobs({ board }: { board: GarageBoard }) {
  const next = board.next;
  const shown = next?.cards.slice(0, NEXT_CARDS) ?? [];
  return (
    <div className={s.nothing} data-testid="garage-nothing">
      <div className={s.nothingTop}>
        <div className={s.nothingHead}>
          <h2>No installs today</h2>
          <p>{next ? `Next up: ${next.tomorrow ? 'tomorrow, ' : ''}${longDay(next.day)}` : 'Nothing booked in the next two weeks.'}</p>
          {next && next.cards.length > shown.length ? <p className={s.nothingMore}>+{next.cards.length - shown.length} more</p> : null}
        </div>
        {board.week.installs ? <Week week={board.week} /> : null}
      </div>
      {shown.length ? <JobCards cards={shown} layout="six" wide /> : null}
    </div>
  );
}
