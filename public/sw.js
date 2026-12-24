/* Koala Estimator service worker.
 *
 * Goal: the field app (/field) and the crew app (/crew) open and work with no signal. The Roof
 * lookup page (/field/roof) is its own shell, so with no signal it opens and says it needs one.
 * The blower door tool (/field/blower-door) is its own shell, free of Koala's costs, for every staff role,
 * crews included: it works fully offline (its data lives in IndexedDB) and reads its job or
 * estimate from the query, so one cached copy serves every ?job= and ?estimate=.
 *  - On install, precache each app shell and every /_next/static asset it references. A shell
 *    the user's role cannot open (a redirect) is skipped.
 *  - Navigations to a shell path: network-first, fall back to that cached shell. A crew phone
 *    has no /field shell (crews are redirected away), so an offline launch at /field (the
 *    manifest start_url) falls back to the cached /crew shell. Never the other way round: the
 *    /field shell shows Koala's own costs and margins, which crews must not see.
 *  - /_next/static/* and /icons/* : cache-first (file names are content-hashed). That includes the
 *    self-hosted Daymark fonts (/_next/static/media/*.woff2): they are preloaded from each shell's
 *    HTML and also picked out of the shell's stylesheets, so the offline app keeps its look.
 *  - /brand/* (the Koala Insulation logo on the crew's tech sheet): precached with each shell and
 *    served from the cache, then refreshed from the network, so the sheet has its logo with no
 *    signal and a new logo file (same name) shows from the next load.
 *  - /api/* and everything else: network only. Offline data lives in IndexedDB, not here.
 *  - The shells are per device, not per user. A shell the server refuses (redirect, 401, 403:
 *    signed out, or the role changed) is deleted, sign-out deletes them all ('clear-user-data'),
 *    and offline a /field launch opens the /crew shell when /crew was the last role shell loaded,
 *    so a crew member never gets someone else's /field shell (Koala's costs). Only the role shells (/field
 *    and /crew) count as "last": the tools every role opens (/field/blower-door) say nothing about
 *    whose phone it is. Nor does the crew app opened by an owner, an office person or an estimator
 *    (its page says the role: data-koala-role): they have the field app too, and keep it offline.
 *  - Koala's database or sign-in service not answering is not a sign-out (L36): the server sends a
 *    page to /unreachable (or answers 503). For a shell, the phone's cached copy opens instead and
 *    says "Can't reach Koala right now"; the cached copy is kept, never deleted for that.
 * Bump VERSION to force clients onto a new cache.
 */
const VERSION = 'v23';
const LAST_SHELL = '/__last-shell';
const SHELL_CACHE = `koala-shell-${VERSION}`;
const STATIC_CACHE = `koala-static-${VERSION}`;
// Most specific first: /field/roof and /field/blower-door are not part of the /field shell.
const SHELLS = ['/field/roof', '/field/blower-door', '/field', '/crew'];
// Offline only: which cached shell may stand in when a shell is missing (shells free of Koala's costs only).
const FALLBACK = { '/field': '/crew' };
// The shells that say whose phone this is (the role's own app), for LAST_SHELL.
const ROLE_SHELLS = ['/field', '/crew'];
// Files the crew's tech sheet shows that live outside /_next/static (kept for no signal).
const BRAND = ['/brand/koala-logo.png'];

/** The shell a path belongs to ("/crew", "/field/x"), or null. */
function shellFor(pathname) {
  return SHELLS.find((s) => pathname === s || pathname.startsWith(`${s}/`)) || null;
}

function assetsIn(html) {
  return [...new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) || [])];
}

/** Files a stylesheet points at with url(...) (fonts, images), as same-origin /_next/static paths. */
function assetsInCss(css, cssPath) {
  const out = new Set();
  for (const m of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
    if (m[1].startsWith('data:')) continue;
    const u = new URL(m[1], self.location.origin + cssPath);
    if (u.origin === self.location.origin && u.pathname.startsWith('/_next/static/')) out.add(u.pathname);
  }
  return [...out];
}

/**
 * Caches the given assets, then whatever their stylesheets use. refetch: fetch even when cached
 * (the install-time precache does, as before); otherwise only what is missing.
 */
async function cacheAssets(urls, refetch = false) {
  const staticCache = await caches.open(STATIC_CACHE);
  const add = (url) => staticCache.match(url).then((hit) => (hit && !refetch ? hit : staticCache.add(url))).catch(() => undefined);
  await Promise.all(urls.map(add));
  for (const css of urls.filter((u) => u.endsWith('.css'))) {
    const res = await staticCache.match(css);
    if (res) await Promise.all(assetsInCss(await res.text(), css).map(add));
  }
}

