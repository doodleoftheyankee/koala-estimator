-- Demo off for good (20261204000001_demo_off.sql): demo_exec(text), the function production's demo
-- history was loaded through, is dropped, and the migration changes nothing else: every quotes row
-- and every appointments row is byte-identical afterwards (hard rule: a quote that was sent or
-- signed never changes), and a second run changes nothing either.
-- Runs after the earlier test files, so every id here is new; made-up people only.

\set est '00000000-0000-0000-0000-0000000008a1'
insert into auth.users (id) values (:'est');
insert into profiles (id, role, full_name) values (:'est', 'estimator', 'Sam Example');
insert into customers (id, first_name, last_name, email) values ('c8100000-0000-0000-0000-000000000001', 'Alex', 'Sample', 'alex.sample@example.com');
insert into properties (id, customer_id, street, city, zip) values
  ('c8200000-0000-0000-0000-000000000001', 'c8100000-0000-0000-0000-000000000001', '12 Example Rd', 'Springfield', '62701');
insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash)
values ('e8000000-0000-0000-0000-000000000001', 'c8100000-0000-0000-0000-000000000001', 'c8200000-0000-0000-0000-000000000001', :'est', 'sent',
        (select id from coefficient_sets where status = 'active'), '{}', 'demo-off-1');
insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_by)
values ('f8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000001', 1, 'sent', 'x/v1.pdf', 'sha-demo-off',
        '{"options": []}', 'demo-off-token-1', now() + interval '10 days', :'est');

-- As production had it: made by hand for the seeding, callable by the service role only.
create function public.demo_exec(p_sql text) returns void
language plpgsql security definer set search_path = public as $$ begin execute p_sql; end $$;
revoke all on function public.demo_exec(text) from public, anon, authenticated;
grant execute on function public.demo_exec(text) to service_role;

create temp table demo_off_before as
select (select count(*) from quotes) as quotes,
       (select md5(coalesce(string_agg(q::text, '|' order by q.id), '')) from quotes q) as quotes_md5,
       (select count(*) from appointments) as appointments,
       (select md5(coalesce(string_agg(a::text, '|' order by a.id), '')) from appointments a) as appointments_md5,
       (select count(*) from audit_log) as audit,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public') as functions;

\ir ../../supabase/migrations/20261204000001_demo_off.sql

do $$
declare b demo_off_before;
begin
  select * into b from demo_off_before;
  assert (select count(*) from pg_proc where proname = 'demo_exec') = 0, 'demo_exec is gone';
  assert (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public') = b.functions - 1,
         'and no other function went with it';
  assert b.quotes > 0, 'there are quotes to prove the hard rule on (a sent one above, and the earlier files'' signed ones)';
  assert (select count(*) from quotes) = b.quotes
     and (select md5(coalesce(string_agg(q::text, '|' order by q.id), '')) from quotes q) = b.quotes_md5,
         'every quotes row is byte-identical (hard rule: a sent or signed quote never changes)';
  assert (select count(*) from appointments) = b.appointments
     and (select md5(coalesce(string_agg(a::text, '|' order by a.id), '')) from appointments a) = b.appointments_md5,
         'every appointments row is byte-identical';
  assert (select count(*) from audit_log) = b.audit, 'nothing in the audit log';
end $$;

-- Again, with the function already gone: no error, and still nothing changes.
\ir ../../supabase/migrations/20261204000001_demo_off.sql

do $$
declare b demo_off_before;
begin
  select * into b from demo_off_before;
  assert (select count(*) from pg_proc where proname = 'demo_exec') = 0, 'a second run: demo_exec still gone';
  assert (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public') = b.functions - 1, 'a second run drops nothing else';
  assert (select md5(coalesce(string_agg(q::text, '|' order by q.id), '')) from quotes q) = b.quotes_md5, 'a second run: quotes byte-identical';
  assert (select md5(coalesce(string_agg(a::text, '|' order by a.id), '')) from appointments a) = b.appointments_md5, 'a second run: appointments byte-identical';
  assert (select count(*) from audit_log) = b.audit, 'a second run: nothing in the audit log';
end $$;
\echo '  ok'
