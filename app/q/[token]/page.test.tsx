// The customer's quote page as the server renders it (page.tsx, with SignForm and parts.tsx), in the
// proposal design: every word, date and figure on it is the quote document's own (hard rule 1), for a
// document sent before the accuracy round and one sent after, with and without financing, with and
// without the franchise's Wisetack link; the house's markers carry the numbers of the chosen option's
// lines; and every closed state (signed, superseded, declined, expired, not found, error) says what it
// said before. Made-up customers only.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { priceEstimate } from '@/lib/pricing';
import { coefficients, snapshot } from '@/lib/pricing/__fixtures__/seed';
import { consentFor, esignConsent, LEGACY_ESIGN_CONSENT } from '@/lib/quotes/consent';
import { financingLine } from '@/lib/quotes/email';
import type { PublicQuoteRow } from '@/lib/quotes/lookup';
import { buildQuoteDocument, DEFAULT_BRAND_COLOR, documentTimeZone, type QuoteDocument } from '@/lib/quotes/model';
import { newArea, newDraft, toEstimateInput } from '@/lib/sync/draft';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', async (orig) => ({ ...(await orig<typeof import('next/navigation')>()), useRouter: () => ({ refresh() {}, push() {}, replace() {} }) }));
// The page records a view through the service client; here there is no database (the page goes on).
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => {
      throw new Error('no database in this test');
    },
  }),
}));
const data = vi.hoisted(() => ({ quote: null as unknown, link: null as string | null, branding: null as unknown }));
vi.mock('./data', () => ({
  getQuote: async () => data.quote,
  getWisetackLink: async () => data.link,
  getSettingsBranding: async () => data.branding,
}));

const { default: QuotePage, metadata: pageMetadata } = await import('./page');
const { default: QuoteNotFound } = await import('./not-found');
const { default: QuoteError } = await import('./error');
const { expiredOn, longDate, monthlyFigure, price, priceExact, shortDate } = await import('./quote-view');

const TOKEN = 'k'.repeat(43);
const WISETACK = 'https://wisetack.example/apply/sample-franchise';

function makeDoc(withFinancing = false, { shopOffice = true }: { shopOffice?: boolean } = {}): QuoteDocument {
  const d = newDraft(new Date('2026-12-10T15:00:00Z'));
  d.customer = { ...d.customer, firstName: 'Kit', lastName: 'Sample', email: 'kit@example.com' };
  d.property = { ...d.property, street: '14 Sample Ct', city: 'Testville', state: 'IL', zip: '62701' };
  d.areas = [
    { ...newArea('attic'), sqft: 1160, currentR: 19 },
    { ...newArea('rim_joist'), sqft: 132 },
    ...(shopOffice ? [{ ...newArea('commercial'), name: 'Shop office', sqft: 300 }] : []),
  ];
  d.notes = 'We will cover the floors before we start.';
  const priced = priceEstimate(toEstimateInput(d), snapshot, coefficients);
  return buildQuoteDocument({
    draft: d,
    options: priced.options.map((o) => ({ ...o, financing: withFinancing ? { provider: 'Lender', apr: 0.089, termMonths: 24, monthly: Math.round(o.price / 21.9) } : null })),
    version: 1,
    quoteNumber: 'AA-2026-0042-v1',
    issuedAt: new Date('2026-12-10T15:00:00Z'),
    validDays: 30,
    branding: { company: 'Acme Attics of Springfield', license: 'HIC 77-0042', phone: '(555) 010-0199', email: 'office@acme.example', website: null, primaryColor: DEFAULT_BRAND_COLOR, logoUrl: null },
    estimator: { name: 'Sam Rivera', email: 'sam@acme.example' },
    terms: 'Terms as the franchise wrote them.',
    warranty: 'Warranty as the franchise wrote it.',
    consent: esignConsent('IL'),
  });
}

/** The same document as one sent before the accuracy round: no format, consent or zone of its own, lines with no kind. */
function sentBefore(doc: QuoteDocument): QuoteDocument {
  const copy: Partial<QuoteDocument> = { ...doc, options: doc.options.map((o) => ({ ...o, items: o.items.map((i) => ({ areaName: i.areaName, description: i.description, price: i.price })) })) };
  delete copy.format;
  delete copy.consent;
  delete copy.timeZone;
  return copy as QuoteDocument;
}

