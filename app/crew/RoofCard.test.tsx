// The Roof card of the field tech sheet, from the copy the phone keeps: the figures a crew uses, that
// they are satellite estimates, the confidence, the house check, and each state with no lookup to
// show. Never a price. The link to the Roof lookup tool only for people who can open it.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ROOF_CARD_VERSION, roofToolHref, type RoofCard } from '@/lib/roof/jobCard';
import type { SavedRoof } from '@/lib/offline/crewRoofCore';
import { RoofCardView } from './RoofCard';

const CARD: RoofCard = {
  v: ROOF_CARD_VERSION,
  lookupId: '0d000000-0000-4000-8000-000000000001',
  stamp: 's',
  address: '6 Gable Test Ln, Newark, DE 19711, USA',
  jobAddress: '4 Gable Test Ln, Newark, DE 19711',
  picked: false,
  photoMonth: 'Jun 2023',
  photo: true,
  leftOut: false,
  leftOutUnseen: false,
  figures: { atticFloorSqft: 1450, roofSqft: 2480, pitches: ['6/12', '4/12'], faces: 5, eaveFt: 120, ridgeFt: 45, rakeFt: 80, stories: 2 },
  confidence: { level: 'check', label: 'Check', bandPct: 10, reasons: ['Medium-detail photo: check the pitch on site.'] },
  house: { checked: false, by: null, found: false },
};
const SAVED: SavedRoof = { state: 'done', stamp: 's', card: CARD, picture: 'data:image/jpeg;base64,AAAA', savedAt: '2026-12-23T15:00:00.000Z' };
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const view = (p: Partial<Parameters<typeof RoofCardView>[0]>) =>
  renderToStaticMarkup(createElement(RoofCardView, { saved: SAVED, looking: false, online: true, closed: false, canOpenTool: false, onRetry: () => undefined, ...p }));

