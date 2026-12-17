// The scope sold in ServiceMinder as a crew reads it (crew_serviceminder_scope_view, then the crew
// app): each line's part, how much, and what to do. Its words never carry an amount: a line's price
// reaches the crew in its own field (the customer's prices, lib/jobs/crewPrices.ts). The view takes
// amounts out of the words first (serviceminder_crew_text); every text goes through the same rule
// again here, on the server and on the phone: an amount with cents ("2700.00", "-1,100.00") taken
// out, then the app's price stripper (lib/jobs/crew.ts withoutPrices: a $ amount, a bracketed note
// with a $ in it). How much comes from the line's words when they say it ("1050SQFT", "130 LNFT",
// "2 bags"), else from its quantity when that is more than one. Pure; works on the phone.
import { num } from '@/lib/format';
import { isScopeWork, scopeWords, type SoldScopeLine } from '@/lib/jobs/crew';

// The crew app's wire format (lib/jobs/crew.ts) holds the rule itself, so the two never part.
export { scopeWords, type SoldScopeLine };

const UNITS: ReadonlyArray<[RegExp, string]> = [
  [/^(sq\.?\s*f(ee|oo)?t|sqft|sf|square\s*f(ee|oo)t)$/i, 'sq ft'],
  [/^(ln\.?\s*f(ee|oo)?t|lnft|lin\.?\s*f(ee|oo)?t|linft|lf|linear\s*f(ee|oo)t)$/i, 'linear ft'],
  [/^(bd\.?\s*f(ee|oo)?t|bdft|board\s*f(ee|oo)t)$/i, 'board ft'],
  [/^bags?$/i, 'bags'],
  [/^rolls?$/i, 'rolls'],
  [/^sets?$/i, 'sets'],
];

export const QUANTITY_IN_WORDS =
  /(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(sq\.?\s*f(?:ee|oo)?t|sqft|sf|square\s*f(?:ee|oo)t|ln\.?\s*f(?:ee|oo)?t|lnft|lin\.?\s*f(?:ee|oo)?t|linft|lf|linear\s*f(?:ee|oo)t|bd\.?\s*f(?:ee|oo)?t|bdft|board\s*f(?:ee|oo)t|bags?|rolls?|sets?)(?![a-z])/i;

/** The first quantity with a unit in the words ("1050SQFT" is 1050 sq ft), or null. */
export function quantityInWords(t: string | null | undefined): { value: number; unit: string } | null {
  if (!t) return null;
  const m = QUANTITY_IN_WORDS.exec(t);
  if (!m) return null;
  const value = Number(m[1]!.replace(/,/g, ''));
  const unit = UNITS.find(([re]) => re.test(m[2]!.replace(/\s+/g, ' ').trim()))?.[1];
  return Number.isFinite(value) && value > 0 && unit ? { value, unit } : null;
}

/** How much, for the crew: "1,050 sq ft" from the words, else the line's quantity when more than one ("3"); null when neither says. */
export function scopeQuantity(l: { quantity: number | null; description: string | null }): string | null {
  const w = quantityInWords(l.description);
  if (w) return `${num(w.value, 2)} ${w.unit}`;
  if (l.quantity !== null && Number.isFinite(l.quantity) && l.quantity > 0 && l.quantity !== 1) return num(l.quantity, 2);
  return null;
}

/**
 * The items of work for a job card's line, each once: never what a change order took off, nor its note
 * beside the work, nor a line about money (a rebate, a discount) or a line of work taken off.
 */
export function scopeParts(lines: readonly SoldScopeLine[]): string[] {
  return [...new Set(lines.filter((l) => !l.takenOff && !l.changed && (l.kind === undefined || l.kind === 'work')).map((l) => l.part).filter(Boolean))];
}

/**
 * The sold scope in words, for a crew phone still on an app that does not show it (its notes): one
 * line per item, "Fiberglass: 1,050 sq ft. Install fiberglass blown-in ...". Null with none.
 */
export function scopeSummary(lines: readonly SoldScopeLine[]): string | null {
  const work = lines.filter(isScopeWork);
  if (!work.length) return null;
  const each = work.map((l) => {
    const qty = scopeQuantity(l);
    return `- ${[l.part, qty].filter(Boolean).join(': ')}${l.description ? `. ${l.description}` : ''}`;
  });
  return ['Scope sold in ServiceMinder:', ...each].join('\n');
}
