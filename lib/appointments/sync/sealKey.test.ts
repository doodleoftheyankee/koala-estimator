// The ServiceMinder API key at rest: sealed with the server-only SERVICEMINDER_KEY_SECRET (AES-256-GCM,
// a fresh nonce each time), in the shape the database accepts; only the same secret opens it; a
// changed or tampered value opens to nothing; the app only ever shows the last 4 characters.
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { lastFour, openApiKey, sealApiKey, SEALED_SHAPE } = await import('./sealKey');

const SECRET = 'test-secret-0123456789abcdefghijklmnopqrstuvwxyz';
const KEY = 'sm-test-key-ABCDEF0123456789';

describe('sealing the API key', () => {
  it('opens again with the same secret, and is different every time', () => {
    const a = sealApiKey(KEY, SECRET);
    const b = sealApiKey(KEY, SECRET);
    expect(a).not.toBe(b);
    expect(openApiKey(a, SECRET)).toBe(KEY);
    expect(openApiKey(b, SECRET)).toBe(KEY);
  });

  it('has the shape the database stores (v1.<iv>.<tag>.<ciphertext>, base64url) and nothing of the key', () => {
    const s = sealApiKey(KEY, SECRET);
    expect(s).toMatch(SEALED_SHAPE);
    expect(SEALED_SHAPE.source).toBe('^v1\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$');
    expect(s).not.toContain(KEY);
    expect(s).not.toContain(Buffer.from(KEY).toString('base64url'));
    expect(s).not.toContain('CDEF');
  });

  it('opens to nothing with another secret, or when changed', () => {
    const s = sealApiKey(KEY, SECRET);
    expect(openApiKey(s, `${SECRET}-other`)).toBeNull();
    const parts = s.split('.');
    const flip = (t: string) => (t[0] === 'A' ? 'B' : 'A') + t.slice(1);
    expect(openApiKey([parts[0], parts[1], parts[2], flip(parts[3]!)].join('.'), SECRET)).toBeNull();
    expect(openApiKey([parts[0], parts[1], flip(parts[2]!), parts[3]].join('.'), SECRET)).toBeNull();
    expect(openApiKey('v2.' + parts.slice(1).join('.'), SECRET)).toBeNull();
    expect(openApiKey('not sealed', SECRET)).toBeNull();
    expect(openApiKey('', SECRET)).toBeNull();
  });

  it('needs a secret to seal or open', () => {
    expect(() => sealApiKey(KEY, '')).toThrow(/SERVICEMINDER_KEY_SECRET/);
    expect(openApiKey(sealApiKey(KEY, SECRET), '')).toBeNull();
  });

  it('shows only the last 4 characters', () => {
    expect(lastFour(KEY)).toBe('6789');
    expect(lastFour('  abc  ')).toBe('abc');
  });
});
