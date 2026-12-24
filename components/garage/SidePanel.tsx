import type { GarageBoard } from '@/lib/garage/board';
import s from './garage.module.css';

/** Monday to Sunday: how many installs, how many done. A block for each, so it reads without counting. */
export function Week({ week }: Pick<GarageBoard, 'week'>) {
  return (
    <section className={s.panel} data-testid="garage-week">
      <h2 className={s.panelTitle}>This week</h2>
      <div className={s.week}>
        <p className={s.weekWords}>
          <span>
            <b>{week.done}</b> done
          </span>
          <span>
            <b>{week.installs}</b> {week.installs === 1 ? 'install' : 'installs'}
          </span>
        </p>
        {week.installs <= 40 ? (
          <div className={s.weekBar} aria-hidden="true">
            {Array.from({ length: week.installs }, (_, i) => (
              <span key={i} className={i < week.done ? s.weekDone : undefined} />
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** Beside today's cards: the next day's jobs, and what to load today when signed quotes say it. */
export function SidePanel({ next, load, week }: Pick<GarageBoard, 'next' | 'load' | 'week'>) {
  const rows = load ? 4 : week.installs ? 5 : 7;
  const jobs = next?.cards ?? [];
  // One line is worth more as a job than as "+1 more".
  const shown = jobs.length <= rows ? jobs : jobs.slice(0, rows - 1);
  const lines = load ? (load.lines.length <= 5 ? load.lines : load.lines.slice(0, 4)) : [];
  return (
    <aside className={s.rail}>
      <section className={`${s.panel} ${s.grow}`} data-testid="garage-next">
        <h2 className={s.panelTitle}>
          {next ? next.label : 'Tomorrow'}
          {jobs.length ? <span className={s.count}>{jobs.length === 1 ? '1 job' : `${jobs.length} jobs`}</span> : null}
        </h2>
        {next ? (
          <ul className={s.rows}>
            {shown.map((c) => (
              <li key={c.key} className={s.row}>
                <span className={s.rowTime}>{c.time ?? c.day?.replace(/ of .*/, '') ?? '–'}</span>
                <span className={s.rowWords}>
                  <span className={s.rowName}>{c.title}</span>
                  <span className={s.rowCrew}>{[c.crew ?? 'No crew yet', c.time ? c.day : null].filter(Boolean).join(' · ')}</span>
                </span>
              </li>
            ))}
            {shown.length < jobs.length ? <li className={s.more}>+{jobs.length - shown.length} more</li> : null}
          </ul>
        ) : (
          <p className={s.quiet}>Nothing booked in the next two weeks.</p>
        )}
      </section>
      {load ? (
        <section className={s.panel} data-testid="garage-load">
          <h2 className={s.panelTitle}>Load today</h2>
          <ul className={s.loads}>
            {lines.map((l, i) => (
              <li key={i} className={s.loadLine}>
                <span className={s.loadName}>{l.name}</span>
                <span className={s.loadQty}>{l.qty}</span>
              </li>
            ))}
            {lines.length < load.lines.length ? <li className={s.more}>+{load.lines.length - lines.length} more</li> : null}
          </ul>
          {load.signedOnly ? <p className={s.loadNote}>From signed Koala quotes only</p> : null}
        </section>
      ) : week.installs ? (
        <Week week={week} />
      ) : null}
    </aside>
  );
}
