// Business settings (app_settings) as the admin UI sees them: labels, input kinds, and the
// parser that turns a submitted form into jsonb values. Pure, so it is unit-tested.
import { z } from 'zod';
import { QUOTE_PREFIX_PATTERN } from '@/lib/quotes/model';
import { parseWisetackLink, WISETACK_SETTING } from '@/lib/quotes/wisetack';
import { alwaysBringFromText } from '@/lib/jobs/loadList';
import {
  booleanField,
  fractionToPercent,
  issuesMessage,
  numberField,
  optionalTextField,
  percentField,
  textField,
  uuidField,
  type Json,
} from './forms';

export type SettingKind = 'percent' | 'number' | 'integer' | 'money' | 'boolean' | 'text' | 'textarea' | 'crew';

export interface ScalarSetting {
  key: string;
  label: string;
  kind: SettingKind;
  hint?: string;
  /** Input bounds in the units shown (percent for percent settings). */
  min?: number;
  max?: number;
  step?: string;
}

/** Scalar settings, grouped as they appear on the page. */
export const SETTING_GROUPS: ReadonlyArray<{ id: string; title: string; settings: ReadonlyArray<ScalarSetting> }> = [
  // The quote text (warranty, terms) and the branding are on the Business profile page
  // (app/admin/business), with the rest of what every quote prints.
  {
    id: 'margins',
    title: 'Margins and overhead',
    settings: [
      { key: 'overhead_pct', label: 'Overhead', kind: 'percent', hint: '% of direct cost (0–300%)', min: 0, max: 300 },
      { key: 'target_margin_pct', label: 'Target net margin (after overhead)', kind: 'percent', hint: 'What is left of the price after direct cost and overhead (0–95%)', min: 0, max: 95 },
      { key: 'floor_margin_pct', label: 'Floor margin', kind: 'percent', hint: 'Net, after overhead. Only the owner can go below it', min: 0, max: 95 },
      { key: 'ceiling_margin_pct', label: 'Ceiling margin', kind: 'percent', hint: 'Net, after overhead. Upper bound for the price optimizer', min: 0, max: 95 },
      { key: 'estimator_override_limit_pct', label: 'Estimator override limit', kind: 'percent', hint: 'Max price change an estimator can make alone', min: 0, max: 100 },
      { key: 'deviation_threshold', label: 'Deviation flag threshold', kind: 'percent', hint: 'Flag estimates this far from the model', min: 0, max: 100 },
    ],
  },
  {
    id: 'operations',
    title: 'Prices and operations',
    settings: [
      { key: 'minimum_job_price', label: 'Minimum job price', kind: 'money', hint: '$ per job', min: 0, step: '1' },
      { key: 'price_rounding', label: 'Price rounding', kind: 'money', hint: 'Round customer prices up to the nearest $', min: 0, step: '1' },
      { key: 'productive_hours_per_day', label: 'Productive hours per day', kind: 'number', hint: 'Per crew member (up to 24)', min: 0, max: 24, step: '0.25' },
      { key: 'vehicle_cost_per_trip', label: 'Vehicle cost per trip', kind: 'money', hint: '$ per crew-day trip (rig, fuel)', min: 0 },
      { key: 'disposal_cost_per_sqft', label: 'Disposal cost per sq ft', kind: 'money', hint: '$ per sq ft of removal', min: 0 },
      { key: 'quote_valid_days', label: 'Quote valid for (days)', kind: 'integer', min: 1, max: 365, step: '1' },
      { key: 'estimators_see_costs', label: 'Estimators see costs and margin', kind: 'boolean' },
      { key: 'default_crew_id', label: 'Default crew', kind: 'crew', hint: 'Used when an estimate does not pick a crew' },
      { key: 'shop_address', label: 'Shop address', kind: 'text', hint: 'Origin for drive-time estimates' },
    ],
  },
];

/**
 * What a target net margin means in gross terms (L10, OD9): the engine prices direct cost x
 * (1 + overhead) / (1 - margin), so the margin is what is left after overhead, not a gross margin.
 * At 63% overhead a 15% net margin is about a 48% gross margin (1.92 times direct cost); typing the
 * usual 48% gross figure here would price every quote about 63% too high. Null for values the
 * engine refuses. The stored value is unchanged (a fraction, as before).
 */
