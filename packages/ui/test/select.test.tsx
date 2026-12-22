// @vitest-environment jsdom
import {useState} from 'react';
import {describe, expect, it} from 'vitest';
import {Select} from '../src/Select.tsx';
import {render, screen, userEvent} from './page.ts';

// The button of a drop-down carried a label that stood in place of its text, so the value
// chosen was no part of its name and was probably not read out.

const KINDS = [
  {value: 'fx', label: 'FX'},
  {value: 'index', label: 'Index'},
];

function Kind({start = 'fx'}: {start?: string}) {
  const [value, setValue] = useState(start);
  return <Select label="Kind" placeholder="Pick a Kind…" value={value} onChange={setValue} options={KINDS} />;
}

describe('a drop-down', () => {
  it('is named by its label and the value chosen, together', () => {
    render(<Kind />);
    expect(screen.getByRole('button', {name: 'Kind FX'})).toBeTruthy();
  });

  it('is named again when another value is chosen', async () => {
    const user = userEvent.setup();
    render(<Kind />);
    await user.click(screen.getByRole('button', {name: 'Kind FX'}));
    await user.click(screen.getByRole('option', {name: 'Index'}));
    expect(screen.getByRole('button', {name: 'Kind Index'})).toBeTruthy();
  });

  it('is named by its label alone while nothing is chosen, not by the words that stand where a value would', () => {
    render(<Kind start="" />);
    const button = screen.getByRole('button', {name: 'Kind'});
    expect(button.textContent).toBe('Pick a Kind…');
  });

  it('shows the value alone: the word beside it belongs to the page', () => {
    render(<Kind />);
    expect(screen.getByRole('button', {name: 'Kind FX'}).textContent).toBe('FX');
  });

  it('does not show its label, which is there for the name alone', () => {
    render(<Kind />);
    expect(screen.getByText('Kind').hidden).toBe(true);
  });

  it('names its list by the label alone', async () => {
    const user = userEvent.setup();
    render(<Kind />);
    await user.click(screen.getByRole('button', {name: 'Kind FX'}));
    expect(screen.getByRole('listbox', {name: 'Kind'})).toBeTruthy();
  });
});
