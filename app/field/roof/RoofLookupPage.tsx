'use client';
// The Roof lookup page: the whole roof takeoff for any address, without an estimate, in the
// Daymark field register. One address box (?address= fills it in but never looks it up; "lat,lng",
// from an old Roof Takeoff map-pin link, is looked up as that spot), which suggests the houses this
// phone knows as the estimator types (their estimates on it, the recent lookups they may read; no
// lookup while typing: ./AddressBox), says exactly what to add when Google couldn't find the house
// from it ("Add the town or ZIP."), and adds the business's state (the business profile's, never
// one from the code) when the address names no state or ZIP (lib/roof/typedAddress). Use my
// location looks up the roof where the phone is, as a spot; a failed lookup offers the ways round
// it, Measure by hand among them (a new estimate at the address, opened on its Attic's Measure:
// lib/roof/byHand), so the page never dead-ends. Once a lookup runs or shows, the box folds into
// a one-line address bar (the address, an Edit pencil that opens the box again, and the ⋯ menu:
// Print or save PDF, Copy summary, New lookup), and the screen is the takeoff's
// (the photo, how far to trust it with the house check, Adjust; the photo beside the rest on a
// desktop). The dock holds the attic floor, roof deck and pitch, live, and "Start an estimate
// here": a new estimate with the house's address, an Attic area filled with the attic floor (and a
// Garage area with its ceiling when a lower roof is answered Garage) through lib/roof/apply, and
// this lookup handed over (a roof tapped on the photo too); it opens on the Areas step at the Attic.
// Under the takeoff, the recent lookups (opening one shows the saved lookup, no new Google call; a
// roof tapped on the photo is titled by the house it is near). They are kept on the phone too
// (P1-B): with no signal the list is the lookups saved on this phone, and each opens as it was saved,
// with the house check, the lower-roof question and "Start an estimate here" all working offline.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { db, getCachedBundle, keepOnlyRoofLookupsOf, newLocalEstimate, switchUser, type CachedProfile } from '@/lib/offline/db';
import { refreshBundle } from '@/lib/offline/sync';
import {
  fetchRecentLookups,
  fetchSavedLookup,
  houseLookup,
  keepRecentOnPhone,
  linkedLookupNote,
  LookupFailed,
  recentOnPhone,
  savedLookupOnPhone,
  seedHouse,
  selectChecks,
  selectRake,
  setLookupViewer,
  showLookup,
  startRoofLookup,
  type RoofLookup,
} from '@/lib/offline/roofLookup';
import { LEFT_OUT_TOO_BIG, lookupAddress, NOT_CONFIGURED_MESSAGE, pitchText, roundSqft, whenText, type LatLng } from '@/lib/roof/lookup';
import { startAddresses, type UsAddress } from '@/lib/roof/address';
import type { RecentLookup } from '@/lib/roof/recent';
import { checkTypedAddress } from '@/lib/roof/typedAddress';
import { estimateSuggestions, lookupSuggestions } from '@/lib/roof/suggest';
import { measureByHandDraft } from '@/lib/roof/byHand';
import { newEstimatePlace } from '@/lib/field/newPlace';
import type { PricingBundle } from '@/lib/pricing';
import { newDraft } from '@/lib/sync/draft';
import { startEstimate, TRACE_FIRST, type ApplyChoices } from '@/lib/roof/apply';
import { photoOnly } from '@/lib/roof/trace';
import { startFaces } from '@/lib/roof/structures';
import { estimateHref } from '@/lib/field/fix';
import { num } from '@/lib/format';
import { Banner, Button, Card, CloudOff, cx, House, HousePlus, Icon, IconButton, LoaderCircle, LocateFixed, PencilLine, Pointer, Satellite, Search, Tag, X } from '@/components/daymark';
import { PageHeader } from '@/components/shell';
import { useLive, useOnline } from '../hooks';
import { BlockedLink, HouseReadout, ShareMenu, TakeoffBody, TakeoffDock, TARGETS, useTakeoff, type Takeoff } from '../measure/RoofTakeoff';
import { sourceInfo, useRoofConfigured } from '../measure/RoofLookup';
import { lowerRoofBlock } from '../measure/roof/StructuresList';
import { useFindMe } from '../measure/roof/useFindMe';
import { AddressBox } from './AddressBox';

