// The figures strip of the office lists. Its words can carry a name the owner typed (who pays the
// rebates, up to 60 characters, maybe one unbroken word such as a web address): the detail under a
// figure and the note under the strip break such a word rather than cut it off or push the page wider
// than a phone (rebate revenue, review round 1).
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { KpiStrip } from './index';

describe('KpiStrip', () => {
  const word = 'www.' + 'unbroken'.repeat(6) + '.example';
  const html = renderToStaticMarkup(
    <KpiStrip title="Figures for open jobs" items={[{ key: 'scheduled', label: 'Scheduled', value: '2', detail: `$7,310 signed work, $2,800 of it from ${word}` }]} note={`plus the rebates ${word} pays you`} />,
  );
  const classOf = (tag: string, has: string) => new RegExp(`<${tag} class="([^"]*)">[^<]*${has.replace(/[.$]/g, '\\$&')}`).exec(html)?.[1] ?? '';

  it('lets a long unbroken word in a detail wrap inside its tile', () => {
    expect(classOf('dd', '$7,310 signed work')).toContain('[overflow-wrap:anywhere]');
  });

  it('lets a long unbroken word in the note wrap inside the page', () => {
    expect(classOf('p', 'plus the rebates')).toContain('[overflow-wrap:anywhere]');
  });
});
