-- The office's one tap on a booked job (20261207000001_serviceminder_proposals.sql:
-- serviceminder_office_choose, serviceminder_office_remove): "Use for this job" on a proposal listed
-- as possible or as another accepted proposal of the customer, "No proposal for this job", and
-- Remove. Kept on the bookings the job held then and the customer: on whichever live job holds any of
-- them while they are that customer's, else on none (the install booked again asks again). Never on
-- two jobs by a tap. Driven through the real paths (appointments_apply_sync, split_job_booking,
-- serviceminder_roots_apply, serviceminder_proposals_apply). Per job: what is listed, the Jobs list's
-- price and prompt, the crew's scope; no appointment, quote, job or booking row changes from the
-- proposals (md5).
--   A. an install booked by hand: possible, the Jobs list asks; the office's tap; kept by updates;
--   B. who may choose, and what: refused for another customer, open, a change order, one already on
--      another live job (ServiceMinder's or the office's), a cancelled job;
--   C. cancelled and booked again by hand: the choice is on no job, the new install asks again;
--   D. No proposal for this job, and Remove: the Jobs list stops asking, then asks again;
--   E. Remove of the office's own choice;
--   F. an add-on proposal beside the one ServiceMinder names;
--   G. a booking moved to another customer: the choice is on no job; the new customer's offered;
--   H. a booking moved to another house of the same customer: the choice stays on its booking;
--   I. Split after the choice: on both jobs, counted once; Remove on one job leaves the other;
--   J. two jobs made one, each with its own choice: both on the one job; Split again: each its own.
-- Made-up customers, streets and 555 numbers. Every id here is new: bookings 94xx on a source of their
-- own (serviceminder.px94), customers PX-4xx, proposals 940xx.

\set owner  '00000000-0000-0000-0000-00000000e940'
\set office '00000000-0000-0000-0000-00000000e941'
\set crewa  '00000000-0000-0000-0000-00000000e942'
\set crewb  '00000000-0000-0000-0000-00000000e943'
\set est    '00000000-0000-0000-0000-00000000e944'
insert into auth.users (id) values (:'owner'), (:'office'), (:'crewa'), (:'crewb'), (:'est');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner PX94'), (:'office', 'office', 'Office PX94'), (:'crewa', 'crew', 'Crew Lead PX94-A'),
  (:'crewb', 'crew', 'Crew Lead PX94-B'), (:'est', 'estimator', 'Estimator PX94');
