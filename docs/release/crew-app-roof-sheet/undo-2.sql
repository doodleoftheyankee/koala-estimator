-- Undoes the second half of supabase/migrations/20261224000001_crew_app_roof_sheet.sql
-- (release-notes.txt, "How to undo it"), after undo-1.sql: only if the feature will never come back.
-- Safe to run twice.
-- It deletes the record of which jobs already had their one automatic lookup (put back later, those jobs
-- could pay for one more) and lets a crew member read again the lookups logged under their own name.
begin;
drop view if exists crew_job_roof_view;
drop function if exists job_roof_claim(uuid, text, uuid, boolean, uuid);
drop table if exists job_roof_lookups;
drop function if exists job_roof_stale_after();
drop function if exists job_roof_retries_a_day();
drop policy if exists roof_lookups_not_crew on roof_lookups;
commit;