function row(doc: QuoteDocument, over: Partial<PublicQuoteRow> = {}): PublicQuoteRow {
  return {
    id: 'q1',
    estimate_id: 'e1',
    version: 1,
    status: 'viewed',
    pdf_path: 'x.pdf',
    pdf_sha256: 'x',
    expires_at: '2099-01-01T00:00:00Z',
    first_viewed_at: '2026-12-11T10:00:00Z',
    signed_at: null,
    signed_tier: null,
    signed_price: null,
    signer_name: null,
    signed_pdf_path: null,
    document: doc,
    ...over,
  };
}

async function page(doc: QuoteDocument, opts: { over?: Partial<PublicQuoteRow>; link?: string | null } = {}) {
  data.quote = row(doc, opts.over);
  data.link = opts.link ?? null;
  const el = await QuotePage({ params: Promise.resolve({ token: TOKEN }) });
  return renderToStaticMarkup(el);
}

/** The page as text: tags out, entities read. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .replace(/ ([.,!?;:])(?=\s|$)/g, '$1');

/** Every string the document itself says that the open page shows, for the option it opens on. */
function docStrings(doc: QuoteDocument): string[] {
  const tz = documentTimeZone(doc);
  const chosen = doc.options.find((o) => o.tier === doc.recommendedTier)!;
  return [
    doc.quoteNumber,
    doc.customer.name,
    [doc.property.line1, doc.property.line2].join(', '),
    longDate(doc.issuedAt, tz),
    shortDate(doc.validUntil),
    doc.estimator.name,
    doc.notes!,
    doc.terms,
    doc.warranty,
    consentFor(doc),
    ...doc.options.flatMap((o) => [o.label, price(o.price), ...o.bullets]),
    ...chosen.items.flatMap((i) => [i.description, price(i.price), ...(i.areaName ? [i.areaName] : [])]),
  ];
}

