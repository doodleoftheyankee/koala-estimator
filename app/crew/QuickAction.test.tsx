// The job screen's main action on the first screen (review round 3): the tech sheet's band fills a
// phone's first screen, so while Start job or Complete job is not fully on screen (above the tab bar,
// below the Back bar) the Back bar carries it, as a 48 px button named apart from the card's own.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { QuickAction, fullyShown, shownMargin, tabBarTop } from './QuickAction';

const render = (status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled', over: { online?: boolean; busy?: null | 'start' | 'undo' | 'complete' } = {}) =>
  renderToStaticMarkup(createElement(QuickAction, { status, online: over.online ?? true, busy: over.busy ?? null, onAct: () => {} }));

describe('QuickAction', () => {
  it('Start for a job not started, Complete for one under way: a 48 px hi-vis button', () => {
    const start = render('scheduled');
    expect(start).toMatch(/^<button[^>]*type="button"/);
    expect(start).toMatch(/>Start<\/button>$/);
    expect(start).toMatch(/\bmin-h-12\b/);
    expect(start).toMatch(/\bbg-hivis\b/);
    expect(render('in_progress')).toMatch(/>Complete<\/button>$/);
  });

  it('nothing for a job done or cancelled', () => {
    expect(render('completed')).toBe('');
    expect(render('cancelled')).toBe('');
  });

  it('with no signal, or while one is under way: greyed, and a tap only shows the card (with why)', () => {
    const off = render('scheduled', { online: false });
    expect(off).toMatch(/aria-disabled="true"/);
    expect(off).not.toMatch(/\bbg-hivis\b/);
    expect(off).not.toMatch(/\sdisabled=""/);
    expect(render('in_progress', { busy: 'complete' })).toMatch(/>Completing…<\/button>$/);
    expect(render('scheduled', { busy: 'start' })).toMatch(/>Starting…<\/button>$/);
  });
});

describe('fully on screen, between the Back bar and the tab bar', () => {
  it('is shown only when the whole button is between them', () => {
    // The 390x844 phone: the Back bar to 57, the tab bar from 777.
    expect(fullyShown({ top: 773, bottom: 837 }, 57, 777)).toBe(false);
    expect(fullyShown({ top: 866, bottom: 930 }, 57, 777)).toBe(false);
    expect(fullyShown({ top: 40, bottom: 104 }, 57, 777)).toBe(false);
    expect(fullyShown({ top: 270, bottom: 334 }, 57, 777)).toBe(true);
  });

  it('the margin the browser watches with: the Back bar off the top, the tab bar off the bottom', () => {
    expect(shownMargin(57, 777, 844)).toBe('-57px 0px -67px 0px');
    expect(shownMargin(0, 900, 900)).toBe('0px 0px 0px 0px');
  });
});

describe('where the tab bar starts (review round 4)', () => {
  const bar = (rects: number, top: number) => ({ getClientRects: () => ({ length: rects }), getBoundingClientRect: () => ({ top }) });

  it('a phone: the top of the tab bar', () => {
    expect(tabBarTop(bar(1, 777), 844)).toBe(777);
  });

  it('from 1024 px the bar is hidden by its class (display: none, no box, its top reads 0): the bottom of the screen, never 0', () => {
    expect(tabBarTop(bar(0, 0), 900)).toBe(900);
    expect(shownMargin(57, tabBarTop(bar(0, 0), 900), 900)).toBe('-57px 0px 0px 0px');
  });

  it('no tab bar, or one off the screen: the bottom of the screen', () => {
    expect(tabBarTop(null, 768)).toBe(768);
    expect(tabBarTop(bar(1, 1200), 768)).toBe(768);
    expect(tabBarTop(bar(1, 0), 768)).toBe(768);
  });
});
