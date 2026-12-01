# Roof Takeoff API contract (v1, contract 1.3)

Shared by the Roof Takeoff site (this repo) and the Koala field app, which calls it server-to-server.
**The Roof Takeoff page is retired (November 2026): its home page is only a notice that links to Koala and calls no
endpoint. The Koala field app is the only client of this API.**
All lengths are meters and all areas square meters on the wire. Clients convert to feet.

## Auth

Every `/api/*` handler calls `requireAccess(req)`:

1. If `PARTNER_KEY` is set, the `x-partner-key` header must equal it (constant-time compare), or 401. Nothing else
   gets through: not `x-access-code`, not a call with no key. The Koala server sends this header and is the only
   client, so production always has `PARTNER_KEY` set. (Until November 2026 the crew's `ACCESS_CODE` also worked.)
2. Else (no `PARTNER_KEY`: local work and the mock) a call that sends `x-partner-key` gets 401 "The partner key
   doesn't match.", so a server missing its key shows up at once.
3. Else if `ACCESS_CODE` is set, the `x-access-code` header must equal it (constant-time compare), or 401.
4. Else the call is allowed.
- A header of a different length is a mismatch. Env values and headers are trimmed before comparing; blank is unset.

## GET /api/takeoff

Query: `address` (trimmed, at most 200 characters) **or** `lat` + `lng`. Optional `overhangIn` (number, 0 to 36, default 12).
v1.3 adds two optional parameters, `image` and `aroundM` (see "v1.3").
An `address` that is only decimal degrees, `lat,lng` (for example `39.683470,-75.750390`, spaces allowed around the
comma), is a map pin: no geocode, `place.address` null, `precision` "PIN". Old Roof Takeoff pin links reach Koala's
address box this way.

One call does the whole job: geocode (address only) → Solar `buildingInsights:findClosest` →
Solar `dataLayers:get` (view `IMAGERY_LAYERS`) → downloads the mask and DSM GeoTIFFs on the server →
measures the outline, each face's plan shape, the roof edges, and the attic floor.
Until v1.2 the RGB photo was **not** downloaded by the server; its file id is returned so a browser could fetch it
through `/api/geotiff?id=`. v1.3 downloads it too (in parallel with the others) and returns a small JPEG of it,
`photo.image`; the file id is still returned.

If the data layers, the mask or the DSM fail, the response is still `200` with the
`buildingInsights` numbers, `outline: null` and/or `faces: []`, `edges: []`, and a plain-English line in `warnings`.
Geocode or `buildingInsights` failures are errors (`{ error }` with the status from `lib/google.js`).

Response 200:

```jsonc
{
  "version": 1,
  "place": { "address": "100 W Main St, Newark, DE 19716, USA" /* null for a pin */, "lat": 39.68, "lng": -75.75, "precision": "ROOFTOP" /* or RANGE_INTERPOLATED, GEOMETRIC_CENTER, APPROXIMATE, PIN */ },
  "building": {
    "center": { "lat": 0, "lng": 0 }, "box": { "sw": { "lat": 0, "lng": 0 }, "ne": { "lat": 0, "lng": 0 } },
    "quality": "HIGH" /* MEDIUM | LOW */, "imageryDate": { "year": 2023, "month": 6, "day": 15 },
    "faces": { "areaM2": 308.1, "groundM2": 252.0 } /* Solar wholeRoofStats: the faces with pitch data */,
    "whole": { "areaM2": 388.7, "groundM2": 300.7 } /* Solar buildingStats: the whole building */
  },
  "segments": [ /* Solar roof faces, biggest ground area first, n = 1.. */
    { "n": 1, "pitchDeg": 26.6, "azimuthDeg": 180.0, "areaM2": 70.7, "groundM2": 49.9,
      "center": { "lat": 0, "lng": 0 }, "box": { "sw": {}, "ne": {} }, "heightM": 12.3,
      "rise": 6.0 /* rise per 12, one decimal */, "lowSlope": false /* rise < 2 */, "lower": false /* v1.1 */ }
  ],
  "photo": { "rgb": "<geotiff id>", "imageryDate": { "year": 2023, "month": 6 }, "pixel": 0.1, "quality": "HIGH" } /* or null */,
  "outline": { /* roof edge seen from above (drip edge), from Google's rooftop mask; null if unavailable */
    "polys": [[{ "lat": 0, "lng": 0 }]], "areaM2": 290.4 /* the traced area, for drawing: the attic uses attic.footprintM2 */, "perimeterM": 74.2
  },
  "faces": [ /* plan shape of each Solar face as found in the surface heights; [] if no DSM */
    { "n": 1, "poly": [{ "lat": 0, "lng": 0 }], "planM2": 48.7 }
  ],
  "edges": [
    { "type": "ridge" /* ridge | hip | valley | eave | rake | step | headwall | break */, "faces": [1, 2] /* one face for outer edges */,
      "lengthM": 12.2 /* true length along the slope */, "planM": 12.2 /* seen from above */,
      "path": [{ "lat": 0, "lng": 0 }, { "lat": 0, "lng": 0 }] }
  ],
  "edgeTotalsM": { "ridge": 0, "hip": 0, "valley": 0, "eave": 0, "rake": 0, "step": 0, "headwall": 0, "break": 0 },
  "attic": {
    "overhangM": 0.3048, "footprintM2": 290.4, "perimeterM": 74.2,
    "perimeterSource": "outline" /* outline | box | none */,
    "excluded": [3, 5] /* low-slope faces left out by default */, "excludedM2": 49.9,
    "floorM2": 241.7, "wallRunM": 71.8
  },
  "warnings": ["Lower-detail imagery. Check the pitch on site."]
}
```

### Edge types

| type | meaning | how it is found |
|---|---|---|
| `ridge` | horizontal line at the top where two faces meet, or the high edge of a shed roof with nothing above | convex, horizontal |
| `hip` | sloped outside corner where two faces meet | convex, sloped |
| `valley` | inside corner where two faces drain together | concave |
| `eave` | low, level outer edge (gutter line) | outer edge across the slope, outside is downhill |
| `rake` | sloped outer edge at a gable end | outer edge running with the slope |
| `step` | a face's SLOPED side meets a wall or a higher roof (step flashing) | height jump > 0.4 m across the line, or outside is higher, and the line runs with the slope |
| `headwall` | a face's LEVEL top edge meets a wall (apron / headwall flashing) | same, but the line is level (across the slope) |
| `break` | pitch change between two faces that slope the same way (gambrel, porch tie-in) | neither convex nor concave, no height jump |

Where a lower roof meets a higher one (height jump), the junction is the LOWER face's `step` or `headwall`,
and the HIGHER face's side along it is still counted as its own `eave` or `rake` (it has drip edge and, for eaves,
starter). Outer sides check the outside height before the rake/eave test, so a side against a higher wall is
`step`/`headwall`, never `rake`/`eave`.

