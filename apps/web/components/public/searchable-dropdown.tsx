'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FormOption } from '@quill/engine';

const lower = (text: string) => text.toLowerCase();
/** Case and accents aside: "tecnologia" finds "Tecnología". */
const fold = (text: string) => lower(text.normalize('NFD').replace(/\p{M}/gu, ''));

/**
 * A searchable single-select for `dropdown` steps — filters options as you type,
 * good for long lists (country, industry…). Combobox aria, click-outside to
 * close, and selecting an option advances the form (auto-next).
 *
 * Keyboard: ArrowDown/ArrowUp move focus through the listbox options (real DOM
 * focus, so Enter/Space activate the focused option's native button), Escape
 * closes and returns focus to the input.
 *
 * With `freeText`, a text no option matches is offered as it is, in place of
 * the "nothing matches" line. So the search ignores accents there, or it would
 * offer "tecnologia" beside a list that has "Tecnología", and typing over a
 * chosen answer replaces it, or it would offer both run together. A form's own
 * dropdown never passes it: there the list is the author's, and only its values
 * are answers.
 */
export function SearchableDropdown({
  options,
  value,
  onSelect,
  placeholder,
  emptyLabel,
  freeText,
}: {
  options: FormOption[];
  value: string;
  onSelect: (value: string) => void;
  placeholder: string;
  emptyLabel: string;
  /** `label` draws the row and holds `{text}`; `className` goes on the row. */
  freeText?: { label: string; onPick: (text: string) => void; className?: string };
}) {
  const listId = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);

  const selected = useMemo(() => options.find((o) => o.value === value), [options, value]);

  useEffect(() => {
    setQuery(selected?.label ?? '');
    setOpen(false);
  }, [selected?.label, value]);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery(selected?.label ?? '');
      }
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [selected?.label]);

  const takesText = Boolean(freeText);
  const filtered = useMemo(() => {
    const plain = takesText ? fold : lower;
    const q = plain(query.trim());
    if (!q) return options;
    return options.filter((o) => plain(o.label).includes(q));
  }, [query, options, takesText]);

  /** Select the chosen answer's name, while it is all the field says. */
  const picked = takesText && selected?.label === query;
  const selectPicked = () => {
    if (picked) inputRef.current?.select();
  };
  // A pick leaves the focus in the field, and the next key would add to it.
  useEffect(() => {
    if (picked && !open && document.activeElement === inputRef.current) inputRef.current?.select();
  }, [picked, open]);
  // Whatever a click left of the selection (a double click can drop it), a
  // key typed over the chosen answer replaces it: never glued to its name.
  const pickedRef = useRef(picked);
  pickedRef.current = picked;
  useEffect(() => {
    const el = inputRef.current;
    if (!el || !takesText) return;
    const onBeforeInput = (e: InputEvent) => {
      if (!pickedRef.current || e.isComposing || e.inputType !== 'insertText' || !e.data) return;
      if (el.selectionStart === 0 && el.selectionEnd === el.value.length) return;
      e.preventDefault();
      setQuery(e.data);
      setOpen(true);
    };
    el.addEventListener('beforeinput', onBeforeInput);
    return () => el.removeEventListener('beforeinput', onBeforeInput);
  }, [takesText]);

  /** What they typed, when it can be taken as it is. */
  const typed = freeText && filtered.length === 0 ? query.trim() : '';
  const pickTyped = () => {
    setOpen(false);
    // What shows in the field stays the caller's `value`, as with any pick.
    setQuery(selected?.label ?? '');
    freeText?.onPick(typed);
  };

  const focusOption = (i: number) => {
    const el = optionRefs.current[i];
    if (el) el.focus();
  };

  const closeAndReset = () => {
    setOpen(false);
    setQuery(selected?.label ?? '');
  };

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      // Focus the first option once the list has rendered.
      requestAnimationFrame(() => focusOption(0));
    } else if (e.key === 'Enter' && open && typed && !e.nativeEvent.isComposing) {
      e.preventDefault();
      pickTyped();
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        closeAndReset();
      }
    }
  };

  const onOptionKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusOption(Math.min(i + 1, Math.max(filtered.length, 1) - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (i === 0) inputRef.current?.focus();
      else focusOption(i - 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeAndReset();
      inputRef.current?.focus();
    }
    // Enter/Space: the focused option is a native <button>, which fires its
    // onClick on both keys — no extra handling needed to "select the focused option".
  };

  return (
    <div className="pf-dropdown" ref={wrapperRef}>
      <input
        ref={inputRef}
        type="text"
        className="pf-input"
        value={query}
        placeholder={placeholder}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => {
          setOpen(true);
          selectPicked();
        }}
        // A press inside the selected name drops the selection after the click.
        onMouseDown={(e) => {
          if (picked && document.activeElement === e.currentTarget) e.preventDefault();
        }}
        // So does its release, for a second click where the first one landed.
        onMouseUp={(e) => {
          if (picked) e.preventDefault();
        }}
        onClick={selectPicked}
        onKeyDown={onInputKeyDown}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
      />
      {open && (
        <ul id={listId} className="pf-dropdown__list" role="listbox">
          {typed && freeText ? (
            <li role="option" aria-selected={false}>
              <button
                ref={(el) => {
                  optionRefs.current[0] = el;
                }}
                type="button"
                className={`pf-dropdown__option${freeText.className ? ` ${freeText.className}` : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onKeyDown={(e) => onOptionKeyDown(e, 0)}
                onClick={pickTyped}
              >
                {freeText.label.split('{text}').join(typed)}
              </button>
            </li>
          ) : filtered.length === 0 ? (
            <li className="pf-dropdown__empty" role="option" aria-disabled aria-selected={false}>
              {emptyLabel}
            </li>
          ) : (
            filtered.map((option, i) => (
              <li key={option.value} role="option" aria-selected={value === option.value}>
                <button
                  ref={(el) => {
                    optionRefs.current[i] = el;
                  }}
                  type="button"
                  className={`pf-dropdown__option${value === option.value ? ' pf-dropdown__option--selected' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onKeyDown={(e) => onOptionKeyDown(e, i)}
                  onClick={() => {
                    setQuery(option.label);
                    setOpen(false);
                    onSelect(option.value);
                  }}
                >
                  {option.label}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