describe('the Roof card', () => {
  it('shows the picture and the figures a crew uses, and says they are satellite estimates', () => {
    const html = view({});
    const t = text(html);
    expect(html).toContain('data-testid="sheet-roof"');
    expect(html).toContain('src="data:image/jpeg;base64,AAAA"');
    expect(html).toContain('alt="Satellite photo of the house with the roof outline drawn on it"');
    for (const s of ['Roof', 'These are satellite estimates. Check sizes on site.', 'Attic floor 1,450 sq ft', 'Roof surface 2,480 sq ft', 'Pitch 6/12, also 4/12', 'Roof faces 5', 'Eaves 120 ft', 'Ridges 45 ft', 'Rakes 80 ft', 'Stories 2',
      'Google matched this address: 6 Gable Test Ln, Newark, DE 19711, USA', 'Photo from Jun 2023.', 'Confidence: Check', 'Sizes may be about 10% off either way.', 'Medium-detail photo: check the pitch on site.',
      'Not checked on site: confirm this is the right house.']) expect(t).toContain(s);
    expect(t).not.toMatch(/\$|price|cost/i);
  });

  it('leaves out what the lookup does not carry', () => {
    const t = text(view({ saved: { ...SAVED, picture: null, card: { ...CARD, photoMonth: null, figures: { ...CARD.figures, eaveFt: null, ridgeFt: null, rakeFt: null, stories: null, pitches: [], atticFloorSqft: null } } } }));
    expect(t).not.toMatch(/Eaves|Ridges|Rakes|Stories/);
    expect(t).toContain('Attic floor Not known');
    expect(t).toContain('The photo of this roof is not on this phone.');
    expect(t).toContain('The date of the photo is not known.');
  });

  it('says what the striped parts of the picture are, and never calls a drawing a photo', () => {
    expect(text(view({}))).not.toContain('striped');
    const html = view({ saved: { ...SAVED, card: { ...CARD, photo: false, leftOut: true } } });
    expect(text(html)).toContain('The striped parts are not counted in the attic floor.');
    expect(html).toContain('alt="Drawing of the roof outline of the house"');
    expect(html).not.toContain('Satellite photo of the house');
    // Left out, but with no shape in the picture: nothing striped to look for.
    const unseen = text(view({ saved: { ...SAVED, card: { ...CARD, leftOutUnseen: true } } }));
    expect(unseen).toContain('Some parts of the roof are not counted in the attic floor. The picture does not show which.');
    expect(unseen).not.toContain('striped');
    const both = text(view({ saved: { ...SAVED, card: { ...CARD, leftOut: true, leftOutUnseen: true } } }));
    expect(both).toContain('The striped parts are not counted in the attic floor. Some other parts are not counted either, and the picture does not show which.');
  });

  it('says who checked the house', () => {
    expect(text(view({ saved: { ...SAVED, card: { ...CARD, house: { checked: true, by: 'Pat', found: false } } } }))).toContain('Right house: checked by Pat.');
  });

  it('links to the Roof lookup tool on that lookup for the owner, the office and an estimator; never for a crew', () => {
    expect(view({ canOpenTool: false })).not.toContain('/field/roof');
    const html = view({ canOpenTool: true });
    expect(html).toContain('href="/field/roof?lookup=0d000000-0000-4000-8000-000000000001&amp;address=4+Gable+Test+Ln%2C+Newark%2C+DE+19711"');
    expect(text(html)).toContain('Open in Roof lookup');
    // The job has no full address: Google's.
    expect(roofToolHref({ ...CARD, jobAddress: null })).toContain('address=6+Gable+Test+Ln');
  });

  it('never shows the job’s address as one Google matched', () => {
    const at = (picked: boolean) => text(view({ saved: { ...SAVED, card: { ...CARD, address: null, picked } } }));
    expect(at(true)).toContain('This roof was picked on the photo. Google gave no address for it.');
    expect(at(false)).toContain('Google gave no address for this roof.');
    for (const t of [at(true), at(false)]) expect(t).not.toMatch(/Gable Test Ln|Google matched this address/);
  });

  it('says when a Try again got no answer, not the old reason alone', () => {
    const failed: SavedRoof = { state: 'failed', stamp: null, picture: null, failure: { code: 'not_found', canRetry: true }, savedAt: SAVED.savedAt };
    const line = 'That try did not go through. Try again in a moment.';
    const html = view({ saved: failed, unreachable: true });
    expect(text(html)).toContain(line);
    expect(html).toMatch(/role="status"[^>]*>That try did not go through/);
    expect(html).toContain('<button');
    expect(text(view({ saved: failed }))).not.toContain(line);
    expect(text(view({ saved: failed, unreachable: true, online: false }))).not.toContain(line);
    expect(text(view({ saved: failed, unreachable: true, looking: true }))).not.toContain(line);
  });

  it('a finished job opened with no signal and nothing kept: never says none was saved', () => {
    const t = text(view({ saved: null, closed: true, online: false }));
    expect(t).toContain('No roof on this phone. If one was saved for this job, it shows the next time you open it with signal.');
    expect(t).not.toContain('No roof lookup was saved');
    // The server said there is none: that stands with no signal too.
    expect(text(view({ saved: { state: 'none', stamp: null, picture: null, savedAt: SAVED.savedAt }, closed: true, online: false }))).toContain('No roof lookup was saved for this job.');
  });

  it('says a lookup is running, to screen readers too', () => {
    const html = view({ saved: null, looking: true });
    expect(html).toContain('role="status"');
    expect(html).toContain('data-roof-state="looking"');
    expect(text(html)).toContain('Looking up the roof from the satellite photo. This can take a minute.');
  });

  it('says why a lookup failed, with Try again while one is left today and there is signal', () => {
    const failed = (canRetry: boolean): SavedRoof => ({ state: 'failed', stamp: null, picture: null, failure: { code: 'not_found', canRetry }, savedAt: SAVED.savedAt });
    const can = view({ saved: failed(true) });
    expect(text(can)).toContain('Google could not find this house from the address. Ask the office to check the address.');
    expect(can).toMatch(/<button[^>]*>.*Try again.*<\/button>/);
    const offline = view({ saved: failed(true), online: false });
    expect(offline).not.toContain('<button');
    expect(text(offline)).toContain('Try again when you have signal.');
    const spent = view({ saved: failed(false) });
    expect(spent).not.toContain('<button');
    expect(text(spent)).toContain('You can try again tomorrow.');
  });

  it('asks to confirm the house until a person has, also when Google matched the address', () => {
    const at = (house: RoofCard['house']) => view({ saved: { ...SAVED, card: { ...CARD, house } } });
    const found = at({ checked: false, by: null, found: true });
    expect(text(found)).toContain('Not checked on site: confirm this is the right house. Google matched the address to it, but nobody has looked.');
    expect(found).toMatch(/bg-hivis-wash[^>]*data-testid="roof-house-check"/);
    expect(at({ checked: true, by: 'Pat', found: false })).not.toMatch(/bg-hivis-wash[^>]*data-testid="roof-house-check"/);
  });

  it('says when the roof could not be loaded, and what to do, in place of "none yet" or an old answer', () => {
    const line = 'The roof could not be loaded. Open this job again to try once more.';
    expect(text(view({ saved: null, unreachable: true }))).toContain(line);
    expect(text(view({ saved: { state: 'no_address', stamp: null, picture: null, savedAt: SAVED.savedAt }, unreachable: true }))).toContain(line);
    // The kept roof stays, and with no signal the card says that instead.
    expect(text(view({ unreachable: true }))).not.toContain(line);
    expect(text(view({ saved: null, unreachable: true, online: false }))).toContain('No roof on this phone yet.');
  });

  it('tells the owner and the office what to do, never to ask the office', () => {
    const at = (saved: SavedRoof) => text(view({ saved, office: true }));
    expect(at({ state: 'no_address', stamp: null, picture: null, savedAt: SAVED.savedAt })).toContain("Add the street, town, state and ZIP to the job's address.");
    expect(at({ state: 'failed', stamp: null, picture: null, failure: { code: 'not_found', canRetry: true }, savedAt: SAVED.savedAt })).toContain("Google could not find this house from the address. Check the job's address.");
  });

  it('says the address is missing, that the lookup is not set up, or that there is nothing yet', () => {
    const at = (state: SavedRoof['state']) => text(view({ saved: { state, stamp: null, picture: null, savedAt: SAVED.savedAt } }));
    expect(at('no_address')).toContain('The address is missing, so the roof cannot be looked up.');
    expect(at('not_configured')).toContain('The roof lookup is not set up. Ask the office.');
    expect(text(view({ saved: null, online: false }))).toContain('No roof on this phone yet. It is looked up the next time this job is opened with signal.');
    expect(text(view({ saved: null, closed: true }))).toContain('No roof lookup was saved for this job.');
  });
});
