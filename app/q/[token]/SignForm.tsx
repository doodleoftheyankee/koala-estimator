'use client';

// The open quote: choose an option, see what it covers on the house, and e-sign. Works with a finger
// on a phone. The proposal design the owner approved (Dec 2026): the eucalyptus band with the title,
// the house drawing with a numbered marker on each spot of the chosen option's work and its legend,
// and (on desktops) the options beside the drawing; then, on the paper, "What we'll do in your home"
// (the chosen option's lines, numbered like the drawing, at the quote's prices, and its total), the
// financing box, the notes and terms, and the signing form.
//
// Quiet register (the layout sets it). The chosen option gets the pale hi-vis wash with an ink edge;
// the ONE hi-vis element on the page is "Review and sign" in the sign bar (a fixed bar on phones, a
// sticky card beside the quote on desktops): the drawing's markers take the band's colours, the
// legend's and the list's numbers Koala lime with a dark number (--brand-lime, as the approved design
// draws them: the brand's green, not hi-vis), and a line pointed at (or reached with Tab) lights its
// marker in the band's colours turned over.
// The signing form itself is unchanged in law: the same fields, the same consent text and the same
// submission. Every word and figure is the quote's own (hard rule 1); the Wisetack button
// is a link only, shown on an open quote when the franchise has set one, and adds no figure.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Banner } from '@/components/daymark/Banner';
import { Button, buttonClass } from '@/components/daymark/Button';
import { CHOSEN_STYLE, RadioDot, onRovingKeys } from '@/components/daymark/chosen';
import { cx } from '@/components/daymark/cx';
import { Field, Input } from '@/components/daymark/Form';
import { SignLabel } from '@/components/daymark/Gauge';
import { Check, CircleCheck, ExternalLink, Icon, Info, Signature, Star } from '@/components/daymark/icons';
import { HouseDrawing } from '@/components/house/HouseDrawing';
import { HouseLegend, NumberBadge } from '@/components/house/HouseLegend';
import { drawingSentence } from '@/lib/house/markers';
import type { Tier } from '@/lib/pricing';
import { quoteHouse, type QuoteWorkLine } from '@/lib/quotes/workLines';
import { ClosedState, PAGE, SectionTitle, SHEET, TWO_COLUMNS, SignedSummary, PdfLink, ThanksArt } from './parts';
import { price, priceExact, shortDate, tierName, type QuoteOptionView } from './quote-view';

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const scrollToEl = (el: Element | null) => el?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });

function SignaturePad({ onChange }: { onChange: (dataUrl: string | null) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const hasInk = useRef(false);

  const setup = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.round(rect.width * ratio);
    canvas.height = Math.round(rect.height * ratio);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // The signature image is stored with the signed quote: always dark ink on a clear background,
    // whatever theme the screen is in (the pad itself stays paper-white, see below).
    ctx.strokeStyle = '#0f172a';
    hasInk.current = false;
    onChange(null);
  }, [onChange]);

  useEffect(() => {
    setup();
    // Resizing clears the canvas, so the signature is reset when the layout width changes.
    let width = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        setup();
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [setup]);

  const point = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const onDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    const p = point(e);
    last.current = p;
    const ctx = e.currentTarget.getContext('2d');
    if (ctx) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.2, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
    }
    hasInk.current = true;
  };

  const onMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !last.current) return;
    e.preventDefault();
    const ctx = e.currentTarget.getContext('2d');
    if (!ctx) return;
    const p = point(e);
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
  };

  const onUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (hasInk.current) onChange(e.currentTarget.toDataURL('image/png'));
  };

  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
    hasInk.current = false;
    onChange(null);
  };

  return (
    <div>
      {/* Paper-white in every theme, so the dark signature ink always shows. */}
      <div data-theme="day" data-register="quiet" className="relative overflow-hidden rounded-control border-[length:var(--bw)] border-solid border-line-strong bg-surface">
        <canvas
          ref={canvasRef}
          aria-label="Signature pad: draw your signature with your finger or mouse"
          className="block h-44 w-full cursor-crosshair touch-none select-none"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onPointerLeave={onUp}
        />
        <div aria-hidden className="pointer-events-none absolute inset-x-4 bottom-9 border-b-2 border-dashed border-line-strong" />
        <span aria-hidden className="pointer-events-none absolute bottom-2 left-4 text-[15px] font-semibold text-ink-3">
          Sign above the line
        </span>
      </div>
      <div className="mt-2 flex justify-end">
        <Button variant="secondary" size="sm" onClick={clear}>
          Clear
        </Button>
      </div>
    </div>
  );
}

