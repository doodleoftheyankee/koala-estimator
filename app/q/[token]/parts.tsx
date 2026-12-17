// Building blocks of the customer quote pages, in Daymark's quiet register (the layout sets it), in the
// proposal design the owner approved (Dec 2026): a deep eucalyptus band at the top with the Koala
// Insulation logo on its white plate, the title and the house drawing; then white paper with the
// options, what the price covers, and the signing form. They hold no state, so both the server page and
// the client sign form use them.
//
// Every name, phone, licence and email comes from the franchise's branding (frozen into the quote when
// it was sent, or its settings) or from the quote itself; nothing about a franchise is typed in here.
// The logo is the quote's own (branding.logoUrl, an https address the PDF prints too), else the Koala
// Insulation logo (lib/brand.ts). The franchise colour stays on the PDF: the page uses the band's.
import type { ReactNode } from 'react';
import { buttonClass, buttonStyle } from '@/components/daymark/Button';
import { cx } from '@/components/daymark/cx';
import { SignLabel } from '@/components/daymark/Gauge';
import { StatusBadge } from '@/components/daymark/StatusBadge';
import { Download, Globe, Icon, Mail, Phone, type LucideIcon } from '@/components/daymark/icons';
import { HouseDrawing } from '@/components/house/HouseDrawing';
import { KOALA_LOGO_SRC } from '@/lib/brand';
import { formatPhone } from '@/lib/format';
import type { Tier } from '@/lib/pricing';
import { documentTimeZone, type Branding, type QuoteDocument } from '@/lib/quotes/model';
import { initials, licenseLine, longDate, price as wholeDollars, priceExact, shortDate, telHref, tierName, webHref } from './quote-view';

/** The page column: one column on phones, the wide two-column grid from 1024px. */
export const PAGE = 'mx-auto w-full max-w-2xl px-4 lg:max-w-6xl';
export const TWO_COLUMNS = 'lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(320px,380px)] lg:items-start lg:gap-10';

/** A 48px square link with an icon, named for screen readers (call, email). */
function IconLink({ href, icon, label, text }: { href: string; icon: LucideIcon; label: string; text?: string }) {
  return (
    <a href={href} aria-label={label} title={label} className={buttonClass({ variant: 'secondary', size: 'sm' }, cx('shrink-0', text ? 'w-12 px-0 sm:w-auto sm:px-4' : 'w-12 px-0'))}>
      <Icon icon={icon} />
      {text ? <span className="hidden sm:inline">{text}</span> : null}
    </a>
  );
}

/** The logo the page shows: the franchise's own (frozen into the quote), else the Koala Insulation logo. */
export const logoSrc = (b: Pick<Branding, 'logoUrl'> | null): string => b?.logoUrl ?? KOALA_LOGO_SRC;

/**
 * The logo on its white plate (the logo is drawn for white paper, in every theme). Its name is beside
 * it, so the picture itself says nothing to a screen reader.
 */
