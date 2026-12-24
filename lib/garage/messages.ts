// The ticker's messages, as the owner or the office types them: short, plain, and nothing a visitor
// should not read. The database checks the length and the number again, and its own cleaner
// (garage_clean_text) keeps a price, a phone number or an email off the screen whatever is saved. Pure.
import { isYmd } from '@/lib/jobs/dates';

export const MESSAGE_MAX_LENGTH = 90;
export const MESSAGE_MAX_COUNT = 10;
export const MESSAGE_PRIVATE = 'Visitors can see this screen, so please leave out prices, phone numbers, emails and door codes.';
export const MESSAGE_REFUSED = `${MESSAGE_PRIVATE} If it has none of those, a number in it reads like one: write a time as 12:30 PM and a date as 12/24/2026.`;

// Days and times, which are no price, phone number or code. The same list, in the same order, as in garage_clean_text.
const DAY = String.raw`(0?[1-9]|[12]\d|3[01])`;
const MONTH = String.raw`(0?[1-9]|1[0-2])`;
const MONTH_NAME = String.raw`(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)\.?`;
const HOUR = String.raw`(0?[1-9]|1[0-2])([:.][0-5]\d)?`;
const WHEN = [
  String.raw`(^|[^\d./-])20\d\d[-/.]${MONTH}[-/.]${DAY}(?!\d|[-/.]\d)`,
  String.raw`(^|[^\d./-])${MONTH}[-.]${DAY}[-.]20\d\d(?!\d|[-/.]\d)`,
  String.raw`(^|[^\d/])${MONTH}/${DAY}(/(20)?\d\d)?(?!\d|/\d)`,
  String.raw`(^|[^a-z])${MONTH_NAME}\s*${DAY}(st|nd|rd|th)?(\s*(-|to|and|&|through)\s*(${MONTH_NAME}\s*)?${DAY}(st|nd|rd|th)?)?(,?\s*20\d\d)?(?!\d)`,
  String.raw`(^|[^\d:.])${HOUR}(\s*(-|to)\s*${HOUR})?\s*([ap]\.?m(?![a-z])|o.?clock)`,
  String.raw`(^|[^\d:])([01]?\d|2[0-3]):[0-5]\d(?!\d|:\d)`,
  // "12.30" may be a price: a time only after these words, and never "12.30 each".
  String.raw`((^|[^a-z])(lunch|breakfast|dinner|meeting|training|closed?|closing|leave|leaving|back|here)[^\d.]{0,12}\s(at|by|until|till)\s+)(0?[1-9]|1[0-2])\.[0-5]\d(?!\d|\.\d|\s*(/|each|per|an?\s|dollars?|bucks|usd))`,
  String.raw`(^|[^\d.])\d\.\d{1,2}(?=[\s-]*stars?(?![a-z]))`,
].map((r) => new RegExp(r, 'gi'));
const DRESS_CODE = /(dress|zip)\W?codes?(?![a-z])/gi;
// Counts and years, and doors that open nothing: "150 bags at the side door" is no code.
const COUNTS = /(^|[^\d])\d[\d,]*\s*(%|(bags?|boards?|sq|sf|sqft|square|feet|foot|ft|cfm|jobs?|installs?|rolls?|houses?|homes?|miles?|people|pcs|pieces|lbs?|pounds|gallons?|sets?|hours?|hrs?|minutes?|mins?|days?|weeks?|years?|reviews?)(?![a-z]))|(^|[^a-z])in\s+20\d\d(?!\d)|blower\W?doors?|doors?\s+(hangers?|prizes?)/gi;
const CODE = String.raw`(codes?|\bpins?|\bcombos?|\bcombination|\bpass\W?word|\block\W?box|\bkey\W?(pad|box))(?![a-z])`;
const WAY_IN = String.raw`(${CODE}|\b(gates?|alarms?|doors?|entry|entrance|openers?|(pad|dead)?(locks?|bolts?))(?![a-z]))`;
/** Three digits or more, whatever stands between them: "4451", "4 4 5 1", "4-4-5-1". */
const DIGITS = String.raw`\d([\W_]{0,3}\d){2,}`;
/** "Gate code 44", "PIN is now 4 4": right after the word, two digits are enough. */
const CODE_IS = new RegExp(String.raw`${CODE}(\W+(is|are|was|now|set|changed|to|the|new|still|use))*\W*\d[\W_]{0,3}\d`, 'i');
const NEAR_WAY_IN = new RegExp(`${WAY_IN}.{0,25}${DIGITS}|${DIGITS}\\W.{0,25}${WAY_IN}`, 'i');

/** What the garage, a safe or a door opens with: "Garage 4451", "Safe is 4451", "Use 4451 to get in". */
const OPENS_WITH = [
  String.raw`\b(garage|safe|opens?|unlocks?|enter)(?![a-z])(\W+(is|are|was|now|set|changed|to|the|new|still|uses?|using|with|w|by))*\W*${DIGITS}`,
  String.raw`\bto\s+(open|unlock|enter|get\s+in(to|side)?)(?![a-z])\W+(\w+\W+){0,2}${DIGITS}`,
  String.raw`${DIGITS}\W+(opens?|unlocks?)(?![a-z])`,
  String.raw`${DIGITS}\W+(\w+\W+)?to\s+(open|unlock|enter|get\s+in(to|side)?)(?![a-z])`,
  String.raw`${DIGITS}\W+((is|for|to)\W+(the\W+)?(garage|safe)(?![a-z])|(garage|safe)\W*$)`,
].map((r) => new RegExp(r, 'i'));

/** Money, a phone number, an email or a door code (as garage_clean_text's 'message' kind has it). */
export function saysPrivate(message: string): boolean {
  // Every dash a phone or Word puts in is "-", and nothing invisible is between.
  const typed = message
    .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/[\u2010-\u2015\u2212\ufe58\ufe63\uff0d]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(DRESS_CODE, 'dress');
  const text = WHEN.reduce((t, when) => t.replace(when, '$1 then '), typed);
  return (
    /[$€£]/.test(text) ||
    /\d[\d,]*\.\d{2}(?!\d)/.test(text) ||
    /\b\d[\d,]*\s*(dollars?|bucks|usd)\b/i.test(typed) ||
    /\d([ ().-]{0,4}\d){6,}/.test(text) ||
    /\d{3}[\W_]{1,4}\d{3}[\W_]{1,4}\d{4}/.test(text) ||
    /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(typed) ||
    CODE_IS.test(typed) ||
    [NEAR_WAY_IN, ...OPENS_WITH].some((r) => r.test(text.replace(COUNTS, ' some ')))
  );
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
