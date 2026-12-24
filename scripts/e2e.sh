#!/usr/bin/env bash
# Local end-to-end test: real Postgres + PostgREST behind a tiny Supabase stand-in
# (tests/e2e/mock-supabase.mjs), a production build of the app, and Playwright driving a phone.
# Covers: offline-capable estimate (Measure, with the pitch read from a gable photo) -> sync -> quote PDF
# -> customer e-sign -> DB/audit checks,
# satellite roof lookups (attic floor or roof deck, walls, a garage, a saved lookup used again after a
# reload with its house check and choices, where each number came from, a wrong house fixed by
# tapping the right roof, an older Roof Takeoff answer, and House from above filling the attic, garage
# and rim joist from one lookup), an
# estimate created fully offline that syncs on reconnect, owner/estimator access, and Phase 2:
# crew actuals on a phone, office verification, the nightly learning cron and the dashboard.
#
# Requires: DATABASE_URL (Postgres 15+ superuser), POSTGREST_BIN (PostgREST 12 binary),
# and the `playwright` package with Chromium (set CHROMIUM_PATH to use a preinstalled one).
set -euo pipefail
: "${DATABASE_URL:?}" "${POSTGREST_BIN:?}"
cd "$(dirname "$0")/.."
WORK="$(mktemp -d)"; export E2E_STORAGE="$WORK/storage" E2E_SHOTS="$WORK/shots"; mkdir -p "$E2E_STORAGE" "$E2E_SHOTS"
# Ports and the database name can be changed so several copies can run side by side
# (E2E_KEEP=1 leaves the stack running after the flow, for screenshots).
APP_PORT="${APP_PORT:-3000}"; PGRST_PORT="${PGRST_PORT:-3001}"; export MOCK_PORT="${MOCK_PORT:-54321}"; DB_NAME="${E2E_DB_NAME:-koala_e2e}"
# Postgres folds an unquoted name to lower case; use that name everywhere, so E2E_DB_NAME=koala_revB_db
# creates and connects to koala_revb_db (review B database-B7 / flow-B14).
DB_NAME="$(printf '%s' "$DB_NAME" | tr '[:upper:]' '[:lower:]')"
if ! [[ "$DB_NAME" =~ ^[a-z_][a-z0-9_]*$ ]]; then echo "E2E_DB_NAME must be letters, digits and _ (got '$DB_NAME')" >&2; exit 2; fi
BASE="${DATABASE_URL%%\?*}"; QUERY="${DATABASE_URL#"$BASE"}"; export E2E_DB_URL="${BASE%/*}/$DB_NAME$QUERY"
pids=(); cleanup() { for p in "${pids[@]}"; do pkill -P "$p" 2>/dev/null || true; kill "$p" 2>/dev/null || true; done; }; trap cleanup EXIT

