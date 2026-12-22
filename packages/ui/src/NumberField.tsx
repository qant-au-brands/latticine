import {useRef, useState} from 'react';

interface Props {
  value: number;
  onChange(value: number): void;
  min?: number;
  max?: number;
  step?: number | 'any';
  className?: string;
}

const isNumber = (text: string) => text !== '' && Number.isFinite(Number(text));

/**
 * A number field that keeps the text typed into it, so that it can be emptied and typed in
 * again. A number is handed on as it is typed; an empty or half-typed field (a lone minus sign,
 * say) hands on nothing. Left like that, the typing is undone: the field goes back to the number
 * it held before the typing began. The range is for the browser, which refuses to send a form
 * with a number outside it: such a number is still handed on, so that what refuses it can say why.
 */
export function NumberField({value, onChange, ...rest}: Props) {
  const [typed, setTyped] = useState<string | null>(null);
  const before = useRef(value);
  return (
    <input
      type="number"
      {...rest}
      value={typed ?? value}
      onChange={e => {
        const text = e.target.value;
        if (typed === null) before.current = value;
        setTyped(text);
        if (isNumber(text)) onChange(Number(text));
      }}
      onBlur={() => {
        if (typed !== null && !isNumber(typed) && value !== before.current) onChange(before.current);
        setTyped(null);
      }}
    />
  );
}
