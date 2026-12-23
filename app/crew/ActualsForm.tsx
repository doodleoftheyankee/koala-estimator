'use client';
// What the crew actually used and spent, per area x product in the signed scope, plus the
// job-level row. Estimates appear as placeholders. Never shows prices or costs.
import { naturalKey, PRODUCT_LABELS, UNIT_LABELS, type CrewJob } from '@/lib/jobs/crew';
import type { LocalActuals } from '@/lib/offline/crewDb';
import { expectedRows, jobHoursShown, missingFor, notInJob, rowHasValue, type ExpectedRow, type RowValues } from '@/lib/offline/crewSyncCore';
import { num } from '@/lib/format';
import { Button, Card, Field, Input, Textarea } from '@/components/ui';
import { NumberInput } from '@/components/NumberInput';

const EMPTY: RowValues = { materialQty: null, hours: null, crewSize: null, driveMinutes: null, days: null, notes: null };

export function ActualsForm({
  job,
  draft,
  values,
  setRow,
  readOnly = false,
}: {
  job: CrewJob;
  draft: LocalActuals;
  values: Record<string, RowValues>;
  setRow: (key: string, patch: Partial<RowValues>) => void;
  /** Look only (an estimator in the crew app): what was entered, shut, with nothing asked for; one line when nothing was. */
  readOnly?: boolean;
}) {
  const locked = draft.syncState === 'locked' || readOnly;
  const expected = expectedRows(job);
  const known = new Set(expected.map((e) => e.key));
  // Rows of an area the job no longer has (the office took its quote off): kept here, never sent.
  const gone = draft.rows.filter((r) => notInJob(job, r) && rowHasValue(values[naturalKey(r.areaId, r.product)] ?? r));
  // Rows beyond the signed scope (entered by the office, or another product of an area): still editable.
  const extras: ExpectedRow[] = draft.rows
    .filter((r) => !known.has(naturalKey(r.areaId, r.product)) && r.areaId !== null && r.product !== null && !notInJob(job, r))
    .map((r) => ({
      key: naturalKey(r.areaId, r.product),
      areaId: r.areaId,
      areaName: job.areas.find((a) => a.areaId === r.areaId)?.name ?? 'Other area',
      product: r.product,
      label: r.product ? PRODUCT_LABELS[r.product] : 'Other',
      unit: r.materialUnit,
      estQty: null,
      estHours: null,
      needsQty: r.materialUnit !== null,
      hoursOnJob: false,
    }));
  const areaRows = [...expected, ...extras].filter((e) => e.areaId !== null);
  const jobRow = expected.find((e) => e.areaId === null)!;
  const areaIds = [...new Set(areaRows.map((e) => e.areaId!))];
  // The whole job's person-hours: asked for with no quote; with one, shown while some are held
  // (entered before the office linked it), for the crew to move to the areas and clear.
  const jobHours = jobHoursShown(jobRow, values[jobRow.key], draft.rows.find((r) => naturalKey(r.areaId, r.product) === jobRow.key));

  const entered = !readOnly || draft.rows.some((r) => rowHasValue(values[naturalKey(r.areaId, r.product)] ?? r));
  const form = (
    <fieldset disabled={locked} className="m-0 min-w-0 space-y-3 border-0 p-0">
      <legend className="sr-only">Job actuals</legend>
      {areaIds.map((areaId) => (
        <Card key={areaId}>
          <h3 className="mb-3 font-semibold text-slate-900">{areaRows.find((e) => e.areaId === areaId)?.areaName}</h3>
          <div className="space-y-4">
            {areaRows
              .filter((e) => e.areaId === areaId)
              .map((e) => (
                <ScopeRow key={e.key} row={e} readOnly={readOnly} value={values[e.key] ?? EMPTY} onChange={(patch) => setRow(e.key, patch)} />
              ))}
          </div>
        </Card>
      ))}

      {gone.length ? (
        <Card aria-labelledby="actuals-gone-title" data-testid="actuals-not-in-job">
          <h3 id="actuals-gone-title" className="mb-1 font-semibold text-slate-900">
            Not part of this job any more
          </h3>
          <p className="mb-3 text-sm text-slate-600">
            The office took the quote these areas came from off this job, so these numbers are not sent.{readOnly ? '' : ' Put the person-hours where they belong below, then clear these.'}
          </p>
          <ul className="mb-3 space-y-1 text-sm text-slate-800">
            {gone.map((r) => {
              const v = values[naturalKey(r.areaId, r.product)] ?? r;
              const said = [
                v.hours !== null ? `${num(v.hours, 1)} person-hours` : null,
                v.materialQty !== null ? `${num(v.materialQty, 1)} ${r.materialUnit ? UNIT_LABELS[r.materialUnit] : 'used'}` : null,
                v.notes?.trim() || null,
              ].filter(Boolean);
              return (
                <li key={r.id} className="[overflow-wrap:anywhere]">
                  <span className="font-medium">{r.product ? PRODUCT_LABELS[r.product] : 'Other'}:</span> {said.join(' · ')}
                </li>
              );
            })}
          </ul>
          {readOnly ? null : (
            <Button variant="secondary" size="sm" onClick={() => gone.forEach((r) => setRow(naturalKey(r.areaId, r.product), EMPTY))}>
              Clear these
            </Button>
          )}
        </Card>
      ) : null}

      <Card>
        <h3 className="mb-1 font-semibold text-slate-900">Whole job</h3>
        <p className="mb-3 text-sm text-slate-600">
          {jobRow.hoursOnJob ? 'The whole job, all days: no Koala quote on it yet, so the hours go here.' : 'Averages for the whole job, all days.'}
        </p>
        <JobRow
          value={values[jobRow.key] ?? EMPTY}
          hours={jobHours ? (jobRow.hoursOnJob ? 'job' : 'held') : null}
          missing={readOnly ? [] : missingFor(jobRow, values[jobRow.key])}
          readOnly={readOnly}
          onChange={(patch) => setRow(jobRow.key, patch)}
        />
      </Card>
    </fieldset>
  );
  if (!readOnly) return form;
  return (
    <div className="space-y-3">
      <p className="px-1 text-[15px] text-ink-2">Only the crew and the office enter actuals.</p>
      {entered ? form : <p className="px-1 text-[16px] font-semibold text-ink" data-testid="no-actuals">No actuals entered yet.</p>}
    </div>
  );
}

