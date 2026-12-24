-- Undoes supabase/migrations/20261223000001_rebate_revenue.sql (release-notes.txt, "How to undo it").
-- It takes away only what that migration added. The owner's rebate choices and the saved name of who
-- pays go with it; no proposal, quote, appointment, job or booking is touched. Safe to run twice.
begin;
drop function if exists public.serviceminder_job_revenue(uuid[]);
drop function if exists public.serviceminder_rebate_parts();
drop function if exists public.serviceminder_rebate_lines(bigint[]);
drop function if exists public.serviceminder_rebate_line_reads(bigint[]);
drop function if exists public.serviceminder_rebate_default(text);
drop function if exists public.serviceminder_says_rebate_back(text);
drop function if exists public.serviceminder_take_off_words(text);
drop function if exists public.serviceminder_rebate_line_key(text, text);
drop function if exists public.serviceminder_part_key(text);
delete from public.app_settings where key = 'rebate_revenue';
drop policy if exists app_settings_rebate_revenue_read on public.app_settings;
commit;