export function marginPreview(overheadPct: number, netMarginPct: number): { grossMarginPct: number; multiple: number; text: string } | null {
  if (!Number.isFinite(overheadPct) || !Number.isFinite(netMarginPct) || overheadPct < 0 || netMarginPct < 0 || netMarginPct >= 0.95) return null;
  const multiple = (1 + overheadPct) / (1 - netMarginPct);
  const grossMarginPct = 1 - 1 / multiple;
  const pct0 = (x: number) => `${Math.round(x * 100)}%`;
  return {
    multiple,
    grossMarginPct,
    text: `With ${pct0(overheadPct)} overhead, a ${pct0(netMarginPct)} net margin is about a ${pct0(grossMarginPct)} gross margin: prices are ${multiple.toFixed(2)} times the direct job cost.`,
  };
}

/**
 * The optional business profile's own settings (app/admin/business), besides the branding fields.
 * There is no town or state here: new estimates start in the shop address's town and state, and
 * the signing sentence names the property's state (OD14).
 */
export const PROFILE_SETTINGS: ReadonlyArray<ScalarSetting> = [
  { key: 'quote_number_prefix', label: 'Quote number prefix', kind: 'text' },
  { key: 'warranty_text', label: 'Warranty', kind: 'textarea', hint: 'Printed on every quote and its PDF' },
  { key: 'quote_terms', label: 'Terms', kind: 'textarea', hint: 'Printed on every quote and its PDF' },
  { key: WISETACK_SETTING, label: 'Wisetack link', kind: 'text', hint: 'Optional. Open quotes show a "Check your rate with Wisetack" button that opens it' },
];

export const BRANDING_FIELDS = [
  { key: 'company', label: 'Company name', type: 'text' },
  { key: 'license', label: 'License number', type: 'text' },
  { key: 'phone', label: 'Phone', type: 'tel' },
  { key: 'email', label: 'Email', type: 'email' },
  { key: 'website', label: 'Website', type: 'url' },
  { key: 'primary_color', label: 'Primary color', type: 'text' },
] as const;

/** Readable names, used as the description when a "PLACEHOLDER — ..." description is cleared. */
export const SETTING_LABELS: Record<string, string> = {
  ...Object.fromEntries(SETTING_GROUPS.flatMap((g) => g.settings.map((s) => [s.key, s.label]))),
  ...Object.fromEntries(PROFILE_SETTINGS.map((s) => [s.key, s.label])),
  financing: 'Financing partner and terms',
  branding: 'Quote PDF branding',
  load_list: 'Load list: what every crew brings to every job',
};

// ---------------------------------------------------------------------------
// Per-key validators (form strings -> jsonb value)
// ---------------------------------------------------------------------------

const scalarSchemas: Record<string, z.ZodType<Json>> = {
  overhead_pct: percentField('Overhead', { min: 0, max: 300 }),
  target_margin_pct: percentField('Target net margin', { min: 0, lt: 95 }),
  floor_margin_pct: percentField('Floor margin', { min: 0, max: 95 }),
  ceiling_margin_pct: percentField('Ceiling margin', { min: 0, max: 95 }),
  estimator_override_limit_pct: percentField('Estimator override limit', { min: 0, max: 100 }),
  deviation_threshold: percentField('Deviation threshold', { gt: 0, max: 100 }),
  minimum_job_price: numberField('Minimum job price', { min: 0, max: 1_000_000 }),
  price_rounding: numberField('Price rounding', { min: 0, max: 10_000 }),
  productive_hours_per_day: numberField('Productive hours per day', { gt: 0, max: 24 }),
  vehicle_cost_per_trip: numberField('Vehicle cost per trip', { min: 0, max: 100_000 }),
  disposal_cost_per_sqft: numberField('Disposal cost per sq ft', { min: 0, max: 1_000 }),
  quote_valid_days: numberField('Quote valid days', { min: 1, max: 365, integer: true }),
  estimators_see_costs: booleanField,
  default_crew_id: uuidField('Default crew'),
  shop_address: textField('Shop address', 300),
  quote_terms: textField('Quote terms', 10_000),
  warranty_text: textField('Warranty', 10_000),
  // The optional business profile (lib/quotes/profile.ts).
  quote_number_prefix: textField('Quote number prefix', 6)
    .transform((v) => v.toUpperCase())
    .refine((v) => QUOTE_PREFIX_PATTERN.test(v), 'Quote number prefix must be 1 to 6 letters or digits'),
  // The franchise's Wisetack link (lib/quotes/wisetack.ts): an https:// address, or empty for none.
  [WISETACK_SETTING]: z.string().transform((raw, ctx) => {
    const r = parseWisetackLink(raw);
    if (r.ok) return r.value;
    ctx.addIssue({ code: 'custom', message: r.error });
    return z.NEVER;
  }),
};

const financingSchema = z.object({
  provider: optionalTextField('Financing provider', 100),
  apr: percentField('Financing APR', { min: 0, lt: 100 }),
  term_months: numberField('Financing term', { gt: 0, max: 360, integer: true }),
  show: booleanField,
});