function LogoPlate({ branding, small = false }: { branding: Branding | null; small?: boolean }) {
  return (
    <span className={cx('inline-flex shrink-0 items-center justify-center rounded-2xl bg-logo-plate', small ? 'h-12 w-12 rounded-control p-1' : 'px-3 py-1.5 lg:px-3.5 lg:py-2')}>
      {/* A franchise logo from its settings (an https URL the PDF uses too), or the Koala Insulation logo. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={logoSrc(branding)} alt="" className={cx('block object-contain', small ? 'h-10 w-10' : 'h-11 w-auto max-w-[8.5rem] lg:h-14 lg:max-w-[10rem]')} />
    </span>
  );
}

/**
 * The franchise header on every quote page, open or closed: the top of the band, with the logo on its
 * plate, the name, the phone and licence line, and a Call button. With no branding at all (the
 * database could not be read) it is the band with the logo only.
 */
export function Masthead({ branding }: { branding: Branding | null }) {
  if (!branding) {
    return (
      <div className="band-zone border-b border-solid border-band-chip bg-band" data-masthead>
        <div className={cx(PAGE, 'py-3 lg:py-4')}>
          <LogoPlate branding={null} />
        </div>
      </div>
    );
  }
  const sub = [branding.phone ? formatPhone(branding.phone) : null, licenseLine(branding)].filter((x): x is string => !!x);
  return (
    <header className="band-zone border-b border-solid border-band-chip bg-band text-on-band" data-masthead>
      <div className={cx(PAGE, 'flex items-center gap-3 py-3 lg:gap-4 lg:py-4')}>
        <LogoPlate branding={branding} />
        <div className="min-w-0 flex-1">
          <p className="text-[17px] leading-tight font-extrabold [overflow-wrap:anywhere] text-on-band sm:text-[19px]">{branding.company}</p>
          {sub.length ? <p className="mt-0.5 text-[15px] leading-snug font-semibold text-on-band-2">{sub.join(' · ')}</p> : null}
        </div>
        {branding.phone ? <IconLink href={telHref(branding.phone)} icon={Phone} label={`Call ${branding.company} at ${formatPhone(branding.phone)}`} text="Call" /> : null}
      </div>
    </header>
  );
}

/** "Quote KN-2026-…" over the page title, on the band. */
export function QuoteNumber({ value }: { value: string }) {
  // The number keeps its own case ("…-v1"), as on the PDF and in the emails.
  return (
    <SignLabel tone="inherit" className="text-on-band-2">
      Quote <span className="normal-case">{value}</span>
    </SignLabel>
  );
}

/** The screen title on the band (Display, 34px; 50px on desktops). */
export function PageTitle({ children, className, id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <h1 id={id} tabIndex={id ? -1 : undefined} className={cx('text-[34px] leading-[1.05] font-extrabold tracking-[-0.02em] [overflow-wrap:anywhere] text-on-band outline-none lg:text-[50px]', className)}>
      {children}
    </h1>
  );
}

/** A section title on the paper (24px, the design's). */
export function SectionTitle({ id, children, className }: { id?: string; children: ReactNode; className?: string }) {
  return (
    <h2 id={id} className={cx('text-[24px] leading-tight font-extrabold tracking-[-0.01em] text-ink', className)}>
      {children}
    </h2>
  );
}

/**
 * The top of the open quote, on the band: the quote number, the title, who it is for and where, when it
 * was issued, how long the price holds and who the estimator is. Every value is the quote's own.
 */
export function QuoteIntro({ doc }: { doc: QuoteDocument }) {
  const meta: Array<[string, string]> = [
    ['Issued', longDate(doc.issuedAt, documentTimeZone(doc))],
    ['Price holds until', shortDate(doc.validUntil)],
    ['Your estimator', doc.estimator.name],
  ];
  return (
    <div className="text-on-band">
      <QuoteNumber value={doc.quoteNumber} />
      <PageTitle className="mt-2.5">Your home comfort proposal</PageTitle>
      <p className="mt-3 text-[17px] leading-snug font-medium [overflow-wrap:anywhere] text-on-band-2 lg:text-[18px]">
        For <strong className="font-extrabold text-on-band">{doc.customer.name}</strong>
      </p>
      <address className="text-[17px] leading-snug font-medium [overflow-wrap:anywhere] text-on-band-2 not-italic lg:text-[18px]">{[doc.property.line1, doc.property.line2].filter(Boolean).join(', ')}</address>
      <dl className="mt-3.5 flex flex-wrap gap-x-6 gap-y-1.5 text-[15.5px] leading-snug">
        {meta.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="inline font-medium text-on-band-2">{label} </dt>
            <dd className="inline font-bold [overflow-wrap:anywhere] text-on-band">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** A card on the paper: the design's soft sheet (no ink edge). */
export const SHEET = 'rounded-[20px] border border-solid border-line bg-surface';

/** The estimator's notes, when the quote has any. */
export function NotesCard({ notes }: { notes: string }) {
  return (
    <section aria-labelledby="notes-heading" className={cx(SHEET, 'p-5')}>
      <h2 id="notes-heading" className="text-[20px] leading-tight font-extrabold text-ink">
        Notes from your estimator
      </h2>
      <p className="mt-2 text-[17px] leading-relaxed font-medium whitespace-pre-line [overflow-wrap:anywhere] text-ink-2">{notes}</p>
    </section>
  );
}

/** Warranty and terms as the franchise wrote them, and the PDF of the whole quote. */
export function TermsCard({ doc, pdfHref }: { doc: QuoteDocument; pdfHref: string }) {
  return (
    <section aria-labelledby="terms-heading" className={cx(SHEET, 'overflow-hidden')}>
      <h2 id="terms-heading" className="sr-only">
        Warranty and terms
      </h2>
      <div className="grid divide-y divide-line sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        <div className="p-5">
          <h3 className="text-[19px] leading-tight font-extrabold text-ink">Warranty</h3>
          <p className="mt-2 text-[16px] leading-relaxed font-medium whitespace-pre-line text-ink-2">{doc.warranty}</p>
        </div>
        <div className="p-5">
          <h3 className="text-[19px] leading-tight font-extrabold text-ink">Terms</h3>
          <p className="mt-2 text-[16px] leading-relaxed font-medium whitespace-pre-line text-ink-2">{doc.terms}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-solid border-line bg-sunken px-5 py-4">
        <span className="min-w-0 text-[15px] font-semibold text-ink-2">The whole quote as a PDF, to keep or print.</span>
        <a href={pdfHref} className={buttonClass({ variant: 'secondary', size: 'sm' })}>
          <Icon icon={Download} />
          Download PDF
        </a>
      </div>
    </section>
  );
}

/**
 * Who to ask: the estimator (from the quote) and the franchise office (from its branding).
 * Shown on the open quote and on every closed state.
 */
export function ContactCard({
  estimator,
  branding,
  headingId = 'contact-heading',
}: {
  estimator: QuoteDocument['estimator'] | null;
  branding: Branding | null;
  /** Unique per page when the card appears twice (the desktop column and the phone flow). */
  headingId?: string;
}) {
  const officeLinks = branding
    ? [
        branding.email ? { href: `mailto:${branding.email}`, text: branding.email, icon: Mail } : null,
        branding.website ? { href: webHref(branding.website), text: branding.website, icon: Globe } : null,
      ].filter((x): x is { href: string; text: string; icon: LucideIcon } => !!x)
    : [];
  // The office row only when it gives a way to reach the office.
  const office = branding && (branding.phone || officeLinks.length) ? branding : null;
  if (!estimator && !office) return null;
  return (
    <section aria-labelledby={headingId} className={cx(SHEET, 'p-5')}>
      <h2 id={headingId} className="text-[20px] leading-tight font-extrabold text-ink">
        Questions about this quote?
      </h2>
      <ul className="mt-2 divide-y divide-line">
        {estimator ? (
          <li className="flex items-center gap-3 py-3">
            <span aria-hidden className="band-zone gauge-m flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-band text-[18px] text-on-band">
              {initials(estimator.name)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[17px] leading-tight font-extrabold break-words text-ink">{estimator.name}</p>
              <p className="mt-0.5 text-[15px] leading-snug font-semibold text-ink-2">Your estimator</p>
              {/* The email on its own line, as the office's links below: a long address wraps inside the column, never under the Email button or past the card. */}
              {estimator.email ? (
                <a
                  href={`mailto:${estimator.email}`}
                  className="flex min-h-12 max-w-full items-center text-[15px] leading-snug font-semibold [overflow-wrap:anywhere] text-ink-2 underline underline-offset-2"
                >
                  {estimator.email}
                </a>
              ) : null}
            </div>
            {estimator.email ? <IconLink href={`mailto:${estimator.email}`} icon={Mail} label={`Email ${estimator.name}`} /> : null}
          </li>
        ) : null}
        {office ? (
          <li className="flex items-center gap-3 py-3">
            <LogoPlate branding={office} small />
            <div className="min-w-0 flex-1">
              <p className="text-[17px] leading-tight font-extrabold break-words text-ink">{office.company}</p>
              {office.phone ? <p className="mt-0.5 text-[15px] leading-snug font-semibold text-ink-2">{formatPhone(office.phone)}</p> : null}
              {officeLinks.map((l) => (
                <a key={l.href} href={l.href} className="mt-0.5 flex min-h-12 items-center gap-1.5 text-[15px] font-semibold break-all text-ink-2 underline underline-offset-2">
                  <Icon icon={l.icon} size="xs" />
                  {l.text}
                </a>
              ))}
            </div>
            {office.phone ? <IconLink href={telHref(office.phone)} icon={Phone} label={`Call ${office.company} at ${formatPhone(office.phone)}`} /> : null}
          </li>
        ) : null}
      </ul>
    </section>
  );
}

/**
 * A quote that can no longer be signed here (signed, a newer version, declined, expired), or a link
 * that leads nowhere. The band below the header carries the quote number when there is one, a sign of
 * what happened and the title; then, on the paper, what happened in plain words, ONE clear action, and
 * who to ask beside it. `art`: an illustration on the band beside the title (the thank-you's house).
 */
export function ClosedState({
  quoteNumber,
  icon,
  tone = 'ink',
  title,
  children,
  action,
  aside,
  titleId,
  art,
}: {
  /** Gives the title an id and makes it focusable, so a page can move focus to it. */
  titleId?: string;
  quoteNumber?: string | null;
  icon: LucideIcon;
  tone?: 'ink' | 'ok' | 'info' | 'warn';
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  aside?: ReactNode;
  art?: ReactNode;
}) {
  const toneClass = { ink: 'text-ink', ok: 'text-ok', info: 'text-info', warn: 'text-warn' }[tone];
  return (
    <main id="main" className="pb-16">
      <div className="band-bg text-on-band" data-testid="closed-band">
        <div className={cx(PAGE, 'pt-7 pb-9 lg:pt-10 lg:pb-12', !!art && 'lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)] lg:items-center lg:gap-10')}>
          <div className="min-w-0">
            {quoteNumber ? <QuoteNumber value={quoteNumber} /> : null}
            <span className={cx('mt-4 flex h-16 w-16 items-center justify-center rounded-full bg-surface', toneClass)}>
              <Icon icon={icon} size="xl" />
            </span>
            <PageTitle className="mt-4" id={titleId}>
              {title}
            </PageTitle>
          </div>
          {art ? <div className="mt-7 min-w-0 lg:mt-0">{art}</div> : null}
        </div>
      </div>
      <div className={cx(PAGE, TWO_COLUMNS, 'pt-8 lg:pt-10')}>
        <div className="min-w-0">
          {children ? <div className="space-y-4 text-[17px] leading-relaxed font-medium text-ink-2">{children}</div> : null}
          {action ? <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">{action}</div> : null}
        </div>
        {aside ? <div className="mt-8 min-w-0 lg:mt-0">{aside}</div> : null}
      </div>
    </main>
  );
}

/** The house with the koala on the thank-you band: an illustration (no markers: no list to read them against). */
export function ThanksArt() {
  return <HouseDrawing markers={[]} />;
}

/** The one action after signing: the signed PDF, as a filled ink button. */
export function PdfLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className={buttonClass({ variant: 'main', size: 'lg' })} style={buttonStyle('main', false)}>
      <Icon icon={Download} />
      {children}
    </a>
  );
}

/**
 * What was signed: the option, its name and the signed price, in whole dollars as on the PDF (L8).
 * `cents`: a quote sent before the accuracy round showed the signed price to the cent, and still
 * does (hard rule 1).
 */
export function SignedSummary({ tier, label, price, cents = false }: { tier: Tier | null; label: string | null; price: number | null; cents?: boolean }) {
  return (
    <div className="rounded-[20px] bg-sunken p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SignLabel>{tier ? tierName(tier) : 'Your option'}</SignLabel>
        <StatusBadge status="signed" />
      </div>
      {label ? <p className="mt-2 text-[20px] leading-tight font-extrabold text-ink">{label}</p> : null}
      {price !== null ? <span className="gauge mt-3 block text-[48px] text-ink">{cents ? priceExact(price) : wholeDollars(price)}</span> : null}
    </div>
  );
}

/**
 * How to reach us, inside a sentence, verb included: "call (302) 555-0100", else "email Eddie
 * Estimator", else "email office@…", else "reply to the email that brought you here". A franchise
 * without an office phone in its settings still gives the customer a real way to get in touch.
 * `capital` starts it with a capital letter (after "Questions?").
 */
export function OfficeContact({ branding, estimator = null, capital = false }: { branding: Branding | null; estimator?: QuoteDocument['estimator'] | null; capital?: boolean }) {
  const verb = (w: string) => (capital ? w[0]!.toUpperCase() + w.slice(1) : w);
  const link = 'font-extrabold text-ink underline underline-offset-2';
  if (branding?.phone) {
    return (
      <>
        {verb('call')}{' '}
        <a className={cx(link, 'whitespace-nowrap')} href={telHref(branding.phone)}>
          {formatPhone(branding.phone)}
        </a>
      </>
    );
  }
  if (estimator?.email) {
    return (
      <>
        {verb('email')}{' '}
        <a className={link} href={`mailto:${estimator.email}`}>
          {estimator.name}
        </a>
      </>
    );
  }
  if (branding?.email) {
    return (
      <>
        {verb('email')}{' '}
        <a className={cx(link, 'break-all')} href={`mailto:${branding.email}`}>
          {branding.email}
        </a>
      </>
    );
  }
  return <>{verb('reply to the email that brought you here')}</>;
}

/** The one action of a closed state: call the office when it has a phone, else email the estimator. */
export function ReachUsAction({ branding, estimator }: { branding: Branding | null; estimator: QuoteDocument['estimator'] | null }) {
  if (branding?.phone) {
    return (
      <a href={telHref(branding.phone)} className={buttonClass({ variant: 'main' })} style={buttonStyle('main', false)}>
        <Icon icon={Phone} />
        Call {formatPhone(branding.phone)}
      </a>
    );
  }
  if (estimator?.email) {
    return (
      <a href={`mailto:${estimator.email}`} className={buttonClass({ variant: 'main' })} style={buttonStyle('main', false)}>
        <Icon icon={Mail} />
        Email {estimator.name}
      </a>
    );
  }
  if (branding?.email) {
    return (
      <a href={`mailto:${branding.email}`} className={buttonClass({ variant: 'main' })} style={buttonStyle('main', false)}>
        <Icon icon={Mail} />
        Email {branding.company}
      </a>
    );
  }
  if (branding?.website) {
    return (
      <a href={webHref(branding.website)} className={buttonClass({ variant: 'main' })} style={buttonStyle('main', false)}>
        <Icon icon={Globe} />
        Visit our website
      </a>
    );
  }
  return null;
}
