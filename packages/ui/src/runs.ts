import {useSyncExternalStore} from 'react';

/**
 * The runs of the tabs: an event study or a seasonality grid, which can take long enough for
 * another tab to be looked at meanwhile. They are kept here, by tab, and not in the windows,
 * because only the tab in view has a window: a tab left during a run comes back to a new one,
 * which reads here that its run is still under way, or what it gave.
 */
export interface RunState<R = unknown, E = string> {
  running: boolean;
  /** The last result and how long it took. Kept while the next run is under way, and when one fails. */
  done: {result: R; seconds: number} | null;
  /** What the last run said when it failed; gone when the next starts. */
  error: E | null;
}

interface Entry {
  state: RunState<unknown, unknown>;
  /** The number of the latest run of the tab: a reply to any other is not taken. */
  run: number;
  /** Closes the request of the run under way, which stops the work on the server. */
  stop: (() => void) | null;
}

const IDLE: RunState<never, never> = Object.freeze({running: false, done: null, error: null});
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach(listener => listener());

/** What the tab with this id has run. The same object until something about it changes. */
export function runState<R = unknown, E = string>(uid: string): RunState<R, E> {
  return (entries.get(uid)?.state ?? IDLE) as RunState<R, E>;
}

/** Calls the listener after each change, until the function given back is called. */
export function subscribeRuns(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The runs of a tab, for its window: read again whenever they change. */
export function useRun<R, E = string>(uid: string): RunState<R, E> {
  return useSyncExternalStore(subscribeRuns, () => runState<R, E>(uid));
}

/**
 * Starts a run for a tab. `work` is given a signal that says when to stop, and `failure` makes
 * of a thrown error what the tab shows. A run already under way for the tab is stopped, and its
 * reply, should one still come, is not taken: the latest run of a tab is the only one it shows.
 */
export function startRun<R, E>(uid: string, work: (signal: AbortSignal) => Promise<R>, failure: (thrown: unknown) => E): void {
  const before = entries.get(uid);
  before?.stop?.();
  const run = (before?.run ?? 0) + 1;
  const control = new AbortController();
  entries.set(uid, {state: {running: true, done: before?.state.done ?? null, error: null}, run, stop: () => control.abort()});
  changed();
  const started = performance.now();
  const settle = (patch: Partial<RunState<unknown, unknown>>) => {
    const now = entries.get(uid);
    // The tab was closed, or this is not its latest run.
    if (!now || now.run !== run) return;
    entries.set(uid, {state: {...now.state, running: false, ...patch}, run, stop: null});
    changed();
  };
  work(control.signal).then(
    result => settle({done: {result, seconds: (performance.now() - started) / 1000}}),
    thrown => settle({error: failure(thrown)}),
  );
}

/** Forgets the runs of a tab that is closed, and closes the request of one under way. */
export function closeRuns(uid: string): void {
  const entry = entries.get(uid);
  if (!entry) return;
  entry.stop?.();
  entries.delete(uid);
  changed();
}
