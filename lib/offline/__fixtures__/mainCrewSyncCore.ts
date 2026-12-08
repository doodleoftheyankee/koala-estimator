// The crew app as origin/main ships it (the app from before bookings were jobs), for the tests of
// what the server answers a phone still running it: origin/main's lib/offline/crewSyncCore.ts, its
// answer to a sync (applyActualsResult) and what it needs, word for word, on the branch's types
// (the same shapes). Test use only.
import type { ProductUnit } from '@/lib/pricing';
import type { ActualsRow, ActualsSyncResponse, ServerActual } from '@/lib/jobs/crew';
import { naturalKey } from '@/lib/jobs/crew';
import type { ActualValues, DraftActualRow, LocalActuals } from '../crewDb';

type RowValues = ActualValues;

const joinList = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

const VALUE_KEYS = ['materialQty', 'hours', 'crewSize', 'driveMinutes', 'days', 'notes'] as const;
type ValueKey = (typeof VALUE_KEYS)[number];
const NO_VALUES: RowValues = { materialQty: null, hours: null, crewSize: null, driveMinutes: null, days: null, notes: null };

/** Comparable form of one value: notes are compared trimmed, with blank = none. */
const norm = (k: ValueKey, v: RowValues[ValueKey]) => (k === 'notes' ? (typeof v === 'string' && v.trim() ? v.trim() : null) : v);
const pickValues = (r: RowValues): RowValues => ({
  materialQty: r.materialQty,
  hours: r.hours,
  crewSize: r.crewSize,
  driveMinutes: r.driveMinutes,
  days: r.days,
  notes: r.notes,
});

function rowHasValue(r: RowValues): boolean {
  return r.materialQty !== null || r.hours !== null || r.crewSize !== null || r.driveMinutes !== null || r.days !== null || !!r.notes?.trim();
}

/** Does the row hold something the server does not have yet (a value changed since `base`)? */
function isDirty(r: Pick<DraftActualRow, ValueKey | 'base'>): boolean {
  if (!r.base) return rowHasValue(r);
  return VALUE_KEYS.some((k) => norm(k, r[k]) !== norm(k, r.base![k]));
}

const FIELD_NAMES: Record<ValueKey, string> = {
  materialQty: 'material used',
  hours: 'person-hours',
  crewSize: 'crew size',
  driveMinutes: 'drive minutes',
  days: 'days on site',
  notes: 'notes',
};
const show = (v: RowValues[ValueKey]) => (v === null ? 'blank' : typeof v === 'string' ? `"${v}"` : String(v));

/**
 * Three-way merge of the phone's row with a newer server row, field by field against what the
 * phone last saw (`base`): a field only the phone changed keeps the phone's value; a field only
 * the server changed takes the server's; a field both changed takes the server's (it was saved
 * first, e.g. the office correcting from an invoice) and the crew is told, with their value, so
 * nothing is lost silently. The result is based on the server row; it is still dirty (and sent
 * again) when it keeps any of the phone's values.
 */
function mergeRow(mine: DraftActualRow, theirs: ServerActual, unit: ProductUnit | null): DraftActualRow {
  const base = mine.base ?? NO_VALUES;
  const server = pickValues(theirs);
  const merged: RowValues = { ...server };
  const overruled: string[] = [];
  for (const k of VALUE_KEYS) {
    const b = norm(k, base[k]);
    const m = norm(k, mine[k]);
    const t = norm(k, server[k]);
    if (m === b || m === t) continue; // phone did not change it, or both agree: server value
    if (t === b) (merged as Record<ValueKey, unknown>)[k] = mine[k];
    else overruled.push(`${FIELD_NAMES[k]} is ${show(t)} (you had ${show(m)})`);
  }
  return {
    ...mine,
    ...merged,
    id: theirs.id,
    materialUnit: unit,
    onServer: true,
    base: server,
    baseVersion: theirs.rowVersion,
    changedElsewhere: overruled.length
      ? `Saved by someone else while you were editing: ${joinList(overruled)}. Change it again if yours was right.`
      : mine.changedElsewhere,
  };
}

/** What a sent row stored on the server, as row values (job rows carry no qty/hours, area rows no crew data). */
const sentValues = (r: ActualsRow): RowValues => ({
  materialQty: r.materialQty,
  hours: r.hours,
  crewSize: r.crewSize,
  driveMinutes: r.driveMinutes,
  days: r.days,
  notes: r.notes,
});

/**
 * Applies the server's answer to the stored draft. `sent` is what went out: if the crew edited
 * while the request was in flight, the draft has a newer mutation id and stays pending. Saved rows
 * take the server's id and version with what was sent as their new base; conflicting rows are
 * merged (mergeRow) and sent again under a new mutation id (the old one is spent on the server).
 */
export function applyActualsResult(
  current: LocalActuals,
  sent: { mutationId: string; rows: readonly ActualsRow[] },
  res: ActualsSyncResponse,
  now: string,
  newId: () => string,
): LocalActuals {
  const editedSince = current.mutationId !== sent.mutationId;
  switch (res.status) {
    case 'applied': {
      const sentByKey = new Map(sent.rows.map((r) => [naturalKey(r.areaId, r.product), r]));
      const saved = new Map(res.saved.map((r) => [naturalKey(r.areaId, r.product), r]));
      const conflicts = new Map(res.conflicts.map((r) => [naturalKey(r.areaId, r.product), r]));
      const rows = current.rows.map((r) => {
        const key = naturalKey(r.areaId, r.product);
        const s = saved.get(key);
        const out = sentByKey.get(key);
        if (s && out) return { ...r, id: s.id, onServer: true, base: sentValues(out), baseVersion: s.rowVersion };
        const c = conflicts.get(key);
        if (c) return mergeRow(r, c, r.materialUnit);
        return r;
      });
      const more = rows.some(isDirty);
      return {
        ...current,
        rows,
        syncState: editedSince || more ? 'pending' : 'synced',
        mutationId: editedSince || !more ? current.mutationId : newId(),
        lastError: null,
        syncedAt: now,
      };
    }
    case 'locked':
      return { ...current, syncState: 'locked', lastError: res.error };
    case 'invalid':
      return editedSince ? { ...current, syncState: 'pending', lastError: null } : { ...current, syncState: 'invalid', lastError: res.error };
    case 'rejected':
      // The id was spent by another user on this phone: the same change goes again under a new id.
      return { ...current, syncState: 'error', lastError: res.error, mutationId: editedSince ? current.mutationId : newId() };
    case 'conflict':
    case 'error':
      return { ...current, syncState: 'error', lastError: res.error };
  }
}
