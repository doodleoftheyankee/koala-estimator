import type { ReactNode } from 'react';
import { StaffShell } from '@/components/shell/StaffShell';

// The staff app shell (menu, tab bar, account menu), in the quiet register (app/globals.css), for
// the appointments list and its import: 1px rules, no keel shadows, the hi-vis wash for chosen
// values and plain-zero digits.
export default function AppointmentsLayout({ children }: { children: ReactNode }) {
  return <StaffShell register="quiet">{children}</StaffShell>;
}
