'use client';
// The Roof lookup page's address box (P1-C): an ARIA combobox (the 1.2 pattern: the input keeps
// focus, the options are pointed at with aria-activedescendant) whose suggestions are houses this
// phone already knows: the person's estimates on it and the recent lookups they may read
// (lib/roof/suggest), filtered as they type. Choosing one fills the box; nothing is looked up
// until Look up, so typing never costs anything.
//
// The list sits in the page under the box, not over it, and stays until a choice, Escape, Tab or
// Look up: closing it when the box loses focus would move Look up under a finger mid-tap.
//
//   ArrowDown / ArrowUp   open the list and move through it
//   Enter                 choose the option pointed at (else Look up, as the form's submit)
//   Escape                close the list
//
// The box is named "Address" alone; the hint under it (or what to add, in its place) describes it
// (aria-describedby), so a screen reader says the name, then the hint, and getByLabel finds it.
import { useId, useState, type ReactNode, type Ref } from 'react';
import { matchSuggestions, type AddressSuggestion } from '@/lib/roof/suggest';
import { cx, House, Icon, Input, OctagonAlert, PencilLine } from '@/components/daymark';

export function AddressBox({
  value,
  onChange,
  error,
  hint,
  suggestions,
  inputRef,
  open,
  onOpen,
}: {
  value: string;
  onChange: (text: string) => void;
  error: string | null;
  hint: ReactNode;
  /** Every house the box may suggest, estimates first; filtered here by what is typed. */
  suggestions: readonly AddressSuggestion[];
  inputRef: Ref<HTMLInputElement>;
  /** The list is showing (the estimator typed, and has not chosen, closed it or looked up). */
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const listId = useId();
  const noteId = useId();
  const [active, setActive] = useState(-1);
  const matches = open ? matchSuggestions(value, suggestions) : [];
  const expanded = matches.length > 0;
  const at = active < matches.length ? active : -1;
  const optionId = (i: number) => `${listId}-${i}`;

  const choose = (s: AddressSuggestion) => {
    onChange(s.address);
    onOpen(false);
    setActive(-1);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const list = matchSuggestions(value, suggestions);
      if (!list.length) return;
      e.preventDefault();
      if (!open) {
        onOpen(true);
        setActive(e.key === 'ArrowDown' ? 0 : list.length - 1);
        return;
      }
      const n = list.length;
      setActive(e.key === 'ArrowDown' ? (at + 1) % n : at <= 0 ? n - 1 : at - 1);
    } else if (e.key === 'Enter' && expanded && at >= 0) {
      e.preventDefault();
      choose(matches[at]!);
    } else if (e.key === 'Escape' && expanded) {
      e.preventDefault();
      onOpen(false);
      setActive(-1);
    } else if (e.key === 'Tab' && expanded) {
      onOpen(false);
      setActive(-1);
    }
  };

  return (
    <div className="space-y-2">
      {/* Daymark's Field look, with the hint outside the label (Field puts it inside, in the name). */}
      <div>
        <label className="block">
          <span className="mb-1.5 block text-[16px] leading-snug font-bold text-ink">Address</span>
          <Input
            ref={inputRef}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              onOpen(true);
              setActive(-1);
            }}
            onKeyDown={onKeyDown}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={listId}
            aria-activedescendant={expanded && at >= 0 ? optionId(at) : undefined}
            autoComplete="street-address"
            enterKeyHint="search"
            maxLength={200}
            placeholder="Street, town and ZIP"
            aria-invalid={error ? true : undefined}
            aria-describedby={error || hint ? noteId : undefined}
          />
        </label>
        {error ? (
          <p id={noteId} className="mt-1.5 flex items-start gap-1.5 text-[15px] font-bold text-bad">
            <Icon icon={OctagonAlert} size="s" className="mt-px" />
            <span>{error}</span>
          </p>
        ) : hint ? (
          <p id={noteId} className="mt-1.5 text-[15px] leading-snug font-medium text-ink-2">
            {hint}
          </p>
        ) : null}
      </div>
      {/* Screen readers hear how many houses match as the list changes. */}
      <p aria-live="polite" className="sr-only">
        {expanded ? `${matches.length} ${matches.length === 1 ? 'suggestion' : 'suggestions'}. Use the arrow keys to choose.` : ''}
      </p>
      <ul
        id={listId}
        role="listbox"
        aria-label="Suggestions"
        hidden={!expanded}
        // A tap on an option keeps the cursor in the box (the list stays a part of it).
        onMouseDown={(e) => e.preventDefault()}
        className="plate divide-y divide-solid divide-line overflow-hidden"
      >
        {matches.map((s, i) => (
          <li
            key={`${s.kind}-${s.address}`}
            id={optionId(i)}
            role="option"
            aria-selected={i === at}
            onClick={() => choose(s)}
            onPointerMove={() => setActive(i)}
            className={cx('flex min-h-14 cursor-pointer items-start gap-3 px-4 py-2.5 hover:bg-sunken', i === at && 'bg-sunken shadow-[inset_4px_0_0_var(--ink)]')}
          >
            <span className="mt-0.5 text-ink-2">
              <Icon icon={s.kind === 'estimate' ? PencilLine : House} size="s" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[17px] leading-snug font-bold text-ink [overflow-wrap:anywhere]">{s.address}</span>
              <span className="block text-[15px] font-medium text-ink-3">{s.from}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