insert into crews (id, name, size, blended_hourly_cost) values
  ('e9400000-0000-0000-0000-00000000000a', 'Crew PX94-A', 2, 35), ('e9400000-0000-0000-0000-00000000000b', 'Crew PX94-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('e9400000-0000-0000-0000-00000000000a', :'crewa', true), ('e9400000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.px94', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'e9400000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'e9400000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

select pg_temp.book('9401', 'PX-401', 10, '10 Pretend Row');     -- A, C: booked by hand
select pg_temp.book('9403', 'PX-403', 12, '14 Pretend Row');     -- D
select pg_temp.book('9404', 'PX-404', 13, '16 Pretend Row');     -- F: booked from its main proposal
select pg_temp.book('9405', 'PX-405', 14, '18 Pretend Row');     -- G
select pg_temp.book('9406', 'PX-406', 15, '20 Pretend Row');     -- H
select pg_temp.book('9407', 'PX-407', 16, '22 Pretend Row');     -- I: two days
select pg_temp.book('9408', 'PX-407', 17, '22 Pretend Row', 'B');
select pg_temp.book('9409', 'PX-409', 18, '24 Pretend Row');     -- J: the attic
select pg_temp.book('9410', 'PX-409', 40, '24 Pretend Row');     -- J: the crawl space
select pg_temp.book('9411', 'PX-411', 19, '26 Pretend Row');     -- B: ServiceMinder names 94020 here
select pg_temp.sync() is not null as booked \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94001, 'PX-401', current_date - 20, pg_temp.one('Fiberglass', 1500.00, 'Garage attic 600SQFT')),
  pg_temp.pr(94002, 'PX-401', current_date - 3, pg_temp.sample()),
  pg_temp.pr(94003, 'PX-403', current_date - 5, pg_temp.one('Cellulose', 1700.00, 'Attic 600SQFT')),
  pg_temp.pr(94004, 'PX-404', current_date - 9, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(94005, 'PX-404', current_date - 2, pg_temp.one('Closed Cell 2" LP', 600.00, 'Basement rim joists 130LNFT')),
  pg_temp.pr(94006, 'PX-405', current_date - 7, pg_temp.one('Fiberglass', 1100.00, 'Attic 400SQFT')),
  pg_temp.pr(94007, 'PX-412', current_date - 6, pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT')),
  pg_temp.pr(94008, 'PX-406', current_date - 8, pg_temp.one('Fiberglass', 1900.00, 'Attic 800SQFT')),
  pg_temp.pr(94009, 'PX-407', current_date - 8, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 2700.00, 'Attic 1050SQFT'),
                                                                  pg_temp.ln(1, 'Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'))),
  pg_temp.pr(94010, 'PX-409', current_date - 9, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(94011, 'PX-409', current_date - 4, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(94012, 'PX-401', null, pg_temp.one('Fiberglass', 600.00, 'Shed 200SQFT')),
  pg_temp.pr(94013, 'PX-401', current_date - 2, pg_temp.one('Garage Ceiling Batts', 500.00, 'Garage ceiling 300SQFT'), '{"change_order_for": 94002}'),
  pg_temp.pr(94020, 'PX-411', current_date - 6, pg_temp.one('Fiberglass', 1000.00, 'Attic 350SQFT')),
  pg_temp.pr(94021, 'PX-401', current_date - 1, pg_temp.one('Fiberglass', 300.00, 'Porch 100SQFT')))) as saved \gset
select pg_temp.roots('{"9401": 0, "9403": 0, "9404": 94004, "9405": 0, "9406": null, "9407": 0, "9408": 0, "9409": 0, "9410": 0, "9411": 94020}') is not null as r1 \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset

-- ---------------------------------------------------------------------------
-- A. An install booked by hand: the office is asked, and taps
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9401') = '(none) | - asks | (none)', 'nothing on the job; the Jobs list asks: ' || pg_temp.state('9401');
  assert pg_temp.offers('9401') = 'possible:94001,94002,94021', 'the customer''s accepted proposals, not the open one or the change order: ' || pg_temp.offers('9401');
end $$;
select pg_temp.use('9401', 94002) is not null as used_a \gset
do $$ begin
  assert pg_temp.state('9401') = '94002:office:counted,94013:change_order:counted | 5010.00 | Residential Retrofit | Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | Closed Cell 2" LP Closed cell foam on the crawl space walls 210SQFT | Garage Ceiling Batts Garage ceiling 300SQFT',
    'the office''s proposal and its accepted change order: 4,510.00 + 500.00: ' || pg_temp.state('9401');
  assert pg_temp.offers('9401') = 'also:94001,94021', 'the others offered beside it, not asked';
  assert (select count(*) from serviceminder_job_choices c where c.booking_ids = array[pg_temp.booking('9401')] and c.contact_id = 'PX-401' and c.proposal_id = 94002) = 1,
    'kept on the job''s booking and the customer';
  assert (select count(*) from audit_log where action = 'serviceminder.proposal_used' and actor_id = current_setting('px.office')::uuid) = 1, 'audited, with who chose';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed';
end $$;
-- An update (the same appointments, the same roots, the same proposals) keeps it; tapping again changes nothing.
select pg_temp.sync() is not null as again_a \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.roots('{"9401": 0}') is not null as again_r \gset
select pg_temp.apply(jsonb_build_array(pg_temp.pr(94002, 'PX-401', current_date - 3, pg_temp.sample()))) is not null as again_p \gset
select set_config('px.already', pg_temp.use('9401', 94002)->>'already', false) \gset
do $$ begin
  assert current_setting('px.rows') = pg_temp.rows_md5(), 'the proposals, the roots and the tap change no booking';
  assert pg_temp.listed('9401') = '94002:office:counted,94013:change_order:counted', 'kept by every update';
  assert current_setting('px.already') = 'true' and (select count(*) from serviceminder_job_choices where proposal_id = 94002) = 1, 'a second tap changes nothing';