psql "$DATABASE_URL" -q -c "drop database if exists $DB_NAME with (force)" -c "create database $DB_NAME"
D() { psql "$E2E_DB_URL" -q -v ON_ERROR_STOP=1 "$@"; }
D -f tests/sql/00_supabase_stub.sql
for f in supabase/migrations/*.sql; do D -f "$f"; done
D -f tests/sql/01_grants.sql
# The grants are production's (review B database-B5): signed-in users cannot take quote numbers,
# read the counters or write price requests themselves, nor write appointments (directly or through
# the crew view) or call the server's appointment import or automatic update; nobody signed in reads
# the ServiceMinder key (20261206000001_serviceminder_sync.sql); the public reads no appointment, and no
# ServiceMinder proposal; signed-in users write no proposal or line, never read where bookings came
# from or the office's choices themselves (only by job, owner and office) and never call the server's
# proposals or roots apply (20261207000001_serviceminder_proposals.sql), nor read which office choices
# ServiceMinder's record overrules, and nobody writes through the crew's views (crew_actuals_view would
# write actuals past job_actuals' row security) nor the public reads them (20261210000001); signed-in users
# never read the server's own rebate views and write through none, and the public reads none
# (20261223000001_rebate_revenue.sql). Satellite
# lookups: the public has nothing, and signed-in users never insert or delete one and update only the
# house check and the choices (20261202000001_roof_lookup_choices.sql). Which roof lookup a job's tech
# sheet shows: nobody signed in reads or writes job_roof_lookups or claims a paid lookup, and the public
# reads nothing of crew_job_roof_view (20261224000001_crew_app_roof_sheet.sql). The garage TV: only the
# server's key runs its read; nobody signed in reads the link's hash or the kept parts, or writes the
# settings past their functions; the public has nothing (20261226000001_garage_screen.sql).
GRANTS="$(D -tA -c "select has_function_privilege('authenticated', 'next_quote_number(int)', 'execute') or has_table_privilege('authenticated', 'quote_number_counters', 'select') or has_table_privilege('authenticated', 'price_approvals', 'insert')
  or has_table_privilege('anon', 'roof_lookups', 'select') or has_any_column_privilege('anon', 'roof_lookups', 'update') or has_table_privilege('authenticated', 'roof_lookups', 'insert')
  or has_table_privilege('authenticated', 'roof_lookups', 'delete') or has_column_privilege('authenticated', 'roof_lookups', 'result', 'update') or has_column_privilege('authenticated', 'roof_lookups', 'status', 'update')
  or has_function_privilege('authenticated', 'appointments_apply_import(jsonb, jsonb)', 'execute') or has_table_privilege('authenticated', 'appointments', 'insert')
  or has_table_privilege('authenticated', 'appointments', 'update') or has_table_privilege('authenticated', 'appointments', 'delete')
  or has_table_privilege('authenticated', 'crew_appointment_view', 'update') or has_table_privilege('anon', 'appointments', 'select')
  or has_table_privilege('anon', 'crew_appointment_view', 'select') or has_table_privilege('anon', 'appointment_people', 'select')
  or has_any_column_privilege('authenticated', 'serviceminder_connection', 'select') or has_any_column_privilege('anon', 'serviceminder_connection', 'select')
  or has_table_privilege('anon', 'appointment_sync_state', 'select') or has_table_privilege('authenticated', 'appointment_sync_state', 'update')
  or has_function_privilege('authenticated', 'appointments_apply_sync(jsonb, jsonb, boolean, jsonb)', 'execute')
  or has_function_privilege('authenticated', 'appointment_sync_claim(text, integer, integer, integer)', 'execute')
  or has_table_privilege('anon', 'serviceminder_proposals', 'select') or has_table_privilege('anon', 'crew_serviceminder_scope_view', 'select')
  or has_table_privilege('authenticated', 'serviceminder_proposals', 'insert') or has_table_privilege('authenticated', 'serviceminder_proposals', 'update')
  or has_table_privilege('authenticated', 'serviceminder_proposal_lines', 'insert') or has_table_privilege('authenticated', 'serviceminder_job_listed', 'insert')
  or has_table_privilege('authenticated', 'serviceminder_job_tree', 'select') or has_table_privilege('authenticated', 'serviceminder_job_mains', 'select')
  or has_table_privilege('authenticated', 'serviceminder_held_bookings', 'select') or has_table_privilege('authenticated', 'serviceminder_roots_to_read', 'select')
  or has_table_privilege('authenticated', 'serviceminder_appointment_roots', 'select') or has_table_privilege('authenticated', 'serviceminder_job_choices', 'select')
  or has_table_privilege('authenticated', 'serviceminder_root_refusals', 'select')
  or has_table_privilege('authenticated', 'serviceminder_links_unknown', 'select') or has_table_privilege('authenticated', 'serviceminder_links_unread', 'select')
  or has_table_privilege('authenticated', 'serviceminder_jobs_waiting', 'select') or has_table_privilege('authenticated', 'serviceminder_job_overruled', 'select')
  or has_function_privilege('authenticated', 'serviceminder_proposals_apply(uuid, jsonb, jsonb)', 'execute')
  or has_function_privilege('authenticated', 'serviceminder_roots_apply(uuid, jsonb)', 'execute')
  or has_function_privilege('authenticated', 'serviceminder_proposals_claim(uuid, integer)', 'execute')
  or has_function_privilege('authenticated', 'serviceminder_proposals_release(uuid)', 'execute')
  or has_table_privilege('authenticated', 'crew_actuals_view', 'insert') or has_table_privilege('authenticated', 'crew_actuals_view', 'update')
  or has_table_privilege('authenticated', 'crew_actuals_view', 'delete') or has_table_privilege('anon', 'crew_actuals_view', 'select')
  or has_table_privilege('authenticated', 'crew_job_view', 'update') or has_table_privilege('anon', 'crew_job_view', 'select')
  or has_table_privilege('authenticated', 'job_roof_lookups', 'select') or has_table_privilege('authenticated', 'job_roof_lookups', 'insert')
  or has_table_privilege('authenticated', 'job_roof_lookups', 'update') or has_table_privilege('anon', 'job_roof_lookups', 'select')
  or has_function_privilege('authenticated', 'job_roof_claim(uuid, text, uuid, boolean, uuid)', 'execute')
  or has_table_privilege('anon', 'crew_job_roof_view', 'select') or has_table_privilege('authenticated', 'crew_job_roof_view', 'update')
  or has_function_privilege('authenticated', 'serviceminder_rebate_line_reads(bigint[])', 'execute') or has_function_privilege('anon', 'serviceminder_rebate_line_reads(bigint[])', 'execute')
  or has_function_privilege('anon', 'serviceminder_rebate_lines(bigint[])', 'execute') or has_function_privilege('anon', 'serviceminder_rebate_parts()', 'execute')
  or has_function_privilege('anon', 'serviceminder_job_revenue(uuid[])', 'execute')
  or has_function_privilege('anon', 'quote_check_read(date, date, integer, integer, bigint[])', 'execute')
  or has_table_privilege('anon', 'quote_check_settings', 'select') or has_table_privilege('anon', 'quote_check_lines', 'select') or has_table_privilege('anon', 'quote_check_quotes', 'select')
  or has_table_privilege('authenticated', 'quote_check_settings', 'insert') or has_table_privilege('authenticated', 'quote_check_settings', 'delete')
  or has_function_privilege('authenticated', 'garage_screen_read(text)', 'execute') or has_function_privilege('anon', 'garage_screen_read(text)', 'execute')
  or has_column_privilege('authenticated', 'garage_screen', 'token_hash', 'select') or has_any_column_privilege('authenticated', 'garage_screen', 'update')
  or has_table_privilege('authenticated', 'garage_work', 'select') or has_any_column_privilege('anon', 'garage_screen', 'select')
  or has_table_privilege('anon', 'garage_messages', 'select') or has_table_privilege('anon', 'garage_messages', 'insert')")"
if [ "$GRANTS" != f ]; then echo "The test database grants signed-in users more than production does" >&2; exit 2; fi
D -c "do \$\$ begin create role authenticator login noinherit; exception when duplicate_object then null; end \$\$" -c "grant anon, authenticated, service_role to authenticator"
D -c "insert into auth.users (id, email) select (u->>'id')::uuid, u->>'email' from jsonb_array_elements('$(cat tests/e2e/users.json)'::jsonb) u"
D -c "insert into profiles (id, role, full_name, email) select (u->>'id')::uuid, (u->>'role')::user_role, u->>'name', u->>'email' from jsonb_array_elements('$(cat tests/e2e/users.json)'::jsonb) u"

D -c "insert into crew_members (crew_id, profile_id, is_lead) select c.id, '33333333-3333-4333-8333-333333333333', true from crews c where c.name = 'Crew A'"

AUTH_URL="$(echo "$E2E_DB_URL" | sed -E 's#^(postgres(ql)?://)([^@/]*@)?#\1authenticator@#')"
cat > "$WORK/pgrst.conf" <<CONF
db-uri = "$AUTH_URL"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "e2e-super-secret-jwt-token-with-at-least-32-characters"
server-port = $PGRST_PORT
CONF
"$POSTGREST_BIN" "$WORK/pgrst.conf" > "$WORK/pgrst.log" 2>&1 & pids+=($!)
POSTGREST_URL="http://127.0.0.1:$PGRST_PORT" node tests/e2e/mock-supabase.mjs > "$WORK/mock.log" 2>&1 & pids+=($!)

export NEXT_PUBLIC_SUPABASE_URL=http://localhost:$MOCK_PORT APP_URL=http://localhost:$APP_PORT NEXT_TELEMETRY_DISABLED=1 CRON_SECRET=e2e-cron-secret
# Sign in with a name and PIN: the key PIN passwords are derived with (lib/auth/pin.ts).
export PIN_SECRET=e2e-pin-secret
# AI photo reading talks to the stand-in in mock-supabase.mjs instead of Anthropic.
export ANTHROPIC_API_KEY=e2e-test-key ANTHROPIC_BASE_URL=http://localhost:$MOCK_PORT
# Satellite lookups talk to the Roof Takeoff stand-in in the same file (it expects this partner key).
export ROOF_TAKEOFF_URL=http://localhost:$MOCK_PORT ROOF_TAKEOFF_KEY=e2e-roof-key
# Automatic appointment updates talk to the ServiceMinder stand-in in the same file; the key the owner
# pastes is sealed with this secret (lib/appointments/sync/sealKey.ts). Off Vercel they run only when
# SERVICEMINDER_SYNC_ENABLED says so (on Vercel, only the production deployment runs them).
export SERVICEMINDER_API_URL=http://localhost:$MOCK_PORT/serviceminder SERVICEMINDER_KEY_SECRET=e2e-serviceminder-key-secret-0123456789
export SERVICEMINDER_SYNC_ENABLED=true
NEXT_PUBLIC_SUPABASE_ANON_KEY="$(node -e "import('./tests/e2e/jwt.mjs').then(m=>console.log(m.ANON))")"
SUPABASE_SERVICE_ROLE_KEY="$(node -e "import('./tests/e2e/jwt.mjs').then(m=>console.log(m.SERVICE))")"
export NEXT_PUBLIC_SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY
npx next build > "$WORK/build.log"
# Run next directly (not through npx) so the cleanup kills the server itself.
node node_modules/next/dist/bin/next start -p "$APP_PORT" > "$WORK/next.log" 2>&1 & pids+=($!)
for _ in $(seq 1 30); do curl -sf "http://localhost:$APP_PORT/login" >/dev/null && break; sleep 1; done

node tests/e2e/run.mjs
echo "Screenshots: $E2E_SHOTS"
if [ "${E2E_KEEP:-}" = 1 ]; then echo "Stack left running: http://localhost:$APP_PORT (db $DB_NAME). Stop with Ctrl-C."; wait; fi
