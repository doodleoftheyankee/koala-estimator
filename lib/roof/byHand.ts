// "Measure by hand" on the Roof lookup page (P1-C): when Google has no roof data for the house (or
// found no house), a new estimate at the address that was looked up, with an Attic area whose
// Measure sheet is started, so the estimate opens straight on Measure (lib/field/fix estimateHref
// with open 'measure'). The address is read from what was typed (lib/roof/typedAddress), with the
// state the page added; what it lacks the estimator fills in on the Customer step. A spot (no
// address) starts where any new estimate starts: the business's town and state, as a pair. Pure;
// the page stores it on the phone (so it works with no signal, as any new estimate does).
import { withMeasurement } from '@/lib/field/measuring';
import { newMeasurement } from '@/lib/measure/measure';
import { newArea, newDraft, type EstimateDraft } from '@/lib/sync/draft';
import { typedParts } from './typedAddress';

export function measureByHandDraft(
  address: string | null,
  place: { city: string; state: string } | null,
  opts: { now?: Date; uuid?: () => string } = {},
): { draft: EstimateDraft; areaId: string } {
  const parts = address ? typedParts(address) : null;
  const blank = newDraft(opts.now ?? new Date(), opts.uuid, parts ? undefined : (place ?? undefined));
  const property = parts ? { ...blank.property, street: parts.street, city: parts.city, state: parts.state, zip: parts.zip } : blank.property;
  const attic = newArea('attic', opts.uuid);
  const draft = withMeasurement({ ...blank, property, areas: [attic] }, attic.id, newMeasurement('attic'));
  return { draft, areaId: attic.id };
}