/**
 * The chosen card: the register's chosen fill (the pale hi-vis wash here) and its ink edge, drawn
 * as the card's own border plus an inset ring up to --bw-go, so the edge is never under 2px and
 * never thinner than the other cards' edges (Sun+ draws them at 3px). Set inline: no class can
 * remove it.
 */
export const CHOSEN_CARD_STYLE: CSSProperties = {
  backgroundColor: CHOSEN_STYLE.backgroundColor,
  color: CHOSEN_STYLE.color,
  borderColor: 'var(--chosen-edge)',
  boxShadow: 'inset 0 0 0 max(0px, calc(var(--bw-go) - var(--bw))) var(--chosen-edge)',
};

/** rovingIndex: the chosen option takes the Tab stop (or the first when none is chosen). */
const rovingIndex = (on: boolean, i: number, anyOn: boolean) => (on || (!anyOn && i === 0) ? 0 : -1);

/**
 * The options as cards, one above the other (beside the drawing on desktops): the tier, the option's
 * name, its price, and what it includes. The chosen one gets the wash and an ink edge
 * (CHOSEN_CARD_STYLE, set inline so no class can remove the edge); the quote's recommended option
 * carries an ink "Recommended" tag. A radio group: arrow keys move the choice, Tab leaves it.
 */