/** The figures a page may show: the document's own amounts (and its monthly figures). */
function allowedFigures(doc: QuoteDocument): Set<string> {
  const ok = new Set<string>();
  for (const o of doc.options) {
    ok.add(price(o.price));
    ok.add(priceExact(o.price));
    if (o.financing) {
      ok.add(monthlyFigure(o.financing));
      for (const m of financingLine(o.financing).match(/\$[\d,]+(?:\.\d\d)?/g) ?? []) ok.add(m);
    }
    for (const i of o.items) ok.add(price(i.price));
  }
  return ok;
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the open quote: the document\'s own words and figures, in the new design', () => {
  it.each([
    ['sent after the accuracy round (format 2)', makeDoc()],
    ['sent before it (no format: cents in sentences, its own consent)', sentBefore(makeDoc())],
  ])('a document %s says everything it said, and nothing it did not', async (_, doc) => {
    const html = await page(doc);
    const t = text(html);
    for (const s of docStrings(doc)) expect(t, s).toContain(s.replace(/\s+/g, ' '));
    for (const s of t.match(/\$[\d,]+(?:\.\d\d)?/g) ?? []) expect(allowedFigures(doc), `${s} is not a figure of the quote`).toContain(s);
    // The accept sentence: whole dollars for a new quote, cents for one sent before (hard rule 1).
    const chosen = doc.options.find((o) => o.tier === doc.recommendedTier)!;
    const legacy = !doc.format;
    expect(html).toContain(`for <strong class="font-extrabold">${legacy ? priceExact(chosen.price) : price(chosen.price)}</strong>.`);
    expect(t).toContain(legacy ? LEGACY_ESIGN_CONSENT : esignConsent('IL'));
    // The design: the band with the title, the house, the options and the numbered lines.
    expect(html).toContain('data-testid="proposal-band"');
    // The approved design's heading, and the browser tab names the page the same way.
    expect(t).toContain('Your home comfort proposal');
    expect(pageMetadata.title).toEqual({ absolute: 'Your home comfort proposal' });
    expect(html).toContain('data-testid="house-drawing"');
    expect(html.match(/role="radio"/g)).toHaveLength(doc.options.length);
    expect(html.match(/<canvas/g)).toHaveLength(1);
  });

  it('the markers on the house carry the numbers of the chosen option\'s lines on a spot; a line on none is numbered with no marker; job lines have no number', async () => {
    const doc = makeDoc();
    const html = await page(doc);
    const markers = [...html.matchAll(/<g data-marker="(\d+)" data-spot="([a-z_]+)"/g)].map((m) => `${m[1]}:${m[2]}`);
    const lines = [...html.matchAll(/<li[^>]*data-line="[^"]*"[^>]*data-n="(\d+)"[^>]*data-spot="([a-z_]*)"/g)].map((m) => ({ n: m[1]!, spot: m[2]! }));
    expect(markers.length).toBeGreaterThan(0);
    expect(markers).toEqual(lines.filter((l) => l.spot).map((l) => `${l.n}:${l.spot}`));
    // The shop office (a commercial area) is on no spot of the house: its own number, no marker.
    expect(lines.some((l) => !l.spot)).toBe(true);
    const chosen = doc.options.find((o) => o.tier === doc.recommendedTier)!;
    expect(lines).toHaveLength(chosen.items.filter((i) => i.kind === 'work').length);
    expect(lines.map((l) => Number(l.n))).toEqual(lines.map((_, i) => i + 1));
    // The legend names each spot with its numbers.
    expect(html).toContain('aria-label="Where the work is"');
  });

  it('says "Each number matches a spot on the drawing" only when every numbered line has its marker; else what holds', async () => {
    // makeDoc's shop office (a commercial area) keeps its number with no marker on the house.
    const html = await page(makeDoc());
    const off = [...html.matchAll(/<li[^>]*data-line="[^"]*"[^>]*data-n="(\d+)"[^>]*data-spot=""/g)].map((m) => m[1]);
    expect(off.length).toBeGreaterThan(0);
    for (const n of off) expect(html).not.toContain(`data-marker="${n}"`);
    expect(text(html)).not.toContain('Each number matches a spot on the drawing.');
    expect(text(html)).toContain('Each number on the drawing matches a line below.');
    // The attic and the rim joists only: every number has its spot.
    const all = await page(makeDoc(false, { shopOffice: false }));
    expect([...all.matchAll(/<li[^>]*data-line="[^"]*"[^>]*data-n="\d+"[^>]*data-spot=""/g)]).toHaveLength(0);
    expect(text(all)).toContain('Each number matches a spot on the drawing.');
    expect(text(all)).not.toContain('Each number on the drawing matches a line below.');
  });

  it('the Good option of a quote with a commercial area: its blown fiberglass is numbered on no spot, never on the attic as "Attic insulation"', async () => {
    const doc = { ...makeDoc(), recommendedTier: 'good' as const };
    const good = doc.options.find((o) => o.tier === 'good')!;
    const shop = good.items.findIndex((i) => i.areaName === 'Shop office');
    expect(good.items[shop]!.description).toMatch(/^Blown Fiberglass/);
    const html = await page(doc);
    expect(/data-testid="work-list" data-tier="([a-z]+)"/.exec(html)![1]).toBe('good');
    const li = new RegExp(`<li[^>]*data-line="i${shop}"[^>]*data-n="(\\d+)"[^>]*data-spot="([a-z_]*)"`).exec(html)!;
    expect(li[2]).toBe('');
    expect(html).not.toContain(`data-marker="${li[1]}"`);
    // The legend names it by its area, off the drawing; the attic's chip has only the attic's own lines.
    const chips = [...html.matchAll(/<li[^>]*data-legend="([\d,]+)"[^>]*>([\s\S]*?)<\/li>/g)].map((m) => ({ numbers: m[1]!.split(','), label: text(m[2]!) }));
    expect(chips.find((c) => c.numbers.includes(li[1]!))!.label).toContain('Shop office');
    expect(chips.filter((c) => /Attic/.test(c.label)).flatMap((c) => c.numbers)).not.toContain(li[1]);
    expect(text(html)).not.toContain('Each number matches a spot on the drawing.');
    expect(text(html)).toContain('Each number on the drawing matches a line below.');
  });

  it('a long unbroken word wraps instead of running off a 390 px phone: the area over the line\'s price, the title on the band, the notes', async () => {
    const doc = makeDoc();
    const html = await page(doc);
    const chosen = doc.options.find((o) => o.tier === doc.recommendedTier)!;
    const area = chosen.items.find((i) => i.kind === 'work' && i.areaName)!.areaName!;
    const label = new RegExp(`<span class="([^"]*)"[^>]*>${area}</span>`).exec(html)!;
    expect(label[1]).toContain('[overflow-wrap:anywhere]');
    expect(/<h1[^>]*class="([^"]*)"/.exec(html)![1]).toContain('[overflow-wrap:anywhere]');
    expect(/<section aria-labelledby="notes-heading"[\s\S]*?<p class="([^"]*)"/.exec(html)![1]).toContain('[overflow-wrap:anywhere]');
    // An option's bullet (the owner's own words, a long link or product code among them) wraps inside its
    // card, and the card (a grid item) can shrink to the column: the page never widens past the phone.
    const bullet = doc.options.find((o) => o.bullets.length)!.bullets[0]!;
    const bulletTag = new RegExp(`<span class="([^"]*)">${bullet.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</span>`).exec(html)!;
    expect(bulletTag[1]).toContain('[overflow-wrap:anywhere]');
    for (const card of html.matchAll(/<button[^>]*role="radio"[^>]*class="([^"]*)"/g)) expect(card[1]!.split(/\s+/)).toContain('min-w-0');
    // The thank-you title says the name the customer typed.
    const signed = await page(doc, { over: { status: 'signed', signed_at: '2026-12-12T16:00:00Z', signed_tier: 'better', signer_name: 'Kit Samplesamplesamplesamplesampleson' } });
    expect(/<h1[^>]*class="([^"]*)"/.exec(signed)![1]).toContain('[overflow-wrap:anywhere]');
  });

  it("the estimator's email is a line of its own that wraps (a long address never runs under the Email button or off a 390 px phone), open and closed", async () => {
    const doc = makeDoc();
    const email = 'bartholomew.estimatorsonfieldington@example.com';
    doc.estimator = { ...doc.estimator, email };
    for (const over of [{}, { status: 'signed' as const, signed_at: '2026-12-12T16:00:00Z', signed_tier: 'better' as const, signer_name: 'Kit Sample' }, { status: 'expired' as const, expires_at: '2026-12-01T02:30:00Z' }]) {
      const html = await page(doc, { over });
      const card = /<section aria-labelledby="contact-heading"[\s\S]*?<\/section>/.exec(html)![0];
      // "Your estimator" says just that; the email is the next line, a block that wraps anywhere inside the column, still a 48 px target.
      expect(card).toMatch(/<p class="[^"]*">Your estimator<\/p>/);
      const link = new RegExp(`<a href="mailto:${email}" class="([^"]*)">${email}</a>`).exec(card);
      expect(link, JSON.stringify(over)).not.toBeNull();
      const cls = link![1]!.split(/\s+/);
      expect(cls).toEqual(expect.arrayContaining(['flex', 'min-h-12', 'max-w-full', '[overflow-wrap:anywhere]']));
      expect(cls).not.toContain('inline-flex');
      // The address and the name are still the document's own; the Email button beside them too.
      expect(card).toContain(`aria-label="Email ${doc.estimator.name}"`);
    }
  });

  it('the legend\'s and the list\'s numbers are Koala lime with dark numbers, as the approved design draws them; the markers stay the band\'s; hi-vis is the sign button\'s alone', async () => {
    const html = await page(makeDoc());
    const list = /<section[^>]*data-testid="work-list"[\s\S]*?<\/section>/.exec(html)![0];
    const listBadges = [...list.matchAll(/<li[^>]*data-n="\d+"[^>]*>\s*<span aria-hidden="true" class="([^"]*)"/g)].map((m) => m[1]!);
    expect(listBadges.length).toBeGreaterThan(0);
    for (const c of listBadges) expect(c.split(/\s+/)).toEqual(expect.arrayContaining(['bg-brand-lime', 'text-on-brand-lime', 'print-exact']));
    const legend = /<ul[^>]*aria-label="Where the work is"[\s\S]*?<\/ul>/.exec(html)![0];
    const drawnChips = [...legend.matchAll(/<li[^>]*data-legend="[^"]*"[^>]*>([\s\S]*?)<\/li>/g)].filter((m) => !m[1]!.includes('(not on the drawing)'));
    expect(drawnChips.length).toBeGreaterThan(0);
    for (const m of drawnChips) expect(/<span aria-hidden="true" class="([^"]*)"/.exec(m[1]!)![1]!.split(/\s+/)).toContain('bg-brand-lime');
    expect(`${list}${legend}`).not.toMatch(/(?<![\w-])bg-(hivis|band)(?![\w-])/);
  });

  it('a line with a marker on the house can be pointed at or reached with Tab (its marker lights up on the drawing); a line with none is not a stop', async () => {
    const html = await page(makeDoc());
    const markers = new Set([...html.matchAll(/<g data-marker="(\d+)"/g)].map((m) => m[1]));
    const lis = [...html.matchAll(/<li([^>]*data-line="[^"]*"[^>]*)>/g)].map((m) => ({ n: /data-n="(\d+)"/.exec(m[1]!)?.[1] ?? null, stop: /tabindex="0"/.test(m[1]!) }));
    expect(lis.filter((l) => l.stop).map((l) => l.n)).toEqual([...markers]);
    expect(lis.some((l) => !l.stop && l.n !== null)).toBe(true);
    // Nothing lit until a line is pointed at.
    expect(html).not.toContain('data-hot="true"');
  });

  it('with no financing on the quote and no Wisetack link: no financing box, no monthly figure, no button', async () => {
    const html = await page(makeDoc());
    expect(html).not.toContain('data-testid="financing"');
    expect(html).not.toContain('/mo');
    expect(html).not.toMatch(/wisetack/i);
  });

  it('with financing on the quote: its figures as the page showed them, word for word; no rate of the page\'s own', async () => {
    const doc = makeDoc(true);
    const html = await page(doc);
    const chosen = doc.options.find((o) => o.tier === doc.recommendedTier)!;
    expect(html).toContain('data-testid="financing"');
    expect(html).toContain(`${monthlyFigure(chosen.financing!)}/mo`);
    expect(text(html)).toContain(financingLine(chosen.financing!));
    expect(html).not.toMatch(/wisetack/i);
  });

  it.each([
    ['sent after the accuracy round (format 2)', makeDoc(true)],
    ['sent before it', sentBefore(makeDoc(true))],
  ])('with financing, a document %s: on every screen (the sign bar is on desktops only), "or about $X/mo¹ for N months" and the disclosure as footnote ¹, as the page said it', async (_, doc) => {
    const html = await page(doc);
    const fin = doc.options.find((o) => o.tier === doc.recommendedTier)!.financing!;
    // Everything but the sign bar: what a phone shows (the bar's "or about" line is hidden below 1024px).
    const phone = html.replace(/<aside[^>]*aria-label="Your choice"[\s\S]*?<\/aside>/, '');
    expect(phone).not.toContain('aria-label="Your choice"');
    const box = /<section[^>]*data-testid="financing"[\s\S]*?<\/section>/.exec(phone)![0];
    expect(text(box)).toContain(`or about ${monthlyFigure(fin)}/mo 1 for ${fin.termMonths} months`);
    expect(box).toMatch(new RegExp(`${monthlyFigure(fin).replace(/[$]/g, '\\$')}/mo<sup aria-hidden="true">1</sup>`));
    expect(box).toMatch(/<sup aria-hidden="true">1<\/sup> ?/);
    expect(text(box)).toContain(`1 ${financingLine(fin)}`);
  });

  it('with the franchise\'s Wisetack link: "Check your rate with Wisetack" opens it in a new tab, and adds no figure', async () => {
    const doc = makeDoc();
    const html = await page(doc, { link: WISETACK });
    const a = /<a[^>]*data-testid="wisetack-link"[^>]*>[\s\S]*?<\/a>/.exec(html)![0];
    expect(a).toContain(`href="${WISETACK}"`);
    expect(a).toContain('target="_blank"');
    expect(a).toContain('rel="noopener noreferrer"');
    expect(text(a)).toContain('Check your rate with Wisetack');
    expect(html).not.toContain('/mo');
    for (const s of text(html).match(/\$[\d,]+(?:\.\d\d)?/g) ?? []) expect(allowedFigures(doc)).toContain(s);
    // With the quote's financing too: both, the figures still the quote's.
    const fin = makeDoc(true);
    const both = await page(fin, { link: WISETACK });
    expect(both).toContain('data-testid="wisetack-link"');
    expect(text(both)).toContain(financingLine(fin.options.find((o) => o.tier === fin.recommendedTier)!.financing!));
  });
});

describe('the closed states say what they said, in the new design, with no Wisetack button', () => {
  const doc = makeDoc(true);
  const better = doc.options.find((o) => o.tier === 'better')!;

  it('signed: the thank-you, when, what at what price (whole dollars), and how to reach the office', async () => {
    const html = await page(doc, { over: { status: 'signed', signed_at: '2026-12-12T16:00:00Z', signed_tier: 'better', signed_price: String(better.price), signer_name: 'Kit Sample' }, link: WISETACK });
    const t = text(html);
    expect(t).toContain('Thank you, Kit Sample!');
    expect(t).toContain(`Your quote was signed on ${longDate('2026-12-12T16:00:00Z', documentTimeZone(doc))}.`);
    expect(t).toContain(better.label);
    expect(t).toContain(price(better.price));
    expect(t).toContain('We will contact you shortly to schedule the work. Questions? Call (555) 010-0199');
    expect(t).toContain('Download your signed quote (PDF)');
    expect(html).toContain('data-testid="house-drawing"');
    expect(html).not.toMatch(/wisetack/i);
    expect(html.match(/<h1/g)).toHaveLength(1);
  });

  it('signed, a quote sent before: its signed price to the cent, as it did', async () => {
    const html = await page(sentBefore(doc), { over: { status: 'signed', signed_at: '2026-12-12T16:00:00Z', signed_tier: 'better', signed_price: String(better.price), signer_name: 'Kit Sample' } });
    expect(text(html)).toContain(priceExact(better.price));
  });

  it('superseded, declined and expired', async () => {
    const sup = text(await page(doc, { over: { status: 'superseded' }, link: WISETACK }));
    expect(sup).toContain('There’s a newer version of this quote');
    expect(sup).toContain('A newer version of this quote was sent to you. Please use the link in the most recent email, or call (555) 010-0199.');
    const dec = text(await page(doc, { over: { status: 'declined' }, link: WISETACK }));
    expect(dec).toContain('This quote is no longer open');
    expect(dec).toContain('If you would like an updated quote, call (555) 010-0199.');
    for (const over of [{ status: 'expired' as const, expires_at: '2026-12-20T02:30:00Z' }, { expires_at: '2026-12-01T02:30:00Z' }]) {
      const html = await page(doc, { over, link: WISETACK });
      const t = text(html);
      expect(t).toContain('This quote has expired');
      expect(t).toContain(`This quote expired on ${expiredOn(doc, over.expires_at)}. Prices may have changed; for an updated quote, call (555) 010-0199.`);
      expect(html).not.toMatch(/wisetack/i);
      expect(html).not.toContain('role="radio"');
    }
    for (const status of ['superseded', 'declined'] as const) expect(await page(doc, { over: { status }, link: WISETACK })).not.toMatch(/wisetack|role="radio"/i);
  });

  it('not found: the same words, the office from the settings', async () => {
    data.branding = doc.branding;
    const t = text(renderToStaticMarkup(await QuoteNotFound()));
    expect(t).toContain('We can’t find this quote');
    expect(t).toContain('The link may be cut short or mistyped. Open it again from your email or text message.');
    expect(t).toContain('Still stuck? Call (555) 010-0199 and we will send you a new link.');
  });

  it('error: the same words and one action', () => {
    const t = text(renderToStaticMarkup(<QuoteError error={Object.assign(new Error('x'), { digest: 'abc123' })} reset={() => {}} />));
    expect(t).toContain('Your quote didn’t load');
    expect(t).toContain('Something went wrong on our side. Nothing has changed with your quote. Please try again in a moment.');
    expect(t).toContain('If it keeps happening, contact the person who sent you this link.');
    expect(t).toContain('Reference for support: abc123');
    expect(t).toContain('Try again');
  });
});
