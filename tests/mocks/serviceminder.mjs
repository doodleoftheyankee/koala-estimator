// A stand-in for ServiceMinder's API, for the unit tests (lib/appointments/sync/*.test.ts start it on
// a free port) and the end-to-end run (tests/e2e/mock-supabase.mjs serves it under /serviceminder).
// It follows the public documentation's shapes, made-up data only:
//
//   POST /api/download/startdownload  {ApiKey, UserId, Kind: 'appointments', RowId?,
//                                      Appointments?: {ScheduledFrom, ScheduledThrough, IncludeCustomFields, ...}}
//                                                                                       -> {ResultCode, Message, DownloadId}
//   POST /api/download/downloadstatus {ApiKey, UserId, DownloadId}                     -> {ResultCode, Message, Records, Ready}
//   POST /api/download/getdownload    {ApiKey, UserId, DownloadId}                     -> the file (CSV, the office's download's columns;
//                                                                                          the business's own questions only with IncludeCustomFields)
//   POST /api/appointments/query      {ApiKey, FromDate, ThroughDate (exclusive), Skip, Take <= 500, IncludeContact}
//                                     -> {ResultCode, Message, Count, Appointments: [AppointmentSlot, ...] ordered by Id}
//                                        (each slot's RootProposalId, the customer proposal it was booked from, as
//                                        mock.set({roots: {appointmentId: id | 0 | null}}) says; an Id not there: no field)
//   POST /api/proposal/query          {ApiKey, Scope: all|open|accepted|won|unscheduled|projects, FromDate, ThroughDate,
//                                      FromAccepted, ThroughAccepted, UpdatedFrom, UpdatedThrough, ContactId, Skip, Take <= 500,
//                                      IncludeContact}
//                                     -> {ResultCode, Message, Count, Proposals: [Proposal, ...] ordered by Id} (no lines unless
//                                        scenario.queryLines: proposal/details carries them)
//   POST /api/proposal/details        {ApiKey, Id} -> the proposal with its ProposalLines (no Contact), or ResultCode 1
//   POST /api/user/all                {ApiKey} -> {ResultCode, Message, Matches: [User, ...]} (the account's staff users,
//                                        active or not: Id, Email, Name, Active, ServiceAgentId, Role; made up,
//                                        mock.set({users}) replaces them)
//
// Errors come back as HTTP 200 with a non-zero ResultCode and a Message, as ServiceMinder's do. A
// download pages by RowId: at most `pageSize` records (25,000 in ServiceMinder) from RowId up, in Id
// order, of the appointments scheduled on the days asked for (Appointments.ScheduledFrom and
// ScheduledThrough, both days included; none asked: every appointment the account has). The scenario switches the paths the tests need: ServiceMinder down (HTTP 503), a download
// that is never ready, ready after some polls or some minutes after it was asked for (by the clock a
// test gives it), a user without Reports access (the download refused,
// the query still works), a full queue, a column missing from the download, a status column, the
// download sent as JSON, as a zip or as a file to save (application/octet-stream), an answer that is not JSON, an appointment list without
// some fields, a file cut short (fewer records than its status said) and a status without Records.
// With unknownUserEcho, a download asked for as a UserId that is none of the users' Ids is answered as
// ServiceMinder answered one in production (Dec 11): HTTP 200, the request echoed back with ResultCode
// 0, Message "UserId not valid" and no DownloadId. (Without it, a UserId other than the user with
// Reports, MOCK_USER_ID, is refused with ResultCode 3: no access to Reports.)
//
// Proposals are set whole (mock.set({proposals})), each as ServiceMinder's Proposal with its Contact and
// ProposalLines, plus Updated (when it last changed, an ISO time the stand-in filters UpdatedFrom on and
// never sends). The scenario's proposal switches: proposalsDown (HTTP 503 on the proposal endpoints
// only), proposalsRefused (ResultCode 1 on them), queryLines (the list carries the lines),
// proposalPageSize (fewer than 500 a page), detailsRefused (ids whose proposal/details answers ResultCode
// 1 though the lists carry them), detailsContactNull (proposal/details sends "Contact": null,
// as a .NET answer sends a property it does not fill).
//
// Control (tests and the e2e run): mock.set({csv, proposals, roots, users, scenario}), mock.reset(); over HTTP,
// POST /__e2e/serviceminder {csv?, proposals?, roots?, users?, scenario?, reset?} and GET /__e2e/serviceminder (what was asked).