function ScopeRow({ row, value, readOnly, onChange }: { row: ExpectedRow; value: RowValues; readOnly: boolean; onChange: (patch: Partial<RowValues>) => void }) {
  const unit = row.unit ? UNIT_LABELS[row.unit] : 'units';
  const missing = missingFor(row, value);
  return (
    <div className="space-y-2 border-t border-slate-100 pt-3 first:border-t-0 first:pt-0">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-medium text-slate-800">{row.label}</p>
        {missing.length === 0 ? <span className="text-xs font-semibold text-emerald-700">Done</span> : null}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {row.needsQty ? (
          <Field label={`${capitalize(unit)} used`} hint={row.estQty !== null ? `Estimate ${num(row.estQty, 1)}` : undefined}>
            <NumberInput value={value.materialQty} onValue={(n) => onChange({ materialQty: n })} placeholder={row.estQty !== null && !readOnly ? num(row.estQty, 1) : undefined} />
          </Field>
        ) : null}
        <Field
          label={row.product === 'removal' ? 'Removal person-hours' : 'Person-hours'}
          hint={row.estHours !== null ? `Estimate ${num(row.estHours, 1)} (all people)` : 'All people combined'}
          className={row.needsQty ? undefined : 'col-span-2 sm:col-span-1'}
        >
          <NumberInput value={value.hours} onValue={(n) => onChange({ hours: n })} placeholder={row.estHours !== null && !readOnly ? num(row.estHours, 1) : undefined} />
        </Field>
      </div>
      <Field label="Note (optional)">
        <Input value={value.notes ?? ''} onChange={(e) => onChange({ notes: e.target.value || null })} placeholder={readOnly ? undefined : 'e.g. two extra bags for the knee walls'} maxLength={2000} />
      </Field>
    </div>
  );
}

function JobRow({
  value,
  hours,
  missing,
  readOnly,
  onChange,
}: {
  value: RowValues;
  /**
   * The job's person-hours here: 'job', asked for (a job with no areas); 'held', entered before the
   * office linked a quote, shown so the crew can move them to the areas and clear them; null, none.
   */
  hours: 'job' | 'held' | null;
  missing: string[];
  readOnly: boolean;
  onChange: (patch: Partial<RowValues>) => void;
}) {
  return (
    <div className="space-y-3">
      {hours === 'job' ? (
        <Field label="Person-hours" hint="All people combined, all days">
          <NumberInput value={value.hours} onValue={(n) => onChange({ hours: n })} />
        </Field>
      ) : hours === 'held' ? (
        <Field
          label="Whole-job person-hours"
          hint="Entered before the quote went on this job. The areas above take the person-hours now: put them there and clear this, or the office sees both."
        >
          <NumberInput value={value.hours} onValue={(n) => onChange({ hours: n })} />
        </Field>
      ) : null}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field label="Drive, one way (min)" hint="Average per day" className="col-span-2 sm:col-span-1">
          <NumberInput value={value.driveMinutes} onValue={(n) => onChange({ driveMinutes: n })} />
        </Field>
        <Field label="Days on site">
          <NumberInput value={value.days} onValue={(n) => onChange({ days: n })} />
        </Field>
        <Field label="Crew size">
          <NumberInput value={value.crewSize} onValue={(n) => onChange({ crewSize: n })} allowDecimal={false} />
        </Field>
      </div>
      <Field label="Notes for the office (optional)">
        <Textarea rows={3} value={value.notes ?? ''} onChange={(e) => onChange({ notes: e.target.value || null })} placeholder={readOnly ? undefined : 'Anything that made this job harder or easier than planned'} maxLength={2000} />
      </Field>
      {missing.length ? <p className="text-xs text-slate-500">Needed to complete the job: {missing.join(', ')}.</p> : null}
    </div>
  );
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
