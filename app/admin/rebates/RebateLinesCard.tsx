// Admin > Rebate programs, "Rebate lines from ServiceMinder" (the owner's decision, 2026-12-23;
// docs/rebate-revenue.md). A ServiceMinder proposal takes rebates off the customer's price as lines.
// The rebate program pays the business those rebates later, so they are part of
// what the business earns on the job; a discount of the business's own is not. This card lists each
// rebate or discount part Koala has seen on a line that takes money off (serviceminder_rebate_parts),
// with one choice each: "The program pays us this" or "Our own discount". The rule's answer is chosen
// until the owner says otherwise (a part with "rebate" in its name is paid by the program, and so is a
// line under the part named "Sales" that says "rebate", a "Bonus Rebate", unless the name or the words
// say it is a fee; any other Sales line and every other part is the business's own discount).
// The owner also names who pays the rebates, as the app shows it. The owner saves; the office reads
// (and sees a choice that differs from the rule marked as the owner's, not its own). Never shown to
// a crew.
// A part with "rebate" in its name that no line takes money off under, but a change order adds money
// under, is listed too ("Adds money on 2 change orders"): the line may be a rebate taken back under
// a part of its own ("Rebate Reversal") or a fee the business charges ("Rebate Paperwork Fee"), and
// only the owner can tell. Its choice reads "This takes a rebate back" or "This is a fee we charge"
// (saved as program or own, like every row); a part whose name says it is a fee starts as a fee.
// Each row is a part with lines that take money off, and says on how many proposals it does: a part
// of work that once carried a promotion is listed too, and the choice is for those lines only.
// The lines under the part named "Sales" are two rows, each with its own choice: "Sales lines that say
// "rebate"" (key "sales: rebate"; the bonus rebates, which the program pays: the owner's answer) and
// "Other Sales lines (your own discounts)" (key "sales"; "Sales lines ..." when there is no other row).
// Once the owner says the program pays those other lines, the row drops the words in brackets and says
// what that counts (and what it does not: on a change order, one of them when there is Sales work it
// could be taking off).
// The two things the card reads fail apart and are said apart: the list ("The rebate lines did not
// load") and the saved name of who pays (payerError). When the name could not be read, the card says
// so, shows the lines it did load, and offers nothing to save: a save would put a stand-in name in
// place of the one the owner typed.
// The opening words follow what the card holds: "Tell it here which lines are which" and "Each row
// below ..." are said only when there are rows (never above "has not read a proposal yet" or "did not
// load"), and the office, who saves nothing here, reads "The owner says here which lines are which".
import { Card, Field, Input, Tag } from '@/components/daymark';
import { plural } from '@/lib/format';
import type { RebatePart } from '@/lib/proposals/data';
import { PART_FIELD, PAYER_MAX } from '@/lib/proposals/rebates';
import { ActionForm } from '../pricing/ActionForm';
import { saveRebateLines } from './actions';

const CHOICE =
  'flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-control border border-line bg-surface px-3 py-2 text-[16px] font-bold text-ink has-[:checked]:border-ink has-[:checked]:bg-sunken has-[:disabled]:cursor-not-allowed';

/** The two rows of the part named "Sales" (the keys of serviceminder_rebate_line_key). */
const SALES = 'sales';
const SALES_REBATE = 'sales: rebate';

function PartRow({ part, readOnly, otherSales }: { part: RebatePart; readOnly: boolean; otherSales: boolean }) {
  const sales = part.key === SALES;
  const salesRebate = part.key === SALES_REBATE;
  const salesName = otherSales ? 'Other Sales lines' : 'Sales lines';
  const name = salesRebate ? 'Sales lines that say “rebate”' : !sales ? part.name : part.paidBy === 'own' ? `${salesName} (your own discounts)` : salesName;
  const field = `${PART_FIELD}${part.key}`;
  return (
    <fieldset className="min-w-0 border-t border-line pt-4 first:border-t-0 first:pt-0" data-rebate-part={part.key}>
      <legend className="float-left w-full">
        <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-[17px] font-extrabold text-ink [overflow-wrap:anywhere]">{name}</span>
          <span className="text-[15px] font-medium text-ink-2">
            {part.addsOnly ? `Adds money on ${plural(part.proposals, 'change order')}` : `Takes money off on ${plural(part.proposals, 'proposal')}`}
          </span>
          {part.choice !== null && part.choice !== part.defaultPaidBy ? (
            <Tag tone="info" wrap>
              {readOnly ? 'The owner’s choice' : 'Your choice'}
            </Tag>
          ) : null}
        </span>
        {salesRebate && !part.addsOnly ? (
          <span className="mt-0.5 block text-[15px] font-medium text-ink-2">
            Lines written under the part named Sales that take money off and say “rebate”, such as “Bonus Rebate (Valid until 12/31)”.
          </span>
        ) : null}
        {sales ? (
          <span className="mt-0.5 block text-[15px] font-medium text-ink-2">
            Lines written under the part named Sales that take money off and do not say “rebate”, such as a coupon or a price cut. A rebate fee you waive is here too.
            {part.paidBy === 'program'
              ? ' They are set as paid by the program, so every coupon and price cut under Sales is counted as a rebate it pays you. On a change order, one of these lines is counted only when the proposal has no Sales work it could be taking off.'
              : ''}
          </span>
        ) : null}
        {part.addsOnly ? (
          <span className="mt-0.5 block text-[15px] font-medium text-ink-2">
            A change order adds money under this part. A rebate taken back comes off what the program pays you; a fee you charge does not.
          </span>
        ) : null}
      </legend>
      <div className="clear-both flex flex-col gap-2 pt-2 @xl:flex-row">
        <label className={CHOICE}>
          <input type="radio" name={field} value="program" defaultChecked={part.paidBy === 'program'} className="size-5 shrink-0 accent-[var(--ink)]" />
          <span className="min-w-0">{part.addsOnly ? 'This takes a rebate back' : 'The program pays us this'}</span>
        </label>
        <label className={CHOICE}>
          <input type="radio" name={field} value="own" defaultChecked={part.paidBy === 'own'} className="size-5 shrink-0 accent-[var(--ink)]" />
          <span className="min-w-0">{part.addsOnly ? 'This is a fee we charge' : 'Our own discount'}</span>
        </label>
      </div>
    </fieldset>
  );
}