export const MOCK_API_KEY = 'sm-test-key-0000-1111-2222-3333';
export const MOCK_USER_ID = '4242';

/**
 * The account's staff users (/api/user/all), made up: the owner (MOCK_USER_ID, who can see Reports),
 * an office user whose email is written in capitals, and a former technician no longer active.
 */
export const MOCK_USERS = [
  { Id: 4242, Email: 'owner@example.com', Name: 'Pat Example', Active: true, ServiceAgentId: null, Role: 'Owner' },
  { Id: 4243, Email: 'Office.Desk@Example.com', Name: 'Robin Sample', Active: true, ServiceAgentId: 7101, Role: 'Office' },
  { Id: 4250, Email: 'former.tech@example.com', Name: 'Lee Placeholder', Active: false, ServiceAgentId: 7102, Role: 'Technician' },
];

const DEFAULT_SCENARIO = {
  down: false,
  queryDown: false,
  readyAfterPolls: 1,
  neverReady: false,
  pageSize: 25000,
  // A download is ready only this long after it was asked for, by the stand-in's clock (set({now})),
  // as ServiceMinder takes minutes to prepare a big one (null: by the looks above only). A later page
  // of a download (RowId above 0) takes pageReadyAfterMs instead, when that is set.
  readyAfterMs: null,
  pageReadyAfterMs: null,
  dropColumns: [],
  addColumns: {},
  downloadRefused: false,
  queueFull: false,
  downloadAs: 'csv',
  notJson: false,
  queryPageSize: 500,
  // Fields the appointment list leaves out of every slot (AppointmentSlot's, as documented).
  listDrop: [],
  // The file holds only its first `cutAfter` records, while its status counts them all (null: whole).
  cutAfter: null,
  // The download's status says Ready but not how many Records the file holds.
  noRecords: false,
  // Proposals: their endpoints down (503) or refusing (ResultCode 1), the list carrying the lines, a smaller page.
  proposalsDown: false,
  proposalsRefused: false,
  queryLines: false,
  proposalPageSize: 500,
  detailsContactNull: false,
  // Proposals whose details ServiceMinder refuses (ResultCode 1 "Proposal not found."), though the lists still carry them.
  detailsRefused: [],
  // A download asked for as a UserId none of the users has: the request echoed back, ResultCode 0, "UserId not valid".
  unknownUserEcho: false,
};

/** Every filter of the download request ServiceMinder echoes back, empty (production, Dec 11). */
const ECHO_FILTERS = ['CreatedFrom', 'CreatedThrough', 'UpdatedFrom', 'UpdatedThrough', 'DateFrom', 'DateThrough', 'CompletedBefore', 'CompletedAfter', 'Contacts', 'Invoices', 'InvoiceLines', 'Proposals'];

/** RFC 4180 records (enough for the made-up files the tests write). */
function parseCsv(text) {
  const out = [];
  let row = [];
  let field = '';
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((f) => f !== '')) out.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== '')) out.push(row);
  return out;
}

/** "1 hour 30 mins" -> 90 (the list sends a length in minutes); null when it is not one. */
function minutesOf(text) {
  const t = (text ?? '').toLowerCase().match(/\d+(?:\.\d+)?|[a-z]+/g) ?? [];
  if (t.length === 0 || t.length % 2 !== 0) return null;
  let total = 0;
  for (let i = 0; i < t.length; i += 2) {
    const per = /^d/.test(t[i + 1]) ? 1440 : /^h/.test(t[i + 1]) ? 60 : /^m/.test(t[i + 1]) ? 1 : NaN;
    total += Number(t[i]) * per;
  }
  return Number.isFinite(total) ? Math.round(total) : null;
}