### Attic floor (the same formula everywhere)

`A` = `attic.footprintM2` = `building.whole.groundM2` when present and > 0 (Google's building area is exactly this
building's own roof pixels; on real lookups it matched the traced outline to the hundredth), else the outline area,
else `building.faces.groundM2`.
`P` = `attic.perimeterM`: the outline perimeter including any inner rings such as courtyards, if found; else
estimated from the box's aspect ratio scaled to `A`.
`S` = `attic.sharedWallM`: outline length cut along a neighbour's roof (twins, rowhouses). No overhang there.
When the outline's area differs from `A` by more than 10% (a neighbour's roof or a loose box in the outline), `P` and
`S` are the outline's lengths × √(`A` / outline area), and a warning says "The traced roof edge doesn't match
Google's building size, so the edge length is scaled. Check the attic floor on site." `outline.areaM2` and
`outline.perimeterM` stay as traced. (v1.2; before, `A` was the outline area.)
`d` = overhang in meters.

```
floorAll = max(0, A − (P − S)·d + 4·d²)          // exact for any right-angled outline
floor    = floorAll × max(0, 1 − excludedM2 / A)
wallRun  = max(0, P − S − excludedPerimM − 8·d)   // exterior wall run, inset by the overhang
deck     = floor × (Σ areaM2 / Σ groundM2 over the INCLUDED faces)   // roof deck over the attic floor (spray foam)
```

