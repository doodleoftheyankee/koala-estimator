-- Undoes supabase/migrations/20261226000001_garage_screen.sql (release-notes.txt, "How to undo it").
-- It takes away only what that migration added. The TV's link and the messages go with it; the audit log
-- keeps its lines. Safe to run twice.
begin;
drop function if exists public.garage_screen_read(text);
drop function if exists public.garage_screen_set_link(text);
drop function if exists public.garage_screen_save(boolean, boolean, boolean);
drop table if exists public.garage_messages, public.garage_work, public.garage_screen;
drop function if exists public.tg_garage_messages();
drop function if exists public.garage_last_name(text, boolean);
drop function if exists public.garage_clean_text(text, text);
commit;
