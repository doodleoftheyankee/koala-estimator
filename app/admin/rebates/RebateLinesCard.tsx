// Admin > Rebate programs, "Rebate lines from ServiceMinder" (the owner's decision, 2026-12-23;
// docs/rebate-revenue.md). A ServiceMinder proposal takes rebates off the customer's price as lines.
// The rebate program pays the business those rebates later, so they are part of
// what the business earns on the job; a discount of the business's own is not. This card lists each
// rebate or discount part Koala has seen on a line that takes money off (serviceminder_rebate_parts),
// with one choice each: "The program pays us this" or "Our own discount". The rule's answer is chosen
// until the owner says otherwise (a part with "rebate" in its name is paid by the program; the part
// named "Sales" and every other part is the business's own discount). The owner also names who pays
// the rebates, as the app shows it. The owner saves; the office reads (and sees a choice that differs
// from the rule marked as the owner's, not its own). Never shown to a crew.
// The lines under the part named "Sales" are one row, "Sales lines (your own discounts)"; once the
// owner says the program pays them, the row drops those words and says what that counts.
// When the saved name of who pays could not be read (payerKnown false), the card shows the reason and
// offers nothing to save: a save would put a stand-in name in place of the one the owner typed.
import { Card, Field, Input, Tag } from '@/components/daymark';
import { plural } from '@/lib/format';
import type { RebatePart } from '@/lib/proposals/data';
import { PART_FIELD, PAYER_MAX } from '@/lib/proposals/rebates';
import { ActionForm } from '../pricing/ActionForm';
import { saveRebateLines } from './actions';

const CHOICE =
  'flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-control border border-line bg-surface px-3 py-2 text-[16px] font-bold text-ink has-[:checked]:border-ink has-[:checked]:bg-sunken has-[:disabled]:cursor-not-allowed';

function PartRow({ part, readOnly }: { part: RebatePart; readOnly: boolean }) {
  const sales = part.key === 'sales';
  const field = `${PART_FIELD}${part.key}`;
  return (
    <fieldset className="min-w-0 border-t border-line pt-4 first:border-t-0 first:pt-0" data-rebate-part={part.key}>
      <legend className="float-left w-full">
        <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-[17px] font-extrabold text-ink [overflow-wrap:anywhere]">{sales ? (part.paidBy === 'own' ? 'Sales lines (your own discounts)' : 'Sales lines') : part.name}</span>
          <span className="text-[15px] font-medium text-ink-2">{`On ${plural(part.proposals, 'proposal')}`}</span>
          {part.choice !== null && part.choice !== part.defaultPaidBy ? (
            <Tag tone="info" wrap>
              {readOnly ? 'The owner’s choice' : 'Your choice'}
            </Tag>
          ) : null}
        </span>
        {sales ? (
          <span className="mt-0.5 block text-[15px] font-medium text-ink-2">
            Lines written under the part named Sales that take money off, such as a bonus or a coupon.
            {part.paidBy === 'program' ? ' They are set as paid by the program, so every Sales bonus and coupon is counted as a rebate it pays you.' : ''}
          </span>
        ) : null}
      </legend>
      <div className="clear-both flex flex-col gap-2 pt-2 @xl:flex-row">
        <label className={CHOICE}>
          <input type="radio" name={field} value="program" defaultChecked={part.paidBy === 'program'} className="size-5 shrink-0 accent-[var(--ink)]" />
          <span className="min-w-0">The program pays us this</span>
        </label>
        <label className={CHOICE}>
          <input type="radio" name={field} value="own" defaultChecked={part.paidBy === 'own'} className="size-5 shrink-0 accent-[var(--ink)]" />
          <span className="min-w-0">Our own discount</span>
        </label>
      </div>
    </fieldset>
  );
}

export function RebateLinesCard({
  parts,
  payer,
  payerKnown,
  readOnly: mayNotSave,
  error,
}: {
  parts: RebatePart[];
  payer: string;
  /** The saved name was read (or none is saved yet). False: `payer` is only a stand-in, never offered to save. */
  payerKnown: boolean;
  readOnly: boolean;
  error: string | null;
}) {
  // Nothing to save while the saved name is not known: the form would post a stand-in over it.
  const readOnly = mayNotSave || !payerKnown;
  return (
    <Card aria-labelledby="rebate-lines-title" className="@container space-y-4">
      <div data-testid="rebate-lines">
        <h2 id="rebate-lines-title" className="text-[22px] leading-tight font-extrabold text-ink">
          Rebate lines from ServiceMinder
        </h2>
        <p className="mt-1 text-[16px] font-medium text-ink-2">
          The customer pays the proposal’s total after rebates. When the rebate program pays you the rebate later, that money is part of what you earn on the job. A discount of your own is
          not. Koala adds the rebates the program pays you to each job’s revenue on Jobs and on the job’s page. Tell it here which lines are which.
        </p>
      </div>
      {error ? <p className="text-[16px] font-semibold text-bad [overflow-wrap:anywhere]">{`The rebate lines did not load: ${error}`}</p> : null}
      {!payerKnown ? <p className="text-[16px] font-medium text-ink-2">Nothing can be saved here until it loads. Reload the page to try again.</p> : null}
      <ActionForm action={saveRebateLines} readOnly={readOnly} submitLabel="Save rebate lines">
        {payerKnown ? (
          <Field label="Who pays you the rebates" hint="This name shows beside the rebate amounts on Jobs and on each job’s page." className="max-w-md">
            <Input name="payer" defaultValue={payer} maxLength={PAYER_MAX} required autoComplete="off" />
          </Field>
        ) : null}
        {parts.length ? (
          <div className="space-y-4 pt-2">
            {parts.map((p) => (
              <PartRow key={p.key} part={p} readOnly={mayNotSave} />
            ))}
          </div>
        ) : error ? null : (
          <p className="rounded-control border border-line bg-sunken p-3 text-[16px] font-medium text-ink-2" data-testid="rebate-lines-none">
            Koala has not read a ServiceMinder proposal with a rebate or a discount line yet. They show here after ServiceMinder’s proposals are read.
          </p>
        )}
      </ActionForm>
      <p className="text-[15px] font-medium text-ink-2">
        A line with “rebate” in its part’s name starts as paid by the program; a Sales line and any other discount start as your own. On a change order, work taken off is never counted as a
        rebate, and a rebate taken back comes off what the program pays. Koala does not track whether the program has paid you yet.
      </p>
    </Card>
  );
}
