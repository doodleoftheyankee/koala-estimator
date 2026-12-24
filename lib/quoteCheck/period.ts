// The period Quote check looks at: quotes by their date, New York days. Pure.
export type PeriodKey = '30' | '90' | 'year' | 'all' | 'dates';
export const PERIODS: ReadonlyArray<{ key: Exclude<PeriodKey, 'dates'>; label: string }> = [
  { key: '30', label: 'Last 30 days' },
  { key: '90', label: 'Last 90 days' },
  { key: 'year', label: 'This year' },
  { key: 'all', label: 'Every quote' },
];
export interface Period {
  key: PeriodKey;
  from: string;
  through: string;
  /** Said when the dates typed could not be used. */
  problem: string | null;
}
export type Params = Record<string, string | string[] | undefined>;
export const one = (p: Params, key: string): string | undefined => {
  const v = p[key];
  return Array.isArray(v) ? v[0] : v;
};

const FIRST_DAY = '2000-01-01';
const isDay = (s: string | undefined): s is string => {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const daysBack = (today: string, n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export function parsePeriod(p: Params, today: string): Period {
  const usual: Period = { key: '90', from: daysBack(today, 89), through: today, problem: null };
  switch (one(p, 'period')) {
    case '30':
      return { ...usual, key: '30', from: daysBack(today, 29) };
    case 'year':
      return { ...usual, key: 'year', from: `${today.slice(0, 4)}-01-01` };
    case 'all':
      return { ...usual, key: 'all', from: FIRST_DAY, through: '2999-12-31' };
    case 'dates': {
      const [from, through] = [one(p, 'from'), one(p, 'through')];
      if (isDay(from) && isDay(through) && from <= through) return { key: 'dates', from, through, problem: null };
      return { ...usual, problem: 'Pick a first day and a last day, the first one earlier. The last 90 days are shown.' };
    }
    default:
      return usual;
  }
}

export const periodQuery = (p: Period): string =>
  p.key === 'dates' ? new URLSearchParams({ period: 'dates', from: p.from, through: p.through }).toString() : `period=${p.key}`;
