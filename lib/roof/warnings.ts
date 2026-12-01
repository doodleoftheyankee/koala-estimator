// Roof Takeoff's English warnings (and error messages) as codes, in one place: the app decides by
// code instead of matching their wording here and there (the "lower-detail imagery" a blurry photo
// already says, a 404's "no roof data", the confidence reasons). Contract 1.3 sends the code with
// each warning (warningCodes) and error (code), with these same names, and the app goes by that;
// an answer without codes (v1.2, or a lookup saved before) is read from its wording, as before.
// Also this app's rewording of their sentences, which are written for Roof Takeoff's own page.
// Pure, and imports nothing, so lib/roof/lookup.ts, takeoff.ts and confidence.ts can all use it.

// ---------------------------------------------------------------------------------------------
// Roof Takeoff's warnings, as codes
// ---------------------------------------------------------------------------------------------

export const WARNING_CODES = [
  'NO_ROOF_DATA',
  'ADDRESS_NOT_FOUND',
  'LOW_IMAGERY',
  'NO_FACES',
  'PARTIAL_FACES',
  'NO_LAYERS',
  'NO_OUTLINE',
  'NO_HEIGHTS',
  'ODD_LAYOUT',
  'NO_FACE_SHAPES',
  'UNTRACED_FACES',
  'SHARED_WALL',
  'OUTLINE_SCALED',
  'MOSTLY_FLAT',
  'OTHER',
] as const;
/** What a Roof Takeoff warning (or error message) is about. OTHER: wording this app doesn't know. */
export type WarningCode = (typeof WARNING_CODES)[number];

/**
 * Roof Takeoff's wording for each code (api/takeoff.js and lib/google.js at contract v1.2), matched
 * loosely so the same sentence reworded by this app (koalaWording) still matches. The first match
 * wins: "no roof data" first, as the app's error mapping has always tested it on its own.
 */
const WARNING_RULES: ReadonlyArray<readonly [Exclude<WarningCode, 'OTHER'>, RegExp]> = [
  // "Google has no roof data for this spot. Tap the right roof on the image, or measure it from photos." (a 404)
  ['NO_ROOF_DATA', /no roof data/i],
  // "Google couldn't find that address. Check the spelling, or add the town and state." (a 404)
  ['ADDRESS_NOT_FOUND', /couldn't find that address/i],
  // "Lower-detail imagery. Check the pitch on site."
  ['LOW_IMAGERY', /^lower-detail imagery\b/i],
  // "Google found the building but no roof faces on it. Measure this one on site."
  ['NO_FACES', /no roof faces on it/i],
  // "Google's roof faces cover 83% of the building. The rest has no pitch data (often small or flat parts), so measure it on site."
  ['PARTIAL_FACES', /roof faces cover \d+% of the building/i],
  // "Google has no measuring photo for this spot, …" / "Google's measuring photo didn't load, …"
  ['NO_LAYERS', /no measuring photo|measuring photo didn't load/i],
  // "Google's rooftop outline didn't load, …" / "Couldn't find this roof's outline on Google's photo. …"
  ['NO_OUTLINE', /rooftop outline didn't load|couldn't find this roof's outline/i],
  // "Google's surface heights didn't load, so the face shapes and roof edges (ridges, valleys, eaves) aren't measured."
  ['NO_HEIGHTS', /surface heights didn't load/i],
  // "Google's files for this spot use a map layout this tool can't read, so some measurements are missing."
  ['ODD_LAYOUT', /map layout/i],
  // "Couldn't match Google's roof faces to the surface heights, so the edges aren't measured."
  ['NO_FACE_SHAPES', /couldn't match google's roof faces/i],
  // "Some roof faces could not be traced (trees or dormers). Edge lengths may be short."
  ['UNTRACED_FACES', /could not be traced/i],
  // "This roof joins a neighbour's. Only this building is measured; check the shared wall on site."
  ['SHARED_WALL', /joins a neighbou?r's/i],
  // "The traced roof edge doesn't match Google's building size, so the edge length is scaled. Check the attic floor on site."
  ['OUTLINE_SCALED', /edge length is scaled/i],
  // "Mostly flat or low-slope roof. Check whether there is an attic at all."
  ['MOSTLY_FLAT', /mostly flat or low-slope/i],
];

/** The code of one of Roof Takeoff's warnings or error messages (in its words or this app's). */
export function warningCode(text: string): WarningCode {
  for (const [code, re] of WARNING_RULES) if (re.test(text)) return code;
  return 'OTHER';
}

const KNOWN: ReadonlySet<string> = new Set(WARNING_CODES.filter((c) => c !== 'OTHER'));

/**
 * The code of a warning or error: the code Roof Takeoff sent with it (contract 1.3), or, with none
 * sent (v1.2) or one this app doesn't know, read from its wording ("a client treats a code it
 * doesn't know like the text alone").
 */
export function codeOf(sent: unknown, text: string): WarningCode {
  return typeof sent === 'string' && KNOWN.has(sent) ? (sent as WarningCode) : warningCode(text);
}

/**
 * Each warning with its code. `codes` are Roof Takeoff's (one per warning, in order) or the ones a
 * result kept; when they are missing or don't line up with the warnings, each is read from its words.
 */
export function codedWarnings(texts: readonly string[], codes?: readonly unknown[] | null): Array<{ code: WarningCode; text: string }> {
  const sent = codes && codes.length === texts.length ? codes : null;
  return texts.map((text, i) => ({ code: codeOf(sent?.[i], text), text }));
}

/**
 * Roof Takeoff's words are written for its own page (tap the image, measure from photos); this
 * says the same in terms of what this app has.
 */
export function koalaWording(text: string): string {
  return text
    .replace(/Tap the right roof on the (?:image|photo)(?:, or measure it from photos)?\.?/gi, 'Wrong house? Tap the right roof under the photo.')
    .replace(/measure (?:it|this one) from photos/gi, 'measure it by hand');
}
