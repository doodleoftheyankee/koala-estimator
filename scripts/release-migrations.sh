#!/usr/bin/env bash
# Usage: bash scripts/release-migrations.sh (Postgres 16 on socket /tmp/kpg port 5499; edit PG/url for another server).
# Release step 3: the migrations this branch adds to origin/main (every file in supabase/migrations
# that origin/main does not have) on a production-shaped database (the test stub, which has
# production's default privileges since review B database-B5, plus the migrations on origin/main),
# in order, twice; the second run must change nothing. Production's bookings came in (the CSV
# import) before booked jobs (20261205000001_booked_jobs.sql), whose backfill makes their jobs. So
# bookings shaped like production's (8 installs on one crew, 2 estimate visits; made-up people) go
# in after main's migrations before booked jobs. Main's migrations from booked jobs on (when main
# has booked jobs) run after them, with this branch's, in order, twice: the release applies them in
# that order (skipping those an earlier release applied, which a second run shows changes nothing).
# Then origin/main's code against the migrated database: crew_job_view keeps every column main
# reads, in the same order (columns are only appended), and main's crew app queries run on it as a
# crew member and as the office. The checks the release runs on production after the migration are
# run here too (8 jobs, one per booked install, every appointment and quote row the same, md5 for
# md5). Then the first automatic update from ServiceMinder over those bookings, as the server runs it
# (rolled back): the same bookings change no appointment and no job. Then every SQL test on that
# database (the made-up bookings taken out first). Every database made here is dropped.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${OUT:-$(mktemp -d)}"
mkdir -p "$OUT"
PG="postgresql://postgres@/postgres?host=/tmp/kpg&port=5499"
url() { echo "postgresql://postgres@/$1?host=/tmp/kpg&port=5499"; }
A=koala_rel_mig_a
cleanup() { psql "$PG" -qtc "drop database if exists $A" >/dev/null; }
trap cleanup EXIT
cleanup
MAIN_MIGS=$(git ls-tree --name-only origin/main supabase/migrations/ | sort)
NEW=$(comm -13 <(echo "$MAIN_MIGS") <(ls supabase/migrations/*.sql | sort))
if [ -z "$NEW" ]; then echo "No migration here that origin/main does not have."; exit 0; fi
# Where production's bookings go in: before booked jobs, whether main or this branch has it.
BOOKED=supabase/migrations/20261205000001_booked_jobs.sql
MAIN_BEFORE=$(for f in $MAIN_MIGS; do if [[ "$f" < "$BOOKED" ]]; then echo "$f"; fi; done)
MAIN_AFTER=$(for f in $MAIN_MIGS; do if [[ ! "$f" < "$BOOKED" ]]; then echo "$f"; fi; done)
# What the release applies, in order: main's from booked jobs on, then this branch's ("<file> main"
# or "<file> here").
RUN=$({ for f in $MAIN_AFTER; do echo "$f main"; done; for f in $NEW; do echo "$f here"; done; } | sort)

apply_file() { psql "$(url "$1")" -q -v ON_ERROR_STOP=1 -f "$2" >/dev/null; }
apply_main_file() { git show "origin/main:$2" > "$OUT/main-$(basename "$2")"; apply_file "$1" "$OUT/main-$(basename "$2")"; }
apply_main() {
  for f in $MAIN_BEFORE; do apply_main_file "$1" "$f"; done
}
# The release's migrations ($RUN) on $1, "$2 run" in the log. Main's crew_job_view is read once
# main's migrations are in, before this branch's first one.
apply_run() {
  while read -r f from; do
    if [ "$from" = main ]; then echo "  $2 run: $f (origin/main's)"; apply_main_file "$1" "$f"; else
      if [ "$2" = first ] && [ -z "${MAIN_VIEW:-}" ]; then MAIN_VIEW=$(view_cols "$1" crew_job_view); fi
      echo "  $2 run: $f"; apply_file "$1" "$f"
    fi
  done <<< "$RUN"
}
q() { psql "$(url "$1")" -qAt -v ON_ERROR_STOP=1 -c "$2"; }
snapshot() {
  # Schema with grants and policies, and every row of every table in public, in a fixed order.
  # (pg_dump's per-run \\restrict token is left out: it differs on every dump.)
  pg_dump "$(url "$1")" --schema-only --no-owner -n public -n auth | grep -v '^\\\(un\)\?restrict ' > "$OUT/$2.schema.sql"
  q "$1" "select tablename from pg_tables where schemaname = 'public' order by 1" | while read -r t; do
    echo "== $t"
    q "$1" "select row_to_json(x)::text from public.\"$t\" x order by row_to_json(x)::text"
  done > "$OUT/$2.data.txt"
  q "$1" "select grantee || ' ' || table_name || ' ' || string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon','authenticated','service_role') group by grantee, table_name order by 1" > "$OUT/$2.grants.txt"
}
view_cols() { q "$1" "select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema = 'public' and table_name = '$2'"; }

names() { echo $1 | xargs -rn1 basename | tr '\n' ' ' | sed 's/ $//'; }
MAIN_RUN=; if [ -n "$MAIN_AFTER" ]; then MAIN_RUN="origin/main's $(names "$MAIN_AFTER") and "; fi
echo "== A: stub + origin/main's migrations before booked jobs ($(echo $MAIN_BEFORE | wc -w) files), production's bookings (made up), then twice, in order: $MAIN_RUN$(echo $NEW | wc -w) new: $(names "$NEW")"
psql "$PG" -qtc "create database $A" >/dev/null
apply_file $A tests/sql/00_supabase_stub.sql
apply_main $A
# Production's bookings, made up: 8 installs on one crew in December, 2 estimate visits (one with no
# contact id), a removed install (never a job). Not imported: written as origin/main's import left them.
q $A "insert into crews (id, name, size, blended_hourly_cost) values ('00000000-0000-0000-0000-00000000fca1', 'Release Crew A', 2, 35);
      insert into appointments (source, external_id, external_contact_id, service, kind, status, starts_at, customer_name, phone, street, city, state, zip, crew_id, content_hash)
      select 'serviceminder', (90000000 + n)::text, (80000000 + n)::text, 'Attic Insulation', 'install', 'scheduled',
             timestamptz '2026-12-01 14:00:00+00' + (n - 1) * interval '3 days' + interval '6 days' * (n / 8),
             'Release Customer ' || n, '555-010-01' || lpad(n::text, 2, '0'), n || ' Example Rd', 'Newark', 'DE', '19801',
             '00000000-0000-0000-0000-00000000fca1', 'release-' || n
        from generate_series(1, 8) n;
      insert into appointments (source, external_id, external_contact_id, service, kind, status, starts_at, customer_name, phone, street, city, state, zip, crew_id, content_hash)
      values ('serviceminder', '90000101', '80000101', 'Home Evaluation', 'estimate', 'scheduled', '2026-12-01 15:00:00+00', 'Release Visit 1', '555-010-0151', '51 Example Rd', 'Newark', 'DE', '19801', null, 'release-v1'),
             ('serviceminder', '90000102', null, 'Home Evaluation', 'estimate', 'scheduled', '2026-12-23 15:00:00+00', 'Release Visit 2', '555-010-0152', '52 Example Rd', 'Newark', 'DE', '19801', null, 'release-v2'),
             ('serviceminder', '90000103', '80000103', 'Attic Insulation', 'install', 'removed', '2026-12-05 14:00:00+00', 'Release Removed', '555-010-0153', '53 Example Rd', 'Newark', 'DE', '19801', '00000000-0000-0000-0000-00000000fca1', 'release-r1')" >/dev/null
md5s() { q "$1" "select md5(coalesce(string_agg(row_to_json(a)::text, ',' order by a.id), '')) from appointments a" && q "$1" "select md5(coalesce(string_agg(row_to_json(x)::text, ',' order by x.id), '')) from quotes x"; }
MD5_MAIN=$(md5s $A)
snapshot $A 0-main
MAIN_VIEW=
apply_run $A first
snapshot $A 1-first
if [ "$(md5s $A)" != "$MD5_MAIN" ]; then echo "  THE FIRST RUN WROTE AN APPOINTMENT OR A QUOTE"; exit 1; fi
echo "  the first run wrote no appointment and no quote (md5 of every row of each, before and after)"
if [ -n "$(q $A "select 1 from pg_tables where schemaname = 'public' and tablename = 'job_bookings'")" ]; then
  echo "  the checks the release runs on production after the migration (expected: 8, 8, 8, 0, 0):"
  q $A "select 'jobs: ' || count(*) from jobs"
  q $A "select 'job_bookings: ' || count(*) from job_bookings"
  q $A "select 'jobs where quote_id is null: ' || count(*) from jobs where quote_id is null"
  q $A "select 'scheduled install appointments without a job_bookings row: ' || count(*) from appointments a
         where a.kind = 'install' and a.status = 'scheduled' and not exists (select 1 from job_bookings b where b.appointment_id = a.id)"
  q $A "select 'booked jobs whose scheduled_start is not their first booked New York day: ' || count(*) from jobs j
         where exists (select 1 from job_bookings b where b.job_id = j.id)
           and j.scheduled_start is distinct from (select min((a.starts_at at time zone 'America/New_York')::date)
                                                     from job_bookings b join appointments a on a.id = b.appointment_id
                                                    where b.job_id = j.id and a.kind = 'install' and a.status = 'scheduled')"
  # A quote signed in Koala before the release made a job with no booking (production had 0 jobs at
  # the cleanup). Such a job, never started, waits on Jobs for its booked install and Link replaces
  # it; one the crew started keeps its quote, and the office sorts it out by hand (expected: 0, 0).
  q $A "select 'jobs signed in Koala with no booking: ' || count(*) from jobs j
         where j.quote_id is not null and not exists (select 1 from job_bookings b where b.job_id = j.id)"
  q $A "select 'of them started, or with actuals (Link refused): ' || count(*) from jobs j
         where j.quote_id is not null and not exists (select 1 from job_bookings b where b.job_id = j.id)
           and (j.started_at is not null or exists (select 1 from job_actuals x where x.job_id = j.id))"
  CHECKS=$(q $A "select (select count(*) from jobs) || ',' || (select count(*) from job_bookings) || ',' || (select count(*) from jobs where quote_id is null) || ',' ||
                        (select count(*) from appointments a where a.kind = 'install' and a.status = 'scheduled'
                            and not exists (select 1 from job_bookings b where b.appointment_id = a.id))")
  if [ "$CHECKS" != "8,8,8,0" ]; then echo "  THE BACKFILL DID NOT MAKE ONE JOB PER BOOKED INSTALL (jobs, links, no quote, installs with none): $CHECKS"; exit 1; fi
  SOURCE=$(q $A "select value #>> '{}' from app_settings where key = 'schedule.source'")
  echo "  schedule.source (a ServiceMinder download is in: installs are scheduled there): $SOURCE"
  if [ "$SOURCE" != serviceminder ]; then echo "  THE MIGRATION DID NOT TURN ON SCHEDULING IN SERVICEMINDER"; exit 1; fi
fi
apply_run $A second
snapshot $A 2-second
if [ "$(md5s $A)" != "$MD5_MAIN" ]; then echo "  THE SECOND RUN WROTE AN APPOINTMENT OR A QUOTE"; exit 1; fi
for k in schema.sql data.txt grants.txt; do
  if cmp -s "$OUT/1-first.$k" "$OUT/2-second.$k"; then echo "  second run changes nothing: $k identical ($(wc -l < "$OUT/2-second.$k") lines)"; else echo "  SECOND RUN CHANGED $k"; diff "$OUT/1-first.$k" "$OUT/2-second.$k" | head -40 || true; exit 1; fi
done
echo "  what the first run changed in rows (lines only in the first-run dump):"
diff <(grep -v '^== ' "$OUT/0-main.data.txt" | sort) <(grep -v '^== ' "$OUT/1-first.data.txt" | sort) | grep '^[<>]' | cut -c1-200 | sed 's/^/    /' | head -40 || true
echo "  what the first run changed in grants:"
diff "$OUT/0-main.grants.txt" "$OUT/1-first.grants.txt" | grep '^[<>]' | sed 's/^/    /' || echo "    nothing"
echo "  pin_attempts and pin_device_attempts grants (the service role only; anon and authenticated must not be listed):"
grep -E ' pin_(device_)?attempts ' "$OUT/2-second.grants.txt" | sed 's/^/    /' || echo "    none"
if grep -qE '^(anon|authenticated) pin_(device_)?attempts ' "$OUT/2-second.grants.txt"; then echo "  PIN TABLES GRANTED TO AN API ROLE"; exit 1; fi
# Booked appointments (20261201000001_appointments.sql): the public has nothing on the tables or the
# crew view; signed-in users only read appointments, imports and the crew view (RLS and the view
# decide what) and write only the mappings (owner and office, by policy); only the server (service
# role) calls appointments_apply_import.
AP_TABLES='(appointments|appointment_imports|appointment_service_kinds|appointment_people|appointment_hidden_parts|crew_appointment_view)'
echo "  appointment tables and crew_appointment_view grants (anon must not be listed; authenticated reads appointments, imports and the view):"
grep -E " $AP_TABLES " "$OUT/2-second.grants.txt" | sed 's/^/    /' || echo "    none"
if grep -qE "^anon $AP_TABLES " "$OUT/2-second.grants.txt"; then echo "  APPOINTMENTS GRANTED TO THE PUBLIC"; exit 1; fi
if grep -qE '^authenticated (appointments|appointment_imports|crew_appointment_view) .*(INSERT|UPDATE|DELETE|TRUNCATE)' "$OUT/2-second.grants.txt"; then
  echo "  SIGNED-IN USERS CAN WRITE APPOINTMENTS"; exit 1
fi
AP_FN=$(q $A "select has_function_privilege('authenticated', 'appointments_apply_import(jsonb, jsonb)', 'execute')
                  or has_function_privilege('anon', 'appointments_apply_import(jsonb, jsonb)', 'execute')
                  or has_function_privilege('anon', 'import_appointments(jsonb, jsonb)', 'execute')
                  or has_function_privilege('anon', 'link_appointment_estimate(uuid, uuid)', 'execute')
                  or not has_function_privilege('service_role', 'appointments_apply_import(jsonb, jsonb)', 'execute')")
if [ "$AP_FN" != f ]; then echo "  APPOINTMENT FUNCTIONS CALLABLE BY THE WRONG ROLE"; exit 1; fi
echo "  appointments_apply_import: the service role only; import_appointments and link_appointment_estimate: signed-in users only"
# Booked jobs (20261205000001_booked_jobs.sql): the public has nothing on job_bookings or the booked
# job view; signed-in users only read them (RLS and the view decide what); only the import's trigger
# and the server run the booking sync.
BJ_TABLES='(job_bookings|crew_booked_job_view)'
echo "  job_bookings and crew_booked_job_view grants (anon must not be listed; authenticated only reads):"
grep -E " $BJ_TABLES " "$OUT/2-second.grants.txt" | sed 's/^/    /' || echo "    none"
if grep -qE "^anon $BJ_TABLES " "$OUT/2-second.grants.txt"; then echo "  BOOKED JOBS GRANTED TO THE PUBLIC"; exit 1; fi
if grep -qE "^authenticated $BJ_TABLES .*(INSERT|UPDATE|DELETE|TRUNCATE)" "$OUT/2-second.grants.txt"; then echo "  SIGNED-IN USERS CAN WRITE JOB BOOKINGS"; exit 1; fi
if [ -n "$(q $A "select 1 from pg_proc where proname = 'sync_booked_jobs'")" ]; then
  BJ_FN=$(q $A "select has_function_privilege('authenticated', 'sync_booked_jobs()', 'execute')
                    or has_function_privilege('anon', 'sync_booked_jobs()', 'execute')
                    or has_function_privilege('authenticated', 'refresh_booked_job(uuid, boolean)', 'execute')
                    or has_function_privilege('authenticated', 'attach_booked_quotes(uuid[], uuid[])', 'execute')
                    or has_function_privilege('anon', 'link_job_quote(uuid, uuid)', 'execute')
                    or has_function_privilege('anon', 'unlink_job_quote(uuid)', 'execute')
                    or has_function_privilege('anon', 'split_job_booking(uuid, uuid)', 'execute')
                    or not has_function_privilege('authenticated', 'split_job_booking(uuid, uuid)', 'execute')
                    or has_function_privilege('authenticated', 'booked_job_forward(uuid)', 'execute')
                    or has_function_privilege('authenticated', 'job_lets_quote_wait(jobs)', 'execute')
                    or not has_function_privilege('authenticated', 'link_job_quote(uuid, uuid)', 'execute')")
  if [ "$BJ_FN" != f ]; then echo "  BOOKED JOB FUNCTIONS CALLABLE BY THE WRONG ROLE"; exit 1; fi
  echo "  sync_booked_jobs, refresh_booked_job, attach_booked_quotes, booked_job_forward and job_lets_quote_wait: never a signed-in user or the public; link_job_quote, unlink_job_quote and split_job_booking: signed-in users only"
fi
# ServiceMinder automatic updates (20261206000001_serviceminder_sync.sql): the sealed key is the
# server's alone (no grant to the public or to signed-in users, not even a column); signed-in users
# only read the sync status (RLS: owner and office); only the server claims, finishes and applies.
echo "  serviceminder_connection and appointment_sync_state grants (anon must not be listed; authenticated only reads the state):"
grep -E ' (serviceminder_connection|appointment_sync_state) ' "$OUT/2-second.grants.txt" | sed 's/^/    /' || echo "    none"
if grep -qE '^(anon|authenticated) serviceminder_connection ' "$OUT/2-second.grants.txt"; then echo "  THE SERVICEMINDER KEY IS GRANTED TO AN API ROLE"; exit 1; fi
if grep -qE '^anon appointment_sync_state ' "$OUT/2-second.grants.txt"; then echo "  THE SYNC STATUS IS GRANTED TO THE PUBLIC"; exit 1; fi
if grep -qE '^authenticated appointment_sync_state .*(INSERT|UPDATE|DELETE|TRUNCATE)' "$OUT/2-second.grants.txt"; then echo "  SIGNED-IN USERS CAN WRITE THE SYNC STATUS"; exit 1; fi
SM_FN=$(q $A "select has_any_column_privilege('authenticated', 'serviceminder_connection', 'select')
                  or has_function_privilege('authenticated', 'appointments_apply_sync(jsonb, jsonb, boolean, jsonb)', 'execute')
                  or has_function_privilege('authenticated', 'appointment_sync_claim(text, integer, integer, integer)', 'execute')
                  or has_function_privilege('authenticated', 'appointment_sync_finish(uuid, jsonb)', 'execute')
                  or has_function_privilege('anon', 'serviceminder_save_connection(text, text, text)', 'execute')
                  or not has_function_privilege('service_role', 'appointments_apply_sync(jsonb, jsonb, boolean, jsonb)', 'execute')")
if [ "$SM_FN" != f ]; then echo "  SERVICEMINDER SYNC FUNCTIONS CALLABLE BY THE WRONG ROLE"; exit 1; fi
echo "  the ServiceMinder key: the service role only; the sync's claim, finish and apply: the service role only"
# Satellite lookups (20261202000001_roof_lookup_choices.sql): the public has nothing; signed-in users
# read (RLS decides which) and update only the house check and the choices; only the server writes the rest.
echo "  roof_lookups grants (anon must not be listed; authenticated reads, and updates only confirmed_at, confirmed_by, choices):"
grep -E ' roof_lookups ' "$OUT/2-second.grants.txt" | sed 's/^/    /' || echo "    none"
if grep -qE '^anon roof_lookups ' "$OUT/2-second.grants.txt"; then echo "  ROOF LOOKUPS GRANTED TO THE PUBLIC"; exit 1; fi
if grep -qE '^authenticated roof_lookups .*(INSERT|UPDATE|DELETE|TRUNCATE)' "$OUT/2-second.grants.txt"; then echo "  SIGNED-IN USERS CAN WRITE WHOLE ROOF LOOKUPS"; exit 1; fi
RL_COLS=$(q $A "select string_agg(column_name, ',' order by column_name) from information_schema.column_privileges
                 where table_schema = 'public' and table_name = 'roof_lookups' and grantee = 'authenticated' and privilege_type = 'UPDATE'")
if [ "$RL_COLS" != "choices,confirmed_at,confirmed_by" ]; then echo "  SIGNED-IN USERS UPDATE OTHER ROOF LOOKUP COLUMNS: $RL_COLS"; exit 1; fi
echo "  roof_lookups: signed-in users update $RL_COLS only"
echo "  what the first run changed in the schema (pg_dump lines added or removed, first 60):"
diff <(sort "$OUT/0-main.schema.sql") <(sort "$OUT/1-first.schema.sql") | grep '^[<>]' | grep -v '^[<>] *$' | grep -v '^[<>] *--' | cut -c1-160 | sed 's/^/    /' | head -60 || true

echo "== origin/main's code on the migrated database"
NEW_VIEW=$(view_cols $A crew_job_view)
case "$NEW_VIEW" in
  "$MAIN_VIEW"*) echo "  crew_job_view keeps main's $(echo "$MAIN_VIEW" | tr ',' '\n' | wc -l) columns in order; appended: ${NEW_VIEW#"$MAIN_VIEW"}" ;;
  *) echo "  CREW_JOB_VIEW CHANGED A COLUMN MAIN READS"; echo "    main: $MAIN_VIEW"; echo "    now:  $NEW_VIEW"; exit 1 ;;
esac
# The columns origin/main's crew app reads (lib/jobs/crew.ts CREW_VIEW_COLUMNS), and its query
# (app/api/crew/jobs/route.ts), as a crew member and as the office.
MAIN_COLS=$(git show origin/main:lib/jobs/crew.ts | node -e "
  const s = require('fs').readFileSync(0, 'utf8');
  const m = s.match(/CREW_VIEW_COLUMNS =([\s\S]*?);/);
  console.log(eval(m[1]));")
# And the columns of crew_appointment_view origin/main's crew app reads (lib/appointments/wire.ts).
MAIN_AP_COLS=$(git show origin/main:lib/appointments/wire.ts | node -e "
  const s = require('fs').readFileSync(0, 'utf8');
  const m = s.match(/CREW_APPOINTMENT_COLUMNS =([\s\S]*?);/);
  console.log(m ? eval(m[1]) : 'appointment_id');")
q $A "insert into auth.users (id) values ('00000000-0000-0000-0000-00000000f0c1'), ('00000000-0000-0000-0000-00000000f0c2');
      insert into profiles (id, role, full_name) values ('00000000-0000-0000-0000-00000000f0c1', 'crew', 'Release crew'), ('00000000-0000-0000-0000-00000000f0c2', 'office', 'Release office')" >/dev/null
for who in 00000000-0000-0000-0000-00000000f0c1 00000000-0000-0000-0000-00000000f0c2; do
  psql "$(url $A)" -qAt -v ON_ERROR_STOP=1 >/dev/null <<SQL
set role authenticated;
select set_config('request.jwt.claim.sub', '$who', false);
select $MAIN_COLS from crew_job_view
 where status in ('scheduled', 'in_progress') or (status = 'completed' and completed_at >= now() - interval '14 days')
 order by scheduled_start asc nulls last, job_id, area_sort limit 1000;
select key, value from app_settings;
select id, status, scheduled_start, scheduled_days, started_at, completed_at, revenue, crew_id from jobs limit 1;
select $MAIN_AP_COLS from crew_appointment_view order by starts_at, appointment_id limit 200;
SQL
  echo "  main's crew jobs query, settings read, job read and crew bookings query run as $(q $A "select role from profiles where id = '$who'")"
done
q $A "delete from profiles where id in ('00000000-0000-0000-0000-00000000f0c1', '00000000-0000-0000-0000-00000000f0c2'); delete from auth.users where id in ('00000000-0000-0000-0000-00000000f0c1', '00000000-0000-0000-0000-00000000f0c2')" >/dev/null

# The first automatic update from ServiceMinder (20261206000001_serviceminder_sync.sql), as the server
# runs it, over the same bookings (every one still booked, the December window, complete data): it
# changes no appointment's content and no job, and its installs stay the 8 jobs (the booked jobs
# trigger runs at commit, as for an import). Rolled back: the database stays as the release leaves it.
if [ -n "$(q $A "select 1 from pg_proc where proname = 'appointments_apply_sync'")" ] && [ -n "$(q $A "select 1 from pg_tables where schemaname = 'public' and tablename = 'job_bookings'")" ]; then
  echo "== the first automatic update over production's bookings (rolled back)"
  JOBS_MD5="select count(*) || ':' || md5(coalesce(string_agg(row_to_json(j)::text, ',' order by j.id), '')) from jobs j"
  JOBS_BEFORE=$(q $A "$JOBS_MD5")
  SEEN=$(psql "$(url $A)" -qAt -v ON_ERROR_STOP=1 <<'SQL'
begin;
create temp table before_sync as select id, content_hash, status, starts_at, crew_id, duration_minutes from appointments;
set local role service_role;
select appointments_apply_sync(
  '{"source": "serviceminder", "filename": "ServiceMinder automatic update", "window_start": "2026-12-01", "window_end": "2026-12-31", "tz": "America/New_York"}',
  (select jsonb_agg(to_jsonb(a) order by a.external_id) from appointments a where a.source = 'serviceminder' and a.status = 'scheduled'),
  true, '{}') - 'import_id';
set constraints all immediate;
reset role;
select 'appointments changed: ' || count(*) from appointments a join before_sync b on b.id = a.id
 where (a.status, a.starts_at, a.crew_id, a.duration_minutes) is distinct from (b.status, b.starts_at, b.crew_id, b.duration_minutes);
select 'jobs after: ' || count(*) || ':' || md5(coalesce(string_agg(row_to_json(j)::text, ',' order by j.id), '')) from jobs j;
rollback;
SQL
)
  echo "$SEEN" | sed 's/^/  /'
  if ! echo "$SEEN" | grep -q '"added": 0, "removed": 0, "updated": 0, "complete": true, "unchanged": 10'; then echo "  THE FIRST UPDATE WOULD CHANGE PRODUCTION'S BOOKINGS"; exit 1; fi
  if ! echo "$SEEN" | grep -qx 'appointments changed: 0'; then echo "  THE FIRST UPDATE WOULD CHANGE AN APPOINTMENT"; exit 1; fi
  if ! echo "$SEEN" | grep -qx "jobs after: $JOBS_BEFORE"; then echo "  THE FIRST UPDATE WOULD CHANGE A JOB (before: $JOBS_BEFORE)"; exit 1; fi
  if [ "${JOBS_BEFORE%%:*}" != 8 ]; then echo "  NOT 8 JOBS: $JOBS_BEFORE"; exit 1; fi
  echo "  the first update finds the 10 bookings as the import left them: no appointment and no job changes, still 8 jobs"
fi

# The made-up bookings out again (the SQL tests import December bookings of their own), and the
# setting the migration turned on for them: the SQL tests start where a fresh database starts.
q $A "begin;
      delete from job_bookings where appointment_id in (select id from appointments where content_hash like 'release-%');
      delete from jobs j where j.quote_id is null and not exists (select 1 from job_bookings b where b.job_id = j.id);
      delete from appointments where content_hash like 'release-%';
      delete from crews where id = '00000000-0000-0000-0000-00000000fca1';
      delete from app_settings where key = 'schedule.source';
      commit;" >/dev/null
echo "  SQL tests on this database (after tests/sql/01_grants.sql, as npm run test:db does):"
apply_file $A tests/sql/01_grants.sql
for t in tests/sql/*.test.sql; do psql "$(url $A)" -q -v ON_ERROR_STOP=1 -o /dev/null -f "$t" && echo "    ok $t"; done
echo "done"
