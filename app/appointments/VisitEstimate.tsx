'use client';
// The owner's and the office's controls on a booked estimate visit with no estimate yet (the
// Schedule): Start estimate opens the field app on the visit (a plain page load, so the field app's
// offline shell serves it), and Link an estimate ties a Koala estimate already made for the visit
// (link_appointment_estimate). The estimates to offer, and their order and words, are decided in
// lib/office/visitLinks.ts (tested), never here.
import { startTransition, useActionState } from 'react';
import { Button, Field, FilePenLine, Icon, Select, buttonClass } from '@/components/daymark';
import type { ActionResult } from '@/lib/admin/forms';
import { preselectedEstimate, type EstimateChoice } from '@/lib/office/visitLinks';
import { linkVisitEstimate } from './actions';

export function VisitEstimate({ visitId, choices }: { visitId: string; choices: readonly EstimateChoice[] }) {
  const [state, dispatch, pending] = useActionState<ActionResult | null, FormData>(linkVisitEstimate, null);
  return (
    <div className="space-y-2" data-visit-estimate={visitId}>
      <p>No estimate for this visit yet.</p>
      <a href={`/field?appt=${encodeURIComponent(visitId)}`} className={buttonClass({ variant: 'secondary', size: 'sm' }, 'no-underline')}>
        <Icon icon={FilePenLine} size="s" />
        Start estimate
      </a>
      <details className="group/link">
        <summary className="flex min-h-12 cursor-pointer list-none items-center font-bold text-ink underline underline-offset-4 [&::-webkit-details-marker]:hidden">
          Link an estimate
        </summary>
        {choices.length ? (
          <form
            className="mt-2 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              startTransition(() => dispatch(fd));
            }}
          >
            <input type="hidden" name="appointment_id" value={visitId} />
            <Field label="Estimate" hint="The ones for this customer first: the same address, phone or email. Check the house: a link cannot be undone.">
              <Select name="estimate_id" defaultValue={preselectedEstimate(choices)} disabled={pending}>
                <option value="">Pick an estimate</option>
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" variant="ink" size="sm" disabled={pending} aria-busy={pending}>
                {pending ? 'Linking…' : 'Link estimate'}
              </Button>
              <p aria-live="polite" className={`min-w-0 flex-1 text-[15px] font-semibold ${state && !state.ok ? 'text-bad' : 'text-ink-2'}`}>
                {pending || !state ? null : state.ok ? state.message : state.error}
              </p>
            </div>
          </form>
        ) : (
          <p className="mt-2 text-[15px] font-medium text-ink-2">No estimate without a visit from the last 30 days. Start one instead.</p>
        )}
      </details>
    </div>
  );
}
