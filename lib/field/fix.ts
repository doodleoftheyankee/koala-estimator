// Where a "Fix" button takes the estimator in the field app: a step of the estimate, and the part of
// it to open. Pure. The measuring check (lib/field/measuring) and the Send checklist
// (lib/field/sendChecks) use these targets; app/field/EstimateEditor follows them.
import type { MeasureField } from '@/lib/measure/measure';
import type { Tier } from '@/lib/pricing';

/** A customer or address field on the Customer step, the notes for the quote (review B flow-B5) or for the crew. */
export type CustomerField = 'firstName' | 'lastName' | 'email' | 'street' | 'city' | 'state' | 'zip' | 'notes' | 'crewNotes';

export type FixTarget =
  /** Open the Customer step at this field. */
  | { step: 'customer'; field: CustomerField }
  /**
   * Open an area on the Areas step: its measuring sheet ('measure'), its square feet ('size'), or
   * just the card. With no area, the step itself (to add one).
   */
  | {
      step: 'areas';
      areaId: string;
      open?: 'measure' | 'size';
      /** With open 'measure': the first thing to finish in the Measure sheet, focused when it opens (review B flow-B12). */
      field?: MeasureField | null;
    }
  | { step: 'areas'; areaId?: undefined; open?: undefined }
  /**
   * Open the Options step, at one option when given; edit 'price' opens its price editor at Customer
   * price (flow-B12); field 'drive' focuses the drive time (readiness walk W6).
   */
  | { step: 'options'; tier?: Tier; edit?: 'price'; field?: 'drive' };

export interface Fix {
  /** The button's words, e.g. "Finish measuring". */
  label: string;
  target: FixTarget;
}

/** The element id a fix focuses or scrolls to once its step is open (null: the top of the step). */
export function fixElementId(t: FixTarget): string | null {
  switch (t.step) {
    case 'customer':
      return `customer-${t.field}`;
    case 'areas':
      return t.areaId ? (t.open === 'size' ? `area-${t.areaId}-sqft` : `area-${t.areaId}`) : 'add-area';
    case 'options':
      if (t.field === 'drive') return 'drive-minutes';
      return t.tier ? (t.edit === 'price' ? `option-${t.tier}-price` : `option-${t.tier}`) : null;
  }
}

/**
 * The field app's link to an estimate: /field?e=<id>, plus the area to open on the Areas step
 * (&step=areas&area=<id>) when there is one, and its Measure sheet (&open=measure: the Roof lookup
 * page's Measure by hand). The service worker serves the one /field shell for every query, and a
 * copy of the app from before these params ignores them (it opens the estimate as it always did).
 */
export function estimateHref(id: string, open?: { step: 'areas'; areaId: string; open?: 'measure' } | null): string {
  const q = new URLSearchParams({ e: id });
  if (open) {
    q.set('step', open.step);
    q.set('area', open.areaId);
    if (open.open === 'measure') q.set('open', 'measure');
  }
  return `/field?${q.toString()}`;
}

const AREA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What an estimate link asks the editor to open (estimateHref), or null: anything else is ignored. */
export function openFromSearch(params: URLSearchParams): FixTarget | null {
  if (params.get('step') !== 'areas') return null;
  const areaId = params.get('area');
  if (!areaId || !AREA_ID.test(areaId)) return { step: 'areas' };
  return params.get('open') === 'measure' ? { step: 'areas', areaId, open: 'measure' } : { step: 'areas', areaId };
}
