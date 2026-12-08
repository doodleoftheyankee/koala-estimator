'use client';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FieldAppointment } from '@/lib/appointments/wire';
import {
  db,
  dismissRemovedNotice,
  getCachedAppointments,
  getCachedBundle,
  getMeta,
  getRemovedNotice,
  META,
  newLocalEstimate,
  switchUser,
  type CachedProfile,
  type RemovedNotice,
} from '@/lib/offline/db';
import { setLookupViewer } from '@/lib/offline/roofLookup';
import { AuthRequiredError, fetchAppointment, fetchEstimate, isReachable, onReachChange, refreshAppointments, refreshBundle, syncAll } from '@/lib/offline/sync';
import { draftFromAppointment } from '@/lib/field/appointmentDraft';
import { appointmentAction, localEstimatesByAppointment, missingEstimateNotice } from '@/lib/field/appointments';
import { bundleForNewEstimate, newEstimatePlace } from '@/lib/field/newPlace';
import { newDraft } from '@/lib/sync/draft';
import { removedNoticeText } from '@/lib/field/estimateList';
import { estimateHref, openFromSearch, type FixTarget } from '@/lib/field/fix';
import { menuFor, phoneTabs } from '@/lib/nav';
import { Banner, Button, ButtonLink, LoadingSteps } from '@/components/daymark';
import { useHideTabBar } from '@/components/shell';
import { EstimateEditor } from './EstimateEditor';
import { EstimateList } from './EstimateList';
import { useLive, useOnline } from './hooks';

/** The list, or one estimate; `open` is where a link asked it to open (the Areas step at an area). */
type View = { kind: 'list' } | { kind: 'edit'; id: string; open?: FixTarget | null };

const SYNC_INTERVAL_MS = 60_000;

