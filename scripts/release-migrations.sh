#!/usr/bin/env bash
# Usage: bash scripts/release-migrations.sh (Postgres 16 on socket /tmp/kpg port 5499; PGSOCKET=<its socket folder> and PGPORT for another server).
# Release step 3: the migrations this branch adds to origin/main (every file in supabase/migrations
# that origin/main does not have) on a production-shaped database (the test stub, which has
# production's default privileges since review B database-B5, plus every migration on origin/main:
# production has them all applied), in order, twice; the second run must change nothing. Production's
# bookings came in (the CSV import) before booked jobs (20261205000001_booked_jobs.sql), whose
# backfill makes their jobs. So bookings shaped like production's (8 installs on one crew, 2 estimate
# visits; made-up people), with the office's saved part choices as production has them ("Sales" and
# three rebates hidden from crews, three parts shown), go in after main's migrations before booked jobs, and main's migrations from
# booked jobs on go in after them, once, as production ran them (a migration production has is never
# run again: 20261207000001_serviceminder_proposals.sql is applied in production and the fixes on top
# of it, 20261210000001_serviceminder_proposals_fixes.sql, add columns to the office's choices and
# append columns to its views, so running it
# again after them is no release's step). Then this branch's migrations, in order, twice.
# Then origin/main's code against the migrated database: crew_job_view keeps every column main
# reads, in the same order (columns are only appended), and main's crew app queries run on it as a
# crew member and as the office. The checks the release runs on production after the migration are
# run here too (8 jobs, one per booked install, every appointment, quote, job and booking row the
# same, md5 for md5; with ServiceMinder not connected yet, none of them is being read, asks or is sold). Then the
# first automatic update from ServiceMinder over those bookings, as the server runs it
# (rolled back): the same bookings change no appointment and no job; and its first read of the
# proposals (rolled back): the proposal ServiceMinder says the first install was booked from is on that
# job, at its total, and no appointment, quote or job changes. Then the releases exactly as production
# gets them, on a second copy, one after the other in the migrations' order: each new migration has a
# folder in docs/release whose release-notes.txt starts with "RELEASE NOTES: <the migration>". For each:
# its fingerprint.sql if it has one, the migration in parts (scripts/split-migration.mjs), its own
# post-checks.sql right after its own parts, before the next migration (every line ok), nothing else
# changed (its fingerprint; without one, every row of every table there before), and the parts again
# changing nothing. At the end the same schema as the whole files'. Then every SQL test on the first
# database (the made-up bookings taken out first).
# Every database made here is dropped.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${OUT:-$(mktemp -d)}"
mkdir -p "$OUT"
PGSOCKET="${PGSOCKET:-/tmp/kpg}"; PGPORT="${PGPORT:-5499}"
PG="postgresql://postgres@/postgres?host=$PGSOCKET&port=$PGPORT"
url() { echo "postgresql://postgres@/$1?host=$PGSOCKET&port=$PGPORT"; }
A=koala_rel_mig_a
B=koala_rel_mig_b
cleanup() { psql "$PG" -qtc "drop database if exists $A" >/dev/null; psql "$PG" -qtc "drop database if exists $B" >/dev/null; }
trap cleanup EXIT
cleanup
MAIN_MIGS=$(git ls-tree --name-only origin/main supabase/migrations/ | sort)
NEW=$(comm -13 <(echo "$MAIN_MIGS") <(ls supabase/migrations/*.sql | sort))
if [ -z "$NEW" ]; then echo "No migration here that origin/main does not have."; exit 0; fi
# Where production's bookings go in: before booked jobs, whether main or this branch has it.
BOOKED=supabase/migrations/20261205000001_booked_jobs.sql
MAIN_BEFORE=$(for f in $MAIN_MIGS; do if [[ "$f" < "$BOOKED" ]]; then echo "$f"; fi; done)
MAIN_AFTER=$(for f in $MAIN_MIGS; do if [[ ! "$f" < "$BOOKED" ]]; then echo "$f"; fi; done)
# What the release applies, in order: this branch's ("<file> here"); production has main's.
RUN=$(for f in $NEW; do echo "$f here"; done | sort)

apply_file() { psql "$(url "$1")" -q -v ON_ERROR_STOP=1 -f "$2" >/dev/null; }
apply_main_file() { git show "origin/main:$2" > "$OUT/main-$(basename "$2")"; apply_file "$1" "$OUT/main-$(basename "$2")"; }
apply_main() {
  for f in $MAIN_BEFORE; do apply_main_file "$1" "$f"; done
}
# Main's from booked jobs on, once, after production's bookings: production's database as it is.
apply_main_after() {
  for f in $MAIN_AFTER; do echo "  production has: $f (origin/main's)"; apply_main_file "$1" "$f"; done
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
MAIN_RUN=; if [ -n "$MAIN_AFTER" ]; then MAIN_RUN=", then origin/main's $(names "$MAIN_AFTER")"; fi
echo "== A: stub + origin/main's migrations before booked jobs ($(echo $MAIN_BEFORE | wc -w) files), production's bookings (made up)$MAIN_RUN; then twice, in order, $(echo $NEW | wc -w) new: $(names "$NEW")"
md5s() {
  q "$1" "select md5(coalesce(string_agg(row_to_json(a)::text, ',' order by a.id), '')) from appointments a" && q "$1" "select md5(coalesce(string_agg(row_to_json(x)::text, ',' order by x.id), '')) from quotes x"
  if [ -n "$(q "$1" "select 1 from pg_tables where schemaname = 'public' and tablename = 'job_bookings'")" ]; then
    q "$1" "select md5(coalesce(string_agg(row_to_json(j)::text, ',' order by j.id), '')) from jobs j" && q "$1" "select md5(coalesce(string_agg(row_to_json(b)::text, ',' order by b.appointment_id), '')) from job_bookings b"
  fi
}
# A production-shaped copy in database $1 (A here; B for the release in parts, below).
make_copy() {
  psql "$PG" -qtc "create database $1" >/dev/null
  apply_file $1 tests/sql/00_supabase_stub.sql
  apply_main $1
  # Production's bookings, made up: 8 installs on one crew in December, 2 estimate visits (one with no
  # contact id), a removed install (never a job). Not imported: written as origin/main's import left them.
  q $1 "insert into crews (id, name, size, blended_hourly_cost) values ('00000000-0000-0000-0000-00000000fca1', 'Release Crew A', 2, 35);
      insert into appointments (source, external_id, external_contact_id, service, kind, status, starts_at, customer_name, phone, street, city, state, zip, crew_id, content_hash)
      select 'serviceminder', (90000000 + n)::text, (80000000 + n)::text, 'Attic Insulation', 'install', 'scheduled',
             timestamptz '2026-12-01 14:00:00+00' + (n - 1) * interval '3 days' + interval '6 days' * (n / 8),
             'Release Customer ' || n, '555-010-01' || lpad(n::text, 2, '0'), n || ' Example Rd', 'Newark', 'DE', '19801',
             '00000000-0000-0000-0000-00000000fca1', 'release-' || n
        from generate_series(1, 8) n;
      insert into appointments (source, external_id, external_contact_id, service, kind, status, starts_at, customer_name, phone, street, city, state, zip, crew_id, content_hash)
      values ('serviceminder', '90000101', '80000101', 'Home Evaluation', 'estimate', 'scheduled', '2026-12-01 15:00:00+00', 'Release Visit 1', '555-010-0151', '51 Example Rd', 'Newark', 'DE', '19801', null, 'release-v1'),
             ('serviceminder', '90000102', null, 'Home Evaluation', 'estimate', 'scheduled', '2026-12-23 15:00:00+00', 'Release Visit 2', '555-010-0152', '52 Example Rd', 'Newark', 'DE', '19801', null, 'release-v2'),
             ('serviceminder', '90000103', '80000103', 'Attic Insulation', 'install', 'removed', '2026-12-05 14:00:00+00', 'Release Removed', '555-010-0153', '53 Example Rd', 'Newark', 'DE', '19801', '00000000-0000-0000-0000-00000000fca1', 'release-r1');
      -- The office's saved part choices as production has them (part names only, from the import screen).
      insert into appointment_hidden_parts (name, hidden) values
        ('Sales', true), ('Air Seal Rebate', true), ('R-30 Rebate', true), ('Rim Joist Rebate', true),
        ('Fiberglass', false), ('Home Air Sealing', false), ('Attic-Hatch Master', false)" >/dev/null
  apply_main_after $1
}
make_copy $A
MD5_MAIN=$(md5s $A)
snapshot $A 0-main
MAIN_VIEW=
apply_run $A first
snapshot $A 1-first
if [ "$(md5s $A)" != "$MD5_MAIN" ]; then echo "  THE FIRST RUN WROTE AN APPOINTMENT, A QUOTE, A JOB OR A BOOKING"; exit 1; fi
echo "  the first run wrote no appointment, quote, job or booking (md5 of every row of each, before and after)"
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
if [ "$(md5s $A)" != "$MD5_MAIN" ]; then echo "  THE SECOND RUN WROTE AN APPOINTMENT, A QUOTE, A JOB OR A BOOKING"; exit 1; fi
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
# Views are read only for the API roles: a plain view (crew_actuals_view) writes through to its table
# as the view's owner, past the table's row security, and the database's defaults give every new view
# every right. The crew's older views: signed-in users read them, the public nothing.
echo "  crew_actuals_view and crew_job_view grants (anon must not be listed; authenticated only reads):"
grep -E ' (crew_actuals_view|crew_job_view) ' "$OUT/2-second.grants.txt" | sed 's/^/    /' || echo "    none"
if grep -qE '^anon (crew_actuals_view|crew_job_view) ' "$OUT/2-second.grants.txt"; then echo "  THE CREW'S VIEWS GRANTED TO THE PUBLIC"; exit 1; fi
VIEW_WRITES=$(q $A "select coalesce(string_agg(c.relname || ' ' || r.role || ' ' || p.priv, ', ' order by c.relname, r.role, p.priv), '')
                      from pg_class c, unnest(array['anon', 'authenticated']) r(role),
                           unnest(array['insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p(priv)
                     where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm') and has_table_privilege(r.role, c.oid, p.priv)")
if [ -n "$VIEW_WRITES" ]; then echo "  A VIEW THE PUBLIC OR SIGNED-IN USERS CAN WRITE: $VIEW_WRITES"; exit 1; fi
echo "  every view: no write right for the public or signed-in users"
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
# ServiceMinder proposals (20261207000001_serviceminder_proposals.sql): the public has nothing;
# signed-in users only read (RLS and the views decide what: never a crew, never the customer's link
# but for the owner and the office); only the server saves proposals, where each booking came from
# (the roots) and records a read; the office's one tap goes through its own functions; no trigger on
# jobs or bookings, and nothing the earlier drafts made (Koala's own links) is left.
if [ -n "$(q $A "select 1 from pg_tables where schemaname = 'public' and tablename = 'serviceminder_proposals'")" ]; then
  PR_TABLES='(serviceminder_proposals|serviceminder_proposal_lines|serviceminder_proposal_urls|serviceminder_proposal_sync|serviceminder_appointment_roots|serviceminder_root_refusals|serviceminder_job_choices|serviceminder_held_bookings|serviceminder_job_mains|serviceminder_job_tree|serviceminder_job_listed|serviceminder_job_offers|serviceminder_job_summary|serviceminder_roots_to_read|serviceminder_links_unknown|serviceminder_links_unread|serviceminder_jobs_waiting|serviceminder_job_overruled|crew_serviceminder_scope_view)'
  PR_PRIVATE='(serviceminder_appointment_roots|serviceminder_root_refusals|serviceminder_job_choices|serviceminder_held_bookings|serviceminder_job_mains|serviceminder_job_tree|serviceminder_roots_to_read|serviceminder_links_unknown|serviceminder_links_unread|serviceminder_jobs_waiting|serviceminder_job_overruled)'
  echo "  proposal tables and views grants (anon must not be listed; authenticated only reads, and never the roots, the choices or the private views):"
  grep -E " $PR_TABLES " "$OUT/2-second.grants.txt" | sed 's/^/    /' || echo "    none"
  if grep -qE "^anon $PR_TABLES " "$OUT/2-second.grants.txt"; then echo "  PROPOSALS GRANTED TO THE PUBLIC"; exit 1; fi
  if grep -qE "^authenticated $PR_TABLES .*(INSERT|UPDATE|DELETE|TRUNCATE)" "$OUT/2-second.grants.txt"; then echo "  SIGNED-IN USERS CAN WRITE PROPOSALS"; exit 1; fi
  if grep -qE "^authenticated $PR_PRIVATE " "$OUT/2-second.grants.txt"; then echo "  SIGNED-IN USERS READ THE ROOTS, THE CHOICES OR A PRIVATE VIEW"; exit 1; fi
  PR_FN=$(q $A "select has_function_privilege('authenticated', 'serviceminder_proposals_apply(uuid, jsonb, jsonb)', 'execute')
                    or has_function_privilege('authenticated', 'serviceminder_proposals_finish(uuid, jsonb)', 'execute')
                    or has_function_privilege('authenticated', 'serviceminder_proposals_claim(uuid, integer)', 'execute')
                    or has_function_privilege('authenticated', 'serviceminder_proposals_release(uuid)', 'execute')
                    or has_function_privilege('authenticated', 'serviceminder_proposals_run_holds(uuid)', 'execute')
                    or has_function_privilege('authenticated', 'serviceminder_roots_apply(uuid, jsonb)', 'execute')
                    or has_function_privilege('anon', 'serviceminder_office_choose(uuid, bigint)', 'execute')
                    or has_function_privilege('anon', 'serviceminder_office_remove(uuid, uuid)', 'execute')
                    or not has_function_privilege('authenticated', 'serviceminder_office_choose(uuid, bigint)', 'execute')
                    or not has_function_privilege('authenticated', 'serviceminder_office_remove(uuid, uuid)', 'execute')
                    or not has_function_privilege('service_role', 'serviceminder_proposals_apply(uuid, jsonb, jsonb)', 'execute')
                    or not has_function_privilege('service_role', 'serviceminder_roots_apply(uuid, jsonb)', 'execute')
                    or not has_function_privilege('service_role', 'serviceminder_proposals_claim(uuid, integer)', 'execute')")
  if [ "$PR_FN" != f ]; then echo "  PROPOSAL FUNCTIONS CALLABLE BY THE WRONG ROLE"; exit 1; fi
  echo "  serviceminder_proposals_apply, _finish, _claim, _release and serviceminder_roots_apply: the service role only; serviceminder_office_choose and _remove: signed-in users only (owner and office, checked inside)"
  if [ "$(q $A "select count(*) from pg_trigger t join pg_proc p on p.oid = t.tgfoid where not t.tgisinternal and p.proname like 'serviceminder%'")" != 0 ]; then echo "  A PROPOSAL TRIGGER EXISTS"; exit 1; fi
  echo "  no proposal trigger: a job's proposals are views over the bookings it holds"
  GONE=$(q $A "select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('serviceminder_proposal_links', 'serviceminder_booking_installs', 'serviceminder_job_proposals', 'serviceminder_job_sold', 'serviceminder_job_sold_base', 'serviceminder_job_links')")
  GONE_FN=$(q $A "select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('serviceminder_relink', 'serviceminder_job_choice', 'serviceminder_link_days', 'serviceminder_link_candidates', 'serviceminder_link_pick', 'serviceminder_link_earlier', 'serviceminder_link_may_take', 'serviceminder_installs_note', 'serviceminder_customer_installs', 'serviceminder_customer_jobs', 'serviceminder_job_bookings', 'serviceminder_job_booking', 'serviceminder_job_installs', 'serviceminder_install', 'serviceminder_install_sold', 'serviceminder_job_house', 'serviceminder_sale_counts', 'serviceminder_link_at_house', 'serviceminder_proposal_links_house')")
  if [ "$GONE" != 0 ] || [ "$GONE_FN" != 0 ]; then echo "  KOALA'S OWN LINK RULES ARE STILL THERE"; exit 1; fi
  echo "  none of Koala's own link rules is left (no links table, no relink, no install notes)"
  echo "  the checks the release runs on production after the migration (expected: 0, 0, 0, 0, 1 never read, f, 0 of 8):"
  q $A "select 'serviceminder_proposals: ' || count(*) from serviceminder_proposals"
  q $A "select 'serviceminder_proposal_lines: ' || count(*) from serviceminder_proposal_lines"
  q $A "select 'serviceminder_appointment_roots: ' || count(*) from serviceminder_appointment_roots"
  q $A "select 'serviceminder_job_choices: ' || count(*) from serviceminder_job_choices"
  q $A "select 'serviceminder_proposal_sync: ' || count(*) || ' ' || coalesce(max(last_status), 'never read') from serviceminder_proposal_sync"
  # ServiceMinder is not connected on production yet (no key saved): no update reads it, so no job is
  # "being read", asks the office or is offered anything; the jobs show as before this release.
  q $A "select 'an update will read ServiceMinder: ' || serviceminder_updates_read()"
  IDLE=$(q $A "select count(*) filter (where reading or links_reading or asks or sold_total is not null or not_read is not null) || ' of ' || count(*) from serviceminder_job_summary")
  echo "  jobs being read, asking or sold before ServiceMinder is connected: $IDLE"
  if [ "$IDLE" != "0 of 8" ] || [ "$(q $A "select count(*) from serviceminder_job_offers")" != 0 ]; then echo "  A JOB IS BEING READ OR ASKS BEFORE SERVICEMINDER IS CONNECTED"; exit 1; fi
  # The fixes on top (20261210000001): nothing overruled, no customer link "not read", no choice with
  # bookings whose link was not known (production has no choice yet).
  if [ -n "$(q $A "select 1 from information_schema.columns where table_schema = 'public' and table_name = 'serviceminder_job_choices' and column_name = 'unknown_bookings'")" ]; then
    FIXES=$(q $A "select (select count(*) from serviceminder_job_summary where overruled_proposal is not null or customer_links_not_read) || ' ' || (select count(*) from serviceminder_job_choices where unknown_bookings <> '{}' or settled_at is not null)")
    echo "  jobs with an overruled tap or a customer link not read, choices kept with unknown bookings (expected: 0 0): $FIXES"
    if [ "$FIXES" != "0 0" ]; then echo "  A JOB IS OVERRULED OR A CHOICE HAS UNKNOWN BOOKINGS BEFORE SERVICEMINDER IS CONNECTED"; exit 1; fi
  fi
fi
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
# And the columns of crew_serviceminder_scope_view origin/main's crew app reads (lib/jobs/crewScope.ts):
# the fixes only append one (changed).
MAIN_SCOPE_COLS=$(git show origin/main:lib/jobs/crewScope.ts 2>/dev/null | node -e "
  const s = require('fs').readFileSync(0, 'utf8');
  const m = s.match(/CREW_SCOPE_VIEW_COLUMNS =([\s\S]*?);/);
  console.log(m ? eval(m[1]) : '');")
SCOPE_SQL=""
if [ -n "$MAIN_SCOPE_COLS" ] && [ -n "$(q $A "select 1 from pg_views where schemaname = 'public' and viewname = 'crew_serviceminder_scope_view'")" ]; then
  SCOPE_SQL="select $MAIN_SCOPE_COLS from crew_serviceminder_scope_view limit 200;"
  NEW_SCOPE=$(view_cols $A crew_serviceminder_scope_view)
  case "$NEW_SCOPE" in
    "$(echo "$MAIN_SCOPE_COLS" | tr -d ' ')"*) echo "  crew_serviceminder_scope_view keeps the columns main's crew app reads, in order; appended: ${NEW_SCOPE#"$(echo "$MAIN_SCOPE_COLS" | tr -d ' ')"}" ;;
    *) echo "  CREW_SERVICEMINDER_SCOPE_VIEW CHANGED A COLUMN MAIN READS"; echo "    main: $MAIN_SCOPE_COLS"; echo "    now:  $NEW_SCOPE"; exit 1 ;;
  esac
fi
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
$SCOPE_SQL
SQL
  echo "  main's crew jobs query, settings read, job read, crew bookings and sold scope queries run as $(q $A "select role from profiles where id = '$who'")"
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

# The first read of the proposals (20261207000001_serviceminder_proposals.sql), as the server makes it
# while an update holds the lock, over the same bookings: ServiceMinder names the proposal the first
# booked install was booked from (its RootProposalId) and none for the others; the owner's sample
# numbers (4,510.00) for that proposal. It is on that job only, at its total; the others ask the office
# only if their customer has an accepted proposal (none here); no appointment, quote, job or booking
# changes; with production's saved "Sales" choice (hidden on bookings, left as it is) the work on the
# crew's card (the view's first columns, what main's code reads) has the work under Sales ("Baffle attic
# space at the eaves") and no rebate, and the crew reads every line at the customer's price (the owner's
# decision, Dec 2026): the work, the rebates and the "Bonus Rebate" as negative lines, the total
# 4,510.00, as the office reads it. Rolled back.
if [ -n "$(q $A "select 1 from pg_proc where proname = 'serviceminder_roots_apply'")" ] && [ -n "$(q $A "select 1 from pg_tables where schemaname = 'public' and tablename = 'job_bookings'")" ]; then
  echo "== the first read of the proposals over production's bookings (rolled back)"
  ROWS_MD5="select md5(coalesce((select string_agg(row_to_json(a)::text, ',' order by a.id) from appointments a), '') || coalesce((select string_agg(row_to_json(x)::text, ',' order by x.id) from quotes x), '') || coalesce((select string_agg(row_to_json(j)::text, ',' order by j.id) from jobs j), '') || coalesce((select string_agg(row_to_json(b)::text, ',' order by b.appointment_id) from job_bookings b), ''))"
  ROWS_BEFORE=$(q $A "$ROWS_MD5")
  PSEEN=$(psql "$(url $A)" -qAt -v ON_ERROR_STOP=1 <<SQL
begin;
update appointment_sync_state set connected = true, auto_sync = true, running_since = null, run_id = null, last_status = null, last_error_kind = null where source = 'serviceminder';
set local role service_role;
select set_config('rel.run', appointment_sync_claim('now', 0, 0, 300)::text, true) is not null;
select 'roots: ' || serviceminder_roots_apply(current_setting('rel.run')::uuid,
  (select jsonb_agg(jsonb_build_object('appointment_id', a.external_id, 'root_proposal_id', case when a.external_id = '90000001' then 70001 else 0 end) order by a.external_id)
     from appointments a where split_part(a.source, '.', 1) = 'serviceminder'))::text;
select serviceminder_proposals_apply(current_setting('rel.run')::uuid, jsonb_build_array(jsonb_build_object(
  'id', 70001, 'contact_id', '80000001', 'customer_name', 'Release Customer 1', 'street', '1 Example Rd', 'city', 'Newark', 'state', 'DE', 'zip', '19801',
  'proposal_date', '2026-11-15', 'status', 'Accepted', 'accepted_on', '2026-11-20', 'is_open', false, 'title', 'Release proposal',
  'service_name', 'Residential Retrofit', 'service_price', 0, 'tax', 0, 'total', 4510.00, 'head_hash', md5('release proposal'),
  'lines', (select jsonb_agg(jsonb_build_object('line_no', i - 1, 'part_name', p, 'description', d, 'line_total', t, 'quantity', 1, 'unit_price', t, 'counted', true,
                                                'raw', jsonb_build_object('UnitPrice', t, 'UnitCost', 1)) order by i)
              from unnest(array['Fiberglass', 'Insulation Removal and Disposal', 'Home Air Sealing', 'Sales', 'Closed Cell 2" LP', 'Closed Cell 2" LP',
                                'Air Seal Rebate', 'R-30 Rebate', 'Rim Joist Rebate', 'Foundation Wall Rebate', 'Sales'],
                          array[2700, 1600, 1850, 60, 600, 1200, -900, -1100, -200, -600, -700]::numeric[],
                          array['Install fiberglass blown-in to R-49 1050SQFT', null, null, 'Baffle attic space at the eaves', null, null,
                                '20% Reduction', null, null, null, 'Bonus Rebate (Valid Until 12/31)']) with ordinality u(p, t, d, i)))), '{}') - 'no_longer_open';
reset role;
-- The crew's scope as the office reads it (production's saved choices: "Sales" hidden on bookings).
insert into auth.users (id) values ('00000000-0000-0000-0000-00000000f0c3');
insert into profiles (id, role, full_name) values ('00000000-0000-0000-0000-00000000f0c3', 'office', 'Release office');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000f0c3', true) is not null;
select 'scope: ' || string_agg(concat_ws(' ', s.part, s.description), ' | ' order by s.sort, s.proposal_id, s.line_no) from crew_serviceminder_scope_view s
 where s.part is not null or s.description is not null;
select 'priced: ' || string_agg(concat_ws(' ', s.kind, s.item, s.line_total::text), ' | ' order by s.sort, s.proposal_id, s.line_no) from crew_serviceminder_scope_view s;
select 'crew total: ' || string_agg(distinct s.total::text, ',') || ' counted here: ' || bool_and(s.counted_here) from crew_serviceminder_scope_view s;
reset role;
select 'saved part choices: ' || string_agg(name || '=' || hidden, ',' order by name) from appointment_hidden_parts;
select 'on jobs: ' || count(*) || ' ' || string_agg(l.via || ':' || l.in_total || ':' || (a.external_id), ',')
  from serviceminder_job_listed l join job_bookings b on b.job_id = l.job_id join appointments a on a.id = b.appointment_id;
select 'sold: ' || string_agg(s.sold_total::text, ',') || ' asking: ' || (select count(*) from serviceminder_job_summary where asks) from serviceminder_job_summary s where s.sold_total is not null;
select 'total: ' || total || ' lines: ' || (select count(*) from serviceminder_proposal_lines) || ' with a cost: ' || (select count(*) from serviceminder_proposal_lines where raw::text ilike '%cost%') from serviceminder_proposals;
select 'rows: ' || ($ROWS_MD5);
rollback;
SQL
)
  echo "$PSEEN" | sed 's/^/  /'
  if ! echo "$PSEEN" | grep -qx 'on jobs: 1 root:true:90000001'; then echo "  THE FIRST READ DID NOT PUT THE PROPOSAL ON THE JOB BOOKED FROM IT"; exit 1; fi
  if ! echo "$PSEEN" | grep -qx 'sold: 4510.00 asking: 0'; then echo "  THE SOLD PRICE IS WRONG, OR A JOB ASKS FOR NOTHING TO CHOOSE"; exit 1; fi
  if ! echo "$PSEEN" | grep -qx 'total: 4510.00 lines: 11 with a cost: 0'; then echo "  THE PROPOSAL'S TOTAL, LINES OR COST ARE WRONG"; exit 1; fi
  if ! echo "$PSEEN" | grep -qx "rows: $ROWS_BEFORE"; then echo "  THE FIRST READ OF THE PROPOSALS CHANGED AN APPOINTMENT, QUOTE, JOB OR BOOKING"; exit 1; fi
  if ! echo "$PSEEN" | grep -qx 'scope: Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal | Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP | Closed Cell 2" LP'; then
    echo "  THE WORK ON THE CREW'S CARD IS WRONG (the work under Sales shown, never a rebate or a Sales money line as work)"; exit 1; fi
  if ! echo "$PSEEN" | grep -qx 'priced: work Fiberglass 2700.00 | work Insulation Removal and Disposal 1600.00 | work Home Air Sealing 1850.00 | work Sales 60.00 | work Closed Cell 2" LP 600.00 | work Closed Cell 2" LP 1200.00 | money Air Seal Rebate -900.00 | money R-30 Rebate -1100.00 | money Rim Joist Rebate -200.00 | money Foundation Wall Rebate -600.00 | money Sales -700.00'; then
    echo "  THE CREW'S PRICES ARE WRONG (every line at the customer's price, the rebates and the Bonus Rebate as negative lines)"; exit 1; fi
  if ! echo "$PSEEN" | grep -qx 'crew total: 4510.00 counted here: true'; then echo "  THE CREW'S TOTAL IS NOT THE OFFICE'S"; exit 1; fi
  if ! echo "$PSEEN" | grep -qx 'saved part choices: Air Seal Rebate=true,Attic-Hatch Master=false,Fiberglass=false,Home Air Sealing=false,R-30 Rebate=true,Rim Joist Rebate=true,Sales=true'; then
    echo "  THE OFFICE'S SAVED PART CHOICES CHANGED"; exit 1; fi
  echo "  the first read puts the proposal on the job ServiceMinder says was booked from it at 4,510.00, keeps no cost, and changes no appointment, quote, job or booking"
  echo "  with production's saved part choices (\"Sales\" hidden on bookings, kept as they are), the work on the crew's card has the work under Sales and no rebate,"
  echo "  and the crew reads every line at the customer's price (the rebates and the Bonus Rebate as negative lines) and the 4,510.00 total the office reads"
fi

# The releases as production gets them, on a second production-shaped copy (B), one after the other in
# the migrations' order. Each new migration has its own folder in docs/release: the one whose
# release-notes.txt starts with "RELEASE NOTES: <the migration>". Its parts of at most 24,000 bytes are
# cut only between statements (scripts/split-migration.mjs: the SQL Editor takes no more at once), each
# run on its own in one transaction, as the SQL Editor runs it. Its own post-checks.sql runs right after
# them and before the next migration, as on production: a release's checks list what signed-in users can
# read at that moment, so a later release's view is no failure of an earlier release's list. What the
# release leaves as it is stays the same: by its fingerprint.sql when it has one, else every row of every
# table that was there (and a new table starts empty). Then its parts again: nothing changes. After the
# last one the schema, grants and policies are the whole files' (A, first run). B is dropped.
release_dir() {
  local n
  for n in docs/release/*/release-notes.txt; do
    if [ "$(head -1 "$n")" = "RELEASE NOTES: $1" ]; then dirname "$n"; return; fi
  done
}
echo "== B: the releases as production gets them, in order: the parts, then the release's own post-checks"
make_copy $B >/dev/null
fp() { psql "$(url $B)" -qAt -F ' | ' -v ON_ERROR_STOP=1 -f "$1"; }
apply_parts() {
  for p in $(ls "$1"/part_*.sql | sort -V); do psql "$(url $B)" -q -1 -v ON_ERROR_STOP=1 -f "$p" >/dev/null 2>"$1.err" || { cat "$1.err"; echo "  $p FAILED"; exit 1; }; done
}
mkdir -p "$OUT/parts"
for f in $NEW; do
  m=$(basename "$f" .sql); d="$OUT/parts/$m"; o="$OUT/B-$m"
  REL=$(release_dir "$f")
  if [ -z "$REL" ] || [ ! -f "$REL/post-checks.sql" ]; then echo "  NO RELEASE FOLDER FOR $f (docs/release/<name>/ with release-notes.txt, first line \"RELEASE NOTES: $f\", and post-checks.sql)"; exit 1; fi
  echo "  -- $f ($REL)"
  FP="$REL/fingerprint.sql"; if [ ! -f "$FP" ]; then FP=; fi
  snapshot $B "B-$m-before"
  if [ -n "$FP" ]; then fp "$FP" > "$o-before.fp"; fi
  node scripts/split-migration.mjs "$f" "$d" > "$d.txt"
  sed 's/^/  /' "$d.txt"
  apply_parts "$d"
  psql "$(url $B)" -qAt -F ' | ' -v ON_ERROR_STOP=1 -f "$REL/post-checks.sql" > "$o-post-checks.txt"
  sed 's/^/  post-check /' "$o-post-checks.txt" | cut -c1-220
  # As many lines as its release notes say ("post-checks.sql: 25 lines"), else at least 15: a list cut short is no pass.
  SAID=$(sed -nE 's/.*post-checks\.sql: ([0-9]+) lines.*/\1/p' "$REL/release-notes.txt" | head -1)
  GOT=$(wc -l < "$o-post-checks.txt")
  if [ -n "$SAID" ]; then SHORT=$([ "$GOT" -ne "$SAID" ] && echo 1 || true); else SHORT=$([ "$GOT" -lt 15 ] && echo 1 || true); fi
  if grep -qv ' | ok$' "$o-post-checks.txt" || [ -n "$SHORT" ]; then echo "  A POST-CHECK DOES NOT SAY ok"; exit 1; fi
  snapshot $B "B-$m-after"
  if [ -n "$FP" ]; then
    fp "$FP" > "$o-after.fp"
    for line in 'schema | everything this release leaves as it is' 'rows | all tables'; do
      if [ "$(grep -F "$line |" "$o-before.fp")" != "$(grep -F "$line |" "$o-after.fp")" ]; then
        echo "  THE FINGERPRINT CHANGED: $line"; diff "$o-before.fp" "$o-after.fp" | head -40; exit 1
      fi
      echo "  fingerprint before and after the same: $(grep -F "$line |" "$o-after.fp")"
    done
    echo "  fingerprint lines the release changes (before, then after):"
    diff "$o-before.fp" "$o-after.fp" | grep '^[<>]' | cut -c1-240 | sed 's/^/    /' || true
    if [ -n "$({ diff "$o-before.fp" "$o-after.fp" || true; } | grep '^[<>]' | grep -v '^. schema | ')" ]; then echo "  A ROW CHANGED"; exit 1; fi
  else
    # Only the header of a new table may differ: no row of a table there before, and none in a new one.
    if [ -n "$({ diff "$OUT/B-$m-before.data.txt" "$OUT/B-$m-after.data.txt" || true; } | grep '^[<>]' | grep -v '^> == ')" ]; then
      echo "  A ROW CHANGED"; diff "$OUT/B-$m-before.data.txt" "$OUT/B-$m-after.data.txt" | cut -c1-200 | head -40; exit 1
    fi
    echo "  every row of the $(grep -c '^== ' "$OUT/B-$m-before.data.txt") tables there before the same; new and empty: $(diff "$OUT/B-$m-before.data.txt" "$OUT/B-$m-after.data.txt" | sed -n 's/^> == //p' | tr '\n' ' ')"
  fi
  apply_parts "$d"
  snapshot $B "B-$m-again"
  for k in schema.sql data.txt grants.txt; do
    if ! cmp -s "$OUT/B-$m-after.$k" "$OUT/B-$m-again.$k"; then echo "  THE PARTS AGAIN CHANGED SOMETHING: $k"; diff "$OUT/B-$m-after.$k" "$OUT/B-$m-again.$k" | cut -c1-200 | head -20; exit 1; fi
  done
  if [ -n "$FP" ]; then
    fp "$FP" > "$o-again.fp"
    if ! cmp -s "$o-after.fp" "$o-again.fp"; then echo "  THE PARTS AGAIN CHANGED SOMETHING"; diff "$o-after.fp" "$o-again.fp" | head -20; exit 1; fi
  fi
  echo "  the parts again change nothing: schema, grants and rows identical${FP:+, and the fingerprint}"
  LAST="B-$m-after"
done
for k in schema.sql grants.txt; do
  if cmp -s "$OUT/1-first.$k" "$OUT/$LAST.$k"; then echo "  in parts the same as the whole files: $k identical"; else echo "  THE PARTS DIFFER FROM THE WHOLE FILES: $k"; diff "$OUT/1-first.$k" "$OUT/$LAST.$k" | head -40; exit 1; fi
done
psql "$PG" -qtc "drop database if exists $B" >/dev/null

# The made-up bookings out again (the SQL tests import December bookings of their own), and the
# setting the migration turned on for them: the SQL tests start where a fresh database starts.
q $A "begin;
      delete from job_bookings where appointment_id in (select id from appointments where content_hash like 'release-%');
      delete from jobs j where j.quote_id is null and not exists (select 1 from job_bookings b where b.job_id = j.id);
      delete from appointments where content_hash like 'release-%';
      delete from crews where id = '00000000-0000-0000-0000-00000000fca1';
      delete from appointment_hidden_parts where name in ('Sales', 'Air Seal Rebate', 'R-30 Rebate', 'Rim Joist Rebate', 'Fiberglass', 'Home Air Sealing', 'Attic-Hatch Master');
      delete from app_settings where key = 'schedule.source';
      commit;" >/dev/null
echo "  SQL tests on this database (after tests/sql/01_grants.sql, as npm run test:db does):"
apply_file $A tests/sql/01_grants.sql
for t in tests/sql/*.test.sql; do psql "$(url $A)" -q -v ON_ERROR_STOP=1 -o /dev/null -f "$t" && echo "    ok $t"; done
echo "done"
