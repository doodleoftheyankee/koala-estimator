// What measured work costs the business today: Koala's own pricing engine and the live Pricing numbers
// (materials, hours per unit, waste, setup, truck, disposal), with crews at Quote check's average an
// hour. No overhead, no profit and no minimum job price: the owner left them out of this check
// (docs/quote-check.md). Setup is counted once for each kind of work and the drive once for a job.
// Nothing here writes a setting or changes the bundle it is given. Pure.
import { money, priceEstimate, PricingConfigError, type PricingBundle, type PricingSnapshot, type ProductUnit } from '@/lib/pricing';
import { jobTravel, pickCrew } from '@/lib/pricing/engine';
import { num } from '@/lib/format';
import type { Problem, QuoteCheckSettings, WorkReading } from './types';

/** How hard the work is taken to be to reach: what a new estimate in Koala starts at. */
export const ACCESS = 'moderate' as const;

export interface LineCost {
  sqft: number;
  materials: number;
  /** "Blown fiberglass bag: 43 bags"; null with no material (removal). */
  materialText: string | null;
  hours: number;
  labor: number;
  disposal: number;
  total: number;
  /** Said on the line: "Priced as R-21 batts, the nearest size in Pricing." */
  note: string | null;
}

export interface JobCost {
  materials: number;
  hours: number;
  labor: number;
  /** How many people drive to the job. */
  people: number;
  driveHours: number;
  driving: number;
  trips: number;
  truck: number;
  disposal: number;
  total: number;
}

export interface Coster {
  settings: QuoteCheckSettings;
  /** Pricing's R-value for one inch of the product. */
  rPerInch(product: string): number | null;
  /** firstOfKind: this line carries the setup of its kind of work. */
  /** How many people a job's crew has. */
  people: number;
  line(r: WorkReading, sqft: number, firstOfKind: boolean): { cost: LineCost } | { problem: Problem };
  job(lines: readonly LineCost[]): JobCost;
}

const UNIT_WORDS: Record<ProductUnit, string> = { bag: 'bags', board_ft: 'board ft', sqft: 'sq ft', linear_ft: 'linear ft', hour: 'hours', each: 'pieces' };
const sum = (xs: readonly number[]) => money(xs.reduce((a, b) => a + b, 0));

export function createCoster(bundle: PricingBundle, settings: QuoteCheckSettings): Coster {
  const snapshot: PricingSnapshot = {
    ...bundle.snapshot,
    crews: bundle.snapshot.crews.map((c) => ({ ...c, blendedHourlyCost: settings.crewHourly })),
    settings: { ...bundle.snapshot.settings, overheadPct: 0, targetMarginPct: 0, floorMarginPct: 0, minimumJobPrice: 0 },
  };
  const withSetup = bundle.coefficientSet;
  const withoutSetup = { ...withSetup, coefficients: withSetup.coefficients.filter((c) => c.kind !== 'setup_hours') };
  const rPerInch = (code: string) => snapshot.products.find((p) => p.code === code)?.rPerInch ?? null;
  const known = new Map<string, { cost: LineCost } | { problem: Problem }>();

  function price(r: WorkReading, sqft: number, first: boolean): { cost: LineCost } | { problem: Problem } {
    const missing = (text: string) => ({ problem: { code: 'not_in_pricing' as const, text } });
    const perInch = rPerInch(r.product);
    // What the engine is asked for: the R-value added, over nothing (inches of foam are that many inches' R).
    let addR: number | null = null;
    let depthIn: number | null = null;
    if (r.kind === 'blown' || r.kind === 'foam') {
      if (!perInch) return missing('Pricing has no R-value per inch for this insulation.');
      const inches = r.kind === 'blown' && r.addedR ? r.addedR.value / perInch : r.inches!.value;
      addR = inches * perInch;
      // A wall with no depth is a 2x4 wall to the engine; the line says how deep the insulation is.
      if (r.place === 'walls') depthIn = inches;
    } else if (r.kind === 'batts') {
      addR = r.addedR!.value;
      if (r.place === 'walls') depthIn = OPEN_WALL_IN;
    }
    try {
      const { options, warnings } = priceEstimate(
        {
          areas: [{ id: 'l', name: 'The line', jobType: r.place, sqft, currentR: 0, targetR: addR, existingMaterial: null, existingDepthIn: null, depthIn, accessLevel: ACCESS, removalNeeded: r.kind === 'removal', prepNotes: null }],
          crewId: null, driveMinutesOneWay: null, overrides: {},
        },
        { ...snapshot, tierTemplates: [{ jobType: r.place, tier: 'good', label: '', primaryProduct: r.product, targetR: null, includeAirSealing: false, includeRemoval: false, bullets: [] }] },
        first ? withSetup : withoutSetup,
        { showAll: true },
      );
      const o = options[0];
      if (!o) return missing('Koala could not work out a cost for this line from Pricing.');
      if (r.kind === 'batts' && warnings.some((w) => w.code === 'thickness_capped')) return missing(`Pricing has no R-${num(addR!, 1)} batts.`);
      const mat = o.lines.find((l) => l.kind === 'material');
      const batt = r.kind === 'batts' ? snapshot.materials.find((m) => m.id === mat?.materialId) : undefined;
      return {
        cost: {
          sqft,
          materials: o.materialCost,
          materialText: mat ? `${mat.description}: ${num(mat.qty, 1)} ${UNIT_WORDS[mat.unit ?? 'each']}` : null,
          hours: o.laborHours,
          labor: o.laborCost,
          disposal: o.disposalCost,
          total: money(o.materialCost + o.laborCost + o.disposalCost),
          note: batt?.rValue && batt.rValue !== addR ? `Priced as R-${num(batt.rValue, 1)} batts, the nearest size up in Pricing.` : null,
        },
      };
    } catch (e) {
      if (e instanceof PricingConfigError || e instanceof RangeError) return missing('Pricing is missing a number this work needs.');
      throw e;
    }
  }

  const crew = pickCrew(snapshot, null);
  return {
    settings,
    rPerInch,
    people: crew.size,
    line(r, sqft, first) {
      const key = [r.product, r.place, r.addedR?.value, r.inches?.value, sqft, first].join('|');
      let c = known.get(key);
      if (!c) known.set(key, (c = price(r, sqft, first)));
      return c;
    },
    job(lines) {
      const hours = sum(lines.map((l) => l.hours));
      const t = jobTravel(hours, crew, settings.driveMinutes, snapshot.settings, withSetup);
      const truck = money(t.trips * snapshot.settings.vehicleCostPerTrip);
      const [materials, labor, disposal] = [sum(lines.map((l) => l.materials)), sum(lines.map((l) => l.labor)), sum(lines.map((l) => l.disposal))];
      return {
        materials, hours, labor, disposal, truck, trips: t.trips, people: crew.size,
        driveHours: Math.round(t.personHours * 100) / 100,
        driving: money(t.cost - truck),
        total: money(materials + labor + disposal + t.cost),
      };
    },
  };
}
/** Batts in a wall: any size fits, since the quote already chose it. */
const OPEN_WALL_IN = 24;
