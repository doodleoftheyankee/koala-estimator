// The ticker's messages, as the owner or the office types them: short, plain, and nothing a visitor
// should not read. The database checks the length and the number again, and its own cleaner
// (garage_clean_text) keeps a price, a phone number or an email off the screen whatever is saved. Pure.
import { isYmd } from '@/lib/jobs/dates';

export const MESSAGE_MAX_LENGTH = 90;
export const MESSAGE_MAX_COUNT = 10;
export const MESSAGE_PRIVATE = 'Visitors can see this screen, so please leave out prices, phone numbers and emails.';

/** Money, a phone number, an email or a door code (as garage_clean_text's 'message' kind has it). */
export function saysPrivate(text: string): boolean {
  return (
    /[$€£]/.test(text) ||
    /\d[\d,]*\.\d{2}(?!\d)/.test(text) ||
    /\b\d[\d,]*\s*(dollars?|bucks|usd)\b/i.test(text) ||
    /\d([ ().-]{0,2}\d){6,}/.test(text) ||
    /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text) ||
    /\b(codes?|pin|combo|combination|passcode|password|lock\s?box|key\s?pad)\b\W{0,3}(is\W{0,3})?\d{3,}/i.test(text)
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