async function precacheShell(shellUrl) {
  const res = await fetch(shellUrl, { credentials: 'include', cache: 'no-store' });
  const cache = await caches.open(SHELL_CACHE);
  // Koala not answering: keep the copy we have.
  if (unreachable(res)) return;
  // Signed out or wrong role: drop any copy cached for an earlier user. Other errors: keep it.
  if (refused(res)) return cache.delete(shellUrl);
  if (!res.ok) return;
  await cache.put(shellUrl, res.clone());
  await cacheAssets([...assetsIn(await res.text()), '/manifest.webmanifest', '/icons/icon-192.png', ...BRAND], true);
}

/** Koala's database or sign-in service did not answer: the server sent the page to /unreachable, or a 503. */
function unreachable(res) {
  if (res.status === 503) return true;
  if (!res.redirected) return false;
  const to = new URL(res.url);
  return to.origin === self.location.origin && to.pathname === '/unreachable';
}

function refused(res) {
  return res.redirected || res.type === 'opaqueredirect' || res.status === 401 || res.status === 403;
}

function precacheShells() {
  return Promise.all(SHELLS.map((s) => precacheShell(s).catch(() => undefined)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheShells().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, STATIC_CACHE]);
      for (const key of await caches.keys()) if (!keep.has(key)) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'refresh-shell') event.waitUntil(precacheShells());
  if (event.data === 'clear-user-data') {
    // Sign-out: the shells embed the signed-in user's profile (and /field shows Koala's costs).
    const done = caches.delete(SHELL_CACHE).then(() => event.ports[0]?.postMessage('cleared'));
    event.waitUntil(done);
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const shell = req.mode === 'navigate' ? shellFor(url.pathname) : null;
  if (shell) {
    event.respondWith(shellNavigation(req, shell));
    return;
  }
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(cacheFirst(req));
    return;
  }
  if (url.pathname.startsWith('/brand/')) event.respondWith(cachedThenRefreshed(req, event));
});

/** The cached copy of a shell for this device (see FALLBACK), or undefined. */
async function cachedShell(cache, shell) {
  const last = await cache.match(LAST_SHELL).then((r) => (r ? r.text() : null));
  // A device last used for the crew app never opens a priced shell offline.
  const preferred = last && FALLBACK[shell] === last ? last : shell;
  return (await cache.match(preferred)) || (FALLBACK[shell] ? await cache.match(FALLBACK[shell]) : undefined);
}

async function shellNavigation(req, shell) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    // Redirects are followed here, so where they lead is known: /unreachable (Koala is not
    // answering: open the phone's copy) or anywhere else (signed out or the wrong role: drop it).
    const res = await fetch(req.url, { credentials: 'include', redirect: 'follow', headers: req.headers });
    if (unreachable(res)) {
      const cached = await cachedShell(cache, shell);
      if (cached) return cached;
      return res.redirected ? Response.redirect(res.url, 302) : res;
    }
    if (refused(res)) {
      await cache.delete(shell);
      // A navigation cannot take a followed redirect as its answer: send the browser there itself.
      return res.redirected ? Response.redirect(res.url, 302) : res;
    } else if (res.ok) {
      cache.put(shell, res.clone());
      if (ROLE_SHELLS.includes(shell)) noteRoleShell(cache, shell, res.clone());
      // Keep the shell's assets cached as deployments change them.
      res
        .clone()
        .text()
        .then((html) => cacheAssets(assetsIn(html)))
        .catch(() => undefined);
    }
    return res;
  } catch {
    const cached = await cachedShell(cache, shell);
    if (cached) return cached;
    return new Response(
      '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title>' +
        '<body style="font-family:system-ui;padding:2rem;text-align:center"><h1>You are offline</h1>' +
        '<p>Open the Koala Estimator once with signal so it can work offline.</p></body>',
      { headers: { 'Content-Type': 'text/html; charset=utf-8' }, status: 503 },
    );
  }
}

/** The crew app's page for someone who may open the field app too (app/crew/page.tsx says the role). */
const STAFF_ON_CREW = /data-koala-role="(owner|office|estimator)"/;

/**
 * Remembers the role shell loaded last (LAST_SHELL), which decides what an offline launch at /field
 * opens. The crew app looked at by an owner, an office person or an estimator is left out: it is not
 * their own app, so their field app still opens with no signal. A page that does not say (a crew's,
 * or one from before the page said) counts as a crew's: the safe way round.
 */
async function noteRoleShell(cache, shell, res) {
  try {
    if (shell === '/crew' && STAFF_ON_CREW.test(await res.text())) return;
    await cache.put(LAST_SHELL, new Response(shell));
  } catch {
    // Keep what it has.
  }
}

/** The cached copy at once (no signal: still there), and a fresh one from the network for next time. */
async function cachedThenRefreshed(req, event) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(req);
  const fresh = fetch(req)
    .then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    })
    .catch(() => undefined);
  if (hit) {
    event.waitUntil(fresh);
    return hit;
  }
  return (await fresh) || new Response('', { status: 504 });
}

async function cacheFirst(req) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}
