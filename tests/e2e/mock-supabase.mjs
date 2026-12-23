// Minimal Supabase gateway for local E2E: /auth/v1/user (JWT check), password sign-in and the
// admin users API (PIN sign-in, lib/auth/pin.ts), /rest/v1 -> PostgREST, /storage/v1 -> files on
// disk. Also stands in for the Anthropic Messages API (photo reads), the Roof Takeoff site
// (satellite lookups) and ServiceMinder's API under /serviceminder (tests/mocks/serviceminder.mjs,
// the same stand-in the unit tests use). Not for production.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { sign, verify } from './jwt.mjs';
import { createServiceMinderMock } from '../mocks/serviceminder.mjs';
const PGRST = process.env.POSTGREST_URL ?? 'http://127.0.0.1:3001';
const STORE = process.env.E2E_STORAGE ?? new URL('./storage/', import.meta.url).pathname;

// What the stand-in AI "sees" in the estimator's attic photo.
const CANNED_READ = {
  summary: 'Attic floor with about 3 inches of settled blown fiberglass between 2x6 joists. Two recessed lights near the hatch may not be IC-rated.',
  spaceSeen: 'attic_floor',
  matchesArea: true,
  existingInsulation: { material: 'Blown fiberglass', depthInches: 3, estimatedRValue: null, condition: 'settled_or_compressed', confidence: 'high', evidence: 'Joist tops show 2 to 3 inches above the fill.' },
  framing: { memberDepthInches: 5.5, spacingInches: 16, confidence: 'medium', evidence: '2x6 ceiling joists at 16 inches on center.' },
  size: { lengthFt: null, widthFt: null, sqftLow: null, sqftHigh: null, confidence: 'low', method: 'No scale reference in the photo.' },
  access: { level: 'difficult', reason: 'Low pitch, about 3 ft at the peak.', confidence: 'medium' },
  removal: { recommended: false, reason: 'Dry and clean; top it up.' },
  hazards: [{ type: 'non_ic_recessed_lights', severity: 'caution', detail: 'Two can lights near the hatch.', photoNumbers: [1] }],
  obstructions: [{ name: 'Bath fan duct', lengthFt: null, widthFt: null, count: 1, subtractFromArea: false, detail: 'Flexible duct across the bays.' }],
  airSealing: ['Top plates along the eaves', 'Plumbing stack'],
  estimatorNotes: ['Needs baffles at every eave bay.'],
  photoTips: ['Stand a tape measure in the insulation.'],
};
const users = JSON.parse(fs.readFileSync(new URL('./users.json', import.meta.url)));

// Roof Takeoff stand-in: the same made-up house the unit tests use (lib/roof/__fixtures__), and Roof
// Takeoff's own answer for its cross-gable mock house, with every kind of roof edge it measures
// (GET /api/takeoff?address=3 Cross Gable Ct on its mock server, kept in __fixtures__/roof-takeoff),
// and for its Cape (a 12/12 main roof with a shed dormer: the knee-wall prompt, P1-F).
// Contract 1.3 (December 2026): the made-up house is answered the 1.3 way (its warning codes, how
// Google matched it, and Google's own photo of it, drawn here), and so is Roof Takeoff's mock house
// with a detached garage (9 Garage Ct, its own 1.3 answer with its JPEG photo, from
// __fixtures__/roof-takeoff/v1.3); the cross gable, an older Roof Takeoff (7 Old Rd) and an address
// Google can't find stay as a v1.2 server answers them.
const ROOF_KEY = process.env.ROOF_TAKEOFF_KEY ?? 'e2e-roof-key';
const TAKEOFF = JSON.parse(fs.readFileSync(new URL('../../lib/roof/__fixtures__/takeoff.json', import.meta.url)));
const CROSS_GABLE = JSON.parse(fs.readFileSync(new URL('../../lib/roof/__fixtures__/roof-takeoff/3-cross-gable.json', import.meta.url)));
const CAPE = JSON.parse(fs.readFileSync(new URL('../../lib/roof/__fixtures__/roof-takeoff/7-cape.json', import.meta.url)));
const GARAGE = JSON.parse(fs.readFileSync(new URL('../../lib/roof/__fixtures__/roof-takeoff/v1.3/9-garage.json', import.meta.url)));

