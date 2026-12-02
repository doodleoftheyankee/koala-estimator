-- Satellite roof lookups, part three: remember the house check and the estimator's choices with
-- the lookup, so the same house is not checked again after a reload, from a saved lookup, or after
-- a New lookup of the same outline (app/api/roof, app/api/roof/[id], lib/offline/roofLookup).
--
--   * confirmed_at, confirmed_by: when and by whom the outline was said to be on the right house
--     ("Right house"). Cleared when the estimator says it is not the house (Tap the right roof).
--     Who checked it is the person who saved the check, and when is when it was saved: a signed-in
--     user cannot name anyone else, erase the name or backdate it (tg_roof_lookups_checked_by).
--     The server (service role) copies a check as it was when a New lookup of the same outline
--     replaces a checked one (lib/roof/geometry outlineIoU >= 0.9).
--   * choices: the estimator's choices for this lookup as the app keeps them (lib/roof/choices
--     lookupChoicesSchema): the overhang, what is under each part of the roof by structure id, and
--     the faces left out per group (house, garage, walls). A JSON object, at most 20,000 characters.
--     Information only: nothing is priced from it (the estimate keeps where each number came from
--     in its own client_doc, roofSources).
--   * Who changes them: an estimator on their own lookups, the owner and the office on every lookup
--     (the office reads every lookup now too, as the owner does), a crew none. Signed-in people
--     update only these three columns (column grants); the rest of a lookup is still written by the
--     server only. The public gets nothing.
--
-- Additive and idempotent: three new columns (empty on every existing row), checks, a trigger, a
-- read policy for the office, an update policy and grants; nothing is seeded and nothing existing
-- changes meaning. Running it twice changes nothing.

alter table roof_lookups add column if not exists confirmed_at timestamptz;
alter table roof_lookups add column if not exists confirmed_by uuid references auth.users(id) on delete set null;
alter table roof_lookups add column if not exists choices jsonb;

comment on column roof_lookups.confirmed_at is 'When the outline was said to be on the right house (Right house); null when not checked, or said to be another house.';
comment on column roof_lookups.confirmed_by is 'Who said the outline is on the right house: the person who saved the check (tg_roof_lookups_checked_by).';
comment on column roof_lookups.choices is 'The estimator''s choices for this lookup (lib/roof/choices): overhangIn, roles by structure id, faces by group, wastePct. Information only.';

-- Who checked needs when; only a finished lookup is checked or has choices; choices are an object of a sane size.
alter table roof_lookups drop constraint if exists roof_lookups_checked_by_needs_at;
alter table roof_lookups add constraint roof_lookups_checked_by_needs_at check (confirmed_by is null or confirmed_at is not null);
alter table roof_lookups drop constraint if exists roof_lookups_checked_when_done;
alter table roof_lookups add constraint roof_lookups_checked_when_done check ((confirmed_at is null and choices is null) or status = 'done');
alter table roof_lookups drop constraint if exists roof_lookups_choices_object;
alter table roof_lookups add constraint roof_lookups_choices_object check (choices is null or (jsonb_typeof(choices) = 'object' and octet_length(choices::text) <= 20000));

-- Who checked the house is whoever saved the check, and when is when it was saved. For a signed-in
-- user: a new check is dated now and is theirs (whatever time or name was sent), a check cleared
-- clears who checked it, and any other change keeps both as they were, whatever was sent (who
-- checked it may only be cleared with the check, or when the user it names is deleted: on delete
-- set null, also from a session that carries a signed-in user's claims, as that user is then
-- already gone from auth.users; only such a clearing reads auth.users, as the function's owner).
-- The service role (no signed-in user) writes them as given: the server copies a check to a New
-- lookup of the same outline.
create or replace function tg_roof_lookups_checked_by() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    if new.confirmed_at is distinct from old.confirmed_at then
      if new.confirmed_at is null then
        new.confirmed_by := null;
      else
        new.confirmed_at := now();
        new.confirmed_by := auth.uid();
      end if;
    elsif new.confirmed_by is null and old.confirmed_by is not null
      and not exists (select 1 from auth.users where id = old.confirmed_by) then
      null; -- the user who checked is being deleted: who checked goes with them, the check stays
    else
      new.confirmed_by := old.confirmed_by;
    end if;
  end if;
  if new.confirmed_at is null then
    new.confirmed_by := null;
  end if;
  return new;
end $$;

drop trigger if exists roof_lookups_checked_by on roof_lookups;
create trigger roof_lookups_checked_by before update on roof_lookups
  for each row execute function tg_roof_lookups_checked_by();

-- Production grants every new table and column to the API roles (default privileges, review B
-- database-B5), and roof_lookups was granted whole when it was made. The public gets nothing; a
-- signed-in user reads (RLS decides which rows) and updates only the check and the choices.
-- Revoking and granting again changes nothing.
revoke all on table roof_lookups from anon;
revoke insert, update, delete, truncate, references, trigger on table roof_lookups from authenticated;
grant select on table roof_lookups to authenticated;
grant update (confirmed_at, confirmed_by, choices) on table roof_lookups to authenticated;

-- The office reads every lookup, as the owner does (roof_lookups_own_read: their own, the owner all).
drop policy if exists roof_lookups_office_read on roof_lookups;
create policy roof_lookups_office_read on roof_lookups for select
  using (has_role('office'));

-- An estimator saves the check and the choices on their own lookups; the owner and the office on
-- every lookup; a crew on none.
drop policy if exists roof_lookups_choices_update on roof_lookups;
create policy roof_lookups_choices_update on roof_lookups for update
  using (not has_role('crew') and (has_role('owner', 'office') or (has_role('estimator') and created_by = auth.uid())))
  with check (not has_role('crew') and (has_role('owner', 'office') or (has_role('estimator') and created_by = auth.uid())));
