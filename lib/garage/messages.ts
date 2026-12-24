// The ticker's messages, as the owner or the office types them: short, plain, and nothing a visitor
// should not read. The database checks the length and the number again, and its own cleaner
// (garage_clean_text) keeps a price, a phone number or an email off the screen whatever is saved. Pure.
import { isYmd } from '@/lib/jobs/dates';

export const MESSAGE_MAX_LENGTH = 90;
export const MESSAGE_MAX_COUNT = 10;
export const MESSAGE_PRIVATE = 'Visitors can see this screen, so please leave out prices, phone numbers and emails.';

/** Money, a phone number, an email or a door code (as garage_clean_text's 'message' kind has it). */
export function saysPrivate(message: string): boolean {
  // Every dash a phone or Word puts in is "-", and nothing invisible is between.
  const text = message.replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '').replace(/[\u2010-\u2015\u2212\ufe58\ufe63\uff0d]/g, '-').replace(/\s+/g, ' ');
  return (
    /[$€£]/.test(text) ||
    /\d[\d,]*\.\d{2}(?!\d)/.test(text) ||
    /\b\d[\d,]*\s*(dollars?|bucks|usd)\b/i.test(text) ||
    /\d([ ().-]{0,4}\d){6,}/.test(text) ||
    /\d{3}[\W_]{1,4}\d{3}[\W_]{1,4}\d{4}/.test(text) ||
    /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text) ||
    /(codes?|\bpin|\bcombo|\bcombination|\bpass\W?word|\block\W?box|\bkey\W?pad)(?![a-z]).{0,25}\d{3}/i.test(text) ||
    /\d{3,}\W+is\b\D{0,20}(codes?|\bpin|\bcombo|\bcombination|\bpass\W?word)\b/i.test(text) ||
    /\b(gate|alarm)\W{0,3}(is\W{0,3})?\d{3}/i.test(text)
  );
}

export type MessageInput = { ok: true; body: string; lastDay: string | null } | { ok: false; field: 'body' | 'last_day'; error: string };

export function readMessage(input: { body?: unknown; last_day?: unknown }, today: string): MessageInput {
  const body = String(input.body ?? '').replace(/\s+/g, ' ').trim();
  const lastDay = String(input.last_day ?? '').trim();
  if (!body) return { ok: false, field: 'body', error: 'Type a message first.' };
  if ([...body].length > MESSAGE_MAX_LENGTH) return { ok: false, field: 'body', error: `Keep it to ${MESSAGE_MAX_LENGTH} characters, so it reads well from across the garage.` };
  if (saysPrivate(body)) return { ok: false, field: 'body', error: MESSAGE_PRIVATE };
  if (lastDay && !isYmd(lastDay)) return { ok: false, field: 'last_day', error: 'Pick a day, or leave it empty.' };
  if (lastDay && lastDay < today) return { ok: false, field: 'last_day', error: 'That day has passed. Pick today or later, or leave it empty.' };
  return { ok: true, body, lastDay: lastDay || null };
}