/** The download's own columns (the office's CSV has these and the business's own questions). */
const OWN_COLUMNS = new Set(
  ['Id', 'ContactId', 'Service', 'Parts', 'ScheduledStart', 'Duration', 'Timeframe', 'ActualStart', 'ActualDuration', 'Name', 'Email', 'Phone', 'Address1', 'Address2', 'City', 'State', 'Zip', 'ServiceAgentName', 'AdditionalAgents', 'Notes', 'Constraints', 'FlashMessage', 'EnRouteDisplay', 'GeoZones', 'Status'],
);
/** One of the business's own questions (an appointment custom field column). */
const isQuestion = (h) => !OWN_COLUMNS.has(h);

const q = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const toCsv = (rows) => rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';

/** "12/1/2026 8:15:00 AM" -> {ymd: '2026-12-01', iso: '2026-12-01T08:15:00'} (wall-clock, no zone). */
function wallClock(text) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?$/i.exec((text ?? '').trim());
  if (!m) return null;
  let h = Number(m[4]);
  if (m[7]) h = (h % 12) + (m[7].toUpperCase() === 'PM' ? 12 : 0);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const ymd = `${m[3]}-${p(m[1])}-${p(m[2])}`;
  return { ymd, iso: `${ymd}T${p(h)}:${m[5]}:${m[6] ?? '00'}` };
}

