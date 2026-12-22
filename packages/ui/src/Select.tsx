import {type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useMemo, useRef, useState} from 'react';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  /** A group heading the option is listed under. Options of one group should be next to each other. */
  group?: string;
  /** Shown after the label, smaller. */
  hint?: string;
  /** Shown on hover. */
  title?: string;
  /** More words the search matches, such as a description. */
  keywords?: string;
}

interface Props<T extends string> {
  value: T | '';
  options: SelectOption<T>[];
  onChange(value: T): void;
  /** What it is, as a screen reader hears it. The button is named by this and the value chosen, together. */
  label?: string;
  /** The id of what describes it, such as a hint beside it. */
  'aria-describedby'?: string;
  /** Shown when the value is none of the options. */
  placeholder?: string;
  /** A search field above the list; on by default for more than 12 options. */
  search?: boolean;
  title?: string;
  className?: string;
  disabled?: boolean;
  autoFocus?: boolean;
}

const words = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * A drop-down in the app's own style: a button that opens a list, with group headings and,
 * for long lists, a search field. The keyboard works as it does on a native one: the arrow
 * keys, Home and End move, Enter picks, Escape closes, and typing jumps to the next option that
 * starts with what was typed (or, with a search field, filters the list).
 */
export function Select<T extends string>({value, options, onChange, label, 'aria-describedby': describedBy, placeholder, search, title, className, disabled, autoFocus}: Props<T>) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<{left: number; top: number; width: number; maxHeight: number; above: boolean} | null>(null);
  const typed = useRef({text: '', at: 0});
  const searching = search ?? options.length > 12;

  const shown = useMemo(() => {
    const terms = words(query);
    if (!terms.length) return options;
    return options.filter(o => {
      const text = `${o.label} ${o.group ?? ''} ${o.hint ?? ''} ${o.keywords ?? ''} ${o.value}`.toLowerCase();
      return terms.every(t => text.includes(t));
    });
  }, [options, query]);

  const selected = options.find(o => o.value === value);

  const show = () => {
    if (disabled) return;
    setQuery('');
    setActive(Math.max(0, options.findIndex(o => o.value === value)));
    setOpen(true);
  };
  const hide = (focus = true) => {
    setOpen(false);
    setPlace(null);
    if (focus) button.current?.focus();
  };
  const pick = (option: SelectOption<T> | undefined) => {
    if (!option) return;
    hide();
    if (option.value !== value) onChange(option.value);
  };

  // Place the list under the button, or above it when there is more room there. Fixed
  // positioning keeps it clear of scrolling toolbars and dialogs.
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 8;
    const above = r.top - 8;
    const up = below < 240 && above > below;
    setPlace({left: Math.min(r.left, window.innerWidth - Math.max(r.width, 240) - 8), top: up ? r.top - 4 : r.bottom + 4, width: Math.max(r.width, 240), maxHeight: Math.min(360, up ? above : below), above: up});
  }, [open]);

  const placed = open && place !== null;
  useEffect(() => {
    if (!placed) return;
    (searching ? field.current : list.current)?.focus();
    const away = (e: Event) => {
      const target = e.target as Node;
      if (list.current?.parentElement?.contains(target) || button.current?.contains(target)) return;
      hide(false);
    };
    const resized = () => hide(false);
    document.addEventListener('mousedown', away, true);
    window.addEventListener('resize', resized);
    return () => {
      document.removeEventListener('mousedown', away, true);
      window.removeEventListener('resize', resized);
    };
  }, [placed, searching]);

  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({block: 'nearest'});
  }, [active, placed]);

  useEffect(() => setActive(0), [query]);

  const onButtonKey = (e: KeyboardEvent) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      show();
    }
  };

  const onListKey = (e: KeyboardEvent) => {
    const last = shown.length - 1;
    // Keys the list handles go no further, so an editor around it does not act on them too.
    const move = (to: number) => {
      e.preventDefault();
      e.stopPropagation();
      setActive(Math.max(0, Math.min(last, to)));
    };
    switch (e.key) {
      case 'ArrowDown':
        return move(active + 1);
      case 'ArrowUp':
        return move(active - 1);
      case 'PageDown':
        return move(active + 8);
      case 'PageUp':
        return move(active - 8);
      case 'Home':
        if (!searching) return move(0);
        return;
      case 'End':
        if (!searching) return move(last);
        return;
      case 'Enter':
        e.preventDefault();
        e.stopPropagation();
        return pick(shown[active]);
      case 'Escape':
        // Closes the list, not a dialog it sits in.
        e.preventDefault();
        e.stopPropagation();
        return hide();
      case 'Tab':
        return hide(false);
    }
    if (!searching && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const now = Date.now();
      const text = (now - typed.current.at < 700 ? typed.current.text : '') + e.key.toLowerCase();
      typed.current = {text, at: now};
      const from = text.length === 1 ? active + 1 : active;
      for (let k = 0; k < shown.length; k++) {
        const i = (from + k) % shown.length;
        if (shown[i]!.label.toLowerCase().startsWith(text)) return move(i);
      }
    }
  };

  const items: ReactNode[] = [];
  let group: string | undefined;
  shown.forEach((o, i) => {
    if (o.group !== undefined && o.group !== group) {
      items.push(
        <div key={`group ${o.group} ${i}`} className="select-group" role="presentation">
          {o.group}
        </div>,
      );
    }
    group = o.group;
    items.push(
      <div
        key={o.value}
        id={`${id}-${i}`}
        data-index={i}
        role="option"
        aria-selected={o.value === value}
        className={`select-option${i === active ? ' active' : ''}`}
        title={o.title}
        onMouseMove={() => i !== active && setActive(i)}
        onMouseDown={e => e.preventDefault()}
        onClick={() => pick(o)}
      >
        <span className="select-label">{o.label}</span>
        {o.hint && <span className="select-hint">{o.hint}</span>}
      </div>,
    );
  });

  return (
    <span className={`select${className ? ` ${className}` : ''}`}>
      {/* Not shown: the word beside a drop-down is the page's. It is here to be the first part of the button's name. */}
      {label !== undefined && (
        <span id={`${id}-name`} hidden>
          {label}
        </span>
      )}
      <button
        ref={button}
        type="button"
        className="select-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        // A label on the button itself would stand in place of its text, and the value would not be read.
        aria-labelledby={label === undefined ? undefined : selected ? `${id}-name ${id}-value` : `${id}-name`}
        aria-describedby={describedBy}
        title={title ?? selected?.title}
        disabled={disabled}
        autoFocus={autoFocus}
        onClick={() => (open ? hide() : show())}
        onKeyDown={onButtonKey}
      >
        <span id={`${id}-value`} className={selected ? 'select-value' : 'select-value muted'}>
          {selected ? selected.label : (placeholder ?? '')}
        </span>
        <span className="select-caret" aria-hidden="true" />
      </button>
      {open && place && (
        // A click inside the list must not reach a label around the Select, which would open it again.
        <div className={`select-pop${place.above ? ' above' : ''}`} style={{left: place.left, top: place.top, width: place.width, maxHeight: place.maxHeight}} onClick={e => e.preventDefault()}>
          {searching && (
            <input
              ref={field}
              className="select-search"
              type="search"
              role="combobox"
              aria-expanded="true"
              aria-controls={`${id}-list`}
              aria-activedescendant={shown.length ? `${id}-${active}` : undefined}
              aria-label={`Search ${label ?? 'options'}`}
              placeholder="Search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={onListKey}
            />
          )}
          <div
            ref={list}
            id={`${id}-list`}
            className="select-list"
            role="listbox"
            aria-label={label}
            tabIndex={searching ? -1 : 0}
            aria-activedescendant={!searching && shown.length ? `${id}-${active}` : undefined}
            onKeyDown={searching ? undefined : onListKey}
          >
            {items}
            {shown.length === 0 && <div className="select-empty">Nothing Matches</div>}
          </div>
        </div>
      )}
    </span>
  );
}
