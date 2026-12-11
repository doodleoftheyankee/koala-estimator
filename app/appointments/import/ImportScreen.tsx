'use client';
// The import screen (owner and office): choose the scheduling system's CSV download, read the
// preview (what saving would add, update, leave and mark removed, every row, and the choices:
// each service's kind, each person's team member, the parts crews see, the days the file covers),
// change any choice (the counts are worked out again), then Save import. Nothing is written before
// Save; the server reads the file again then and never takes rows from this page.
import { useEffect, useRef, useState } from 'react';
import { Banner, Button, ButtonLink, CalendarCheck, Field, Input, LoadingSteps, SectionHead, Select, Tag, type TagTone } from '@/components/daymark';
import { KpiStrip, TABLE, type KpiItem } from '@/components/office';
import { APPOINTMENT_KINDS, KIND_LABELS, type AppointmentKind } from '@/lib/appointments/plan';
import { SOURCE_LABEL } from '@/lib/appointments/serviceminder';
import { formatTime, plural } from '@/lib/format';
import { dayLabel, isYmd, nyDate } from '@/lib/jobs/dates';
import {
  MATCH_LABELS,
  ROW_STATUS_LABELS,
  tooBigMessage,
  type ImportChoices,
  type ImportPreview,
  type PersonOption,
  type PreviewRow,
  type ServiceOption,
} from '@/lib/office/appointmentImport';
import { whoGoes } from '@/lib/office/appointments';
import { KindTag, WhoLine } from '../parts';
import { previewAppointmentImport, saveAppointmentImport } from './actions';

interface Upload {
  text: string;
  filename: string;
}

interface Choices {
  window: { start: string; end: string };
  services: Record<string, AppointmentKind>;
  people: Record<string, string | null>;
  hiddenParts: string[];
}

interface Touched {
  window: boolean;
  services: string[];
  people: string[];
  parts: boolean;
}

const NO_TOUCH: Touched = { window: false, services: [], people: [], parts: false };

/** The choices as the preview answered them (the server applied the saved ones and any sent). */
function choicesFrom(p: ImportPreview): Choices {
  return {
    window: p.window ?? { start: '', end: '' },
    services: Object.fromEntries(p.services.map((s) => [s.name, s.kind])),
    people: Object.fromEntries(p.people.map((x) => [x.name, x.profileId])),
    hiddenParts: p.parts.filter((x) => x.hidden).map((x) => x.name),
  };
}

const pick = <T,>(map: Record<string, T>, names: readonly string[]) => Object.fromEntries(names.filter((n) => Object.hasOwn(map, n)).map((n) => [n, map[n] as T]));

/** What to send with a preview: only what the office changed (the rest keeps its saved choice or match). */
function changed(c: Choices, t: Touched): ImportChoices {
  return {
    window: t.window && windowProblem(c.window) === null ? c.window : undefined,
    services: t.services.length ? pick(c.services, t.services) : undefined,
    people: t.people.length ? pick(c.people, t.people) : undefined,
    hiddenParts: t.parts ? c.hiddenParts : undefined,
  };
}

function windowProblem(w: { start: string; end: string }): string | null {
  if (!isYmd(w.start) || !isYmd(w.end)) return 'Choose the first and the last day.';
  if (w.start > w.end) return 'The last day is before the first day.';
  return null;
}

const STATUS_TONE: Record<PreviewRow['status'], TagTone> = { new: 'info', changed: 'warn', same: 'draft' };

/**
 * After a preview that failed: the error's title, whether the screen goes back to choosing a file
 * (a newly chosen file with no preview yet) and whether the file picker starts over. A fresh picker
 * matters: Chrome fires no change when the same file is chosen again in the same picker, so after
 * "choose the file again" nothing would happen.
 */
export function afterFailedPreview(o: { fresh: boolean; network: boolean; hasPreview: boolean }): { idle: boolean; newPicker: boolean; title: string } {
  return {
    idle: o.fresh,
    newPicker: o.fresh,
    title: o.hasPreview ? 'Not imported' : o.network ? 'Not checked' : 'This file cannot be imported',
  };
}

