// Central access to environment variables, with clear errors when one is missing.

function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing environment variable ${name}. See .env.example.`);
  return value;
}

export const publicEnv = {
  supabaseUrl: () => required('NEXT_PUBLIC_SUPABASE_URL', process.env.NEXT_PUBLIC_SUPABASE_URL),
  supabaseAnonKey: () => required('NEXT_PUBLIC_SUPABASE_ANON_KEY', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
};

export const serverEnv = {
  serviceRoleKey: () => required('SUPABASE_SERVICE_ROLE_KEY', process.env.SUPABASE_SERVICE_ROLE_KEY),
  appUrl: () => (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
  resendApiKey: () => process.env.RESEND_API_KEY || null,
  /** The sender of quote emails; unset, the brand (OD12: no franchise name in code). */
  quoteFromEmail: () => process.env.QUOTE_FROM_EMAIL || 'Koala Insulation <onboarding@resend.dev>',
  officeNotifyEmail: () => process.env.OFFICE_NOTIFY_EMAIL || null,
  googleMapsApiKey: () => process.env.GOOGLE_MAPS_API_KEY || null,
  /** The Roof Takeoff service behind the satellite lookup: only its /api is used (no trailing slash). */
  roofTakeoffUrl: () => (process.env.ROOF_TAKEOFF_URL || 'https://roof-takeoff-ten.vercel.app').trim().replace(/\/+$/, ''),
  /** Partner key Roof Takeoff checks (sent as x-partner-key, server to server). Unset = the lookup is off. */
  roofTakeoffKey: () => process.env.ROOF_TAKEOFF_KEY?.trim() || null,
  /** Shared secret Vercel Cron sends as `Authorization: Bearer <CRON_SECRET>`. Unset = cron endpoints refuse to run. */
  cronSecret: () => process.env.CRON_SECRET || null,
  /**
   * The key PIN passwords are derived with (lib/auth/pin.ts). Unset = signing in with a name and
   * PIN is off (the email code still works). Changing it stops every PIN working until the owner
   * resets each one.
   */
  pinSecret: () => process.env.PIN_SECRET?.trim() || null,
  /**
   * The server-only secret the ServiceMinder API key is sealed with at rest
   * (lib/appointments/sync/sealKey.ts). At least 32 characters; unset (or shorter) = ServiceMinder
   * cannot be connected. Changing it makes the saved key unreadable: the owner pastes it again.
   */
  serviceMinderKeySecret: () => {
    const s = process.env.SERVICEMINDER_KEY_SECRET?.trim() ?? '';
    return s.length >= 32 ? s : null;
  },
  /**
   * Whether automatic updates from ServiceMinder may run here (connect, test, switch, update). On
   * Vercel only the production deployment: a preview shares production's database, so it would
   * record its own failures there, or write the live appointments with unreleased code. Off Vercel
   * (no VERCEL_ENV: the tests, a copy with its own database) only when SERVICEMINDER_SYNC_ENABLED is
   * true.
   */
  serviceMinderSyncHere: () => {
    const env = process.env.VERCEL_ENV?.trim();
    if (env) return env === 'production';
    return process.env.SERVICEMINDER_SYNC_ENABLED?.trim() === 'true';
  },
  /** ServiceMinder's API host (no trailing slash). Only the tests point it elsewhere (their stand-in). */
  serviceMinderApiUrl: () => {
    const raw = process.env.SERVICEMINDER_API_URL?.trim().replace(/\/+$/, '') ?? '';
    return /^https?:\/\/[^\s/]+(\/\S*)?$/.test(raw) ? raw : 'https://serviceminder.com';
  },
  /** Where the nightly job reports failures (and, in Phase 4, the weekly owner report). */
  ownerReportEmail: () => process.env.OWNER_REPORT_EMAIL || null,
};
