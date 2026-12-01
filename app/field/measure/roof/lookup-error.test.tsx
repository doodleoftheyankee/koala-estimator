// A failed lookup's card (P1-C), drawn without a browser: what happened in words, and the next steps
// that can get past it. Not found offers Edit address, Use my location and Measure by hand; no roof
// data offers Measure by hand; Try again only where a second try can work. Nothing says what a
// lookup costs.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LookupFailed } from '@/lib/offline/roofLookup';
import { NO_ROOF_MESSAGE } from '@/lib/roof/lookup';
import { LookupError } from './LookupError';
import type { FailedSteps } from './useTakeoff';

const noop = () => undefined;
const page: FailedSteps = { onEditAddress: noop, onMeasure: noop, onUseLocation: noop };
const sheet: FailedSteps = { onMeasure: noop, onUseLocation: noop };

function card(code: string, message: string, steps: FailedSteps, o: { pin?: boolean; hasPhoto?: boolean; locationError?: string | null } = {}) {
  return renderToStaticMarkup(
    <LookupError
      error={new LookupFailed(message, code)}
      failed={{ pin: o.pin ? { lat: 39.68, lng: -75.75 } : null, fresh: false }}
      label="1 Nowhere Ln, Newark, DE"
      steps={steps}
      hasPhoto={o.hasPhoto ?? false}
      locationError={o.locationError ?? null}
      onRetry={noop}
      onTapRoof={noop}
    />,
  );
}

/** The card's buttons in order: their words and whether each is the hi-vis (main) one. */
function buttons(html: string) {
  return [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({
    text: m[2]!.replace(/<[^>]+>/g, '').trim(),
    main: /bg-hivis/.test(m[1]!),
  }));
}
const words = (html: string) => buttons(html).map((b) => b.text);
const main = (html: string) => buttons(html).filter((b) => b.main).map((b) => b.text);
const NOT_FOUND = "Google couldn't find that address. Check the spelling, or add the town and state.";

describe('a failed lookup', () => {
  it('not found, on the page: Edit address first, then Use my location and Measure by hand; no Try again', () => {
    const html = card('not_found', NOT_FOUND, page);
    expect(words(html)).toEqual(['Edit address', 'Use my location', 'Measure by hand']);
    expect(main(html)).toEqual(['Edit address']);
    expect(html).toContain('role="alert"');
    expect(html).toContain('Looked up: 1 Nowhere Ln, Newark, DE');
  });

  it('not found, in the area sheet: Use my location and Measure by hand; no Try again', () => {
    expect(words(card('not_found', NOT_FOUND, sheet))).toEqual(['Use my location', 'Measure by hand']);
    // A phone that can't say where it is has no Use my location.
    expect(words(card('not_found', NOT_FOUND, { onMeasure: noop }))).toEqual(['Measure by hand']);
  });

  it('no roof data: Measure by hand, on the page too; no Try again', () => {
    const html = card('no_roof_data', NO_ROOF_MESSAGE, page);
    expect(words(html)).toEqual(['Measure by hand', 'Edit address']);
    expect(main(html)).toEqual(['Measure by hand']);
    expect(words(card('no_roof_data', NO_ROOF_MESSAGE, sheet))).toEqual(['Measure by hand']);
  });

  it('no signal, too slow or busy: Try again, with Measure by hand beside it', () => {
    for (const code of ['unreachable', 'timeout', 'busy']) {
      const html = card(code, 'The lookup took too long. Try again, or measure by hand.', page);
      expect(words(html)).toEqual(['Try again', 'Measure by hand']);
      expect(main(html)).toEqual(['Try again']);
    }
  });

  it('a roof tapped on the photo that Google had nothing for: tap another', () => {
    const html = card('not_found', NOT_FOUND, sheet, { pin: true, hasPhoto: true });
    expect(words(html)[0]).toBe('Tap the right roof');
    expect(html).toContain('Looked up: the roof you tapped on the photo');
    // A spot looked up from the phone's location (no photo yet) is named as it was looked up.
    expect(card('not_found', NOT_FOUND, page, { pin: true })).toContain('Looked up: 1 Nowhere Ln, Newark, DE');
  });

  it("says plainly when the phone won't share its location", () => {
    const html = card('not_found', NOT_FOUND, page, { locationError: "Location is off for this site. Turn it on in the browser's settings, or type the address." });
    expect(html).toContain('Location is off for this site.');
  });

  it('never says what a lookup costs', () => {
    for (const [code, message] of [
      ['not_found', NOT_FOUND],
      ['no_roof_data', NO_ROOF_MESSAGE],
      ['timeout', 'The lookup took too long. Try again, or measure by hand.'],
    ] as const) {
      expect(card(code, message, page).replace(/<[^>]+>/g, ' ')).not.toMatch(/paid|cost|charge|\$/i);
    }
  });
});