export function ImportScreen({ maxBytes, maxRows }: { maxBytes: number; maxRows: number }) {
  const [upload, setUpload] = useState<Upload | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [touched, setTouched] = useState<Touched>(NO_TOUCH);
  const [phase, setPhase] = useState<'idle' | 'reading' | 'ready' | 'saving' | 'saved'>('idle');
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The error is the connection's (nothing was checked), not the file's.
  const [networkError, setNetworkError] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [inputKey, setInputKey] = useState(0);
  // Every change of a choice bumps the version; a preview's answer counts only for the version it was asked for.
  const [version, setVersion] = useState(0);
  const [previewed, setPreviewed] = useState(0);
  const asked = useRef(0);
  const latest = useRef(0);

  /** Asks for the preview of `u` with the choices `send`; `fresh` for a newly chosen file (no preview yet). */
  async function runPreview(u: Upload, send: ImportChoices, forVersion: number, fresh = false) {
    const ticket = ++asked.current;
    setUpdating(true);
    const fd = new FormData();
    fd.set('text', u.text);
    fd.set('filename', u.filename);
    fd.set('choices', JSON.stringify(send));
    let r: Awaited<ReturnType<typeof previewAppointmentImport>>;
    let network = false;
    try {
      r = await previewAppointmentImport(fd);
    } catch {
      network = true;
      r = { ok: false, error: "Can't reach Koala right now. Check the signal and choose the file again.", at: Date.now() };
    }
    // A newer request, or a choice changed since this one was asked (its own preview follows).
    if (ticket !== asked.current || forVersion !== latest.current) return;
    setUpdating(false);
    if (!r.ok) {
      const next = afterFailedPreview({ fresh, network, hasPreview: !fresh });
      setError(r.error);
      setNetworkError(network);
      if (next.idle) setPhase('idle');
      if (next.newPicker) setInputKey((k) => k + 1);
      return;
    }
    setError(null);
    setNetworkError(false);
    setPreview(r.preview);
    setChoices(choicesFrom(r.preview));
    setPreviewed(forVersion);
    setPhase('ready');
  }

  // Worked out again a moment after the office changes a choice.
  useEffect(() => {
    if (!upload || !choices || version === 0 || version === previewed) return;
    // Half-typed days: nothing to work out until both are dates (the field says what is missing).
    if (touched.window && windowProblem(choices.window)) return;
    const t = setTimeout(() => void runPreview(upload, changed(choices, touched), version), 350);
    return () => clearTimeout(t);
    // runPreview reads the latest state through its arguments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  async function onFile(file: File | undefined) {
    setSaved(null);
    setError(null);
    setNetworkError(false);
    if (!file) return;
    const big = tooBigMessage(file.size);
    if (big) {
      setError(big);
      setInputKey((k) => k + 1);
      return;
    }
    setPhase('reading');
    setPreview(null);
    setChoices(null);
    setTouched(NO_TOUCH);
    setVersion(0);
    setPreviewed(0);
    latest.current = 0;
    let text: string;
    try {
      text = await file.text();
    } catch {
      setError('The file could not be read. Choose it again.');
      setPhase('idle');
      setInputKey((k) => k + 1);
      return;
    }
    const u = { text, filename: file.name };
    setUpload(u);
    await runPreview(u, {}, 0, true);
  }

  function edit(fn: (c: Choices) => Choices, touch: (t: Touched) => Touched) {
    setChoices((c) => (c ? fn(c) : c));
    setTouched(touch);
    latest.current += 1;
    setVersion(latest.current);
    setSaved(null);
  }

  async function onSave() {
    if (!upload || !choices || !preview) return;
    setPhase('saving');
    setError(null);
    let r: Awaited<ReturnType<typeof saveAppointmentImport>>;
    try {
      // As a form, so the file's text travels as it is (well under the 1 MB a server action takes).
      const fd = new FormData();
      fd.set('text', upload.text);
      fd.set('filename', upload.filename);
      fd.set('choices', JSON.stringify({ window: choices.window, services: choices.services, people: choices.people, hiddenParts: choices.hiddenParts }));
      r = await saveAppointmentImport(fd);
    } catch {
      r = { ok: false, error: "Can't reach Koala right now. Nothing was imported.", at: Date.now() };
    }
    if (!r.ok) {
      setError(r.error);
      setPhase('ready');
      return;
    }
    setSaved(r.message);
    setPhase('saved');
    // A fresh picker, so choosing the same file again (a re-import) is a new choice.
    setInputKey((k) => k + 1);
  }

  function startOver() {
    setUpload(null);
    setPreview(null);
    setChoices(null);
    setTouched(NO_TOUCH);
    setSaved(null);
    setError(null);
    setNetworkError(false);
    setPhase('idle');
    setVersion(0);
    setPreviewed(0);
    latest.current = 0;
    setInputKey((k) => k + 1);
  }

  const winProblem = choices && preview && preview.rowCount > 0 ? windowProblem(choices.window) : null;
  // Choices changed since the counts were worked out (none are worked out while the days are half typed).
  const stale = version !== previewed;
  const working = updating || (stale && !winProblem);
  const blocked = winProblem ?? preview?.cannotSave ?? null;
  const canSave = phase === 'ready' && !!preview && !blocked && !working && !stale;

  return (
    <div className="space-y-6">
      <section aria-labelledby="imp-file" className="plate space-y-3 p-4 md:p-5">
        <h2 id="imp-file" className="text-[19px] font-extrabold text-ink">
          1. Choose the file
        </h2>
        <Field
          label={`Appointment download from ${SOURCE_LABEL} (CSV)`}
          hint={`At most ${Math.round(maxBytes / 1024)} KB and ${maxRows.toLocaleString('en-US')} appointments a file. A month at a time is plenty.`}
        >
          <input
            key={inputKey}
            type="file"
            accept=".csv,text/csv"
            disabled={phase === 'reading' || phase === 'saving'}
            onChange={(e) => void onFile(e.currentTarget.files?.[0])}
            className="block min-h-12 w-full text-[16px] font-semibold text-ink file:mr-3 file:min-h-12 file:cursor-pointer file:rounded-control file:border-solid file:border-[length:var(--bw)] file:border-edge file:bg-surface file:px-4 file:text-[16px] file:font-extrabold file:text-ink hover:file:bg-sunken"
          />
        </Field>
        {phase === 'reading' ? (
          <LoadingSteps
            steps={[
              { label: 'Reading the file', state: 'doing' },
              { label: 'Comparing it with the appointments already here', state: 'todo' },
            ]}
          />
        ) : null}
      </section>

      {error ? (
        <Banner
          tone="bad"
          title={afterFailedPreview({ fresh: !preview, network: networkError, hasPreview: !!preview }).title}
          action={
            preview && upload && choices && stale && !updating ? (
              <Button size="sm" onClick={() => void runPreview(upload, changed(choices, touched), version)}>
                Try again
              </Button>
            ) : undefined
          }
        >
          {error}
        </Banner>
      ) : null}

      {phase === 'saved' && saved ? (
        <Banner
          tone="ok"
          title="Saved"
          action={
            <div className="flex flex-wrap gap-2">
              <ButtonLink href="/appointments" size="sm" icon={CalendarCheck} prefetch={false}>
                See the appointments
              </ButtonLink>
              <Button size="sm" variant="ghost" onClick={startOver}>
                Import another file
              </Button>
            </div>
          }
        >
          {saved} Estimators and crews get the changes the next time their phones sync.
        </Banner>
      ) : null}

      {preview && choices && phase !== 'saved' ? (
        <>
          <PreviewSummary preview={preview} updating={working} />
          {preview.problems.length ? <Problems preview={preview} /> : null}
          {preview.rowCount > 0 ? (
            <fieldset disabled={phase === 'saving'} className="m-0 min-w-0 space-y-6 border-0 p-0">
              <legend className="sr-only">Your choices for this file</legend>
              <WindowCard
                preview={preview}
                value={choices.window}
                problem={winProblem}
                onChange={(w) => edit((c) => ({ ...c, window: w }), (t) => ({ ...t, window: true }))}
              />
              <ServicesCard
                services={preview.services}
                value={choices.services}
                touched={touched.services}
                onChange={(name, kind) => edit((c) => ({ ...c, services: { ...c.services, [name]: kind } }), (t) => ({ ...t, services: [...new Set([...t.services, name])] }))}
              />
              {preview.people.length ? (
                <PeopleCard
                  preview={preview}
                  value={choices.people}
                  touched={touched.people}
                  onChange={(name, id) => edit((c) => ({ ...c, people: { ...c.people, [name]: id } }), (t) => ({ ...t, people: [...new Set([...t.people, name])] }))}
                />
              ) : null}
              {preview.parts.length ? (
                <PartsCard
                  preview={preview}
                  hidden={choices.hiddenParts}
                  onChange={(name, show) =>
                    edit(
                      (c) => ({ ...c, hiddenParts: show ? c.hiddenParts.filter((n) => n !== name) : [...c.hiddenParts.filter((n) => n !== name), name] }),
                      (t) => ({ ...t, parts: true }),
                    )
                  }
                />
              ) : null}
              <Rows preview={preview} />
              {preview.removed.length ? <Removed preview={preview} /> : null}
            </fieldset>
          ) : null}

          <section aria-labelledby="imp-save" className="plate space-y-3 p-4 md:p-5">
            <h2 id="imp-save" className="text-[19px] font-extrabold text-ink">
              {preview.rowCount > 0 ? '3. Save' : 'Nothing to save'}
            </h2>
            <p className="text-[16px] font-medium text-ink-2" aria-live="polite">
              {blocked && !working
                ? blocked
                : working
                  ? 'Working out the counts with your choices…'
                  : `Saving adds ${preview.counts.added}, updates ${preview.counts.updated}, leaves ${preview.counts.unchanged} as they are and marks ${preview.counts.removed} removed. Your choices are kept for the next file.`}
            </p>
            {preview.rowCount > 0 ? (
              <Button variant="main" size="lg" onClick={() => void onSave()} disabled={!canSave} aria-busy={phase === 'saving'}>
                {phase === 'saving' ? 'Saving…' : 'Save import'}
              </Button>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Preview parts
// ---------------------------------------------------------------------------------------------

export function PreviewSummary({ preview, updating }: { preview: ImportPreview; updating: boolean }) {
  const c = preview.counts;
  const items: KpiItem[] = [
    { key: 'added', label: 'Added', value: c.added, detail: 'new in this file' },
    { key: 'updated', label: 'Updated', value: c.updated, detail: 'changed since the last import' },
    { key: 'unchanged', label: 'Unchanged', value: c.unchanged, detail: 'already here, no change' },
    { key: 'removed', label: 'Removed', value: c.removed, detail: 'not in this file: marked removed' },
  ];
  return (
    <section aria-labelledby="imp-preview" className="space-y-3">
      <h2 id="imp-preview" className="text-[22px] font-extrabold text-ink">
        2. Check the preview
      </h2>
      <p className="text-[16px] font-medium text-ink-2">
        <span className="font-bold text-ink">{preview.filename ?? 'The file'}</span>: {plural(preview.rowCount, 'appointment')} read
        {preview.problems.length ? `, ${plural(preview.problems.length, 'problem')}` : ''}
        {preview.cancelled ? `, ${preview.cancelled} cancelled in ${SOURCE_LABEL} (left out)` : ''}.
      </p>
      <div className={updating ? 'opacity-60 transition-opacity' : undefined}>
        <KpiStrip title="What saving would do" items={items} note={updating ? 'Working out the counts with your choices…' : undefined} />
      </div>
    </section>
  );
}

const MAX_PROBLEMS_SHOWN = 50;

export function Problems({ preview }: { preview: ImportPreview }) {
  const shown = preview.problems.slice(0, MAX_PROBLEMS_SHOWN);
  return (
    <Banner
      tone={preview.rowCount === 0 ? 'bad' : 'warn'}
      live={false}
      title={preview.rowCount === 0 ? 'Nothing in this file can be imported' : `${plural(preview.problems.length, 'row')} need a look`}
    >
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {shown.map((p, i) => (
          <li key={`${p.line}-${i}`}>
            <span className="font-bold">Row {p.line}:</span> {p.message}
          </li>
        ))}
      </ul>
      {preview.problems.length > shown.length ? <p className="mt-1">And {preview.problems.length - shown.length} more.</p> : null}
    </Banner>
  );
}

export function WindowCard({
  preview,
  value,
  problem,
  onChange,
}: {
  preview: ImportPreview;
  value: { start: string; end: string };
  problem: string | null;
  onChange: (w: { start: string; end: string }) => void;
}) {
  const from =
    preview.windowFrom === 'filename'
      ? 'Suggested from the month in the file name.'
      : preview.windowFrom === 'rows'
        ? 'Suggested from the first and last appointment in the file.'
        : null;
  return (
    <section aria-labelledby="imp-window" className="plate space-y-3 p-4 md:p-5">
      <h2 id="imp-window" className="text-[19px] font-extrabold text-ink">
        Days this file covers
      </h2>
      <p className="text-[16px] font-medium text-ink-2">
        {`An appointment from ${SOURCE_LABEL} on one of these days that is not in this file is marked removed (it comes back if a later file lists it). Appointments on other days are left alone.`}{' '}
        {from}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="First day" error={problem}>
          <Input type="date" value={value.start} onChange={(e) => onChange({ ...value, start: e.currentTarget.value })} aria-invalid={problem ? true : undefined} />
        </Field>
        <Field label="Last day">
          <Input type="date" value={value.end} onChange={(e) => onChange({ ...value, end: e.currentTarget.value })} aria-invalid={problem ? true : undefined} />
        </Field>
      </div>
      {preview.outsideWindow > 0 ? (
        <p className="text-[15px] font-semibold text-warn">
          {`${plural(preview.outsideWindow, 'appointment')} in the file ${preview.outsideWindow === 1 ? 'is' : 'are'} outside these days: saved all the same.`}
        </p>
      ) : null}
    </section>
  );
}

function ChoiceTag({ chosenNow, saved }: { chosenNow: boolean; saved: boolean }) {
  if (chosenNow) return <Tag tone="ok">Your choice</Tag>;
  return saved ? <Tag tone="line">Chosen before</Tag> : <Tag tone="warn">Guess: check it</Tag>;
}

export function ServicesCard({
  services,
  value,
  touched,
  onChange,
}: {
  services: readonly ServiceOption[];
  value: Record<string, AppointmentKind>;
  touched: readonly string[];
  onChange: (name: string, kind: AppointmentKind) => void;
}) {
  return (
    <section aria-labelledby="imp-services" className="plate space-y-3 p-4 md:p-5">
      <SectionHead id="imp-services" count={services.length}>
        Services
      </SectionHead>
      <p className="text-[16px] font-medium text-ink-2">
        Estimate visits show on the assigned estimator’s phone; installs on their crew’s phone. Other appointments are listed here only.
      </p>
      <ul className="divide-y divide-solid divide-line">
        {services.map((s) => (
          <li key={s.name} className="grid gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[1fr_minmax(16rem,22rem)] sm:items-center">
            <div className="min-w-0 space-y-1">
              <p className="text-[17px] font-extrabold text-ink [overflow-wrap:anywhere]">{s.name}</p>
              <div className="flex flex-wrap items-center gap-2 text-[15px] font-medium text-ink-2">
                <span>{plural(s.count, 'appointment')}</span>
                <ChoiceTag chosenNow={touched.includes(s.name)} saved={s.saved} />
              </div>
            </div>
            <Select aria-label={`Kind of ${s.name}`} value={value[s.name] ?? s.kind} onChange={(e) => onChange(s.name, e.currentTarget.value as AppointmentKind)}>
              {APPOINTMENT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </Select>
          </li>
        ))}
      </ul>
    </section>
  );
}

const NONE = '';

export function PeopleCard({
  preview,
  value,
  touched,
  onChange,
}: {
  preview: ImportPreview;
  value: Record<string, string | null>;
  touched: readonly string[];
  onChange: (name: string, profileId: string | null) => void;
}) {
  const label = (p: PersonOption) => (touched.includes(p.name) ? 'Your choice' : MATCH_LABELS[p.how]);
  const tone = (p: PersonOption): TagTone => (touched.includes(p.name) ? 'ok' : p.how === 'none' || p.how === 'ambiguous' ? 'warn' : 'line');
  return (
    <section aria-labelledby="imp-people" className="plate space-y-3 p-4 md:p-5">
      <SectionHead id="imp-people" count={preview.people.length}>
        People
      </SectionHead>
      <p className="text-[16px] font-medium text-ink-2">
        {`Who each name in ${SOURCE_LABEL} is on your team. An estimate visit goes to its person’s phone; an install goes to the crew most of its people are on.`}
      </p>
      <ul className="divide-y divide-solid divide-line">
        {preview.people.map((p) => (
          <li key={p.name} className="grid gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[1fr_minmax(16rem,22rem)] sm:items-center">
            <div className="min-w-0 space-y-1">
              <p className="text-[17px] font-extrabold text-ink [overflow-wrap:anywhere]">{p.name}</p>
              <div className="flex flex-wrap items-center gap-2 text-[15px] font-medium text-ink-2">
                <span>{plural(p.count, 'appointment')}</span>
                <Tag tone={tone(p)}>{label(p)}</Tag>
              </div>
            </div>
            <Select
              aria-label={`Team member for ${p.name}`}
              value={value[p.name] ?? NONE}
              onChange={(e) => onChange(p.name, e.currentTarget.value === NONE ? null : e.currentTarget.value)}
            >
              <option value={NONE}>Not on the team</option>
              {preview.team.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </Select>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PartsCard({ preview, hidden, onChange }: { preview: ImportPreview; hidden: readonly string[]; onChange: (name: string, show: boolean) => void }) {
  const isHidden = new Set(hidden);
  return (
    <section aria-labelledby="imp-parts" className="plate space-y-3 p-4 md:p-5">
      <SectionHead id="imp-parts" count={preview.parts.length}>
        Parts
      </SectionHead>
      <p className="text-[16px] font-medium text-ink-2">
        Crews see the ticked parts on their installs, with how many. Lines about money (sales, rebates, fees, deposits, tax) start unticked.
      </p>
      <p className="text-[16px] font-medium text-ink-2">
        These are for the booking card. On a job&apos;s Scope card crews see the customer&apos;s prices and every rebate either way; a part of work unticked here shows
        there by its amount only.
      </p>
      <ul className="grid gap-x-6 sm:grid-cols-2">
        {preview.parts.map((p) => (
          <li key={p.name}>
            <label className="flex min-h-12 cursor-pointer items-center gap-3 py-1 text-[16px] font-semibold text-ink">
              <input
                type="checkbox"
                checked={!isHidden.has(p.name)}
                onChange={(e) => onChange(p.name, e.currentTarget.checked)}
                className="h-6 w-6 shrink-0 accent-[var(--ink)]"
              />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {p.name}
                {isHidden.has(p.name) ? <span className="ml-2 text-[14px] font-medium text-ink-2">(crews do not see it)</span> : null}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}

function rowWho(r: PreviewRow) {
  return whoGoes({ kind: r.kind, assignedName: r.assigned, agentName: r.agentName, additionalAgents: [], crewName: r.crew });
}

export function Rows({ preview }: { preview: ImportPreview }) {
  const today = nyDate(new Date());
  const when = (r: PreviewRow) => `${dayLabel(r.day, today)} · ${formatTime(r.startsAt)}`;
  return (
    <section aria-labelledby="imp-rows" className="space-y-3">
      <SectionHead id="imp-rows" count={preview.rowCount}>
        Appointments in the file
      </SectionHead>
      {preview.rows.length < preview.rowCount ? (
        <p className="text-[15px] font-medium text-ink-2">
          Showing the first {preview.rows.length} of {preview.rowCount}. The counts above cover them all.
        </p>
      ) : null}
      <ul aria-label="Appointments in the file" className="plate divide-y divide-solid divide-line @4xl:hidden">
        {preview.rows.map((r) => (
          <li key={r.externalId} className="space-y-1 px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <p className="text-[15px] font-bold text-ink-2">{when(r)}</p>
              <Tag tone={STATUS_TONE[r.status]}>{ROW_STATUS_LABELS[r.status]}</Tag>
            </div>
            <p className="text-[18px] font-extrabold text-ink">{r.customer}</p>
            <p className="text-[15px] font-medium text-ink-2">{[r.city, r.service].filter(Boolean).join(' · ')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <KindTag kind={r.kind} />
            </div>
            <WhoLine who={rowWho(r)} className="text-[15px]" />
          </li>
        ))}
      </ul>
      <div className={`${TABLE.plate} hidden @4xl:block`}>
        <table className={`${TABLE.table} table-fixed`}>
          <caption className="sr-only">Appointments in the file</caption>
          <colgroup>
            <col className="w-44" />
            <col />
            <col />
            <col className="w-56" />
            <col className="w-36" />
          </colgroup>
          <thead>
            <tr className={TABLE.headRow}>
              <th scope="col" className={TABLE.th}>
                When
              </th>
              <th scope="col" className={TABLE.th}>
                Customer
              </th>
              <th scope="col" className={TABLE.th}>
                Service
              </th>
              <th scope="col" className={TABLE.th}>
                Who goes
              </th>
              <th scope="col" className={TABLE.th}>
                Status
              </th>
            </tr>
          </thead>
          <tbody className={TABLE.body}>
            {preview.rows.map((r) => (
              <tr key={r.externalId} className="align-top">
                <td className={`${TABLE.td} font-semibold text-ink`}>{when(r)}</td>
                <td className={TABLE.td}>
                  <p className="font-extrabold text-ink">{r.customer}</p>
                  {r.city ? <p className="text-[15px] font-medium text-ink-2">{r.city}</p> : null}
                </td>
                <td className={TABLE.td}>
                  <p className="font-semibold text-ink">{r.service}</p>
                  <div className="mt-1.5">
                    <KindTag kind={r.kind} />
                  </div>
                </td>
                <td className={`${TABLE.td} text-[15px]`}>
                  <WhoLine who={rowWho(r)} />
                </td>
                <td className={TABLE.td}>
                  <Tag tone={STATUS_TONE[r.status]}>{ROW_STATUS_LABELS[r.status]}</Tag>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Removed({ preview }: { preview: ImportPreview }) {
  const today = nyDate(new Date());
  return (
    <section aria-labelledby="imp-removed" className="space-y-3">
      <SectionHead id="imp-removed" count={preview.removed.length}>
        Marked removed
      </SectionHead>
      <p className="text-[15px] font-medium text-ink-2">
        {`In ${SOURCE_LABEL} before, on a day this file covers, but not in this file. They stay in the list with a Removed tag and come back if a later file lists them.`}
      </p>
      <ul aria-label="Marked removed" className="plate divide-y divide-solid divide-line">
        {preview.removed.map((r) => (
          <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3">
            <span className="text-[17px] font-extrabold text-ink">{r.customer}</span>
            <span className="text-[15px] font-medium text-ink-2">
              {`${dayLabel(r.day, today)} · ${formatTime(r.startsAt)}`}
              {r.service ? ` · ${r.service}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
