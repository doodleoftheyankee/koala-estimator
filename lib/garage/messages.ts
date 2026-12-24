// The ticker's messages, as the owner or the office types them: short, plain, and nothing a visitor
// should not read. The database checks the length and the number again, and its own cleaner
// (garage_clean_text) keeps a price, a phone number or an email off the screen whatever is saved. Pure.
import { isYmd } from '@/lib/jobs/dates';

export const MESSAGE_MAX_LENGTH = 90;
export const MESSAGE_MAX_COUNT = 10;
export const MESSAGE_PRIVATE = 'Visitors can see this screen, so please leave out prices, phone numbers, emails and door codes.';
export const MESSAGE_REFUSED = `${MESSAGE_PRIVATE} If it has none of those, a number near a word like door, gate, lock or code reads like one: say what the number is (12:30 PM, 12/24/2026, truck 205, 40 bags) or leave it out.`;
/** Beside a saved message the TV leaves out. */
export const MESSAGE_HIDDEN = 'It reads like a price, a phone number, an email or a code. Remove it, then add it in other words.';

// The rules are lists of patterns, word for word the ones in garage_clean_text's 'message' part (the last
// migration that replaces it): screen.test.ts compares the two, and corpus.json holds both to one list of
// messages. They are written in Postgres's way: \m and \M are the start and the end of a word.
/** Named pieces of the patterns below, each put in where its <name> stands. */
export const PARTS: ReadonlyArray<readonly [name: string, pattern: string]> = [
  ['<day>', String.raw`(0?[1-9]|[12]\d|3[01])`],
  ['<month>', String.raw`(0?[1-9]|1[0-2])`],
  ['<named>', String.raw`(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)\.?`],
  ['<hour>', String.raw`(0?[1-9]|1[0-2])([:.][0-5]\d)?`],
  // A number that ends here, and is not the start of a longer one ("302-555-0142").
  ['<end>', String.raw`(?!\d|[-./]\d)`],
  // Three digits or more, whatever stands between them: "4451", "4 4 5 1", "4-4-5-1".
  ['<digits>', String.raw`\d([\W_]{0,3}\d){2,}`],
  ['<code>', String.raw`(codes?|\mpins?|\mcombos?|\mcombination|\mpass\W?word|\mlock\W?box|\mkey\W?(pad|box))(?![a-z])`],
  ['<wayin>', String.raw`\m(gates?|alarms?|doors?|entry|entrance|openers?|(pad|dead)?(locks?|bolts?))(?![a-z])`],
  ['<opens>', String.raw`(opens?|unlocks?|disarms?|enter|(get|let)(s|ting)?\s+([a-z]+\s+){0,2}in(to|side)?)(?![a-z])`],
  ['<is>', String.raw`(\W+(is|are|was|will\s+be|now|set|changed\s+to|to|the|new|still|uses?|using|with|w|by|at))*\W*`],
];
/** No code to get in: these words go first. */
export const NO_CODE = String.raw`(dress|zip|energy|iecc)\W?codes?(?![a-z])|\mqr\W?codes?(?![a-z]|\W+(is\W+)?\d{3})`;
/** Refused as it is typed: right after "code" or "PIN" two digits are enough, and a date may be a combination. */
export const REFUSED_TYPED = [
  String.raw`<code><is>\d[\W_]{0,3}\d`,
  String.raw`\m(safe|(pad)?lock)\s*(is|:|=)\W*\d\d?\W\d\d?\W\d\d?(?!\d)`,
  String.raw`\m\d[\d,]*\s*(dollars?|bucks|usd)\M`,
  String.raw`\d{3}[\W_]{1,4}\d{3}[\W_]{1,4}\d{4}`,
  String.raw`[^\s@]+@[^\s@]+\.[a-z]{2,}`,
];
/** Numbers that are no price, phone number or code: they are taken out before the rest is looked at. */
export const ORDINARY = [
  // Days: 2026-12-24, 12-24-2026, "here 12-29-26", 12/24, 12/24/26, Dec 24-26 2026, 24 Dec 2026.
  String.raw`(?<![\d./-])20\d\d[-/.]<month>[-/.]<day>(?!\d|[-/.]\d)`,
  String.raw`(?<![\d./-])<month>[-.]<day>[-.]20\d\d(?!\d|[-/.]\d)`,
  String.raw`\m(here|closed|due|back)\s+<month>-<day>-\d\d<end>`,
  String.raw`(?<![\d/])<month>/<day>(/(20)?\d\d)?(?!\d|/\d)`,
  String.raw`(?<![a-z])<named>\s*<day>(st|nd|rd|th)?(\s*(-|to|and|&|through)\s*(<named>\s*)?<day>(st|nd|rd|th)?)?(,?\s*20\d\d)?(?!\d)`,
  String.raw`(?<!\d)<day>\s+<named>(,?\s*20\d\d)?(?![a-z\d])`,
  // Times: 7 AM, 5:30, 9-11, 8-430, "at 1730", "back by 3.30" (never "12.30 each"), 24/7.
  String.raw`(?<![\d:.])<hour>(\s*(-|to)\s*<hour>)?\s*([ap]\.?m(?![a-z])|o.?clock)`,
  String.raw`(?<![\d:])([01]?\d|2[0-3]):[0-5]\d(?!\d|:\d)`,
  String.raw`(?<![\d:./-])(?<!\mis\s)<month>([:.]?(00|15|30|45))?-<month>([:.]?(00|15|30|45))?(?!\d|[-/.:]\d)`,
  String.raw`\m(at|by|until|till|from|after|before)\s+([01]?\d|2[0-3])[0-5]\d<end>`,
  String.raw`\m(lunch|breakfast|dinner|meeting|training|closed?|closing|leave|leaving|back|here)[^\d.]{0,12}\s(at|by|until|till)\s+(0?[1-9]|1[0-2])\.[0-5]\d(?!\d|\.\d|\s*(/|each|per|an?\s|dollars?|bucks|usd))`,
  String.raw`(?<!\d)24/7(/365)?(?!\d)`,
  // Counts: 1,200 bags, 104 open jobs, 150 door sweeps, "knocked on 1,000 doors", 4.9 stars.
  String.raw`(?<![\d.])\d\.\d{1,2}[\s-]*stars?(?![a-z])`,
  String.raw`(?<!\d)\d[\d,]*\s*(%|((open|new|more|full|empty|garage|attic|cellulose|fiberglass|foam|vent)\s+)?(bags?|boards?|box(es)?|baffles?|bales?|chutes?|cans?|tubes?|sq|sf|sqft|square|feet|foot|ft|cfm|jobs?|installs?|rolls?|batts?|houses?|homes?|ceilings?|miles?|people|pcs|pieces|lbs?|pounds|gallons?|hours?|hrs?|minutes?|mins?|days?|weeks?|years?|reviews?)(?![a-z]))`,
  String.raw`(?<!\d)(\d{1,3},\d{3}|\d[05]00|\d{1,3})\s+((attic|garage|side|front|back|access|new|old|more)\s+)?doors(?![a-z])`,
  String.raw`(?<!\d)(\d[\d,]*\s+)?doors?\s+(sweeps?|hangers?|prizes?|counts?|knocking)|blower\W?doors?|\mknock\w*\s+(on\s+)?([\w,]+\s+)?doors(?![a-z])|\mdoors\s+knocked(?![a-z])|\mopen\s+jobs(?![a-z])`,
  // Years, numbers with a name of their own, and a house in its street.
  String.raw`\m(in|since|year|we\s+open|christmas|thanksgiving|easter|spring|summer|fall|winter|season)\s+20\d\d<end>|(?<!\d)20\d\d\s+(building|energy|residential|fire|iecc|season|calendars?|goals?)(?![a-z])`,
  String.raw`\m((trucks?|van|route|rte?|room|rm|form|osha|rack|bay|us|i|de|sr)\W{0,2}\d{1,4}|trailer\W{0,2}\d{1,3})<end>|\m401\s?k(?![a-z])|\m(call|dial)\s+911<end>`,
  String.raw`(?<!\d)(?<!\d[\W_]{1,3})(?<!\m(gates?|alarms?|doors?|locks?|bolts?|safe|shed|entry|entrance|keypad|openers?)[\W_]{0,3}(is[\W_]{1,3})?)\d{1,5}(\s+(?!(is|are|was|for|at|to|the|on|in|by|and|opens?|unlocks?|gets?|lets?|works?|side|front|back|rear|main|doors?|gates?|garage|alarm|shed|shop|lock|codes?|safe)\M)([a-z][a-z.]*|\d+(st|nd|rd|th))){1,3}\s+(street|st|road|rd|avenue|ave|lane|ln|drive|dr|court|ct|circle|cir|terrace|trail|trl|boulevard|blvd|pike|highway|hwy|parkway|pkwy)(?![a-z])`,
];
/** Refused in what is left. */
export const REFUSED = [
  // Money, and a phone number of seven digits or more.
  String.raw`\d[\d,]*\.\d{2}(?!\d)`,
  String.raw`\d([ ().-]{0,4}\d){6,}`,
  String.raw`\m(balance|paid|pays?|owe[sd]?|price|cost|bonus|deposit|total)(?![a-z])(\W+(is|of|was|now|due))*\W*\d[\d,]{2,}|\mjob:\s*\d{4}`,
  // After "code", "PIN" or "combination" however far on; within a few words of a gate, a door or an alarm.
  String.raw`<code>.*<digits>|<digits>\W.{0,25}<code>`,
  String.raw`<wayin>.{0,25}<digits>|<digits>\W.{0,25}<wayin>|\m(front|back|side|rear)\s+(door|gate)\W*\d\d\W*$`,
  // What opens a place: "Safe is 4451", "Use 4451 to get in", "4451 gets you in", "Disarm with 4451".
  String.raw`\m(garage|safe|shed|shop|trailer|container|access|security\s+system|opens?|unlocks?|enter)(?![a-z])<is><digits>`,
  String.raw`\m(to\s+(open|unlock|enter)|disarm|unlock|(get|let)(s|ting)?\s+([a-z]+\s+){0,2}in(to|side)?)(?![a-z]).{0,25}<digits>`,
  String.raw`<digits>\W+(\w+\W+)?(to\W+)?<opens>|<digits>\W+((is|for|to)\W+(the\W+)?(garage|safe|shed|trailer|container)(?![a-z])|(garage|safe)\W*$)`,
  String.raw`\mkeys?\s+((is|are|kept|left|hidden|stays?)\s+)*(under|behind|beneath)(?![a-z])`,
  String.raw`\m(pass\W?word|wi\W?fi)(\W+(is|now|guest|pass|pwd?|login))*\W*\S*\d|\m(pass\W?word|wi\W?fi\W+(pass|pwd?))\s*(is\M|:|=)\W*(?!(on|in|at|with|by|down|new|not|now|changed|changing|expired|needed|required|the)\M)[a-z\d]`,
];

