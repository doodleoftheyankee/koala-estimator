// The garage screen's own small drawings: a status is a word, a shape and a colour, never colour alone.
import type { CardStatus } from '@/lib/garage/board';

export function StatusMark({ status, className }: { status: CardStatus; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      {status === 'scheduled' ? (
        <>
          <circle cx="12" cy="12" r="9.5" />
          <path d="M12 6.8V12l3.6 2.4" />
        </>
      ) : status === 'in_progress' ? (
        <path d="M7 4.5v15L19.5 12z" fill="currentColor" />
      ) : (
        <path d="M4 12.8 9.6 18.4 20.5 6.6" strokeWidth="4" />
      )}
    </svg>
  );
}