const noSubscribe = () => () => undefined;
/** The address from ?address= (trimmed, at most 200 characters), once on the phone. */
function useAddressParam(): string {
  const search = useSyncExternalStore(
    noSubscribe,
    () => window.location.search,
    () => '',
  );
  return useMemo(() => (new URLSearchParams(search).get('address') ?? '').replace(/\s+/g, ' ').trim().slice(0, 200), [search]);
}

/** The lookup from ?lookup= (the tech sheet's "Open in Roof lookup"): a lookup id, or none. */
function useLookupParam(): string | null {
  const search = useSyncExternalStore(
    noSubscribe,
    () => window.location.search,
    () => '',
  );
  return useMemo(() => {
    const id = new URLSearchParams(search).get('lookup') ?? '';
    return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? id : null;
  }, [search]);
}

/** The house on screen: the store's key for it, what to call it, and its address as typed (none for a spot). */
type Shown = { key: string; label: string; near: string | null };

/**
 * The business details the page uses, from the pricing bundle this phone keeps (the business
 * profile's town and state: lib/quotes/profile businessInfo): the state added to an address typed
 * without one, and where an estimate with no address starts. Fetched once when the phone has none.
 */
function useBusiness(online: boolean): PricingBundle['business'] | null {
  const [business, setBusiness] = useState<PricingBundle['business'] | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      const cached = await getCachedBundle().catch(() => null);
      const bundle = cached ?? (online && navigator.onLine ? await refreshBundle().catch(() => null) : null);
      if (live) setBusiness(bundle?.business ?? null);
    })();
    return () => {
      live = false;
    };
  }, [online]);
  return business;
}

/** The recent lookups (the owner's: everyone's), read again after each new lookup; null while loading. */
function useRecentLookups(online: boolean, refreshKey: string, ownerId: string): { items: RecentLookup[]; error: string | null } | null {
  const [list, setList] = useState<{ items: RecentLookup[]; error: string | null } | null>(null);
  useEffect(() => {
    // navigator.onLine too: the first render after the page opens offline still says online.
    if (!online || !navigator.onLine) return;
    let live = true;
    fetchRecentLookups().then(
      (items) => {
        if (!live) return;
        setList({ items, error: null });
        // Kept on the phone too (free: no Google call), so they open with no signal later.
        void keepRecentOnPhone(items, ownerId);
      },
      (e: unknown) =>
        live &&
        setList((prev) => ({
          items: prev?.items ?? [],
          error: e instanceof LookupFailed ? e.message : "Couldn't load the recent lookups.",
        })),
    );
    return () => {
      live = false;
    };
  }, [online, refreshKey, ownerId]);
  return list;
}