- `excludedM2` = Σ `groundM2` of the faces left out, plus `attic.unmatchedM2` when the client leaves out
  "parts with no roof data".
- Clients take `A`, `P` and `S` from `attic`, never from `outline`.
- `excludedPerimM` = Σ `attic.perimeterByFaceM[n]` of the faces left out (0 when the server sent no breakdown).
- `deck` is null when no face is included.

### Twins and rowhouses (v1.1)

Google's rooftop mask joins roofs that touch. The outline keeps only mask pixels inside `building.box` grown by
0.5 m (projected to mask pixels). The outline length along that cut is `attic.sharedWallM`, and a warning says
the roof joins a neighbour's. Google's box can be loose on an attached row, so the outline can still take in some
of a neighbour's roof: the attic floor's area is always Google's building, and its lengths are scaled as in
"Attic floor" (v1.2: this replaces the 1.3 × fallback to the box). The outline is still returned and drawn as traced.

### Default face choices (v1.1)

Clients take the defaults from `attic.excluded`; they do not re-derive them from `lowSlope`.
The server's rule: let `steep` = faces with rise ≥ 2 and `mainH` = the ground-area-weighted median plane height of the
steep faces (DSM-fitted heights when the DSM loaded, else `heightM`).

- If steep faces cover less than half the faces' ground area: exclude nothing, and warn
  "Mostly flat or low-slope roof. Check whether there is an attic at all."
- Else exclude each low-slope face whose height is more than 1 m below `mainH` (porches, flat additions). A low-slope
  face at or above that (a shed dormer over the attic) stays in. Without heights, exclude every low-slope face.
- `segments[].lower` = true for any face more than 1.5 m below `mainH` (garage, porch or addition roofs). It is only a
  label hint ("Lower roof: garage, porch or addition?"); it does not exclude the face.

### Extra attic fields (v1.1)

```jsonc
"attic": {
  "overhangM": 0.3048, "footprintM2": 290.4, "perimeterM": 74.2, "perimeterSource": "outline",
  "sharedWallM": 0,                       // outline length cut along a neighbour's roof (scaled with P, see "Attic floor")
  "unmatchedM2": 12.5,                    // max(0, A − Σ segments groundM2): building with no roof data (carports, flat bits)
  "perimeterByFaceM": { "1": 20.1, "2": 18.4 },  // plan length of each face's outer sides on the outline, as measured ({} if no DSM)
  "excluded": [5], "excludedM2": 11.9, "floorM2": 241.7, "wallRunM": 71.8, "deckM2": 270.3
}
```

`segments[]` gains `"lower": false`. `edgeTotalsM` gains `"headwall": 0`. All v1 fields keep their meaning;
`version` stays 1.

## v1.3 (December 2026)

Everything below is **optional and additive**. `version` stays `1`; every v1.2 field keeps its meaning and, for the
same house and the same Google answers, its value. A v1.2 client that drops keys it doesn't know reads exactly the
v1.2 answer: `test/fixtures/v1.2-answers.json` holds 23 v1.2 answers of the mock (every mock house, pins, overhangs,
failed files, errors), captured before v1.3, and `npm test` checks that each v1.3 answer with the v1.3 keys taken out
equals it. The few behaviour changes are listed at the end of this section.

### New query parameters

| name | value | default | what it does |
|---|---|---|---|
| `image` | `0`, `false` or `no` | picture on | Leaves `photo.image` out (`null`) and doesn't download the color photo. |
| `aroundM` | number, 12 to 60 (meters) | v1.2's radius | Google's files reach at least this far from the building's center, so `otherBuildings` sees the rest of the lot. Still one data layers call (no extra Google cost; only bigger downloads). Anything else is a 400 `BAD_INPUT`. On the mock it changes no v1.2 number (checked at 25 and 40 m). |

v1.2's radius is max(12, min(60, 1.3 × half the longer side of Google's box + 3)) meters. For a small house that is
12 m from its center, so a shed or a detached garage more than a few meters away is cut by the files' edge
(`partial`) or missing; ask with `aroundM=30` to see it.

### New top-level fields (always sent by a v1.3 server)