const colorField = optionalTextField('Primary color', 7).pipe(
  z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Primary color must look like #0f766e')
    .nullable(),
);

const brandingSchema = z.object({
  company: textField('Company name', 200),
  license: optionalTextField('License number', 100),
  phone: optionalTextField('Phone', 50),
  email: optionalTextField('Email', 200).pipe(z.email('Branding email is not a valid email').nullable()),
  website: optionalTextField('Website', 300),
  primary_color: colorField,
});

/** Keys this form can write, in the order they are saved. */
export const EDITABLE_SETTING_KEYS = [...Object.keys(scalarSchemas), 'financing', 'branding', 'load_list'] as const;

/** The Pricing page's always-bring box: one item per line (lib/jobs/loadList.ts). */
export const ALWAYS_BRING_FIELD = 'load_list.always_bring';

function subObject(obj: Record<string, string>, prefix: string): Record<string, string> | null {
  const entries = Object.entries(obj).filter(([k]) => k.startsWith(`${prefix}.`));
  if (entries.length === 0) return null;
  return Object.fromEntries(entries.map(([k, v]) => [k.slice(prefix.length + 1), v]));
}

export type ParsedSettings = { ok: true; values: Record<string, Json> } | { ok: false; error: string };

/**
 * Parses the settings present in a submitted form. Scalar keys are submitted by their
 * own name; financing and branding as "financing.apr", "branding.company", etc. Keys
 * that are not in the form are left out, so each card on the page can save on its own.
 */
export function parseSettingsForm(obj: Record<string, string>): ParsedSettings {
  const values: Record<string, Json> = {};
  const errors: string[] = [];

  for (const [key, schema] of Object.entries(scalarSchemas)) {
    if (!(key in obj)) continue;
    const r = schema.safeParse(obj[key]);
    if (r.success) values[key] = r.data;
    else errors.push(issuesMessage(r.error));
  }

  const fin = subObject(obj, 'financing');
  if (fin) {
    const r = financingSchema.safeParse(fin);
    if (r.success) values.financing = r.data;
    else errors.push(issuesMessage(r.error));
  }

  const brand = subObject(obj, 'branding');
  if (brand) {
    const r = brandingSchema.safeParse(brand);
    if (r.success) values.branding = r.data;
    else errors.push(issuesMessage(r.error));
  }

  if (ALWAYS_BRING_FIELD in obj) {
    const r = alwaysBringFromText(obj[ALWAYS_BRING_FIELD] ?? '');
    if (r.ok) values.load_list = { always_bring: r.items };
    else errors.push(r.error);
  }

  if (errors.length) return { ok: false, error: errors.join(' · ') };
  if (Object.keys(values).length === 0) return { ok: false, error: 'Nothing to save.' };
  return { ok: true, values };
}

/**
 * Rules that span several settings and that the pricing engine's own validation does not
 * check. `merged` is the current settings with the new values applied.
 */
export function crossCheckSettings(merged: Record<string, unknown>): string | null {
  const n = (k: string) => Number(merged[k]);
  if (Number.isFinite(n('ceiling_margin_pct')) && Number.isFinite(n('target_margin_pct')) && n('ceiling_margin_pct') < n('target_margin_pct')) {
    return 'Ceiling margin must be at least the target margin.';
  }
  if (Number.isFinite(n('floor_margin_pct')) && Number.isFinite(n('target_margin_pct')) && n('floor_margin_pct') > n('target_margin_pct')) {
    return 'Floor margin must not be above the target margin.';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Reading values for display
// ---------------------------------------------------------------------------

export type SettingsMap = Record<string, unknown>;

export function toSettingsMap(rows: ReadonlyArray<{ key: string; value: unknown }>): SettingsMap {
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

/** The value to put in an input's defaultValue (percent settings shown as percentages). */
export function displayValue(map: SettingsMap, setting: ScalarSetting): string {
  const v = map[setting.key];
  if (v === null || v === undefined) return '';
  if (setting.kind === 'percent') {
    const num = Number(v);
    return Number.isFinite(num) ? String(fractionToPercent(num)) : '';
  }
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  return '';
}

export function settingBool(map: SettingsMap, key: string): boolean {
  const v = map[key];
  return v === true || v === 'true';
}

export function settingObject(map: SettingsMap, key: string): Record<string, unknown> {
  const v = map[key];
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** A field of an object setting as input text ('' for null/missing). */
export function objectFieldText(obj: Record<string, unknown>, key: string): string {
  const v = obj[key];
  return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
}