const whole = (pattern: string) => PARTS.reduceRight((p, [name, part]) => p.replaceAll(name, part), pattern).replace(/\\[mM]/g, String.raw`\b`);
const anyOf = (patterns: readonly string[], flags: string) => new RegExp(patterns.map(whole).join('|'), flags);
const [noCode, refusedTyped, ordinary, refused] = [anyOf([NO_CODE], 'gi'), anyOf(REFUSED_TYPED, 'i'), anyOf(ORDINARY, 'gi'), anyOf(REFUSED, 'i')];

/** Money, a phone number, an email or how to get in (as garage_clean_text's 'message' kind has it). */
export function saysPrivate(message: string): boolean {
  // Every dash a phone or Word puts in is "-", and nothing invisible is between.
  const typed = message
    .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/[\u2010-\u2015\u2212\ufe58\ufe63\uff0d]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(noCode, 'dress');
  return /[$€£]/.test(typed) || refusedTyped.test(typed) || refused.test(typed.replace(ordinary, ' some '));
}

export type MessageInput = { ok: true; body: string; lastDay: string | null } | { ok: false; field: 'body' | 'last_day'; error: string };

export function readMessage(input: { body?: unknown; last_day?: unknown }, today: string): MessageInput {
  const body = String(input.body ?? '').replace(/\s+/g, ' ').trim();
  const lastDay = String(input.last_day ?? '').trim();
  if (!body) return { ok: false, field: 'body', error: 'Type a message first.' };
  if ([...body].length > MESSAGE_MAX_LENGTH) return { ok: false, field: 'body', error: `Keep it to ${MESSAGE_MAX_LENGTH} characters, so it reads well from across the garage.` };
  if (saysPrivate(body)) return { ok: false, field: 'body', error: MESSAGE_REFUSED };
  if (lastDay && !isYmd(lastDay)) return { ok: false, field: 'last_day', error: 'Pick a day, or leave it empty.' };
  if (lastDay && lastDay < today) return { ok: false, field: 'last_day', error: 'That day has passed. Pick today or later, or leave it empty.' };
  return { ok: true, body, lastDay: lastDay || null };
}