export function createServiceMinderMock(initial = {}) {
  const state = {
    apiKey: MOCK_API_KEY,
    userId: MOCK_USER_ID,
    csv: '',
    /** ServiceMinder's proposals (each with Contact, ProposalLines and the stand-in's own Updated). */
    proposals: [],
    /** Each appointment's RootProposalId by its Id ("90006": 70001; 0 or null: none named; not there: the field left out). */
    roots: {},
    /** The account's staff users (/api/user/all). */
    users: MOCK_USERS.map((u) => ({ ...u })),
    scenario: { ...DEFAULT_SCENARIO },
    downloads: new Map(),
    next: 1,
    /** Every request: its path and body, the key replaced by whether it was the right one. */
    calls: [],
    /** The stand-in's clock (ms): a test sets the run's own clock, so time it skips counts here too. */
    now: () => Date.now(),
  };

  function set(o = {}) {
    if (o.csv !== undefined) state.csv = o.csv;
    if (Array.isArray(o.proposals)) state.proposals = o.proposals;
    if (o.roots && typeof o.roots === 'object' && !Array.isArray(o.roots)) state.roots = o.roots;
    if (Array.isArray(o.users)) state.users = o.users;
    if (o.scenario) state.scenario = { ...state.scenario, ...o.scenario };
    if (o.apiKey) state.apiKey = o.apiKey;
    if (o.userId) state.userId = o.userId;
    if (typeof o.now === 'function') state.now = o.now;
  }
  function reset() {
    state.apiKey = MOCK_API_KEY;
    state.userId = MOCK_USER_ID;
    state.csv = '';
    state.proposals = [];
    state.roots = {};
    state.users = MOCK_USERS.map((u) => ({ ...u }));
    state.scenario = { ...DEFAULT_SCENARIO };
    state.downloads.clear();
    state.next = 1;
    state.calls = [];
    state.now = () => Date.now();
  }
  set(initial);

  /**
   * The file's header and its records in Id order, with the scenario's columns dropped or added. The
   * business's own questions (the file's columns that are not the download's own) only when asked for
   * (Appointments.IncludeCustomFields, as ServiceMinder documents it).
   */
  function table({ questions = true } = {}) {
    const [header = [], ...records] = parseCsv(state.csv);
    const s = state.scenario;
    const keep = header.map((h, i) => (s.dropColumns.includes(h) || (!questions && isQuestion(h)) ? -1 : i)).filter((i) => i >= 0);
    const extra = Object.keys(s.addColumns);
    const idAt = header.indexOf('Id');
    const sorted = [...records].sort((a, b) => Number(a[idAt]) - Number(b[idAt]));
    return {
      header: [...keep.map((i) => header[i]), ...extra],
      rows: sorted.map((r) => [...keep.map((i) => r[i] ?? ''), ...extra.map((c) => s.addColumns[c]?.[r[idAt]] ?? '')]),
      id: (r) => Number(r[keep.indexOf(idAt)]),
      raw: { header, records: sorted, idAt },
    };
  }

  /** A page of the download: from RowId up, on the days asked for, with the questions when asked for. */
  function page({ rowId, from, through, questions }) {
    const t = table({ questions: questions !== false });
    const at = t.raw.header.indexOf('ScheduledStart');
    // ServiceMinder filters on the day it has; a start written oddly in the file (a test's unreadable
    // row) is still that day's, so the stand-in keeps a row whose day it cannot read.
    const onDays = (i) => {
      const day = wallClock(t.raw.records[i][at])?.ymd;
      return day === undefined || ((!from || day >= from) && (!through || day <= through));
    };
    const rows = t.rows.filter((r, i) => t.id(r) >= rowId && onDays(i)).slice(0, state.scenario.pageSize);
    return { header: t.header, rows };
  }

  /**
   * One appointment as the appointment list sends it: ServiceMinder's documented AppointmentSlot
   * (AppointmentId, DateTime org-local, Duration in minutes, ServiceName, ServiceAgentName, Status as
   * a number, CancelReasonId on a cancelled one, AdditionalServiceAgents each with its ServiceAgent,
   * Contact when IncludeContact). It has no Parts (AddOnParts carry no names), Timeframe, Notes,
   * Constraints or FlashMessage, and none of the business's own questions. The status codes are not
   * documented: these are made up.
   */
  function slot(header, r, withContact) {
    const get = (c) => r[header.indexOf(c)] ?? '';
    const list = (v, sep = /,/) => v.split(sep).map((x) => x.trim()).filter(Boolean);
    const when = wallClock(get('ScheduledStart'));
    const minutes = minutesOf(get('Duration'));
    const status = get('Status') || (state.scenario.addColumns.Status?.[get('Id')] ?? '');
    const cancelled = /cancel|delet|void/i.test(status);
    return {
      AppointmentId: Number(get('Id')),
      ContactId: get('ContactId') || null,
      DateTime: when?.iso ?? get('ScheduledStart'),
      DateTimeFormatted: get('ScheduledStart'),
      Duration: minutes,
      DurationFormatted: get('Duration') || null,
      ServiceName: get('Service'),
      ServiceAgentName: get('ServiceAgentName') || null,
      Status: cancelled ? 3 : 1,
      CancelReasonId: cancelled ? 2 : null,
      AdditionalServiceAgents: list(get('AdditionalAgents'), /[,;]/).map((name, i) => ({ StartMinute: 0, Duration: minutes, ServiceAgent: { Id: 7000 + i, Name: name } })),
      // The customer proposal it was booked from (documented: RootProposalId), when the test names one.
      ...(Object.prototype.hasOwnProperty.call(state.roots, get('Id')) ? { RootProposalId: state.roots[get('Id')] } : {}),
      ...(withContact
        ? {
            Contact: {
              Id: get('ContactId') || null,
              Name: get('Name') || null,
              Email: get('Email') || null,
              Phone: get('Phone') || null,
              Address1: get('Address1') || null,
              Address2: get('Address2') || null,
              City: get('City') || null,
              State: get('State') || null,
              Zip: get('Zip') || null,
            },
          }
        : {}),
    };
  }

  const ok = (extra) => ({ ResultCode: 0, Message: '', ...extra });
  const refuse = (code, message) => ({ ResultCode: code, Message: message });

  function route(path, body) {
    const s = state.scenario;
    if (s.down) return { status: 503, text: 'Service Unavailable' };
    if (s.notJson) return { status: 200, text: '<html>Maintenance</html>', type: 'text/html' };
    if (body === null) return { status: 400, json: refuse(10, 'The request could not be read.') };
    if (body.ApiKey !== state.apiKey) return { status: 200, json: refuse(1, 'Invalid API key.') };

    if (path === '/api/download/startdownload') {
      if (body.Kind !== 'appointments') return { status: 200, json: refuse(2, 'Unknown download kind.') };
      if (s.unknownUserEcho && !state.users.some((u) => String(u.Id) === String(body.UserId ?? '').trim())) {
        // As production answered a UserId ServiceMinder does not know: the request back, no id, and why.
        const userId = /^\d+$/.test(String(body.UserId ?? '').trim()) ? Number(body.UserId) : 0;
        return {
          status: 200,
          json: { ...Object.fromEntries(ECHO_FILTERS.map((k) => [k, null])), ...body, DownloadId: null, UserId: userId, ResultCode: 0, Message: 'UserId not valid' },
        };
      }
      if (s.downloadRefused || body.UserId !== state.userId) return { status: 200, json: refuse(3, 'The user does not have access to Reports.') };
      if (s.queueFull) return { status: 200, json: refuse(4, 'There are already 100 downloads queued for this organization.') };
      const id = `DL-${state.next++}`;
      const days = body.Appointments && typeof body.Appointments === 'object' ? body.Appointments : {};
      const day = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
      state.downloads.set(id, {
        rowId: Number(body.RowId ?? 0) || 0,
        from: day(days.ScheduledFrom),
        through: day(days.ScheduledThrough),
        questions: days.IncludeCustomFields === true,
        polls: 0,
        askedAt: state.now(),
      });
      return { status: 200, json: ok({ DownloadId: id }) };
    }
    if (path === '/api/download/downloadstatus' || path === '/api/download/getdownload') {
      const d = state.downloads.get(body.DownloadId);
      if (!d) return { status: 200, json: refuse(5, 'Download not found.') };
      const takes = d.rowId > 0 && s.pageReadyAfterMs !== null ? s.pageReadyAfterMs : s.readyAfterMs;
      const ready = !s.neverReady && d.polls >= s.readyAfterPolls && (takes === null || state.now() - (d.askedAt ?? 0) >= takes);
      if (path === '/api/download/downloadstatus') {
        d.polls += 1;
        if (s.noRecords) return { status: 200, json: ok({ Ready: ready }) };
        return { status: 200, json: ok({ Ready: ready, Records: ready ? page(d).rows.length : 0 }) };
      }
      if (!ready) return { status: 200, json: refuse(6, 'The download is not ready yet.') };
      const whole = page(d);
      const p = s.cutAfter === null ? whole : { ...whole, rows: whole.rows.slice(0, s.cutAfter) };
      if (s.downloadAs === 'zip') return { status: 200, text: 'PK\u0003\u0004 not really a zip', type: 'application/zip' };
      // The CSV sent as a file to save, as file endpoints often send one.
      if (s.downloadAs === 'octet') {
        return { status: 200, text: toCsv([p.header, ...p.rows]), type: 'application/octet-stream', headers: { 'content-disposition': 'attachment; filename="appointments.csv"' } };
      }
      if (s.downloadAs === 'json') {
        return { status: 200, json: p.rows.map((r) => Object.fromEntries(p.header.map((h, i) => [h, r[i] ?? '']))) };
      }
      return { status: 200, text: toCsv([p.header, ...p.rows]), type: 'text/csv; charset=utf-8' };
    }
    if (path === '/api/appointments/query') {
      if (s.queryDown) return { status: 503, text: 'Service Unavailable' };
      const take = Number(body.Take ?? 100);
      if (!(take >= 1 && take <= 500)) return { status: 200, json: refuse(7, 'Take must be between 1 and 500.') };
      const t = table();
      const at = (c) => t.raw.header.indexOf(c);
      const inRange = t.raw.records.filter((r) => {
        const w = wallClock(r[at('ScheduledStart')]);
        return w && (!body.FromDate || w.ymd >= String(body.FromDate).slice(0, 10)) && (!body.ThroughDate || w.ymd < String(body.ThroughDate).slice(0, 10));
      });
      const skip = Number(body.Skip ?? 0) || 0;
      const shown = inRange.slice(skip, skip + Math.min(take, s.queryPageSize));
      const slots = shown.map((r) => slot(t.raw.header, r, body.IncludeContact === true));
      for (const x of slots) for (const k of s.listDrop) delete x[k];
      return { status: 200, json: ok({ Count: inRange.length, Appointments: slots }) };
    }
    if (path === '/api/proposal/query' || path === '/api/proposal/details') return proposals(path, body);
    if (path === '/api/user/all') return { status: 200, json: ok({ Matches: state.users }) };
    return { status: 404, text: 'Not Found' };
  }

  /** A day or a time as the stand-in compares them: its first 10 characters (YYYY-MM-DD), or the whole ISO time. */
  const dayOf = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
  const timeOf = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 19).replace(' ', 'T') : null);
  const OPEN = (p) => !p.AcceptedDate && !/declin|reject|lost|cancel|void|expir|clos/i.test(p.Status ?? '');
  /** A proposal as ServiceMinder sends it: never the stand-in's Updated; the Contact and the lines when asked. */
  function sent(p, { contact, lines }) {
    const { Contact, ProposalLines, ...rest } = p;
    delete rest.Updated;
    return { ...rest, ...(contact && Contact ? { Contact } : {}), ...(lines ? { ProposalLines: ProposalLines ?? [] } : {}) };
  }

  function proposals(path, body) {
    const s = state.scenario;
    if (s.proposalsDown) return { status: 503, text: 'Service Unavailable' };
    if (s.proposalsRefused) return { status: 200, json: refuse(1, 'Proposals are not enabled for this organization.') };
    const all = [...state.proposals].sort((a, b) => Number(a.Id) - Number(b.Id));
    if (path === '/api/proposal/details') {
      const p = all.find((x) => Number(x.Id) === Number(body.Id));
      if (!p || (s.detailsRefused ?? []).map(Number).includes(Number(body.Id))) return { status: 200, json: refuse(1, 'Proposal not found.') };
      return { status: 200, json: ok({ ...sent(p, { contact: false, lines: true }), ...(s.detailsContactNull ? { Contact: null } : {}) }) };
    }
    const scope = String(body.Scope ?? '');
    if (!['all', 'open', 'accepted', 'won', 'unscheduled', 'projects'].includes(scope)) return { status: 200, json: refuse(1, 'Scope must be all, open, accepted, won, unscheduled or projects.') };
    const take = Number(body.Take ?? 500);
    if (!(take >= 1)) return { status: 200, json: refuse(1, 'Take must be at least 1.') };
    const inDays = (v, from, through) => {
      const d = dayOf(v);
      return (!from || (d !== null && d >= dayOf(from))) && (!through || (d !== null && d <= dayOf(through)));
    };
    const matches = all.filter(
      (p) =>
        (scope === 'open' ? OPEN(p) : scope === 'accepted' || scope === 'won' ? !!p.AcceptedDate : true) &&
        inDays(p.Date, body.FromDate, body.ThroughDate) &&
        (!body.FromAccepted || (p.AcceptedDate && inDays(p.AcceptedDate, body.FromAccepted, null))) &&
        (!body.ThroughAccepted || (p.AcceptedDate && dayOf(p.AcceptedDate) < dayOf(body.ThroughAccepted))) &&
        (!body.UpdatedFrom || (timeOf(p.Updated ?? '2000-01-01T00:00:00') ?? '') >= timeOf(String(body.UpdatedFrom).length === 10 ? `${body.UpdatedFrom}T00:00:00` : body.UpdatedFrom)) &&
        (!body.ContactId || String(p.ContactId) === String(body.ContactId)),
    );
    const skip = Number(body.Skip ?? 0) || 0;
    const shown = matches.slice(skip, skip + Math.min(take, 500, s.proposalPageSize));
    return { status: 200, json: ok({ Count: matches.length, Proposals: shown.map((p) => sent(p, { contact: body.IncludeContact === true, lines: s.queryLines })) }) };
  }

  /** Node http handler; answers false when the path is not ServiceMinder's (so a host server can go on). */
  function handle(req, res, prefix = '') {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith(prefix)) return false;
    const path = url.pathname.slice(prefix.length);
    if (path === '/__e2e/serviceminder') {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        if (req.method === 'POST') {
          const o = raw ? JSON.parse(raw) : {};
          if (o.reset) reset();
          set(o);
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ calls: state.calls, scenario: state.scenario, downloads: state.downloads.size }));
      });
      return true;
    }
    if (!path.startsWith('/api/')) return false;
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      let body = null;
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        body = null;
      }
      const { ApiKey, ...rest } = body ?? {};
      state.calls.push({ path, rightKey: ApiKey === state.apiKey, body: rest });
      const r = route(path, body);
      if (r.json !== undefined) {
        res.writeHead(r.status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(r.json));
      } else {
        res.writeHead(r.status, { 'content-type': r.type ?? 'text/plain', ...(r.headers ?? {}) });
        res.end(r.text);
      }
    });
    return true;
  }

  return { state, set, reset, handle, toCsv, parseCsv };
}