```jsonc
{
  // ...every v1.2 field, in v1.2's order, then:
  "contract": "1.3",
  "warningCodes": ["SHARED_WALL", "OUTLINE_SCALED"],   // one per warnings[] line, same order (table below)
  "otherBuildings": [                                   // [] when the mask didn't load or nothing else is there
    { "center": { "lat": 0, "lng": 0 },                // the blob's centroid: a pin lookup there measures it
      "areaM2": 49.1,                                   // m², seen from above (its mask pixels)
      "polys": [[{ "lat": 0, "lng": 0 }]],              // one outer ring, to the drip edge like outline.polys
      "distanceM": 1.83,                                // m, the plan gap from this building's outline to it; 0 touching;
                                                        //   null when this building has no outline
      "partial": false,                                 // true: it runs off the edge of Google's files (bigger than shown)
      "heightM": 3.21 }                                 // m, median roof surface height above the ground; null without
  ],                                                    //   surface heights
  "heights": {                                          // null without surface heights, traced faces or ground around
    "faces": { "1": { "eaveM": 2.9, "ridgeM": 5.64 } }, // m above the ground: the face's lowest / highest point
    "structures": [
      { "faces": [1, 2], "eaveM": 2.9, "ridgeM": 5.64, "headroomM": 2.74, "stories": 1 }
    ]
  }
}
```

- **otherBuildings**: the other 8-connected blobs of Google's rooftop mask, from the files already downloaded. Never
  this building's own blob, so a joined twin or row neighbour (cut off at `attic.sharedWallM`) is not one. Blobs under
  5 m² are left out; at most 12, nearest first (then biggest). Rounding: `areaM2`, `distanceM`, `heightM` to 0.01;
  points to 7 places.
- **heights.faces**: one entry per face traced and fitted to the surface heights (keys are face numbers `n`, as in
  `attic.perimeterByFaceM`; faces missing there have no entry). `eaveM` / `ridgeM` are the face's plane at the lowest /
  highest corner of its traced shape (so `eaveM` is at the drip edge), minus the ground. The ground is the surface
  height 30% up the sorted values of the off-roof pixels 1 to 6 m outside the roof's box (below hedges, cars and
  trees); on a sloping lot it is nearer the low side. Rounded to 0.01 m.
- **heights.structures**: faces joined by a `ridge`, `hip`, `valley` or `break` edge are one structure; a `step` or
  `headwall` (a roof against a wall) never joins, and a face marked `lower` never joins one that isn't (the same rule
  as Koala's `lib/roof/structures.ts`, without its join-by-shape fallback). Biggest ground area first; `faces`
  ascending. `eaveM`: the lowest face eave; `ridgeM`: the highest face top; `headroomM` = `ridgeM − eaveM`, the most
  headroom an attic under it can have, before rafters, ceiling joists and insulation (a 12/12 Cape shows over 4 m: room
  for living space in the roof); `stories` = max(1, floor((`eaveM` + 0.6) / 3)): eaves under 5.4 m one story, under
  8.4 m two. Both are estimates to check on site.

### Warning codes

`warningCodes[i]` is the code of `warnings[i]`. The texts are unchanged from v1.2.

| code | warning text starts |
|---|---|
| `LOW_IMAGERY` | "Lower-detail imagery." |
| `NO_FACES` | "Google found the building but no roof faces on it." |
| `PARTIAL_FACES` | "Google's roof faces cover N% of the building." |
| `NO_LAYERS` | "Google has no measuring photo for this spot" / "Google's measuring photo didn't load" |
| `NO_OUTLINE` | "Google's rooftop outline didn't load" / "Couldn't find this roof's outline" |
| `NO_HEIGHTS` | "Google's surface heights didn't load" |
| `ODD_LAYOUT` | "Google's files for this spot use a map layout this tool can't read" |
| `NO_FACE_SHAPES` | "Couldn't match Google's roof faces to the surface heights" |
| `SHARED_WALL` | "This roof joins a neighbour's." |
| `OUTLINE_SCALED` | "The traced roof edge doesn't match Google's building size" |
| `MOSTLY_FLAT` | "Mostly flat or low-slope roof." |
| `UNTRACED_FACES` | "Some roof faces could not be traced" |