// A fake aerial photo of that house (1280 x 1280, as Google's 640 x 640 at scale 2): grass, a
// street, and each roof face shaded by the way it faces, placed with the same Web Mercator math.
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
const inside = (p, poly) => {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.lat > p.lat !== b.lat > p.lat && p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) hit = !hit;
  }
  return hit;
};
const photos = new Map();
function aerialPhoto(lat, lng, zoom) {
  const id = `${lat},${lng},${zoom}`;
  if (photos.has(id)) return photos.get(id);
  const W = 1280, size = 256 * 2 ** zoom;
  const sin = Math.sin((lat * Math.PI) / 180);
  const cx = ((lng + 180) / 360) * size, cy = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size;
  const shade = { 1: [168, 160, 156], 2: [112, 108, 110], 3: [150, 142, 136], 4: [126, 120, 118], 5: [176, 170, 160] };
  const houses = [TAKEOFF, CROSS_GABLE, GARAGE].filter((h) => Math.abs(h.building.center.lat - lat) < 0.001 && Math.abs(h.building.center.lng - lng) < 0.001);
  const faces = houses.flatMap((h) => h.faces.map((f) => ({ poly: f.poly, rgb: shade[f.n] ?? [140, 140, 140] })));
  const roads = houses.map((h) => h.place.lat - 0.00004);
  const raw = Buffer.alloc((W * 3 + 1) * W);
  for (let y = 0; y < W; y++) {
    raw[y * (W * 3 + 1)] = 0;
    const wy = cy + y / 2 - 320, n = Math.PI - (2 * Math.PI * wy) / size;
    const plat = (180 / Math.PI) * Math.atan(Math.sinh(n));
    for (let x = 0; x < W; x++) {
      const p = { lat: plat, lng: ((cx + x / 2 - 320) / size) * 360 - 180 };
      const noise = ((x * 7919 + y * 104729) ^ (x * y)) % 23;
      let rgb = [70 + noise, 104 + noise, 58 + (noise >> 1)];
      if (roads.some((roadLat) => Math.abs(p.lat - roadLat) < 0.000035)) rgb = [96 + (noise >> 2), 96 + (noise >> 2), 100];
      for (const f of faces) if (inside(p, f.poly)) rgb = f.rgb.map((c) => c + (noise >> 2));
      raw.set(rgb, y * (W * 3 + 1) + 1 + x * 3);
    }
  }
  const out = png(W, W, raw);
  photos.set(id, out);
  return out;
}

const png = (W, H, raw) => {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};