export function RoofLookupPage({ profile }: { profile: CachedProfile }) {
  const online = useOnline();
  const configured = useRoofConfigured(online);
  const prefill = useAddressParam();
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? prefill;
  const [formError, setFormError] = useState<string | null>(null);
  // The suggestions under the box: open once the estimator types, closed by a choice, Escape or Look up.
  const [listOpen, setListOpen] = useState(false);
  const business = useBusiness(online);
  const me = useFindMe();
  const [byHand, setByHand] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [shown, setShown] = useState<Shown | null>(null);
  // The address box, open again over a lookup on screen (the Edit pencil).
  const [editing, setEditing] = useState(false);
  const t = useTakeoff({
    estimateId: null,
    areaId: null,
    address: shown?.key ?? '',
    job: 'attic',
    near: shown?.near ?? null,
  });
  const box = useRef<HTMLInputElement>(null);
  const owner = profile.role === 'owner';
  // The house check is the person's own ("Confirmed today 7:30 AM by Pat"), and so are the lookups
  // saved on the phone: anyone else's go (customers' addresses), as the field app's switchUser does.
  useEffect(() => setLookupViewer(profile), [profile]);
  useEffect(() => {
    keepOnlyRoofLookupsOf(profile.userId).catch(() => undefined);
  }, [profile.userId]);
  const docked = Boolean(shown && (t.state.running || (t.result && t.last)));
  const folded = Boolean(shown) && !editing;

  const lookUp = (e: FormEvent) => {
    e.preventDefault();
    setListOpen(false);
    // What to add, said under the box (no lookup); else the address, with the business's state
    // when it names neither a state nor a ZIP.
    const typedNow = checkTypedAddress(text, { state: business?.newEstimate.state ?? null });
    if (!typedNow.ok) {
      setFormError(typedNow.message);
      box.current?.focus();
      return;
    }
    setFormError(null);
    setEditing(false);
    me.clear();
    if (typedNow.pin) {
      // A spot ("lat,lng"): looked up there, like a roof tapped on the photo.
      const pin = typedNow.pin;
      const key = `Map pin ${pin.lat},${pin.lng}`;
      setShown({
        key,
        label: `the map pin at ${pin.lat}, ${pin.lng}`,
        near: null,
      });
      startIfNew(key, pin);
      return;
    }
    const address = typedNow.address;
    // The box shows what was looked up (the state added, too), for the next edit.
    if (typedNow.stateAdded) setTyped(address);
    setShown({ key: address, label: address, near: address });
    // A house already looked up on this page shows again; "Look up again" makes a new lookup.
    startIfNew(address, null);
  };

  // Use my location: the roof where the phone is, looked up as a spot (as an old map-pin link is).
  const locate = async () => {
    setListOpen(false);
    const pin = await me.find();
    if (!pin) return;
    setFormError(null);
    setEditing(false);
    const key = `Map pin ${pin.lat},${pin.lng}`;
    setShown({ key, label: `your location (${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)})`, near: null });
    startIfNew(key, pin);
  };

  // Measure by hand, after a failed lookup: a new estimate at the address looked up (for a spot,
  // where any new estimate starts), its Attic's Measure open. Only the phone's copy is written.
  const measureByHand = async () => {
    if (byHand.busy) return;
    setByHand({ busy: true, error: null });
    try {
      const { draft, areaId } = measureByHandDraft(shown?.near ?? null, newEstimatePlace({ business: business ?? undefined }));
      await switchUser(profile);
      await db().estimates.put(newLocalEstimate(draft, profile.userId));
      window.location.assign(estimateHref(draft.id, { step: 'areas', areaId, open: 'measure' }));
    } catch (e) {
      console.error('[roof] could not start the estimate to measure by hand', e);
      setByHand({ busy: false, error: "Couldn't start the estimate on this phone. Try again." });
    }
  };

  // Houses the box can suggest: this person's estimates on the phone, then the recent lookups they may read.
  const recent = useRecentLookups(online, t.last?.lookupId ?? '', profile.userId);
  const estimates = useLive(() => db().estimates.where('ownerId').equals(profile.userId).toArray(), [profile.userId], []);
  const suggestions = useMemo(() => [...estimateSuggestions(estimates, profile.userId), ...lookupSuggestions(recent?.items ?? [])], [estimates, profile.userId, recent]);

  // ?lookup=<id> (a job's Roof card, "Open in Roof lookup"): that saved lookup opens as a recent one
  // does, with no new lookup, but for ?address=, the job's own address: Google may have matched the road
  // or the house next door, so the page compares the two, and Look up again looks the job's house up. One
  // this person may not read (an estimator, someone else's lookup) leaves that address in the box.
  const linked = useLookupParam();
  const [linkNote, setLinkNote] = useState<string | null>(null);
  const linkedOnce = useRef(false);
  useEffect(() => {
    if (!linked || linkedOnce.current || !online || !navigator.onLine) return;
    linkedOnce.current = true;
    fetchSavedLookup(linked).then(
      (lookup) => {
        const address = prefill || lookup.result.address;
        const label = address ?? 'The roof of this job';
        showLookup(null, label, lookup, { label, tapped: false, by: null });
        setShown({ key: label, label, near: address });
        if (address) setTyped(address);
      },
      (e) => {
        // No answer: asked again when the signal comes back.
        if (e instanceof LookupFailed && e.code === 'unreachable') linkedOnce.current = false;
        setLinkNote(linkedLookupNote(e, profile.role, Boolean(prefill)));
      },
    );
  }, [linked, online, prefill, profile.role]);

  // The pencil (and a failed lookup's Edit address) opens the box with the cursor in it.
  const editAddress = () => setEditing(true);
  useEffect(() => {
    if (!editing) return;
    box.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    box.current?.focus();
    box.current?.select();
  }, [editing]);

  return (
    <>
      {/* --photo-room: what else shares the first screen with the photo (the bar, the house check, the dock and the tab bar). */}
      <main className={cx('mx-auto w-full max-w-2xl px-4 pb-8 [--photo-room:480px] lg:max-w-5xl lg:px-8 lg:pt-8 lg:[--photo-room:180px]', folded ? 'space-y-4 pt-3' : 'space-y-5 pt-5')}>
        {folded ? (
          <h1 className="sr-only">Roof lookup</h1>
        ) : (
          <PageHeader
            title={
              <span className="inline-flex items-center gap-2.5">
                <Icon icon={Satellite} size="l" />
                Roof lookup
              </span>
            }
            description="Measure any roof from Google's aerial photo. No estimate needed."
          />
        )}

        {!online && !folded ? (
          <Banner tone="hazard" icon={CloudOff} title="Offline." live={false}>
            The roof lookup needs internet. Your estimates still work offline.
          </Banner>
        ) : online && !configured ? (
          <Banner tone="warn" live={false}>
            {NOT_CONFIGURED_MESSAGE}
          </Banner>
        ) : null}

        {folded && shown ? (
          <AddressBar
            label={shown.label}
            offline={!online}
            onEdit={editAddress}
            menu={<ShareMenu data={t.data} busy={Boolean(t.state.running)} onNewLookup={t.result && online ? () => t.start({ pin: t.last?.pin ?? null, fresh: true }) : null} />}
          />
        ) : (
        <Card className="lg:max-w-2xl">
          <form onSubmit={lookUp} className="space-y-4" noValidate>
            <AddressBox
              value={text}
              onChange={(v) => {
                setTyped(v);
                setFormError(null);
              }}
              error={formError}
              hint={owner ? 'Each lookup is a paid Google request. A house looked up in the last day comes back free.' : 'The street and town, or the whole address with the ZIP.'}
              suggestions={suggestions}
              inputRef={box}
              open={listOpen}
              onOpen={setListOpen}
            />
            {/* Hi-vis until there is a result (then the dock's "Start an estimate here" is the one action) or an error (then its next step is). */}
            <div className={cx('grid gap-3', shown && 'grid-cols-[auto_1fr]')}>
              {shown ? (
                <Button size="lg" icon={X} onClick={() => setEditing(false)}>
                  Cancel
                </Button>
              ) : null}
              <Button type="submit" variant={docked || t.state.error ? 'secondary' : 'primary'} size="lg" block icon={Search} disabled={!online || !configured || Boolean(t.state.running)}>
                Look up
              </Button>
            </div>
            {/* Only where the browser can say where the phone is. */}
            {me.available ? (
              <Button block icon={me.busy ? LoaderCircle : LocateFixed} disabled={!online || !configured || Boolean(t.state.running) || me.busy} onClick={() => void locate()}>
                {me.busy ? 'Finding you…' : 'Use my location'}
              </Button>
            ) : null}
            {me.error ? (
              <p role="alert" className="text-[15px] leading-snug font-bold text-ink">
                {me.error}
              </p>
            ) : null}
          </form>
        </Card>
        )}

        {linkNote && !shown ? (
          <p role="status" className="text-[15.5px] leading-snug font-bold text-ink" data-testid="roof-link-note">
            {linkNote}
          </p>
        ) : null}

        {shown ? <TakeoffBody t={t} mode="page" layout="split" label={shown.label} steps={{ onEditAddress: editAddress, onMeasure: () => void measureByHand() }} /> : null}
        {byHand.busy || byHand.error ? (
          <p role={byHand.error ? 'alert' : undefined} className={cx('text-[15px] font-bold', byHand.error ? 'text-bad' : 'text-ink-2')}>
            {byHand.error ?? 'Starting the estimate…'}
          </p>
        ) : null}

        <RecentCard
          online={online}
          owner={owner}
          ownerId={profile.userId}
          refreshKey={t.last?.lookupId ?? ''}
          list={recent}
          onOpen={(r, lookup) => {
            const key = r.tapped ? `${r.label} ${r.id}` : r.label;
            showLookup(null, key, lookup, r);
            setShown({ key, label: r.label, near: r.tapped ? null : r.label });
            setEditing(false);
            if (!r.tapped) setTyped(r.label);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />

        {/* Room for the dock, so the last lookups are never under it. */}
        {docked ? <div aria-hidden className="h-[calc(230px+var(--shell-safe))]" /> : null}
      </main>

      {shown ? <StartBar t={t} typed={shown.near} profile={profile} /> : null}
    </>
  );
}

/**
 * The address once a lookup runs or shows: one line (two when long), the Edit pencil that opens the
 * box again, and the ⋯ menu. With no signal, a tag says so (the lookup on screen still works).
 */
function AddressBar({ label, offline, onEdit, menu }: { label: string; offline: boolean; onEdit: () => void; menu: ReactNode }) {
  return (
    <div className="plate flex min-h-14 items-center gap-1 py-1 pr-1 pl-3.5 lg:max-w-2xl">
      <p data-testid="roof-address" className="line-clamp-2 min-w-0 flex-1 text-[16px] leading-tight font-bold text-ink [overflow-wrap:anywhere]">
        {label}
      </p>
      {offline ? (
        <Tag tone="warn" icon={CloudOff}>
          Offline
        </Tag>
      ) : null}
      <IconButton icon={PencilLine} label="Edit address" variant="ghost" onClick={onEdit} />
      {menu}
    </div>
  );
}

/** Looks a typed address (or spot) up unless this page already has (or is getting) it. */
function startIfNew(key: string, pin: LatLng | null) {
  const h = houseLookup(null, key);
  if (!h.running && !h.last) startRoofLookup({ estimateId: null, areaId: null, address: key, pin });
}

/** The house's and the garage's face choices with the overhang, as the page has them, for lib/roof/apply. */
function pageChoices(t: Takeoff): ApplyChoices | null {
  if (!t.result || !t.houseChoices) return null;
  const faces = (c: { excluded: readonly number[]; unmatchedOut: boolean }) => ({ excluded: [...c.excluded], unmatchedOut: c.unmatchedOut });
  // The page is about the house; the garage's faces are what a garage area would start on.
  const garage = t.state.faces.garage ?? startFaces(t.result, t.structures, t.roles, 'garage');
  return { overhangIn: t.houseChoices.overhangIn, rakeIn: t.houseChoices.rakeIn, house: faces(t.houseChoices), garage: faces(garage), ...(t.buildings.length ? { buildings: t.buildings } : {}) };
}

/** What Start would make, on a stand-in draft (no ids used up, nothing stored): for the dock's note. */
function startPreview(parsed: UsAddress, t: Takeoff, choices: ApplyChoices) {
  let n = 0;
  const uuid = () => `preview-${++n}`;
  const draft = { ...newDraft(new Date(0), uuid), areas: [] };
  draft.property = { ...draft.property, ...parsed };
  return startEstimate(draft, t.result!, choices, { structures: t.structures, roles: t.roles }, { uuid });
}

/**
 * "Start an estimate here": a new estimate with the house's address and its areas already filled
 * from this lookup (lib/roof/apply's startEstimate: the Attic with the attic floor, and a Garage
 * when a lower roof is answered Garage), with the lookup handed over, so the areas open on it with
 * no new lookup. The address is Google's, keeping the typed house number when Google matched only
 * the road; for a roof tapped on the photo, the address the house was first looked up by. When
 * Google matched another house number or street than the one typed, the typed one (the house the
 * estimator checked or tapped), with Google's one tap away (lib/roof/address startAddresses). Only
 * the phone's own copy is written (as for any new estimate), so it works with no signal too.
 */
function StartBar({ t, typed, profile }: { t: Takeoff; typed: string | null; profile: CachedProfile }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = startAddresses(t.result?.address ?? t.state.matchedAddress, typed);
  // Google's address instead of the typed one, chosen for this lookup.
  const [googleFor, setGoogleFor] = useState<string | null>(null);
  const lookupId = t.last?.lookupId ?? null;
  const useGoogle = options.length > 1 && googleFor !== null && googleFor === lookupId;
  const parsed = (useGoogle ? options[1] : options[0]) ?? null;
  const other = options.length > 1 ? (useGoogle ? options[0] : options[1]) : null;
  const lower = lowerRoofBlock(t);
  const choices = pageChoices(t);
  // The dock's note says what Start makes, worked out by the very code that makes it.
  const preview = parsed && t.result && choices ? startPreview(parsed, t, choices) : null;
  const reason = !parsed
    ? t.result?.address
      ? "Google's address for this roof isn't a full street address. Start the estimate from the estimate list."
      : 'Google gave no street address for the roof you tapped. Start the estimate from the estimate list.'
    : t.result && photoOnly(t.result)
      ? TRACE_FIRST
      : t.needsConfirm
        ? 'Check the house first: tap Right house.'
        : (lower?.text ?? (t.f?.overLeftOut ? LEFT_OUT_TOO_BIG : null));
  const start = async () => {
    if (!parsed || !t.last || !choices || reason) return;
    setBusy(true);
    setError(null);
    try {
      const blank = newDraft();
      blank.property = { ...blank.property, ...parsed };
      // The new areas keep where their numbers came from (lib/roof/sources).
      const { draft, open } = startEstimate({ ...blank, areas: [] }, t.result!, choices, { structures: t.structures, roles: t.roles }, { source: sourceInfo(t) });
      await switchUser(profile);
      await db().estimates.put(newLocalEstimate(draft, profile.userId));
      // Kept on the phone before the page changes, so the new estimate opens on it (with no signal too).
      await seedHouse({
        estimateId: draft.id,
        address: lookupAddress(parsed)!,
        lookup: t.last,
        overhangIn: t.state.overhangIn,
        rakeIn: selectRake(t.state),
        checks: selectChecks(t.state),
        faces: t.state.faces,
        roles: t.state.roles,
        confirmed: t.state.confirmed,
        check: t.state.check,
        wastePct: t.state.wastePct,
        trace: t.state.trace,
        buildings: t.state.buildings,
      });
      // A full page load: the field app opens an estimate from ?e= when it starts, here on the
      // Areas step with the Attic open (older copies of the app ignore the extra params).
      window.location.assign(estimateHref(draft.id, { step: 'areas', areaId: open }));
    } catch (e) {
      console.error('[roof] could not start the estimate', e);
      setError("Couldn't start the estimate on this phone. Try again.");
      setBusy(false);
    }
  };
  return (
    <TakeoffDock
      t={t}
      position="fixed"
      readout={<HouseReadout t={t} />}
      blocked={error ?? (reason ? <BlockedLink text={reason} target={!parsed ? null : t.needsConfirm ? TARGETS.house : (lower?.target ?? (t.f?.overLeftOut ? TARGETS.faces : null))} /> : null)}
      note={
        preview ? (
          <>
            <span>{preview.note}</span>
            {other ? (
              <>
                {' '}
                <button type="button" onClick={() => setGoogleFor(useGoogle ? null : lookupId)} className="-my-[11px] inline-block py-[11px] font-bold text-ink underline decoration-2 underline-offset-4">
                  Use {other.street} instead
                </button>
              </>
            ) : null}
          </>
        ) : null
      }
    >
      <Button variant="primary" size="lg" block icon={busy ? LoaderCircle : HousePlus} disabled={Boolean(reason) || busy || Boolean(t.state.running)} onClick={start}>
        {busy ? 'Starting…' : 'Start an estimate here'}
      </Button>
    </TakeoffDock>
  );
}

/**
 * A recent lookup as it was saved: the server's copy when there is signal (the phone's when the
 * server can't be reached), the phone's with none.
 */
async function openSaved(id: string, ownerId: string, onPhone: ReadonlyMap<string, RoofLookup>): Promise<RoofLookup> {
  const phone = onPhone.get(id);
  if (phone && !navigator.onLine) return phone;
  try {
    if (!navigator.onLine) throw new LookupFailed('No signal.', 'unreachable');
    return await fetchSavedLookup(id);
  } catch (e) {
    if (!(e instanceof LookupFailed) || e.code !== 'unreachable') throw e;
    const saved = phone ?? (await savedLookupOnPhone(id, ownerId));
    if (saved) return saved;
    throw new LookupFailed("No signal, and this lookup isn't saved on this phone.", 'unreachable');
  }
}

/**
 * The recent lookups (the owner sees everyone's). Opening one shows it as it was saved: no new Google
 * call. With signal they come from the server and are kept on the phone; with none, the list is the
 * lookups saved on this phone.
 */
function RecentCard({
  online,
  owner,
  ownerId,
  refreshKey,
  list,
  onOpen,
}: {
  online: boolean;
  owner: boolean;
  ownerId: string;
  refreshKey: string;
  /** The list (useRecentLookups), null while loading. */
  list: { items: RecentLookup[]; error: string | null } | null;
  onOpen: (r: RecentLookup, lookup: RoofLookup) => void;
}) {
  // With no signal: the lookups saved on this phone, each with the lookup to open.
  const [phone, setPhone] = useState<Array<{ item: RecentLookup; lookup: RoofLookup }> | null>(null);
  const [opening, setOpening] = useState<{
    id: string;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    if (online && navigator.onLine) return;
    let live = true;
    void recentOnPhone(ownerId).then((rows) => live && setPhone(rows));
    return () => {
      live = false;
    };
  }, [online, refreshKey, ownerId]);

  const offline = !online;
  const onPhone = new Map((phone ?? []).map((x) => [x.item.id, x.lookup]));
  const open = async (r: RecentLookup) => {
    setOpening({ id: r.id, error: null });
    try {
      onOpen(r, await openSaved(r.id, ownerId, onPhone));
      setOpening(null);
    } catch (e) {
      setOpening({
        id: r.id,
        error: e instanceof LookupFailed ? e.message : "Couldn't open that lookup. Try again.",
      });
    }
  };

  const note = 'text-[15px] font-medium text-ink-2';
  const items = offline ? (phone?.map((x) => x.item) ?? null) : (list?.items ?? null);
  return (
    <section aria-labelledby="recent-head" className="space-y-3 lg:max-w-2xl">
      <div className="space-y-1">
        <h2 id="recent-head" className="text-[22px] leading-tight font-extrabold text-ink">
          Recent lookups
        </h2>
        <p className={note}>
          {offline ? 'No signal: these are the lookups saved on this phone. ' : owner ? "Everyone's lookups. " : ''}Opening one shows it as it was saved, without a new lookup.
        </p>
      </div>
      {!items ? (
        <p className={note}>Loading…</p>
      ) : !offline && list?.error && !items.length ? (
        <p className="text-[15px] font-bold text-bad">{list.error}</p>
      ) : !items.length ? (
        <p className={note}>{offline ? 'No lookups saved on this phone yet. Recent lookups need a connection.' : 'No lookups yet. Look up an address above and it shows here.'}</p>
      ) : (
        <ul data-testid={offline ? 'recent-on-phone' : undefined} className="plate divide-y divide-solid divide-line overflow-hidden">
          {items.map((r) => {
            // The insulation numbers the lookup opens on: attic floor (and what a lower roof nobody
            // answered would add), roof deck and pitch (the roof surface is for roofers).
            const numbers = [
              r.atticFloorSqft !== null ? `attic floor ${num(roundSqft(r.atticFloorSqft))} sq ft${typeof r.lowerRoofSqft === 'number' ? ` (+${num(r.lowerRoofSqft)} sq ft lower roof?)` : ''}` : null,
              typeof r.deckSqft === 'number' ? `roof deck ${num(roundSqft(r.deckSqft))} sq ft` : null,
              r.mainPitch !== null ? pitchText(r.mainPitch) : null,
            ].filter(Boolean);
            return (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => open(r)}
                  disabled={opening?.id === r.id && !opening.error}
                  className="flex min-h-16 w-full items-start gap-3 px-4 py-3 text-left hover:bg-sunken disabled:opacity-60"
                >
                  <span className="mt-0.5 text-ink-2">
                    <Icon icon={r.tapped ? Pointer : House} size="s" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[17px] leading-snug font-bold text-ink [overflow-wrap:anywhere]">{r.label}</span>
                    <span className="block text-[15px] font-medium text-ink-3">
                      {whenText(new Date(r.lookedUpAt))}
                      {r.by ? ` · by ${r.by}` : ''}
                    </span>
                    {numbers.length ? <span className="block text-[15px] font-semibold text-ink-2">{numbers.join(' · ')}</span> : null}
                    {opening?.id === r.id ? <span className={cx('block text-[15px] font-bold', opening.error ? 'text-bad' : 'text-ink-2')}>{opening.error ?? 'Opening…'}</span> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