end $$;

-- ---------------------------------------------------------------------------
-- B. Who may choose, and what
-- ---------------------------------------------------------------------------
create function pg_temp.refused(p_profile text, p_ext text, p_proposal bigint) returns text language plpgsql as $$
begin
  perform pg_temp.as_user(p_profile);
  set local role authenticated;
  perform serviceminder_office_choose(pg_temp.job_of(p_ext), p_proposal);
  reset role;
  return 'chosen';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end $$;
do $$ begin
  assert pg_temp.refused('00000000-0000-0000-0000-00000000e942', '9403', 94003) like '42501%', 'a crew lead may not';
  assert pg_temp.refused('00000000-0000-0000-0000-00000000e944', '9403', 94003) like '42501%', 'an estimator may not';
  assert pg_temp.refused(current_setting('px.office'), '9403', 94004) like '22023%another ServiceMinder customer%', 'another customer''s proposal';
  assert pg_temp.refused(current_setting('px.office'), '9401', 94012) like '22023%not accepted%', 'an open proposal (it is on Estimates)';
  assert pg_temp.refused(current_setting('px.office'), '9401', 94013) like '22023%change order%', 'a change order goes with its proposal';
  assert pg_temp.refused(current_setting('px.office'), '9403', 99999) like 'P0002%', 'a proposal Koala does not have';
end $$;
-- One ServiceMinder names on another live job, and one the office chose for another live job: refused,
-- with that job's day. (The same customer's second install, booked by hand.)
select pg_temp.book('9412', 'PX-411', 50, '26 Pretend Row');
select pg_temp.book('9413', 'PX-401', 60, '10 Pretend Row');
select pg_temp.sync() is not null as booked_b \gset
select pg_temp.roots('{"9412": 0, "9413": 0}') is not null as r_b \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$
declare d text := to_char(current_date + 19, 'Dy, FMMon FMDD'); e text := to_char(current_date + 10, 'Dy, FMMon FMDD');
begin
  assert pg_temp.job_of('9412') <> pg_temp.job_of('9411') and pg_temp.job_of('9413') <> pg_temp.job_of('9401'), 'second installs, jobs of their own';
  assert pg_temp.offers('9412') = '(none)', 'ServiceMinder''s proposal on the other install is not offered';
  assert pg_temp.refused(current_setting('px.office'), '9412', 94020) = '23505 that proposal is already on another job (the job of ' || d || ')',
    'ServiceMinder names it on another live job: refused, naming its day: ' || pg_temp.refused(current_setting('px.office'), '9412', 94020);
  assert pg_temp.refused(current_setting('px.office'), '9413', 94002) = '23505 that proposal is already on another job (the job of ' || e || ')',
    'the office''s choice on another live job: refused too';
  assert pg_temp.offers('9413') = 'possible:94001,94021', 'only what is on no live job is offered: ' || pg_temp.offers('9413');
end $$;

-- ---------------------------------------------------------------------------
-- C. ServiceMinder cancels the install and it is booked again, by hand: the choice is on no job
-- ---------------------------------------------------------------------------
select pg_temp.cancel('9401');
select pg_temp.book('9402', 'PX-401', 24, '10 Pretend Row');
select pg_temp.sync() is not null as rebooked_c \gset
select pg_temp.roots('{"9402": 0}') is not null as r_c \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9402') <> pg_temp.job_of('9401'), 'the install booked again is a job of its own';
  assert pg_temp.listed('9401') = '(none)' and pg_temp.jobs_row('9401') = '(no row)', 'the cancelled job shows nothing';
  assert pg_temp.state('9402') = '(none) | - asks | (none)' and pg_temp.offers('9402') = 'possible:94001,94002,94021',
    'the install booked again asks again, the old choice offered among the others: ' || pg_temp.offers('9402');
  assert (select count(*) from serviceminder_job_choices where proposal_id = 94002) = 1, 'the old choice is kept (shown nowhere)';
  -- The other install booked by hand does not take it either.
  assert pg_temp.listed('9413') = '(none)' and pg_temp.offers('9413') = 'possible:94001,94002,94021', 'nor the customer''s other install';
