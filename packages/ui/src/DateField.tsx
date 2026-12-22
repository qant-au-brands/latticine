import {useState} from 'react';
import {fromInput, toInput} from './dates.ts';

interface Props {
  /** The date held, yyyymmdd; undefined for none. */
  value: number | undefined;
  /** A date to show while none is held: a chart shows the dates it read. It is never handed on. */
  shown?: number;
  onChange(value: number | undefined): void;
}

/**
 * A date field that keeps the text typed into it. A browser reports a whole date as soon as the
 * year holds one digit (0002-09-11 on the way to 2026-09-11), and empties a field that is given
 * anything but a whole date. So while the field is being typed in, it shows what was typed and
 * nothing is written back to it. A date is handed on only when it is whole with a year of 1900 or
 * later, and "no date" when the field is emptied. Left half typed, the field shows the date held.
 */
export function DateField({value, shown, onChange}: Props) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <input
      type="date"
      // With a last date, a browser ends the year at four digits.
      max="9999-12-31"
      value={typed ?? toInput(value ?? shown)}
      onChange={e => {
        const text = e.target.value;
        setTyped(text);
        const date = fromInput(text);
        if (text === '' || date !== undefined) onChange(date);
      }}
      onBlur={() => setTyped(null)}
    />
  );
}
