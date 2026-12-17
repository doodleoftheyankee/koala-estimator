// The franchise's Wisetack link (a business setting the owner sets on /admin/business): an https://
// address or nothing. The customer's open quote shows "Check your rate with Wisetack" only with one.
import { describe, expect, it } from 'vitest';
import { parseSettingsForm } from '@/lib/admin/settings';
import { parseWisetackLink, WISETACK_SETTING, wisetackLinkOf } from './wisetack';

describe('the Wisetack link the owner types', () => {
  it('takes an https:// address, trimmed', () => {
    expect(parseWisetackLink('https://wisetack.us/#/abc123/prequalify')).toEqual({ ok: true, value: 'https://wisetack.us/#/abc123/prequalify' });
    expect(parseWisetackLink('  https://example.com/apply?m=1  ')).toEqual({ ok: true, value: 'https://example.com/apply?m=1' });
  });

  it('takes nothing: no link, no button', () => {
    expect(parseWisetackLink('')).toEqual({ ok: true, value: '' });
    expect(parseWisetackLink('   ')).toEqual({ ok: true, value: '' });
  });

  it.each([
    'http://wisetack.us/#/abc123',
    'wisetack.us/#/abc123',
    'javascript:alert(1)',
    'data:text/html,hi',
    'ftp://example.com/x',
    'https://',
    'https:// example.com',
    'https://user:secret@example.com/x',
    'https://localhost/x',
    'not a link',
  ])('refuses %s with a clear message', (raw) => {
    const r = parseWisetackLink(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('The Wisetack link must be a web address that starts with https://, such as the one Wisetack gave you.');
  });

  it('refuses one too long to be a link', () => {
    expect(parseWisetackLink(`https://example.com/${'a'.repeat(600)}`).ok).toBe(false);
  });

  // A public host is a name: never an IP address in any spelling the address parser turns into one (a
  // loopback, a private range), never a local-only name, never a name whose labels start or end with a
  // hyphen, never a top-level label of digits.
  it.each([
    'https://127.0.0.1/x',
    'https://0x7f000001/x',
    'https://2130706433/x',
    'https://0177.0.0.1/x',
    'https://127.1/x',
    'https://10.0.0.1/',
    'https://192.168.1.10/',
    'https://169.254.169.254/latest',
    'https://[::1]/x',
    'https://-a.b/',
    'https://a-.example.com/',
    'https://example.-com/',
    'https://app.localhost/x',
    'https://printer.local/x',
    'https://example.123/x',
  ])('refuses %s: not a public host', (raw) => {
    expect(parseWisetackLink(raw).ok).toBe(false);
    expect(wisetackLinkOf(raw)).toBeNull();
  });

  it('still takes a public name with digits and hyphens in its labels, or an international one', () => {
    for (const raw of ['https://my-wisetack.example.com/apply', 'https://1800insulate.example.com/x', 'https://wisetack.us/#/abc123/prequalify', 'https://bücher.example/x']) {
      expect(parseWisetackLink(raw).ok, raw).toBe(true);
      expect(wisetackLinkOf(raw), raw).toBe(raw);
    }
  });
});

describe('the link as the customer page reads it (live, from the setting)', () => {
  it('an https:// address saved is the link; nothing saved, or anything else, is none', () => {
    expect(wisetackLinkOf('https://wisetack.us/#/abc123')).toBe('https://wisetack.us/#/abc123');
    for (const v of [undefined, null, '', '  ', 'http://wisetack.us/x', 'javascript:alert(1)', 42, { url: 'https://x.example' }, ['https://x.example']]) {
      expect(wisetackLinkOf(v), JSON.stringify(v)).toBeNull();
    }
  });
});

describe('the business profile form saves it as a setting of its own', () => {
  it('a good link is stored as text under wisetack_link; an empty box clears it', () => {
    expect(WISETACK_SETTING).toBe('wisetack_link');
    expect(parseSettingsForm({ wisetack_link: 'https://wisetack.us/#/abc123' })).toEqual({ ok: true, values: { wisetack_link: 'https://wisetack.us/#/abc123' } });
    expect(parseSettingsForm({ wisetack_link: '' })).toEqual({ ok: true, values: { wisetack_link: '' } });
  });

  it('a bad link saves nothing, and says why', () => {
    const r = parseSettingsForm({ wisetack_link: 'http://wisetack.us/#/abc123', warranty_text: 'Limited lifetime warranty' });
    expect(r).toEqual({ ok: false, error: 'The Wisetack link must be a web address that starts with https://, such as the one Wisetack gave you.' });
  });

  it('a form without the box leaves the setting alone', () => {
    const r = parseSettingsForm({ warranty_text: 'Limited lifetime warranty' });
    expect(r.ok && 'wisetack_link' in r.values).toBe(false);
  });
});
