import {afterEach, describe, expect, it} from 'vitest';
import {closeRuns, runState, startRun, subscribeRuns} from '../src/runs.ts';

// The runs of the tabs are kept outside the windows, by tab, because only the tab in view has a
// window: a run that kept its state in its window lost it when the tab was left.

function later<T>() {
  let answer!: (value: T) => void;
  let fail!: (reason: unknown) => void;
  const reply = new Promise<T>((resolve, reject) => {
    answer = resolve;
    fail = reject;
  });
  return {reply, answer, fail};
}
const settled = () => new Promise(resolve => setTimeout(resolve));
const message = (e: unknown) => String((e as Error).message);

afterEach(() => {
  for (const uid of ['a', 'b']) closeRuns(uid);
});

describe('the run of a tab', () => {
  it('is running from its start to its reply, then holds the result and how long it took', async () => {
    expect(runState('a')).toEqual({running: false, done: null, error: null});
    const work = later<string>();
    startRun('a', () => work.reply, message);
    expect(runState('a')).toEqual({running: true, done: null, error: null});
    work.answer('the grid');
    await settled();
    const state = runState<string>('a');
    expect(state).toMatchObject({running: false, error: null, done: {result: 'the grid'}});
    expect(state.done!.seconds).toBeGreaterThanOrEqual(0);
  });

  it('keeps the last result through a run that fails, with what the failure said', async () => {
    startRun('a', async () => 'first', message);
    await settled();
    const work = later<string>();
    startRun('a', () => work.reply, message);
    // The result of the run before is still there while the next is under way.
    expect(runState('a')).toMatchObject({running: true, error: null, done: {result: 'first'}});
    work.fail(new Error('no bars in these dates'));
    await settled();
    expect(runState('a')).toMatchObject({running: false, error: 'no bars in these dates', done: {result: 'first'}});
    // The next run starts with the failure gone.
    startRun('a', () => new Promise(() => {}), message);
    expect(runState('a')).toMatchObject({running: true, error: null, done: {result: 'first'}});
  });

  it('takes only the reply of its latest run', async () => {
    const first = later<string>();
    const second = later<string>();
    const signals: AbortSignal[] = [];
    startRun('a', signal => (signals.push(signal), first.reply), message);
    startRun('a', signal => (signals.push(signal), second.reply), message);
    // The run before is told to stop.
    expect(signals.map(s => s.aborted)).toEqual([true, false]);
    first.answer('old');
    await settled();
    expect(runState('a')).toEqual({running: true, done: null, error: null});
    second.answer('new');
    await settled();
    expect(runState('a')).toMatchObject({running: false, done: {result: 'new'}});
    // Nor does the failure of an old run reach the tab.
    const third = later<string>();
    startRun('a', () => third.reply, message);
    startRun('a', async () => 'newest', message);
    third.fail(new Error('stopped'));
    await settled();
    expect(runState('a')).toMatchObject({running: false, error: null, done: {result: 'newest'}});
  });

  it('is forgotten when its tab is closed, and its request is closed', async () => {
    const work = later<string>();
    let signal: AbortSignal | undefined;
    startRun('a', s => ((signal = s), work.reply), message);
    closeRuns('a');
    expect(signal!.aborted).toBe(true);
    expect(runState('a')).toEqual({running: false, done: null, error: null});
    // A reply that still comes is for a tab that is gone.
    work.answer('late');
    await settled();
    expect(runState('a')).toEqual({running: false, done: null, error: null});
  });

  it('is apart from the run of another tab', async () => {
    const a = later<string>();
    startRun('a', () => a.reply, message);
    startRun('b', async () => 'of b', message);
    await settled();
    expect(runState('a')).toMatchObject({running: true, done: null});
    expect(runState('b')).toMatchObject({running: false, done: {result: 'of b'}});
    closeRuns('b');
    expect(runState('a')).toMatchObject({running: true});
  });

  it('tells who listens of each change, and reads the same until one', async () => {
    let told = 0;
    const stop = subscribeRuns(() => told++);
    const idle = runState('a');
    expect(runState('a')).toBe(idle);
    const work = later<string>();
    startRun('a', () => work.reply, message);
    expect(told).toBe(1);
    const running = runState('a');
    expect(runState('a')).toBe(running);
    work.answer('done');
    await settled();
    expect(told).toBe(2);
    closeRuns('a');
    expect(told).toBe(3);
    stop();
    startRun('a', async () => 'again', message);
    expect(told).toBe(3);
  });
});
