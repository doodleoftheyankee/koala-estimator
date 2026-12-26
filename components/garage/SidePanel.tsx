import type { GarageBoard } from '@/lib/garage/board';
import { LOAD_LINES, longTitle, nextRows } from '@/lib/garage/screen';
import { Time } from './marks';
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
  const jobs = next?.cards ?? [];
  const shown = jobs.slice(0, nextRows(jobs.length, load, week.installs > 0));
  const lines = load ? (load.lines.length <= LOAD_LINES ? load.lines : load.lines.slice(0, LOAD_LINES - 1)) : [];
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
                <Time className={s.rowTime} long={s.rowTimeLong} time={c.time ?? c.day?.replace(/ of .*/, '') ?? '–'} testId="garage-next-time" />
                <span className={s.rowWords}>
                  <span className={`${s.rowName} ${longTitle(c.title, 'row', null) ? s.rowNameLong : ''}`} data-testid="garage-next-name">{c.title}</span>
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