end $$;
select pg_temp.use('9402', 94002) is not null as used_c \gset
do $$ begin
  assert pg_temp.listed('9402') = '94002:office:counted,94013:change_order:counted' and pg_temp.jobs_row('9402') = '5010.00', 'the office taps again on the new install';
end $$;

-- ---------------------------------------------------------------------------
-- D. No proposal for this job; Remove asks again
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.jobs_row('9403') = '- asks' and pg_temp.offers('9403') = 'possible:94003', 'asked';
end $$;
select pg_temp.use('9403', null) is not null as none_d \gset
do $$ begin
  assert pg_temp.state('9403') = '(none) | - none | (none)', 'no proposal for this job: the Jobs list stops asking: ' || pg_temp.state('9403');
  assert pg_temp.offers('9403') = 'also:94003', 'the accepted one is still offered, without asking';
  assert (select count(*) from audit_log where action = 'serviceminder.proposal_none') = 1, 'audited';
end $$;
select pg_temp.remove('9403', null) is not null as unnone_d \gset
do $$ begin
  assert pg_temp.jobs_row('9403') = '- asks' and not exists (select 1 from serviceminder_job_choices where proposal_id is null and contact_id = 'PX-403'),
    'Remove: asked again';
end $$;

-- ---------------------------------------------------------------------------
-- E. The office removes its own choice
-- ---------------------------------------------------------------------------
select pg_temp.remove('9402', 94002) is not null as removed_e \gset
do $$ begin
  assert pg_temp.state('9402') = '(none) | - asks | (none)', 'its choice is off: asked again: ' || pg_temp.state('9402');
  assert not exists (select 1 from serviceminder_job_choices where proposal_id = 94002 and pg_temp.booking('9402') = any (booking_ids)), 'the choice is gone';
  assert (select count(*) from audit_log where action = 'serviceminder.proposal_removed') = 2, 'audited';
end $$;
-- A choice ServiceMinder's own record stands beside cannot be removed by the office (it is not the office's).
do $$
declare v text;
begin
  perform pg_temp.as_user(current_setting('px.office'));
  set local role authenticated;
  begin perform serviceminder_office_remove(pg_temp.job_of('9404'), gen_random_uuid()); v := 'removed';
  exception when sqlstate 'P0002' then v := 'refused'; end;
  reset role;
  assert v = 'refused', 'only a choice on this job can be removed';
end $$;

-- ---------------------------------------------------------------------------
-- F. An add-on proposal beside the one ServiceMinder names
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9404') = '94004:root:counted | 2700.00 | Fiberglass Attic 1050SQFT' and pg_temp.offers('9404') = 'also:94005',
    'booked from 94004; the add-on offered, not asked: ' || pg_temp.state('9404');
end $$;
select pg_temp.use('9404', 94005) is not null as used_f \gset
do $$ begin
  assert pg_temp.state('9404') = '94004:root:counted,94005:office:counted | 3300.00 | Fiberglass Attic 1050SQFT | Closed Cell 2" LP Basement rim joists 130LNFT',
    'both on the job: 2,700.00 + 600.00: ' || pg_temp.state('9404');
end $$;

