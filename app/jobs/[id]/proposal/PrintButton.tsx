'use client';
// "Print or save as PDF": the browser's own print dialog (save as PDF is one of its printers). Never on
// the paper.
import { Button } from '@/components/daymark/Button';
import { Printer } from '@/components/daymark/icons';

export function PrintButton() {
  return (
    <Button variant="ink" icon={Printer} onClick={() => window.print()} className="print:hidden">
      Print or save as PDF
    </Button>
  );
}
