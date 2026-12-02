'use client';
// The takeoff's ⋯ menu (in the page's address bar and the sheet's header): Print or save PDF (the
// one-page report, named after the house), Copy summary (confirmed with a toast) and New lookup
// (a fresh, paid lookup of the same house; a saved lookup comes back free otherwise).
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { reportFileTitle, summaryText, type TakeoffData } from '@/lib/roof/roofing';
import { Copy, cx, Ellipsis, Icon, IconButton, Printer, RefreshCw, useToast, type LucideIcon } from '@/components/daymark';
import { readyForPaper } from '../RoofReport';

/** Copies text, with a fallback for browsers that don't allow the clipboard here. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

let titleBeforePrint: string | null = null;
/**
 * Prints the report with the house as the page title, so a saved PDF is named after it; the title
 * comes back after. The report is made only for paper (P1-G): it is put on the page, with its photo
 * painted, before the print dialog opens.
 */
async function printReport(data: TakeoffData) {
  titleBeforePrint ??= document.title;
  document.title = reportFileTitle(data);
  const restore = () => {
    if (titleBeforePrint !== null) document.title = titleBeforePrint;
    titleBeforePrint = null;
  };
  window.addEventListener('afterprint', restore, { once: true });
  await readyForPaper().catch(() => undefined);
  window.print();
}

export const COPIED = 'Summary copied. Paste it into a note, text or email.';

export interface Item {
  label: string;
  icon: LucideIcon;
  disabled: boolean;
  run: () => void;
}

/**
 * The menu's items. Print and Copy need the takeoff for the house, and wait while a lookup runs
 * (the earlier result and its report are put away then, so Print would print the screen and Copy
 * the numbers of a lookup no longer shown); New lookup waits for the one running.
 */
export function menuItems(data: TakeoffData | null, busy: boolean, onNewLookup: (() => void) | null, copied: (ok: boolean) => void): Item[] {
  const ready = data !== null && !busy;
  return [
    {
      label: 'Print or save PDF',
      icon: Printer,
      disabled: !ready,
      run: () => {
        if (data && !busy) void printReport(data);
      },
    },
    {
      label: 'Copy summary',
      icon: Copy,
      disabled: !ready,
      run: () => {
        if (data && !busy) void copyText(summaryText(data)).then(copied);
      },
    },
    { label: 'New lookup', icon: RefreshCw, disabled: busy || !onNewLookup, run: () => onNewLookup?.() },
  ];
}

/**
 * The ⋯ button and its menu. `data` is the takeoff for the house (none yet: Print and Copy wait);
 * `busy`: a lookup is running (Print, Copy and New lookup wait); `onNewLookup` starts a fresh lookup.
 */
export function ShareMenu({ data, busy, onNewLookup }: { data: TakeoffData | null; busy: boolean; onNewLookup: (() => void) | null }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const toast = useToast();
  const items = menuItems(data, busy, onNewLookup, (ok) => toast.show(ok ? { message: COPIED } : { message: "Couldn't copy here. Use Print or save PDF instead.", tone: 'bad' }));

  // Opening moves focus to the first item; a tap outside closes it.
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[role=menuitem]:not([disabled])')?.focus();
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const close = (focusBack: boolean) => {
    setOpen(false);
    if (focusBack) trigger.current?.focus();
  };
  const onKeys = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const list = [...(box.current?.querySelectorAll<HTMLElement>('[role=menuitem]:not([disabled])') ?? [])];
    const at = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') {
      // Only the menu closes (not the sheet around it).
      e.stopPropagation();
      e.preventDefault();
      close(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      list[(at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      list[e.key === 'Home' ? 0 : list.length - 1]?.focus();
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div ref={box} className="relative" onKeyDown={open ? onKeys : undefined}>
      <IconButton ref={trigger} icon={Ellipsis} label="More actions" variant="ghost" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)} />
      {open ? (
        <div id={id} role="menu" aria-label="More actions" className="plate absolute top-full right-0 z-40 mt-2 w-64 overflow-hidden py-1 shadow-lift">
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              disabled={it.disabled}
              onClick={() => {
                close(true);
                it.run();
              }}
              className={cx('flex min-h-12 w-full items-center gap-3 px-4 text-left text-[17px] font-bold text-ink hover:bg-sunken focus-visible:-outline-offset-4 disabled:text-ink-3')}
            >
              <Icon icon={it.icon} size="s" />
              {it.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