// Google's own photo of the made-up house (contract 1.3 photo.image): north up on a latitude and
// longitude grid, its outline's box with 5 m around, made square, at 0.2 m a pixel. Warmer roofs and
// a paler lawn than the map photo's, so a screenshot shows which one is under the lines.
let ORTHO = null;
function orthoPhoto(h) {
  if (ORTHO) return ORTHO;
  const ring = h.outline.polys[0];
  const lats = ring.map((p) => p.lat), lngs = ring.map((p) => p.lng);
  const mLat = 111_320, mLng = 111_320 * Math.cos((h.building.center.lat * Math.PI) / 180);
  const mid = { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 };
  const side = Math.max((Math.max(...lats) - Math.min(...lats)) * mLat, (Math.max(...lngs) - Math.min(...lngs)) * mLng) + 10;
  const mpp = 0.2, W = Math.round(side / mpp);
  const r7 = (v) => Math.round(v * 1e7) / 1e7;
  const bounds = { sw: { lat: r7(mid.lat - side / 2 / mLat), lng: r7(mid.lng - side / 2 / mLng) }, ne: { lat: r7(mid.lat + side / 2 / mLat), lng: r7(mid.lng + side / 2 / mLng) } };
  const shade = { 1: [178, 132, 104], 2: [128, 92, 76], 3: [160, 120, 96], 4: [140, 104, 84], 5: [190, 156, 128] };
  const raw = Buffer.alloc((W * 3 + 1) * W);
  for (let j = 0; j < W; j++) {
    raw[j * (W * 3 + 1)] = 0;
    const lat = bounds.ne.lat - ((j + 0.5) * (bounds.ne.lat - bounds.sw.lat)) / W;
    for (let i = 0; i < W; i++) {
      const p = { lat, lng: bounds.sw.lng + ((i + 0.5) * (bounds.ne.lng - bounds.sw.lng)) / W };
      const noise = ((i * 7919 + j * 104729) ^ (i * j)) % 13;
      let rgb = [118 + noise, 150 + noise, 84 + (noise >> 1)];
      for (const f of h.faces) if (inside(p, f.poly)) rgb = (shade[f.n] ?? [150, 120, 100]).map((c) => c + (noise >> 2));
      raw.set(rgb, j * (W * 3 + 1) + 1 + i * 3);
    }
  }
  ORTHO = { mime: 'image/png', data: png(W, W, raw).toString('base64'), width: W, height: W, bounds, metersPerPixel: mpp };
  return ORTHO;
}

// The codes contract 1.3 sends with Roof Takeoff's warnings (the made-up house's are these).
const WARNING_CODES = [[/^lower-detail imagery/i, 'LOW_IMAGERY'], [/joins a neighbou?r/i, 'SHARED_WALL'], [/edge length is scaled/i, 'OUTLINE_SCALED'], [/mostly flat/i, 'MOSTLY_FLAT']];
/** The made-up house's answer as a contract 1.3 server sends it (everything 1.3 adds is optional to the app). */
function asV13(a) {
  a.place = { ...a.place, partialMatch: false, types: a.place.precision === 'PIN' ? [] : ['street_address'], roofDistanceM: 0 };
  if (a.photo) a.photo.image = orthoPhoto(TAKEOFF);
  a.contract = '1.3';
  a.warningCodes = (a.warnings ?? []).map((w) => WARNING_CODES.find(([re]) => re.test(w))?.[1] ?? 'UNKNOWN');
  a.otherBuildings = [];
  a.heights = null;
  return a;
}

const send = (res, code, body, headers = {}) => {
  res.writeHead(code, { 'content-type': 'application/json', ...headers });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const readBody = (req) => new Promise((r) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => r(Buffer.concat(c))); });

// Users made through the admin API (the team page's "Add a person"): kept here with a hash of their
// password (never the password), and in the e2e database's auth.users, which profiles reference.
// Every password sign-in is logged (email and whether it worked), so the test can see that a
// locked name's PIN never reached the sign-in service.
const made = new Map(); // id -> { id, email, pw, user_metadata, created_at, updated_at }
const refreshTokens = new Map(); // refresh token -> user id
const pwHash = (pw) => createHash('sha256').update(String(pw)).digest('hex');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const authError = (res, status, code, msg) => send(res, status, { code: status, error_code: code, msg });
const authUser = (u) => ({
  id: u.id,
  aud: 'authenticated',
  role: 'authenticated',
  email: u.email,
  email_confirmed_at: u.created_at,
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: u.user_metadata ?? {},
  identities: [],
  created_at: u.created_at,
  updated_at: u.updated_at ?? u.created_at,
});
function authUsersTable(sql, vars) {
  const args = [process.env.E2E_DB_URL, '-q', '-v', 'ON_ERROR_STOP=1', ...Object.entries(vars).flatMap(([k, v]) => ['-v', `${k}=${v}`])];
  execFileSync('psql', args, { input: sql, stdio: ['pipe', 'ignore', 'inherit'] });
}
function session(u) {
  const refresh = randomBytes(16).toString('hex');
  refreshTokens.set(refresh, u.id);
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: sign({ sub: u.id, role: 'authenticated', email: u.email, aud: 'authenticated', session_id: randomUUID() }),
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: now + 3600,
    refresh_token: refresh,
    user: authUser(u),
  };
}

