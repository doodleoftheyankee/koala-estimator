import { STATUS_WORDS, type GarageCard } from '@/lib/garage/board';
import { longTitle, timeLines, type Layout } from '@/lib/garage/screen';
import { StatusMark, Time } from './marks';
import s from './garage.module.css';

const TONE = { scheduled: s.scheduled, in_progress: s.progress, done: s.done } as const;

function Card({ card, where }: { card: GarageCard; where: Layout | 'few' | 'wide' }) {
  return (
    <article className={`${s.card} ${TONE[card.status]}`} data-testid="garage-card" data-status={card.status}>
      <header className={s.strip}>
        <span className={`${s.crew} ${(card.crew?.length ?? 0) > 18 ? s.crewLong : ''}`}>{card.crew ?? 'No crew yet'}</span>
        {card.day ? <span className={s.dayOf}>{card.day}</span> : null}
      </header>
      <div className={`${s.cardBody} ${card.time && timeLines(card.time).length > 1 ? s.beside : ''}`}>
        <div className={s.headline}>
          <h3 className={`${s.name} ${longTitle(card.title, where, card.time) ? s.nameLong : ''}`} data-testid="garage-name">{card.title}</h3>
          {card.time ? <Time className={s.time} long={s.timeLong} time={card.time} testId="garage-time" /> : null}
        </div>
        {card.place ? <p className={s.place}>{card.place}</p> : null}
        <p className={s.work}>{card.work}</p>
        <div className={s.foot}>
          <p className={s.chip} data-testid="garage-status">
            <StatusMark status={card.status} className={s.mark} />
            {STATUS_WORDS[card.status]}
          </p>
          {card.note ? <p className={s.note} data-testid="garage-note">{card.note}</p> : !card.time && !card.day && card.status === 'scheduled' ? <p className={s.note}>Time not set</p> : null}
        </div>
      </div>
    </article>
  );
}

const LAYOUT: Record<Layout | 'few' | 'wide', string> = { one: s.one!, two: s.two!, four: s.four!, six: s.six!, few: s.few!, wide: s.wide! };

export function JobCards({ cards, layout, wide = false }: { cards: readonly GarageCard[]; layout: Layout; wide?: boolean }) {
  const where = wide ? (cards.length <= 3 ? 'few' : 'wide') : layout;
  return (
    <div className={`${s.cards} ${LAYOUT[where]}`}>
      {cards.map((c) => (
        <Card key={c.key} card={c} where={where} />
      ))}
    </div>
  );
}
