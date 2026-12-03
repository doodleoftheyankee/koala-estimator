import { afterEach, describe, expect, it } from 'vitest';
import { serverEnv } from './env';

const saved = process.env.QUOTE_FROM_EMAIL;
afterEach(() => {
  if (saved === undefined) delete process.env.QUOTE_FROM_EMAIL;
  else process.env.QUOTE_FROM_EMAIL = saved;
});

// Review B flow-B7, owner decision OD12: with QUOTE_FROM_EMAIL unset, quote emails come from the
// brand, never one franchise's name (hard rule 3).
describe('the quote email sender', () => {
  it('defaults to Koala Insulation', () => {
    delete process.env.QUOTE_FROM_EMAIL;
    expect(serverEnv.quoteFromEmail()).toBe('Koala Insulation <onboarding@resend.dev>');
  });
  it('is the deployment\'s own when set', () => {
    process.env.QUOTE_FROM_EMAIL = 'Koala Insulation <quotes@example.com>';
    expect(serverEnv.quoteFromEmail()).toBe('Koala Insulation <quotes@example.com>');
  });
});

// Sign in with a name and PIN: off unless the server has its own PIN_SECRET.
describe('the PIN secret', () => {
  const was = process.env.PIN_SECRET;
  afterEach(() => {
    if (was === undefined) delete process.env.PIN_SECRET;
    else process.env.PIN_SECRET = was;
  });
  it('is unset (PIN sign-in off) when missing or blank', () => {
    delete process.env.PIN_SECRET;
    expect(serverEnv.pinSecret()).toBeNull();
    process.env.PIN_SECRET = '   ';
    expect(serverEnv.pinSecret()).toBeNull();
  });
  it("is the deployment's own when set", () => {
    process.env.PIN_SECRET = ' a-long-random-string ';
    expect(serverEnv.pinSecret()).toBe('a-long-random-string');
  });
});

// ServiceMinder automatic updates: the key is sealed with the server's own secret, and the API is
// ServiceMinder's own host unless a test points it at the stand-in.
describe('the ServiceMinder settings', () => {
  const was = { secret: process.env.SERVICEMINDER_KEY_SECRET, url: process.env.SERVICEMINDER_API_URL };
  afterEach(() => {
    if (was.secret === undefined) delete process.env.SERVICEMINDER_KEY_SECRET;
    else process.env.SERVICEMINDER_KEY_SECRET = was.secret;
    if (was.url === undefined) delete process.env.SERVICEMINDER_API_URL;
    else process.env.SERVICEMINDER_API_URL = was.url;
  });
  it('has no key secret when it is missing, blank or shorter than 32 characters', () => {
    delete process.env.SERVICEMINDER_KEY_SECRET;
    expect(serverEnv.serviceMinderKeySecret()).toBeNull();
    process.env.SERVICEMINDER_KEY_SECRET = '   ';
    expect(serverEnv.serviceMinderKeySecret()).toBeNull();
    process.env.SERVICEMINDER_KEY_SECRET = 'too-short-a-secret';
    expect(serverEnv.serviceMinderKeySecret()).toBeNull();
  });
  it("uses the deployment's own key secret when set", () => {
    process.env.SERVICEMINDER_KEY_SECRET = ' 0123456789abcdef0123456789abcdef0123 ';
    expect(serverEnv.serviceMinderKeySecret()).toBe('0123456789abcdef0123456789abcdef0123');
  });
  it('talks to ServiceMinder itself unless told otherwise', () => {
    delete process.env.SERVICEMINDER_API_URL;
    expect(serverEnv.serviceMinderApiUrl()).toBe('https://serviceminder.com');
    process.env.SERVICEMINDER_API_URL = 'http://localhost:55000/serviceminder/';
    expect(serverEnv.serviceMinderApiUrl()).toBe('http://localhost:55000/serviceminder');
    process.env.SERVICEMINDER_API_URL = 'not a url';
    expect(serverEnv.serviceMinderApiUrl()).toBe('https://serviceminder.com');
  });
});
