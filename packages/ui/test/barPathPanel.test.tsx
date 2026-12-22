// @vitest-environment jsdom
import {useState} from 'react';
import {beforeEach, describe, expect, it} from 'vitest';
import {BarPathPanel} from '../src/BarPathPanel.tsx';
import {act, render, screen, serve, userEvent} from './page.ts';

// The Bar Path panel took the focus with every bar. So Enter on Next worked once: the button
// had lost the focus by the second press.

/**
 * The panel over ten bars an hour apart, starting at the fourth, beside a button that moves to
 * the next bar from outside the panel, as a key on the chart does. The path itself is never
 * answered, so nothing is drawn.
 */
function Panel({onClose = () => {}}: {onClose?(): void}) {
  const [bar, setBar] = useState(3);
  return (
    <>
      <output data-testid="bar">{bar}</output>
      <button onClick={() => setBar(bar + 1)}>Outside</button>
      <BarPathPanel dataset="A" calendar="utc" timeframe="H1" t={bar * 3600} hasPrevious={bar > 0} hasNext={bar < 9} onStep={delta => setBar(bar + delta)} onClose={onClose} />
    </>
  );
}

const bar = () => Number(screen.getByTestId('bar').textContent);
const next = () => screen.getByRole('button', {name: /Next/});
const previous = () => screen.getByRole('button', {name: /Previous/});

beforeEach(() => {
  serve({});
});

describe('the Bar Path panel', () => {
  it('steps a bar with each Enter on Next, which keeps the focus', async () => {
    const user = userEvent.setup();
    render(<Panel />);
    act(() => next().focus());
    await user.keyboard('{Enter}{Enter}{Enter}');
    expect(bar()).toBe(6);
    expect(document.activeElement).toBe(next());
  });

  it('steps back with each Space on Previous, which keeps the focus', async () => {
    const user = userEvent.setup();
    render(<Panel />);
    act(() => previous().focus());
    await user.keyboard(' ');
    await user.keyboard(' ');
    expect(bar()).toBe(1);
    expect(document.activeElement).toBe(previous());
  });

  it('takes no focus as it opens or as its bar changes', async () => {
    const user = userEvent.setup();
    render(<Panel />);
    expect(document.activeElement).toBe(document.body);
    const outside = screen.getByRole('button', {name: 'Outside'});
    await user.click(outside);
    await user.click(outside);
    expect(bar()).toBe(5);
    expect(document.activeElement).toBe(outside);
  });

  it('steps with Left and Right, and closes with Escape, from any control inside it', async () => {
    const user = userEvent.setup();
    let closed = 0;
    render(<Panel onClose={() => closed++} />);
    act(() => screen.getByRole('button', {name: 'Close the bar path'}).focus());
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowLeft}');
    expect(bar()).toBe(4);
    expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Close the bar path'}));
    await user.keyboard('{Escape}');
    expect(closed).toBe(1);
  });

  it('takes its keys after a click on the words in it', async () => {
    const user = userEvent.setup();
    render(<Panel />);
    await user.click(screen.getByRole('heading', {name: 'Bar Path'}));
    await user.keyboard('{ArrowRight}');
    expect(bar()).toBe(4);
  });
});