export function FieldApp({ profile }: { profile: CachedProfile }) {
  const online = useOnline();
  const [view, setView] = useState<View>({ kind: 'list' });
  const [ready, setReady] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  // A sync the person asked for (Sync now): the header says "Syncing…" until it ends. Background
  // syncs (every minute, on reconnect) stay quiet and only move "Synced 2 min ago" along.
  const [syncing, setSyncing] = useState(false);
  // A new estimate waiting (at most 3 s) for the phone's first bundle, and one that started
  // without a town and state, which the editor fills when the bundle comes (review B flow-B13).
  const [starting, setStarting] = useState(false);
  const [placePending, setPlacePending] = useState<string | null>(null);
  // A booked visit whose estimate could not be opened, or a /field?appt= link to a visit this
  // phone does not have: said on the list, with Start estimate when the estimate is not one this
  // phone may open (startFrom).
  const [notice, setNotice] = useState<{ text: string; startFrom: FieldAppointment | null } | null>(null);
  // One Start estimate at a time: a second tap while the first is starting opens nothing new.
  const opening = useRef(false);
  const lastSync = useLive(() => getMeta<string>(META.lastSync), [], null as string | null);
  // Estimates taken off the phone because Koala removed them for good (the old demo's, on opening
  // or when the server refused one): said once, until the person taps OK.
  const removed = useLive(() => getRemovedNotice(profile.userId), [profile.userId], null as RemovedNotice | null);
  // Koala's database or sign-in service not answering (L36): the phone keeps working on its own copy.
  const reachable = useSyncExternalStore(onReachChange, isReachable, () => true);
  // An open estimate has its own bottom bar (price, Previous, Next): the menu's tab bar steps aside.
  useHideTabBar(view.kind === 'edit');

  const runSync = useCallback(
    () =>
      syncAll(profile.userId).catch((e) => {
        if (e instanceof AuthRequiredError) setSignedOut(true);
        else console.error(e);
      }),
    [profile.userId],
  );
  const syncNow = useCallback(() => {
    setSyncing(true);
    void runSync().finally(() => setSyncing(false));
  }, [runSync]);

  // Views are kept in component state + history.replaceState (not the Next router) so
  // switching screens never needs the network.
  const go = useCallback((v: View) => {
    setView(v);
    setNotice(null);
    const url = v.kind === 'edit' ? estimateHref(v.id) : '/field';
    window.history.replaceState(null, '', url);
    window.scrollTo(0, 0);
  }, []);

  const createEstimate = useCallback(
    async (appt?: FieldAppointment) => {
      // A new estimate starts in the town and state the bundle names, as a pair (L32, OD14), as the
      // phone last downloaded it, so it works offline too. On a phone's first open there is no bundle
      // yet: online, it waits for it, at most 3 s; one that starts blank is filled when it comes.
      // Started from a booked visit, it takes the visit's customer and address (and its town and
      // state, when the booking has them) and remembers the visit (lib/field/appointmentDraft.ts).
      const cached = await getCachedBundle();
      const wait = !cached && navigator.onLine;
      if (wait) setStarting(true);
      const place = newEstimatePlace(await bundleForNewEstimate(cached, refreshBundle, navigator.onLine));
      const fresh = newDraft(new Date(), undefined, place ?? undefined);
      const draft = appt ? draftFromAppointment(fresh, appt) : fresh;
      await db().estimates.put(newLocalEstimate(draft, profile.userId));
      setPlacePending(!draft.property.city.trim() && !draft.property.state.trim() ? draft.id : null);
      setStarting(false);
      go({ kind: 'edit', id: draft.id });
    },
    [go, profile.userId],
  );

  // Start estimate / Open estimate on a booked visit (its card, or a /field?appt=<id> link): the
  // estimate started from it on this phone, else the one the office's copy is linked to (fetched
  // when online), else a new one. Never a second estimate for a visit this phone started.
  const fromAppointment = useCallback(
    async (appt: FieldAppointment) => {
      if (opening.current) return;
      opening.current = true;
      try {
        const mine = await db().estimates.where('ownerId').equals(profile.userId).toArray();
        const action = appointmentAction(appt, localEstimatesByAppointment(mine));
        if (action.kind === 'elsewhere') return; // its card offers no button
        if (action.kind === 'start') {
          await createEstimate(appt);
          return;
        }
        const id = action.estimateId;
        if (!(await db().estimates.get(id)) && navigator.onLine) await fetchEstimate(id, profile.userId);
        if (await db().estimates.get(id)) go({ kind: 'edit', id });
        else {
          go({ kind: 'list' });
          // Koala answered and still did not give it: not this phone's to open (never "no signal").
          const missing = missingEstimateNotice({ online: navigator.onLine, reachable: isReachable() });
          setNotice({ text: missing.text, startFrom: missing.offerStart ? appt : null });
        }
      } finally {
        opening.current = false;
      }
    },
    [createEstimate, go, profile.userId],
  );

  // A satellite lookup's house check is the person's own ("Confirmed today 7:30 AM by Pat").
  useEffect(() => setLookupViewer(profile), [profile]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await switchUser(profile);
      const params = new URLSearchParams(window.location.search);
      const id = params.get('e');
      const apptId = params.get('appt');
      if (params.get('new') === '1') await createEstimate();
      else if (apptId) {
        // A booked visit's link: from the phone's copy, downloaded first when it is not there yet,
        // else that one visit (the owner or the office starting from someone else's on the Schedule).
        const find = async () => (await getCachedAppointments(profile.userId))?.items.find((a) => a.id === apptId) ?? null;
        const signedOutOn = (e: unknown) => {
          if (e instanceof AuthRequiredError) setSignedOut(true);
          return null;
        };
        let appt = await find();
        if (!appt && navigator.onLine) {
          await refreshAppointments(profile.userId).catch(signedOutOn);
          appt = (await find()) ?? (await fetchAppointment(apptId).catch(signedOutOn));
        }
        if (cancelled) return;
        if (appt) await fromAppointment(appt);
        else {
          go({ kind: 'list' });
          setNotice({ text: 'That booked visit is not in your list on this phone. It may have moved to another day or another person.', startFrom: null });
        }
      } else if (id) {
        if (!(await db().estimates.get(id)) && navigator.onLine) await fetchEstimate(id, profile.userId);
        const found = Boolean(await db().estimates.get(id));
        // A link may ask for a step and an area ("Start an estimate here": the Areas step with the
        // Attic it filled open). Once open, the address is the plain ?e= link again, so a reload or
        // a shared link opens the estimate as it always did.
        const open = found ? openFromSearch(params) : null;
        if (!cancelled) setView(found ? { kind: 'edit', id, open } : { kind: 'list' });
        if (!cancelled && found && (params.has('step') || params.has('area'))) window.history.replaceState(null, '', estimateHref(id));
      }
      if (!cancelled) setReady(true);
      runSync();
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (online) runSync();
  }, [online, runSync]);

  useEffect(() => {
    const t = setInterval(() => runSync(), SYNC_INTERVAL_MS);
    const onVisible = () => document.visibilityState === 'visible' && runSync();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [runSync]);

  // The dock offers Roof lookup only when the menu has no Roof lookup tab (an estimator's has one).
  const roofIsTab = phoneTabs(menuFor(profile.role)).some((i) => i.href === '/field/roof');

  return (
    <main className="mx-auto w-full max-w-2xl">
      {!ready || starting ? (
        <div className="px-4 pt-6">
          <LoadingSteps steps={[{ label: starting ? 'Starting the estimate' : 'Opening the estimates on this phone', state: 'doing' }]} />
        </div>
      ) : (
        <>
          {signedOut ? (
            <div className="px-4 pt-4">
              <Banner
                tone="bad"
                title="Your session expired."
                action={
                  <ButtonLink href="/login?next=/field" size="sm" prefetch={false}>
                    Sign in again
                  </ButtonLink>
                }
              >
                Your work is saved on this phone. Sign in again to sync it.
              </Banner>
            </div>
          ) : null}
          {online && !reachable && !signedOut ? (
            <div className="px-4 pt-4">
              <Banner
                tone="warn"
                title="Can't reach Koala right now."
                action={
                  <Button size="sm" onClick={syncNow} disabled={syncing}>
                    Try again
                  </Button>
                }
              >
                Your work is saved on this phone. It syncs when Koala is back.
              </Banner>
            </div>
          ) : null}
          {removed && view.kind === 'list' ? (
            <div className="px-4 pt-4">
              <Banner
                tone="info"
                title="Removed from this phone"
                action={
                  <Button size="sm" onClick={() => void dismissRemovedNotice(profile.userId)}>
                    OK
                  </Button>
                }
              >
                {removedNoticeText(removed)}
              </Banner>
            </div>
          ) : null}
          {notice && view.kind === 'list' ? (
            <div className="px-4 pt-4">
              <Banner
                tone="info"
                title="Booked visit"
                action={
                  notice.startFrom ? (
                    <Button size="sm" onClick={() => void createEstimate(notice.startFrom ?? undefined)}>
                      Start estimate
                    </Button>
                  ) : undefined
                }
              >
                {notice.text}
              </Banner>
            </div>
          ) : null}
          {view.kind === 'list' ? (
            <EstimateList
              title={profile.role === 'estimator' ? 'Estimates' : 'Field app'}
              profile={profile}
              online={online}
              syncing={syncing}
              lastSync={lastSync}
              showRoofLookup={!roofIsTab}
              onOpen={(id) => go({ kind: 'edit', id })}
              onNew={() => void createEstimate()}
              onSync={syncNow}
              onAppointment={(appt) => void fromAppointment(appt)}
            />
          ) : (
            <EstimateEditor
              key={view.id}
              id={view.id}
              profile={profile}
              online={online}
              onBack={() => go({ kind: 'list' })}
              requestSync={runSync}
              fillPlace={placePending === view.id}
              open={view.open ?? null}
            />
          )}
        </>
      )}
    </main>
  );
}