-- ---------------------------------------------------------------------------
-- G. ServiceMinder moves the booking to another customer: the old customer's choice is on no job
-- ---------------------------------------------------------------------------
select pg_temp.use('9405', 94006) is not null as used_g \gset
do $$ begin assert pg_temp.jobs_row('9405') = '1100.00', 'chosen'; end $$;
select pg_temp.book('9405', 'PX-412', 14, '18 Pretend Row');
select pg_temp.sync() is not null as moved_g \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.state('9405') = '(none) | - asks | (none)' and pg_temp.offers('9405') = 'possible:94007',
    'the job asks, with the new customer''s own proposal: ' || pg_temp.state('9405') || ' ' || pg_temp.offers('9405');
end $$;

-- ---------------------------------------------------------------------------
-- H. ServiceMinder moves the booking to the same customer's other house: the choice stays on its booking
-- ---------------------------------------------------------------------------
select pg_temp.use('9406', 94008) is not null as used_h \gset
select pg_temp.book('9406', 'PX-406', 15, '21 Pretend Row');
select pg_temp.sync() is not null as moved_h \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.state('9406') = '94008:office:counted | 1900.00 | Fiberglass Attic 800SQFT', 'the office''s choice is still on the booking it was made for';
end $$;

-- ---------------------------------------------------------------------------
-- I. A two-day install (Crew A, then Crew B) the office chose for, then the office's Split
-- ---------------------------------------------------------------------------
do $$ begin assert pg_temp.job_of('9407') = pg_temp.job_of('9408'), 'one job'; end $$;
select pg_temp.use('9407', 94009) is not null as used_i \gset
select pg_temp.split('9408') is not null as split_i \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9407') <> pg_temp.job_of('9408'), 'two jobs';
  assert pg_temp.listed('9407') = '94009:office:counted' and pg_temp.listed('9408') = '94009:office:elsewhere',
    'on both jobs, counted on the first day''s: ' || pg_temp.listed('9408');
  assert pg_temp.jobs_row('9407') = '3900.00' and pg_temp.jobs_row('9408') = '-', 'the Jobs list counts it once';
  assert pg_temp.scope('9407') = pg_temp.scope('9408', 'B') and pg_temp.scope('9407') <> '(none)', 'each crew sees the scope';
  assert pg_temp.counted_once(), 'no proposal counted twice';
end $$;
select pg_temp.remove('9408', 94009) is not null as removed_i \gset
do $$ begin
  assert pg_temp.listed('9408') = '(none)' and pg_temp.listed('9407') = '94009:office:counted', 'Remove on one job leaves the other: ' || pg_temp.listed('9407');
end $$;

-- ---------------------------------------------------------------------------
-- J. Two installs, each with the office's choice, made one job (ServiceMinder moves the crawl space next to the attic), then Split again
-- ---------------------------------------------------------------------------
select pg_temp.use('9409', 94010) is not null as used_j1 \gset
select pg_temp.use('9410', 94011) is not null as used_j2 \gset
select pg_temp.book('9410', 'PX-409', 19, '24 Pretend Row');
select pg_temp.sync() is not null as merged_j \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9409') = pg_temp.job_of('9410'), 'one job';
  assert pg_temp.state('9409') = '94010:office:counted,94011:office:counted | 3900.00 | Fiberglass Attic 1050SQFT | Closed Cell 2" LP Crawl space walls 210SQFT',
    'both choices on the one job: ' || pg_temp.state('9409');
end $$;
select pg_temp.split('9410') is not null as split_j \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
-- The next update's proposals step (the roots read again, the proposals listed again) changes no row of them.
select pg_temp.roots('{"9409": 0, "9410": 0}') is not null as r_j \gset
select pg_temp.apply(jsonb_build_array(pg_temp.pr(94011, 'PX-409', current_date - 4, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as p_j \gset
do $$ begin
  assert pg_temp.state('9409') = '94010:office:counted | 2700.00 | Fiberglass Attic 1050SQFT'
     and pg_temp.state('9410') = '94011:office:counted | 1200.00 | Closed Cell 2" LP Crawl space walls 210SQFT',
    'each back on its own install: ' || pg_temp.state('9409') || ' / ' || pg_temp.state('9410');
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

set role service_role;
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'