New codes may be added later; a client treats a code it doesn't know like the text alone.

### New fields inside v1.2 objects

```jsonc
"place": { "address": "...", "lat": 0, "lng": 0, "precision": "ROOFTOP",   // v1.2, first and in this order
  "partialMatch": false,          // Google's partial_match: it matched only part of the address (false for a pin)
  "types": ["street_address"],    // Google's result types, at most 10 (["premise"], ["route"], ...); [] for a pin
  "roofDistanceM": 0 },           // m (0.1), plan distance from this point to the traced outline; 0 on the roof;
                                  //   null without an outline (200 answers only)
"photo": { "rgb": "...", "imageryDate": {}, "pixel": 0.1, "quality": "HIGH",            // v1.2
  "image": {                      // null: image=0, the color file failed or isn't UTM, or the JPEG would be over 1.5 MB
    "mime": "image/jpeg",
    "data": "<base64>",           // the JPEG, no "data:" prefix
    "width": 222, "height": 222,  // pixels
    "bounds": { "sw": { "lat": 0, "lng": 0 }, "ne": { "lat": 0, "lng": 0 } },  // the picture's outer edges, 7 places
    "metersPerPixel": 0.1 } },    // about 0.1 to 0.25 (3 places)
"edges": [ { /* v1.2 fields */ "onOutline": true, "outlineM": 12.192 } ]
```

- **photo.image** is Google's own color photo from the same data layers call as the mask and surface heights (the
  same capture, `photo.imageryDate`), so the outline, faces and edges sit on it; the Static Maps picture from
  `/api/satellite` is another product and can be 1 to 3 m off. Solar file ids expire after an hour, so the server
  draws it during the lookup. It is north up and linear in latitude and longitude: pixel (i, j)'s center is at
  `lng = sw.lng + (i + 0.5) × (ne.lng − sw.lng) / width`, `lat = ne.lat − (j + 0.5) × (ne.lat − sw.lat) / height`
  (row 0 at the north). Over a house lot Web Mercator is linear in latitude to well under a millimeter, so a Web
  Mercator map places it by `bounds` too. It covers the house's outline and Google's box, plus other buildings within
  10 m, with 5 m around, made square, then cut to the files (so a small house's picture can be narrower). Meters per
  pixel: the files' pixel, kept between 0.1 and 0.25 (lower-detail 0.5 m files are drawn at 0.25), and larger when the
  longest side would pass 1000 pixels. JPEG quality 80, stepped down to 65 and 50 while it is over 400 KB of base64.
- **edges[].outlineM** is the plan length of the edge that is on the outline (the drip edge seen from above), so the
  perimeter splits exactly into eaves and rakes: Σ `outlineM` by type. An edge between two faces has 0; a lower roof's
  eave under a higher one (the main eave over a porch) is not on the outline. `onOutline` = `outlineM × 2 > planM`.
  For each face, Σ `outlineM` of its one-face edges ≤ `attic.perimeterByFaceM[n]` (pieces under 0.5 m are dropped
  with their edges, as in v1.2).

### Errors

Every error answer is `{ "error": "<plain English>", "code": "<CODE>" }` (v1.3: `code`). A Solar "no roof data"
answer also carries the place, so a client can show the spot and offer tracing it:

```jsonc
{ "error": "Google has no roof data for this spot. ...", "code": "NO_ROOF_DATA",
  "place": { "address": "12 No Roof Rd, ...", "lat": 0, "lng": 0, "precision": "GEOMETRIC_CENTER", "partialMatch": false, "types": ["route"] } }
```

| status | code | when |
|---|---|---|
| 400 | `BAD_INPUT` | bad address, pin, overhang or `aroundM` |
| 401 | `NO_ACCESS` | partner key or access code missing or wrong |
| 404 | `ADDRESS_NOT_FOUND` | the geocode found nothing (in the US) |
| 404 | `NO_ROOF_DATA` | Solar has no building there (`place` included; a pin has `address: null`, `precision: "PIN"`) |
| 404 | `NOT_FOUND` | `/api/geotiff`: the file is gone |
| 429 | `BUSY` | Google's rate or daily limit |
| 500 | `NOT_CONFIGURED` | no `GOOGLE_MAPS_API_KEY` |
| 500 | `SERVER_ERROR` | anything unexpected |
| 400 / 502 | `GOOGLE_ERROR` | Google rejected the request (400) or failed (502) |
| 502 | `GOOGLE_REFUSED` | Google refused the key (API not turned on) |
| 502 | `GOOGLE_UNREACHABLE` | the network to Google failed |
| 504 | `TIMEOUT` | Google took longer than the deadline below |

### Deadline and a caller that goes away

- The server gives Google **45 s** from the start of the request (`TAKEOFF_DEADLINE_MS` in `api/takeoff.js`). Koala
  gives up after 55 s (`LOOKUP_TIMEOUT_MS`) and Vercel stops the function at 60 s (`vercel.json`), so the caller gets
  this server's answer, not its own timeout. If the geocode or the building lookup is still running at 45 s, the
  answer is 504 `TIMEOUT` ("Google took too long to answer. Try again in a minute."). If the files are still
  downloading, they are dropped and the answer is the v1.2 answer for files that didn't load (the usual warnings and
  codes), measured from what arrived. Measuring takes at most about 1.5 s after that (below).
