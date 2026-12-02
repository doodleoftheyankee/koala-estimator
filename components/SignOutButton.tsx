'use client';
// Sign-out that first drops this device's cached app shells (public/sw.js 'clear-user-data'):
// they embed the signed-in user's profile, and the /field shell shows prices. The booked
// appointments copied into IndexedDB (customers' names, phones, addresses and the booking's notes,
// in the field app's and the crew app's databases) go too: they are only a copy of the server's. So
// do the satellite lookups saved on the phone (customers' addresses, P1-B), once a change to one
// still waiting to be saved with it has gone, while still signed in; one whose change could not go
// (no signal) stays, parked for its owner like an unsynced draft, and goes when they sign in again.
// Unsynced drafts in IndexedDB stay, parked until their owner signs back in (lib/offline/db.ts
// switchUser).
// The account menu (components/shell) shows it on every staff page.
import type { FormEvent } from 'react';
import { buttonClass } from './daymark/Button';
import { Icon, LogOut } from './daymark/icons';

async function clearShells(): Promise<void> {
  const sw = navigator.serviceWorker?.controller;
  if (!sw) return;
  await new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    sw.postMessage('clear-user-data', [channel.port2]);
    setTimeout(resolve, 1500); // never hold up sign-out
  });
}

/** Every booked-appointment copy on this device (lib/offline/appointmentCopies.ts, loaded only now). */
async function clearAppointmentCopies(): Promise<void> {
  const { purgeAppointmentCopies } = await import('@/lib/offline/appointmentCopies');
  await purgeAppointmentCopies(null);
}

/**
 * Every satellite lookup saved on this device (lib/offline/roofLookupCopies.ts, loaded only now),
 * after the changes to them still waiting are sent (lib/offline/roofLookup.ts: it gives up after a
 * moment).
 */
async function clearRoofLookupCopies(): Promise<void> {
  const { sendBeforeSignOut } = await import('@/lib/offline/roofLookup');
  await sendBeforeSignOut().catch(() => undefined);
  const { purgeRoofLookupCopies } = await import('@/lib/offline/roofLookupCopies');
  await purgeRoofLookupCopies(null);
}

export function SignOutButton({ block = false, disabled = false, className }: { block?: boolean; disabled?: boolean; className?: string }) {
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    // None of them holds up sign-out (each gives up after a moment).
    await Promise.all([clearShells().catch(() => undefined), clearAppointmentCopies().catch(() => undefined), clearRoofLookupCopies().catch(() => undefined)]);
    form.submit();
  }
  return (
    <form action="/auth/signout" method="post" onSubmit={onSubmit} className={block ? 'w-full' : undefined}>
      <button type="submit" disabled={disabled} className={buttonClass({ variant: 'secondary', size: 'sm', block, disabled }, className)}>
        <Icon icon={LogOut} />
        Sign out
      </button>
    </form>
  );
}
