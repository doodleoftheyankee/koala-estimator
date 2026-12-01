-- Satellite roof lookups, part three (P1-G): the numbers the Roof lookup page's "Recent lookups"
-- shows of each lookup (the attic floor and roof deck it opens on, what an unanswered lower roof
-- would add, the main pitch), saved by the server as the lookup finishes (lib/roof/recent
-- recentSummary, lib/roof/log finishLookup). The recent list then reads this and a few small values
-- of the result, never the stored results with their faces, outlines and edges. A lookup saved
-- before this has no summary: the list reads its result alone, as before. The summary carries the
-- version of the numbers (v); an older one is worked out again from the result.
-- Written with the service role like the rest of the row; read under the same row-level security.

alter table roof_lookups add column if not exists summary jsonb;

-- A summary is an object, and only a finished lookup has one.
alter table roof_lookups drop constraint if exists roof_lookups_summary_when_done;
alter table roof_lookups add constraint roof_lookups_summary_when_done check (summary is null or (status = 'done' and jsonb_typeof(summary) = 'object'));
