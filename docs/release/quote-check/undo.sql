-- Undoes supabase/migrations/20261225000001_quote_check.sql (release-notes.txt, "How to undo it").
-- It takes away only what that migration added. The owner's typed sizes, notes, "Leave out" marks and
-- Quote check numbers go with it; the audit log keeps its lines. Safe to run twice.
begin;
drop function if exists public.quote_check_read(date, date, int, int, bigint[]);
drop table if exists public.quote_check_lines, public.quote_check_quotes, public.quote_check_settings;
drop function if exists public.tg_quote_check_touch();
commit;
