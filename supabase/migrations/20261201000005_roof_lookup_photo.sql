-- Satellite roof lookups, part three (Roof Takeoff contract 1.3): a lookup comes back with Google's
-- own colour photo of the house, the one its outline, faces and edges were measured on, so the app
-- draws the roof on it instead of on a map photo that can sit 1 to 3 m off. Google's file ids last
-- an hour, so Roof Takeoff draws the photo during the lookup and sends it inline (a few hundred KB at
-- most). It is kept here in its own column, not in the result: the recent list and the reuse checks
-- read many results and stay light; the server puts the photo back on the one result it sends.
-- The server writes it with the service role, as the rest of the row; people read it as they read
-- the row (their own lookups; the owner reads all).
-- The value is what the app shows: { src: "data:image/jpeg;base64,...", width, height, bounds,
-- metersPerPixel, imagery }.

alter table roof_lookups add column if not exists photo jsonb;

-- Only a finished lookup has a photo, it is an object, and it stays small (Roof Takeoff sends none
-- over 1.5 MB of JPEG, which is about 2 MB of base64).
alter table roof_lookups drop constraint if exists roof_lookups_photo_when_done;
alter table roof_lookups add constraint roof_lookups_photo_when_done check (photo is null or status = 'done');
alter table roof_lookups drop constraint if exists roof_lookups_photo_shape;
alter table roof_lookups add constraint roof_lookups_photo_shape check (
  photo is null or (jsonb_typeof(photo) = 'object' and octet_length(photo::text) <= 2200000)
);