export function RebateLinesCard({
  parts,
  payer,
  payerError,
  readOnly: mayNotSave,
  error,
}: {
  parts: RebatePart[];
  payer: string;
  /** Why the saved name could not be read (null: it was read, or none is saved yet). With it, `payer` is only a stand-in, never offered to save. */
  payerError: string | null;
  readOnly: boolean;
  /** Why the list of rebate lines did not load (null: it did). */
  error: string | null;
}) {
  const payerKnown = payerError === null;
  // Nothing to save while the saved name is not known: the form would post a stand-in over it.
  const readOnly = mayNotSave || !payerKnown;
  // Who says which lines are which, said only when there is a line to choose for: the owner is asked
  // to; the office, who saves nothing here, is told the owner does; the owner while nothing can be
  // saved (the name could not be read) is told what the card is for, not asked to use it.
  const whoSays = !parts.length
    ? null
    : mayNotSave
      ? 'The owner says here which lines are which.'
      : payerKnown
        ? 'Tell it here which lines are which.'
        : 'This card is where you say which lines are which.';
  // What the rows are, said for the kinds of row the card holds.
  const takes = parts.some((p) => !p.addsOnly);
  const adds = parts.some((p) => p.addsOnly);
  const TAKES_ONLY = 'The choice is for those lines only, never for the work written under the same part.';
  const ADDS = 'a part a change order adds money under: its choice says whether that line takes a rebate back or is a fee you charge.';
  const rowsSay = !parts.length
    ? null
    : !adds
      ? `Each row below is a part with lines that take money off. ${TAKES_ONLY}`
      : takes
        ? `Each row below that says “Takes money off” is a part with lines that take money off. ${TAKES_ONLY} A row that says “Adds money” is ${ADDS}`
        : `Each row below is ${ADDS}`;
  return (
    <Card aria-labelledby="rebate-lines-title" className="@container space-y-4">
      <div data-testid="rebate-lines">
        <h2 id="rebate-lines-title" className="text-[22px] leading-tight font-extrabold text-ink">
          Rebate lines from ServiceMinder
        </h2>
        <p className="mt-1 text-[16px] font-medium text-ink-2">
          The customer pays the proposal’s total after rebates. When the rebate program pays you the rebate later, that money is part of what you earn on the job. A discount of your own is
          not. Koala adds the rebates the program pays you to each job’s revenue on Jobs and on the job’s page. A choice you change here changes every job’s revenue, past and finished jobs too.{whoSays ? ` ${whoSays}` : ''}
        </p>
        {rowsSay ? <p className="mt-1 text-[16px] font-medium text-ink-2">{rowsSay}</p> : null}
      </div>
      {error ? <p className="text-[16px] font-semibold text-bad [overflow-wrap:anywhere]">{`The rebate lines did not load: ${error}`}</p> : null}
      {payerError !== null ? (
        <p className="text-[16px] font-semibold text-bad [overflow-wrap:anywhere]" data-testid="rebate-name-unread">
          {`The name of who pays you the rebates could not be read, so nothing can be saved here yet: ${payerError.replace(/[.\s]+$/, '')}. Reload the page to try again.${parts.length ? ' The lines below are as saved.' : ''}`}
        </p>
      ) : null}
      <ActionForm action={saveRebateLines} readOnly={readOnly} submitLabel="Save rebate lines">
        {payerKnown ? (
          <Field label="Who pays you the rebates" hint="This name shows beside the rebate amounts on Jobs and on each job’s page." className="max-w-md">
            <Input name="payer" defaultValue={payer} maxLength={PAYER_MAX} required autoComplete="off" />
          </Field>
        ) : null}
        {parts.length ? (
          <div className="space-y-4 pt-2">
            {parts.map((p) => (
              <PartRow key={p.key} part={p} readOnly={mayNotSave} otherSales={parts.some((x) => x.key === SALES_REBATE)} />
            ))}
          </div>
        ) : error ? null : (
          <p className="rounded-control border border-line bg-sunken p-3 text-[16px] font-medium text-ink-2" data-testid="rebate-lines-none">
            Koala has not read a ServiceMinder proposal with a rebate or a discount line yet. They show here after ServiceMinder’s proposals are read.
          </p>
        )}
      </ActionForm>
      <p className="text-[15px] font-medium text-ink-2">
        A line with “rebate” in its part’s name starts as paid by the program, and so does a Sales line that says “rebate”, unless the name or the words say it is a fee. Any other Sales line and any other discount start as your own. On a change order, work added or taken off is not
        counted as a rebate, and a rebate taken back comes off what the program pays. A Sales line that says “rebate” can be read as a rebate even when it is work, so leave that word out of a line that is work. Koala does not track whether the program has paid you yet.
      </p>
    </Card>
  );
}