function OptionCards({ options, value, recommendedTier, onChange }: { options: QuoteOptionView[]; value: Tier | null; recommendedTier: Tier | null; onChange: (t: Tier) => void }) {
  const anyOn = options.some((o) => o.tier === value);
  return (
    <div role="radiogroup" aria-labelledby="options-heading" onKeyDown={(e) => onRovingKeys(e)} className="mt-5 grid gap-4">
      {options.map((o, i) => {
        const on = o.tier === value;
        const rec = o.tier === recommendedTier;
        return (
          <button
            key={o.tier}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={rovingIndex(on, i, anyOn)}
            onClick={() => onChange(o.tier)}
            style={on ? CHOSEN_CARD_STYLE : undefined}
            data-tier={o.tier}
            className={cx(
              'relative flex w-full min-w-0 flex-col rounded-[18px] border-[length:var(--bw)] border-solid px-4 pb-4 text-left text-ink transition-colors duration-[var(--t-quick)] sm:px-5',
              rec ? 'pt-6' : 'pt-4',
              !on && 'border-line bg-surface hover:bg-sunken',
            )}
          >
            {rec ? (
              <span className="sign-label absolute -top-3 left-4 inline-flex h-6 items-center gap-1.5 rounded-tag bg-ink px-2.5 text-on-ink [--sign-size:11px] sm:left-5">
                <Icon icon={Star} size="xs" />
                Recommended
              </span>
            ) : null}
            <span className="flex items-start gap-3">
              <span className="mt-0.5">
                <RadioDot on={on} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="sign-label block text-ink-2">{tierName(o.tier)}</span>
                <span className="mt-1 block text-[17px] leading-snug font-extrabold [overflow-wrap:anywhere]">{o.label}</span>
              </span>
              <span className="gauge shrink-0 text-right text-[36px] sm:text-[40px]">{price(o.price)}</span>
            </span>
            {o.bullets.length ? (
              <span className="mt-3 block space-y-1.5 border-t border-solid border-line pt-3">
                {o.bullets.map((b, k) => (
                  <span key={k} className="flex gap-2 text-[15px] leading-snug font-semibold text-ink-2">
                    <Icon icon={Check} size="xs" className="mt-0.5 text-ok" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{b}</span>
                  </span>
                ))}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * "What we'll do in your home": the chosen option's lines as the quote lists them, the same words and
 * prices in the same order, each line of work numbered like its marker on the drawing (a line on no
 * spot keeps its number); a job line (travel, a minimum, a price change) has none. Then the option's
 * total, which is its price. A line with a marker lights it up on the drawing while the line is pointed
 * at or has the keyboard's focus (the approved design: the house is the list's table of contents).
 */
function WorkList({
  option,
  lines,
  drawing,
  drawn,
  hot,
  onHot,
}: {
  option: QuoteOptionView;
  lines: readonly QuoteWorkLine[];
  /** The sentence about the drawing (lib/house/markers.ts drawingSentence), or none. */
  drawing: string | null;
  /** The numbers with a marker on the drawing. */
  drawn: ReadonlySet<number>;
  hot: number | null;
  onHot: (n: number | null) => void;
}) {
  return (
    <section aria-labelledby="work-heading" data-testid="work-list" data-tier={option.tier}>
      <SectionTitle id="work-heading">What we&rsquo;ll do in your home</SectionTitle>
      <p className="mt-1.5 text-[16px] leading-snug font-medium text-ink-2">
        {tierName(option.tier)}: {option.label}.{drawing ? ` ${drawing}` : null}
      </p>
      {lines.length ? (
        <ul aria-label="What the price covers" className="mt-4 divide-y divide-line border-y border-solid border-line">
          {lines.map((l) => {
            const marked = l.n !== null && drawn.has(l.n);
            const lit = marked && hot === l.n;
            const on = () => (marked ? onHot(l.n) : undefined);
            const off = () => (marked ? onHot(null) : undefined);
            return (
              <li
                key={l.key}
                className={cx('grid grid-cols-[30px_minmax(0,1fr)_auto] items-start gap-x-3 py-3.5 transition-colors duration-[var(--t-quick)]', lit && 'bg-sunken')}
                data-line={l.key}
                data-n={l.n ?? undefined}
                data-spot={l.spot ?? ''}
                data-hot={lit ? 'true' : undefined}
                tabIndex={marked ? 0 : undefined}
                onPointerEnter={on}
                onPointerLeave={off}
                onFocus={on}
                onBlur={off}
              >
                {l.n !== null ? <NumberBadge n={l.n} tone="lime" size={30} /> : <span aria-hidden />}
                <span className="min-w-0">
                  {l.n !== null ? <span className="sr-only">{l.n}. </span> : null}
                  {l.area ? (
                    <SignLabel size={11} tone="ink-3" className="[overflow-wrap:anywhere]">
                      {l.area}
                    </SignLabel>
                  ) : null}
                  <span className={cx('block text-[16.5px] leading-snug font-semibold [overflow-wrap:anywhere] text-ink', l.area && 'mt-1')}>{l.description}</span>
                </span>
                <span className={cx('gauge-m pt-0.5 text-right text-[21px] whitespace-nowrap', l.price < 0 ? 'text-save' : 'text-ink')}>{price(l.price)}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="flex items-baseline justify-between gap-3 px-1 pt-4" data-testid="work-total">
        <span className="text-[18px] font-extrabold text-ink">Total</span>
        <span className="gauge text-[40px] text-ink">{price(option.price)}</span>
      </div>
    </section>
  );
}

/**
 * Financing: the quote's own figures when the chosen option carries them (the monthly figure its
 * financing line states, its term, and that line word for word: never a rate, term or disclosure of
 * the page's own), and the franchise's "Check your rate with Wisetack" link when it has set one (a
 * link only; it adds no figure). With neither, nothing.
 */
function FinancingCard({ option, wisetackLink }: { option: QuoteOptionView; wisetackLink: string | null }) {
  const fin = option.financing;
  if (!fin && !wisetackLink) return null;
  return (
    <section aria-labelledby="financing-heading" className="rounded-[20px] bg-sunken p-5" data-testid="financing">
      <h2 id="financing-heading" className="text-[19px] leading-tight font-extrabold text-save">
        Financing
      </h2>
      {fin ? (
        <>
          {/* The page's own sentence, as it always read: "or about $X/mo¹ for N months", the disclosure its footnote ¹. */}
          <p className="mt-2 flex flex-wrap items-baseline gap-x-2 text-[17px] font-semibold text-ink">
            <span>or about</span>
            <span className="gauge-m text-[30px]">
              {fin.monthly}/mo<sup aria-hidden>1</sup>
            </span>
            <span>for {fin.termMonths} months</span>
          </p>
          <p className="mt-2 text-[15px] leading-snug font-medium text-ink-2" data-testid="financing-line">
            <sup aria-hidden>1</sup> {fin.line}
          </p>
        </>
      ) : (
        <p className="mt-2 text-[17px] leading-snug font-semibold text-ink">Prefer to pay over time? See what Wisetack can offer you.</p>
      )}
      {wisetackLink ? (
        <a href={wisetackLink} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: 'secondary', block: true }, 'mt-4 no-underline')} data-testid="wisetack-link">
          Check your rate with Wisetack
          <Icon icon={ExternalLink} size="s" />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : null}
    </section>
  );
}

/**
 * The sign bar: the chosen option, its price and "Review and sign", the page's one hi-vis button.
 * Phones: fixed to the bottom edge; it steps aside while the sign form is on screen, where the
 * Sign and accept button repeats the price. Desktops: a sticky card beside the quote.
 */
function SignBar({ option, validUntil, hidden, onReview }: { option: QuoteOptionView; validUntil: string; hidden: boolean; onReview: () => void }) {
  return (
    <aside
      aria-label="Your choice"
      className={cx(
        'z-30 bg-surface print:hidden',
        'max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:border-t-[length:var(--bw-x)] max-lg:border-solid max-lg:border-rule max-lg:px-4 max-lg:pt-3 max-lg:pb-[max(12px,var(--safe-bottom))] max-lg:transition-[translate,visibility] max-lg:duration-[var(--t-move)] max-lg:ease-[var(--ease)]',
        'lg:rounded-[20px] lg:border lg:border-solid lg:border-line lg:bg-sunken lg:p-6',
        hidden && 'max-lg:invisible max-lg:translate-y-full',
      )}
    >
      <div className="mx-auto flex max-w-2xl items-center gap-4 lg:block">
        <div className="min-w-0 shrink-0 lg:hidden">
          <SignLabel size={11.5}>{tierName(option.tier)}</SignLabel>
          <span className="gauge mt-1 block text-[32px] text-ink">{price(option.price)}</span>
        </div>
        <div className="hidden lg:block">
          <SignLabel>Your choice</SignLabel>
          <p className="mt-2 text-[20px] leading-tight font-extrabold text-ink">
            {tierName(option.tier)}: {option.label}
          </p>
          <span className="gauge mt-4 block text-[60px] text-ink">{price(option.price)}</span>
          {option.financing ? (
            <p className="mt-2 text-[15px] leading-snug font-semibold text-ink-2">
              or about {option.financing.monthly}/mo for {option.financing.termMonths} months
            </p>
          ) : null}
        </div>
        <Button variant="primary" size="lg" icon={Signature} onClick={onReview} className="flex-1 lg:mt-5 lg:w-full">
          Review and sign
        </Button>
        <p className="mt-3 hidden text-[15px] leading-snug font-semibold text-ink-2 lg:block">Price holds until {shortDate(validUntil)}</p>
      </div>
    </aside>
  );
}

/**
 * The thank-you after signing: what was signed, at what price, and what happens next. It says the
 * signed copy was emailed only when the email really went out (L33); otherwise it points to the
 * download below.
 */
export function SignedThanks({
  quoteNumber,
  name,
  option,
  centsInSentences,
  emailed,
  pdfHref,
  contacts,
}: {
  quoteNumber: string;
  name: string;
  option: Pick<QuoteOptionView, 'tier' | 'label' | 'price'>;
  centsInSentences: boolean;
  emailed: boolean;
  pdfHref: string;
  contacts: ReactNode;
}) {
  return (
    <ClosedState
      quoteNumber={quoteNumber}
      icon={CircleCheck}
      tone="ok"
      titleId="signed-title"
      title={`Thank you, ${name}!`}
      action={<PdfLink href={pdfHref}>Download your signed quote (PDF)</PdfLink>}
      aside={contacts}
      art={<ThanksArt />}
    >
      <SignedSummary tier={option.tier} label={option.label} price={option.price} cents={centsInSentences} />
      <p>
        You accepted {tierName(option.tier)}: {option.label} for {centsInSentences ? priceExact(option.price) : price(option.price)}.{' '}
        {emailed ? 'We emailed you a copy and will contact you shortly to schedule the work.' : 'Download your signed copy below. We will contact you shortly to schedule the work.'}
      </p>
    </ClosedState>
  );
}

export function SignForm({
  token,
  options,
  recommendedTier,
  defaultTier,
  pdfHref,
  quoteNumber,
  validUntil,
  consentText,
  centsInSentences = false,
  wisetackLink = null,
  intro,
  contacts,
  contactsAside,
  children,
}: {
  token: string;
  options: QuoteOptionView[];
  recommendedTier: Tier | null;
  defaultTier: Tier | null;
  pdfHref: string;
  quoteNumber: string;
  validUntil: string;
  /** The e-sign consent sentence the quote was sent with (lib/quotes/consent.ts consentFor). */
  consentText: string;
  /**
   * The accept and thank-you sentences print the price with cents: only for a quote sent before
   * the accuracy round, which read that way (hard rule 1). New quotes read whole dollars (L8).
   */
  centsInSentences?: boolean;
  /** The franchise's Wisetack link (its settings, read live; lib/quotes/wisetack.ts), or none. */
  wisetackLink?: string | null;
  /** Quote number, title, customer, dates and estimator, on the band (server-rendered). */
  intro: ReactNode;
  /** Who to ask (server-rendered), also shown once the quote is signed. */
  contacts: ReactNode;
  /** The same, for the desktop column beside the quote (its own heading id). */
  contactsAside?: ReactNode;
  /** Notes, warranty and terms (server-rendered), between what the price covers and the sign form. */
  children?: ReactNode;
}) {
  const [tier, setTier] = useState<Tier | null>(defaultTier);
  // The line pointed at in "What we'll do in your home": its marker lights up on the drawing.
  const [hot, setHot] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [signature, setSignature] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ emailed: boolean } | null>(null);
  const [signInView, setSignInView] = useState(false);
  const signRef = useRef<HTMLElement>(null);
  const optionsRef = useRef<HTMLElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const selected = options.find((o) => o.tier === tier) ?? null;
  // The chosen option's lines on the house: the markers and the list follow the choice.
  const house = useMemo(() => quoteHouse(selected?.items ?? []), [selected]);
  const nameOk = name.trim().length >= 2 && name.trim().length <= 100;
  const canSubmit = !!selected && nameOk && !!signature && consent && !busy;

  // Phones: the sign bar steps aside while the sign form is on screen (above the bar's height).
  useEffect(() => {
    const el = signRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => setSignInView(!!entry?.isIntersecting), { rootMargin: '0px 0px -96px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [done]);

  // Once signed, the thank-you title takes focus so screen readers announce the result.
  useEffect(() => {
    if (done) document.getElementById('signed-title')?.focus({ preventScroll: true });
  }, [done]);

  const review = () => {
    scrollToEl(signRef.current);
    nameRef.current?.focus({ preventScroll: true });
  };

  const changeOption = () => {
    scrollToEl(optionsRef.current);
    optionsRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus({ preventScroll: true });
  };

  const submit = async () => {
    if (!selected || !signature) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/quotes/${encodeURIComponent(token)}/sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier: selected.tier, signerName: name.trim(), signaturePng: signature, consent: true }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; emailed?: boolean };
      if (!res.ok || !data.ok) {
        setError(data.error ?? 'Something went wrong. Please try again.');
        return;
      }
      setDone({ emailed: data.emailed === true });
      window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  if (done && selected) {
    return (
      <SignedThanks
        quoteNumber={quoteNumber}
        name={name.trim()}
        option={selected}
        centsInSentences={centsInSentences}
        emailed={done.emailed}
        pdfHref={pdfHref}
        contacts={contacts}
      />
    );
  }

  const reason = !selected
    ? 'Choose an option.'
    : !nameOk
      ? 'Type your full name.'
      : !signature
        ? 'Draw your signature in the box.'
        : !consent
          ? 'Check the box to agree to sign electronically.'
          : null;

  return (
    <main id="main">
      {/* The band. Phones: the title, then the house and its legend; the options follow on the paper.
          Desktops: the title across, then the house and the options side by side, all on the band. */}
      <div className="lg:band-bg">
        <div className="lg:mx-auto lg:grid lg:max-w-6xl lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:items-start lg:gap-x-10 lg:px-4 lg:pt-10 lg:pb-14">
          <div className="band-bg px-4 pt-7 pb-8 text-on-band lg:contents" data-testid="proposal-band">
            <div className="mx-auto max-w-2xl lg:col-span-2 lg:mx-0 lg:max-w-none">{intro}</div>
            <div className="mx-auto mt-6 max-w-2xl lg:col-start-1 lg:row-start-2 lg:mx-0 lg:mt-9 lg:max-w-none" data-testid="proposal-house">
              <HouseDrawing markers={house.markers} hot={hot} hotLook="band" />
              {house.legend.length ? <HouseLegend legend={house.legend} tone="lime" /> : null}
            </div>
          </div>
          <section
            ref={optionsRef}
            aria-labelledby="options-heading"
            className="mx-auto max-w-2xl scroll-mt-4 px-4 pt-9 lg:col-start-2 lg:row-start-2 lg:mx-0 lg:mt-9 lg:max-w-none lg:px-0 lg:pt-0"
          >
            <h2 id="options-heading" className="text-[24px] leading-tight font-extrabold tracking-[-0.01em] text-ink lg:text-on-band">
              {options.length > 1 ? 'Choose your option' : 'Your option'}
            </h2>
            <OptionCards
              options={options}
              value={tier}
              recommendedTier={recommendedTier}
              onChange={(t) => {
                setTier(t);
                setHot(null);
              }}
            />
          </section>
        </div>
      </div>

      <div className={cx(PAGE, TWO_COLUMNS, 'pt-10 lg:pt-12')}>
        <div className="min-w-0 space-y-10">
          {selected ? (
            <WorkList
              option={selected}
              lines={house.lines}
              drawing={drawingSentence(house.lines, house.markers)}
              drawn={new Set(house.markers.map((m) => m.n))}
              hot={hot}
              onHot={setHot}
            />
          ) : null}

          {selected ? <FinancingCard option={selected} wisetackLink={wisetackLink} /> : null}

          {children}

          <div className={contactsAside ? 'lg:hidden' : undefined}>{contacts}</div>

          <section ref={signRef} id="sign" aria-labelledby="sign-heading" className="scroll-mt-4">
            <SectionTitle id="sign-heading">Accept and sign</SectionTitle>
            <div className={cx(SHEET, 'mt-5 p-5')}>
              {selected ? (
                <div>
                  <p className="text-[17px] leading-snug font-medium text-ink">
                    You are accepting{' '}
                    <strong className="font-extrabold">
                      {tierName(selected.tier)}: {selected.label}
                    </strong>{' '}
                    for <strong className="font-extrabold">{centsInSentences ? priceExact(selected.price) : price(selected.price)}</strong>.
                  </p>
                  {options.length > 1 ? (
                    <Button variant="ghost" size="sm" onClick={changeOption} className="-mb-2 -ml-4 underline underline-offset-4">
                      Change option
                    </Button>
                  ) : null}
                </div>
              ) : (
                <p className="text-[17px] font-medium text-ink">Choose an option above.</p>
              )}
              <div className="mt-5 space-y-5">
                <Field label="Your full name">
                  <Input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={100} placeholder="First and last name" />
                </Field>
                <div>
                  <span className="mb-1.5 block text-[16px] leading-snug font-bold text-ink">Your signature</span>
                  <SignaturePad onChange={setSignature} />
                </div>
                <label className="flex cursor-pointer items-start gap-3 rounded-control border-[length:var(--bw)] border-solid border-line bg-sunken p-3.5 text-[15.5px] leading-snug font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    className="mt-0.5 h-6 w-6 shrink-0 cursor-pointer"
                    style={{ accentColor: 'var(--ink)' }}
                  />
                  <span>{consentText}</span>
                </label>
                {error ? <Banner tone="bad">{error}</Banner> : null}
                <div>
                  <Button variant="main" size="lg" block icon={busy ? undefined : Signature} disabled={!canSubmit} onClick={submit}>
                    {busy ? 'Signing…' : selected ? `Sign and accept ${price(selected.price)}` : 'Sign and accept'}
                  </Button>
                  {!canSubmit && !busy && reason ? (
                    <p className="mt-2.5 flex items-start gap-2 text-[15px] leading-snug font-semibold text-ink-2">
                      <Icon icon={Info} size="s" className="mt-px" />
                      {reason}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          </section>

          {/* Room under the sign form for the phone's sign bar. */}
          <div aria-hidden className="h-[calc(88px+var(--safe-bottom))] lg:hidden" />
        </div>

        <div className="lg:sticky lg:top-6 lg:space-y-6">
          {selected ? <SignBar option={selected} validUntil={validUntil} hidden={signInView} onReview={review} /> : null}
          {contactsAside ? <div className="hidden lg:block">{contactsAside}</div> : null}
        </div>
      </div>
    </main>
  );
}
