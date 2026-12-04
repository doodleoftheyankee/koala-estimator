-- Demo off for good. The demo history was loaded into production through public.demo_exec(text):
-- a service-role-only function, made by hand for the seeding, that ran whatever SQL it was given
-- (app/api/demo/seed, now removed). The demo data has been deleted and the seed code is gone; drop
-- the function if it is still there, so nothing can load the demo again. Nothing else changes: no
-- table, no row, no grant. Running it again changes nothing.
drop function if exists public.demo_exec(text);