- When the caller closes the connection (Koala's Stop, a closed phone), every Google call in flight is aborted, no
  further one is made, nothing is measured and nothing is sent (where the platform passes the disconnect on to the
  function).

### Behaviour changes

- The geocode is limited to the US (`components=country:US`): an address abroad is 404 `ADDRESS_NOT_FOUND` instead of
  a takeoff of a building abroad.
- `/api/satellite` asks Google for `format=jpg` and returns `image/jpeg` (3 to 5 times smaller than the PNG).
- The server downloads the color photo too (three GeoTIFFs in parallel instead of two), unless `image=0`.
- **Pixel size**: high-detail imagery keeps 0.1 m pixels at every radius (v1.2 dropped to 0.25 m past 40 m, so a
  browser could download the color photo through `/api/geotiff` under Vercel's 4.5 MB response limit). Files are at
  most 1200 × 1200 pixels (60 m at 0.1 m). So for a building whose box is over about 57 m across, `photo.pixel` is
  0.1 where it was 0.25 and its outline, faces and edges are measured from 6 times as many pixels. Measured on the
  mock: the 192 ft ranch (42 m, 840 × 840) answers in about 0.4 s once Google's files are in (2.4 s with the mock
  drawing them), 82 KB in all (78 KB of it the photo); a 60 m file with 30 faces reads in 0.25 s, measures in about
  1 s and draws its 1000 × 1000 photo (157 KB) in 0.3 s. The biggest files are about 1.4 M pixels (6 MB of surface
  heights and 4 MB of color, decoded); reading, measuring and drawing them took the whole Node process to a peak of
  263 MB (from 90 MB), against Vercel's 1 GB or more per function.
- `/api/geotiff?id=` (the v1.2 way to fetch `photo.rgb`; Koala doesn't use it) can be over Vercel's 4.5 MB limit for
  such a big building's color file at 0.1 m. Use `photo.image`.

### Mock sizes (npm run mock, v1.3, default parameters)

| house | answer | photo | photo pixels | m/px |
|---|---|---|---|---|
| 1 Gable Ln | 13 KB | 9 KB | 222 × 222 | 0.1 |
| 3 Cross Gable Ct | 22 KB | 14 KB | 267 × 267 | 0.1 |
| 4 Low Detail Dr | 6 KB | 3 KB | 103 × 102 | 0.25 |
| 6 Flat Roof Plaza | 41 KB | 30 KB | 416 × 416 | 0.1 |
| 9 Garage Ct | 19 KB | 15 KB | 291 × 277 | 0.1 |
| 10 Long Ranch Rd | 82 KB | 78 KB | 695 × 695 | 0.1 |

Real aerial photos compress less than the mock's smooth drawings (no real Google photo is used in the tests): the
60 m mock photo at 1000 × 1000 with ±20 levels of grain added was 313 KB of base64 at quality 80. Over 400 KB the
quality steps down to 65 and 50 (254 KB and 190 KB for a grainier one), and over 1.5 MB no picture is sent, so the
whole answer stays far under Vercel's 4.5 MB.
