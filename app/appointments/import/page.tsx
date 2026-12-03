import type { Metadata } from 'next';
import { PageHeader } from '@/components/shell';
import { loadImportContext } from '@/lib/appointments/importData';
import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, SOURCE_LABEL } from '@/lib/appointments/serviceminder';
import { loadConnectionSummary, loadSyncStatus } from '@/lib/appointments/sync/server';
import { describeSync } from '@/lib/appointments/sync/status';
import { serverEnv } from '@/lib/env';
import { timeZoneWord } from '@/lib/format';
import { teamOptions } from '@/lib/office/appointmentImport';
import { requireRole } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';
import { loadLastImport } from '../data';
import { LastImportLine } from '../parts';
import { ImportScreen } from './ImportScreen';
import { ServiceMinderConnect, SyncChoices } from './ServiceMinderConnect';

export const metadata: Metadata = { title: 'Import appointments' };
// Test connection and the first update wait for ServiceMinder to prepare its download (up to 45 s).
export const maxDuration = 120;

// The office imports the scheduling system's appointment download: choose the CSV file, check the
// preview (counts, every row, the services, people and parts with their choices, the days the file
// covers), then save. Reached from the Import button on /appointments (no menu entry of its own).
// Above it, automatic updates from ServiceMinder: the owner connects them (key, user id, test, turn
// on); the office sees their status; both choose for names new in ServiceMinder.
export default async function ImportAppointmentsPage() {
  const profile = await requireRole('owner', 'office');
  const owner = profile.role === 'owner';
  const db = await createClient();
  const [{ last, error }, sync, saved] = await Promise.all([
    loadLastImport(db),
    loadSyncStatus(db),
    owner ? loadConnectionSummary() : Promise.resolve({ connection: null, error: null }),
  ]);
  const status = sync.status;
  const words = status ? describeSync(status, new Date()) : null;
  const tested = !!status?.testOkAt && !!status.connectionSavedAt && Date.parse(status.testOkAt) >= Date.parse(status.connectionSavedAt);
  const needs = status?.needsChoice ?? { services: [], people: [] };
  const team = needs.services.length + needs.people.length > 0 ? await loadImportContext(db) : null;

  return (
    <main className="@container mx-auto max-w-6xl space-y-6 px-4 py-6 md:px-6">
      <PageHeader
        back={{ href: '/appointments', label: 'Appointments' }}
        title={`Import from ${SOURCE_LABEL}`}
        description={`Connect ${SOURCE_LABEL} once and the appointments come in on their own; or choose the appointment download from ${SOURCE_LABEL} (a CSV file). Nothing is saved until you check the preview and tap Save import. Estimators see their estimate visits and crews their installs after their next sync.`}
      />
      <div className="space-y-1 text-[15px] font-medium text-ink-2">
        <LastImportLine last={last} error={error} />
        <p>All times are {timeZoneWord()}.</p>
      </div>
      <ServiceMinderConnect
        role={owner ? 'owner' : 'office'}
        secretSet={!!serverEnv.serviceMinderKeySecret()}
        here={serverEnv.serviceMinderSyncHere()}
        connection={owner ? saved.connection : null}
        words={words}
        tested={tested}
        statusError={sync.error ?? saved.error}
      />
      {/* Always in the page, so its answer stays once a choice is saved and nothing waits any more. */}
      <SyncChoices services={team?.ok ? needs.services : []} people={team?.ok ? needs.people : []} team={team?.ok ? teamOptions(team.context.profiles, new Set()) : []} />
      <h2 className="pt-2 text-[22px] font-extrabold text-ink">Or import a download by hand</h2>
      <ImportScreen maxBytes={MAX_IMPORT_BYTES} maxRows={MAX_IMPORT_ROWS} />
    </main>
  );
}
