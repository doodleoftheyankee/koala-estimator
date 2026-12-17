// The franchise's Wisetack link: the merchant link Wisetack gives a business for its customers to check
// their financing rate. The owner sets it on /admin/business (optional); it is stored as the
// app_settings row wisetack_link, as text (empty: none). The customer's open quote reads it live, as a
// link, never as part of the quote: it shows a "Check your rate with Wisetack" button that opens it in
// a new tab, and nothing else. No figure, rate, term or disclosure comes with it (the quote's own
// financing figures, when it carries them, stay the quote's). Only an https:// address on a public host
// is ever taken or shown. Pure.

export const WISETACK_SETTING = 'wisetack_link';

const MAX_LENGTH = 500;

export const WISETACK_LINK_ERROR = 'The Wisetack link must be a web address that starts with https://, such as the one Wisetack gave you.';

/**
 * A host name of two labels or more, each starting and ending with a letter or digit, the last one
 * (the top-level domain) starting with a letter: never an IP address, in whatever spelling the address
 * parser turned into one (127.0.0.1, 0x7f000001, 2130706433 are all the loopback).
 */
const PUBLIC_NAME = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])?$/i;
/** Names that only ever reach this computer or its own network, never the public internet. */
const LOCAL_ONLY = /\.(?:localhost|local|internal|lan|home\.arpa)$/i;

/** An https:// address on a public host (a name with a dot, never an IP address), with no user name or password in it. */
function isHttpsLink(text: string): boolean {
  if (text.length > MAX_LENGTH || /\s/.test(text) || !/^https:\/\//i.test(text)) return false;
  try {
    const url = new URL(text);
    return url.protocol === 'https:' && !url.username && !url.password && PUBLIC_NAME.test(url.hostname) && !LOCAL_ONLY.test(url.hostname);
  } catch {
    return false;
  }
}

/** The link the owner typed: an https:// address, or empty (no link). Anything else is refused, saying why. */
export function parseWisetackLink(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const text = raw.trim();
  if (!text) return { ok: true, value: '' };
  return isHttpsLink(text) ? { ok: true, value: text } : { ok: false, error: WISETACK_LINK_ERROR };
}

/** The saved setting as the customer page reads it: the link, or null when there is none (or it is not one). */
export function wisetackLinkOf(value: unknown): string | null {
  return typeof value === 'string' && isHttpsLink(value.trim()) ? value.trim() : null;
}
