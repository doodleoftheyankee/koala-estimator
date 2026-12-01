import type { Metadata } from 'next';
import { PageHeader } from '@/components/shell';
import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, SOURCE_LABEL } from '@/lib/appointments/serviceminder';
import { timeZoneWord } from '@/lib/format';
import { requireRole } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';
import { loadLastImport } from '../data';
import { LastImportLine } from '../parts';
import { ImportScreen } from './ImportScreen';

export const metadata: Metadata = { title: 'Import appointments' };

// The office imports the scheduling system's appointment download: choose the CSV file, check the
// preview (counts, every row, the services, people and parts with their choices, the days the file
// covers), then save. Reached from the Import button on /appointments (no menu entry of its own).
export default async function ImportAppointmentsPage() {
  await requireRole('owner', 'office');
  const db = await createClient();
  const { last, error } = await loadLastImport(db);

  return (
    <main className="@container mx-auto max-w-6xl space-y-6 px-4 py-6 md:px-6">
      <PageHeader
        back={{ href: '/appointments', label: 'Appointments' }}
        title={`Import from ${SOURCE_LABEL}`}
        description={`Choose the appointment download from ${SOURCE_LABEL} (a CSV file). Nothing is saved until you check the preview and tap Save import. Estimators see their estimate visits and crews their installs after their next sync.`}
      />
      <div className="space-y-1 text-[15px] font-medium text-ink-2">
        <LastImportLine last={last} error={error} />
        <p>All times are {timeZoneWord()}.</p>
      </div>
      <ImportScreen maxBytes={MAX_IMPORT_BYTES} maxRows={MAX_IMPORT_ROWS} />
    </main>
  );
}
