// The sign-in page has no demo accounts: demo mode is gone for good. Even with the old demo
// settings still in the environment (DEMO_MODE=1 and DEMO_PASSWORD, as production had them), the
// page offers only PIN sign-in and the email code, and nothing posts to /auth/demo.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));

const { default: LoginPage } = await import('./page');

describe('the sign-in page', () => {
  beforeEach(() => {
    vi.stubEnv('DEMO_MODE', '1');
    vi.stubEnv('DEMO_PASSWORD', 'old-demo-password');
    vi.stubEnv('PIN_SECRET', '');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('has no one-tap demo accounts, whatever the environment says', async () => {
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('Have a work email? Sign in with a code');
    expect(html).not.toMatch(/demo/i);
    expect(html).not.toContain('/auth/demo');
  });
});