// The e2e flow can make the database unreachable (L36): REST answers 503 as Supabase's gateway does
// when PostgREST cannot be reached, while sign-in keeps working. POST /__e2e/rest {"down": true|false}.
let restDown = false;

// ServiceMinder's API (the automatic appointment updates): SERVICEMINDER_API_URL points here. The
// e2e flow sets its appointments and its scenario with POST /serviceminder/__e2e/serviceminder.
const serviceMinder = createServiceMinderMock();

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/serviceminder/') && serviceMinder.handle(req, res, '/serviceminder')) return;
  const auth = (req.headers.authorization || '').replace(/^Bearer /, '');
  try {
    if (url.pathname === '/__e2e/rest' && req.method === 'POST') {
      restDown = JSON.parse((await readBody(req)).toString() || '{}').down === true;
      return send(res, 200, { down: restDown });
    }
    if (url.pathname === '/auth/v1/user') {
      const claims = verify(auth);
      const m = claims && made.get(claims.sub);
      if (m) return send(res, 200, authUser(m));
      // People a later step adds (tests/e2e/roofsheet.mjs writes them here, and their rows in the database).
      const extra = () => {
        try {
          return JSON.parse(fs.readFileSync(path.join(STORE, 'extra-users.json'), 'utf8'));
        } catch {
          return [];
        }
      };
      const u = claims && (users.find((x) => x.id === claims.sub) ?? extra().find((x) => x.id === claims.sub));
      if (!u) return send(res, 401, { code: 401, msg: 'invalid JWT' });
      return send(res, 200, { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });
    }
    // Password sign-in (and refreshing that session), as GoTrue answers them.
    if (url.pathname === '/auth/v1/token' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)).toString() || '{}');
      if (url.searchParams.get('grant_type') === 'refresh_token') {
        const id = refreshTokens.get(body.refresh_token);
        refreshTokens.delete(body.refresh_token);
        const u = id && made.get(id);
        return u ? send(res, 200, session(u)) : authError(res, 400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
      }
      if (url.searchParams.get('grant_type') !== 'password') return authError(res, 400, 'validation_failed', 'unsupported grant_type');
      const email = String(body.email ?? '').toLowerCase();
      const u = [...made.values()].find((x) => x.email === email);
      const ok = Boolean(u && u.pw === pwHash(body.password));
      fs.mkdirSync(STORE, { recursive: true });
      fs.appendFileSync(path.join(STORE, 'token-calls.log'), JSON.stringify({ email, ok }) + '\n');
      return ok ? send(res, 200, session(u)) : authError(res, 400, 'invalid_credentials', 'Invalid login credentials');
    }
    if (url.pathname === '/auth/v1/logout' && req.method === 'POST') {
      res.writeHead(204);
      return res.end();
    }
    // The admin users API (service role only): create, read, update, delete.
    if (url.pathname === '/auth/v1/admin/users' || url.pathname.startsWith('/auth/v1/admin/users/')) {
      if (verify(auth)?.role !== 'service_role') return authError(res, 403, 'not_admin', 'User not allowed');
      const id = decodeURIComponent(url.pathname.slice('/auth/v1/admin/users/'.length));
      const body = ['POST', 'PUT'].includes(req.method) ? JSON.parse((await readBody(req)).toString() || '{}') : {};
      const now = new Date().toISOString();
      if (url.pathname === '/auth/v1/admin/users' && req.method === 'POST') {
        const email = String(body.email ?? '').toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[a-z]+$/.test(email)) return authError(res, 400, 'validation_failed', 'Unable to validate email address: invalid format');
        if ([...made.values()].some((x) => x.email === email) || users.some((x) => x.email === email)) {
          return authError(res, 422, 'email_exists', 'A user with this email address has already been registered');
        }
        if (body.id !== undefined && !UUID_RE.test(body.id)) return authError(res, 400, 'validation_failed', 'id must be a UUID');
        if (String(body.password ?? '').length < 6) return authError(res, 422, 'weak_password', 'Password should be at least 6 characters.');
        const u = { id: (body.id ?? randomUUID()).toLowerCase(), email, pw: pwHash(body.password), user_metadata: body.user_metadata ?? {}, created_at: now };
        authUsersTable("insert into auth.users (id, email) values (:'id', :'email');", { id: u.id, email: u.email });
        made.set(u.id, u);
        return send(res, 200, authUser(u));
      }
      const fixed = users.find((x) => x.id === id);
      const u = made.get(id);
      if (!u) {
        if (fixed && req.method === 'GET') return send(res, 200, authUser({ ...fixed, created_at: now }));
        return authError(res, 404, 'user_not_found', 'User not found');
      }
      if (req.method === 'GET') return send(res, 200, authUser(u));
      if (req.method === 'PUT') {
        if (body.password !== undefined) {
          if (String(body.password).length < 6) return authError(res, 422, 'weak_password', 'Password should be at least 6 characters.');
          u.pw = pwHash(body.password);
          // As GoTrue: a new password signs the person out everywhere.
          for (const [t, uid] of refreshTokens) if (uid === u.id) refreshTokens.delete(t);
        }
        if (body.user_metadata) u.user_metadata = body.user_metadata;
        u.updated_at = now;
        return send(res, 200, authUser(u));
      }
      if (req.method === 'DELETE') {
        authUsersTable("delete from auth.users where id = :'id';", { id: u.id });
        made.delete(u.id);
        return send(res, 200, {});
      }
    }
    if (url.pathname.startsWith('/auth/v1/')) return send(res, 404, { msg: 'not mocked: ' + url.pathname });

    if (url.pathname.startsWith('/rest/v1')) {
      if (restDown) return send(res, 503, { message: 'An invalid response was received from the upstream server' });
      const body = await readBody(req);
      const headers = { ...req.headers };
      delete headers.host; delete headers['content-length'];
      const r = await fetch(PGRST + url.pathname.replace('/rest/v1', '') + url.search, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
      const buf = Buffer.from(await r.arrayBuffer());
      const out = {}; r.headers.forEach((v, k) => { if (!['content-encoding', 'transfer-encoding', 'content-length'].includes(k)) out[k] = v; });
      res.writeHead(r.status, out); return res.end(buf);
    }

    if (url.pathname.startsWith('/storage/v1/object/sign/')) {
      const key = decodeURIComponent(url.pathname.replace('/storage/v1/object/sign/', ''));
      if (req.method === 'POST') {
        const body = JSON.parse((await readBody(req)).toString() || '{}');
        // createSignedUrls (bulk): POST /object/sign/<bucket> {paths}
        if (Array.isArray(body.paths)) return send(res, 200, body.paths.map((p) => ({ path: p, signedURL: `/object/sign/${key}/${p}?token=t`, error: null })));
        return send(res, 200, { signedURL: `/object/sign/${key}?token=t` });
      }
      const f = path.join(STORE, key);
      if (!fs.existsSync(f)) return send(res, 404, { error: 'not found' });
      res.writeHead(200, { 'content-type': key.endsWith('.pdf') ? 'application/pdf' : key.endsWith('.jpg') ? 'image/jpeg' : 'image/png' });
      return res.end(fs.readFileSync(f));
    }
    if (url.pathname.startsWith('/storage/v1/object/') && req.method === 'POST') {
      const key = decodeURIComponent(url.pathname.replace('/storage/v1/object/', ''));
      const f = path.join(STORE, key);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      let buf = await readBody(req);
      const ct = req.headers['content-type'] || '';
      if (ct.startsWith('multipart/form-data')) {
        const boundary = '--' + ct.split('boundary=')[1];
        const s = buf.toString('latin1');
        const parts = s.split(boundary).filter((p) => p.includes('\r\n\r\n') && !p.startsWith('--'));
        const filePart = parts.find((p) => /filename=|name=""/.test(p)) || parts[parts.length - 1];
        const data = filePart.slice(filePart.indexOf('\r\n\r\n') + 4, filePart.lastIndexOf('\r\n'));
        buf = Buffer.from(data, 'latin1');
      }
      fs.writeFileSync(f, buf);
      return send(res, 200, { Key: key, Id: key });
    }
    // Anthropic Messages API stand-in for AI photo reading (ANTHROPIC_BASE_URL points here). Streams
    // a canned read and keeps the last request so the test can check what was sent.
    if (url.pathname === '/v1/messages' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)).toString());
      fs.mkdirSync(STORE, { recursive: true });
      fs.writeFileSync(path.join(STORE, 'anthropic-last.json'), JSON.stringify({ headers: { beta: req.headers['anthropic-beta'] ?? null, key: Boolean(req.headers['x-api-key'] || req.headers.authorization) }, body }));
      const text = JSON.stringify(CANNED_READ);
      const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write(ev('message_start', { message: { id: 'msg_e2e', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 4200, output_tokens: 1 } } }));
      res.write(ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }));
      res.write(ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: text.slice(0, 200) } }));
      res.write(ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: text.slice(200) } }));
      res.write(ev('content_block_stop', { index: 0 }));
      res.write(ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1300 } }));
      res.write(ev('message_stop', {}));
      return res.end();
    }
    // Roof Takeoff stand-in (ROOF_TAKEOFF_URL points here): the partner key is required, as on the
    // real site. Every lookup is counted and the last one kept, so the test can check what was sent
    // and that a saved lookup was used instead of paying again.
    if (url.pathname === '/api/takeoff' || url.pathname === '/api/satellite') {
      if (req.headers['x-partner-key'] !== ROOF_KEY) return send(res, 401, { error: "The partner key doesn't match." });
      if (url.pathname === '/api/satellite') {
        const [lat, lng, zoom] = ['lat', 'lng', 'zoom'].map((k) => Number(url.searchParams.get(k)));
        if (![lat, lng].every(Number.isFinite) || !Number.isInteger(zoom) || zoom < 1 || zoom > 21) return send(res, 400, { error: 'Bad map request.' });
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=3600' });
        return res.end(aerialPhoto(lat, lng, zoom));
      }
      const address = url.searchParams.get('address') ?? '';
      const pin = url.searchParams.has('lat') ? { lat: Number(url.searchParams.get('lat')), lng: Number(url.searchParams.get('lng')) } : null;
      // Contract 1.3: how far around the building Google's files reach (12 to 60 m), or a 400.
      const aroundM = url.searchParams.get('aroundM');
      fs.mkdirSync(STORE, { recursive: true });
      fs.writeFileSync(path.join(STORE, 'roof-last.json'), JSON.stringify({ address, pin, aroundM, key: true }));
      fs.appendFileSync(path.join(STORE, 'roof-calls.log'), JSON.stringify({ address, pin, aroundM }) + '\n');
      if (aroundM !== null && !(Number(aroundM) >= 12 && Number(aroundM) <= 60)) return send(res, 400, { error: 'aroundM must be 12 to 60 meters.', code: 'BAD_INPUT' });
      // As a v1.2 server answers (no code).
      if (/nowhere/i.test(address)) return send(res, 404, { error: "Google couldn't find that address. Check the spelling, or add the town and state." });
      // As a 1.3 server answers: the code, and where Google put the address.
      if (/no roof/i.test(address)) {
        return send(res, 404, {
          error: 'Google has no roof data for this spot. Tap the right roof on the image, or measure it from photos.',
          code: 'NO_ROOF_DATA',
          place: { address: '5 No Roof Ln, Newark, DE 19711, USA', lat: 39.6841, lng: -75.7512, precision: 'GEOMETRIC_CENTER', partialMatch: false, types: ['route'] },
        });
      }
      // Roof Takeoff out of its own time (P1-G): its function stopped at its limit and the platform
      // answers for it, a bare 504 with no JSON (at once here: the deadlines are checked in vitest).
      if (/slow ln/i.test(address)) {
        res.writeHead(504, { 'content-type': 'text/plain' });
        return res.end('An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT\n');
      }
      await new Promise((r) => setTimeout(r, 1500)); // long enough to see the lookup running
      // Roof Takeoff's own contract 1.3 answer for its house with a detached garage, Google's photo and all.
      if (/garage ct/i.test(address)) return send(res, 200, structuredClone(GARAGE));
      const answer = structuredClone(/cross gable/i.test(address) ? CROSS_GABLE : /cape dormer/i.test(address) ? CAPE : TAKEOFF);
      // A spot tapped on the photo: no address, the pin as Google's point.
      if (pin) answer.place = { address: null, lat: pin.lat, lng: pin.lng, precision: 'PIN' };
      // A house number Google doesn't know, matched exactly (ROOFTOP) to another house on the street:
      // the answer is 12 Elkton Rd, and only the typed-vs-matched check can catch it (P0-E). 880 is a
      // second such house, for the Roof lookup page once 878 has been checked on an estimate (P1-A).
      if (/^(878|880) elkton/i.test(address)) answer.place.precision = 'ROOFTOP';
      // The same house with a carport Google has no roof faces for (contract v1.1 unmatchedM2).
      if (/carport/i.test(address)) Object.assign(answer.attic, { footprintM2: 242, unmatchedM2: 25 });
      // A house with 24 roof faces (dormers, porches, a garage): the report still fits one page.
      if (/many faces/i.test(address)) {
        answer.place.address = '24 Many Faces Ln, Newark, DE 19711, USA';
        const { segments, faces } = answer;
        answer.segments = Array.from({ length: 24 }, (_, i) => ({ ...segments[i % segments.length], n: i + 1 }));
        answer.faces = Array.from({ length: 24 }, (_, i) => ({ ...faces[i % faces.length], n: i + 1 }));
      }
      // An older Roof Takeoff (contract v1): none of the v1.1 additions.
      if (/old rd/i.test(address)) {
        for (const k of ['sharedWallM', 'unmatchedM2', 'perimeterByFaceM', 'deckM2']) delete answer.attic[k];
        answer.attic.wallRunM = 67.1;
        for (const s of answer.segments) delete s.lower;
        delete answer.edgeTotalsM.headwall;
      }
      // The made-up house is answered the contract 1.3 way; the cross gable and the older Roof Takeoff stay v1.2.
      if (!/cross gable|old rd/i.test(address)) asV13(answer);
      return send(res, 200, answer);
    }
    // remove: DELETE /object/<bucket> {prefixes}
    if (url.pathname.startsWith('/storage/v1/object/') && req.method === 'DELETE') {
      const bucket = decodeURIComponent(url.pathname.replace('/storage/v1/object/', ''));
      const { prefixes = [] } = JSON.parse((await readBody(req)).toString() || '{}');
      for (const p of prefixes) fs.rmSync(path.join(STORE, bucket, p), { force: true });
      return send(res, 200, prefixes.map((p) => ({ name: p })));
    }
    send(res, 404, { error: 'not mocked: ' + req.method + ' ' + url.pathname });
  } catch (e) {
    console.error(e); send(res, 500, { error: String(e) });
  }
}).listen(Number(process.env.MOCK_PORT ?? 54321), () => console.log(`mock supabase on :${process.env.MOCK_PORT ?? 54321}`));
