import type {Steps} from '@latticine/research';

/**
 * Long work on the one thread that also answers every request. It is done in turns: now and
 * then it lets the requests that have arrived be answered, and it stops once the request that
 * asked for it has been closed, since nobody is left to read the answer.
 */

/** How long work runs before other requests are let in, in milliseconds. */
export const TURN_MS = 25;

/**
 * The longest that long work stands aside at one pause while other requests are being answered,
 * in milliseconds. An answer is many small steps (a file found, opened, read), and with one of
 * them let through at each pause a page would take seconds to load. A request that takes longer
 * than this does not hold the long work up for good.
 */
export const ASIDE_MS = 250;

/** Thrown through work whose request was closed before its answer. */
export class Abandoned extends Error {}

/** Called by long work between its steps: resolves at once, or after other requests have had their turn, and throws {@link Abandoned}. */
export type Turn = () => Promise<void>;

/** For work nobody is waiting on a connection for: it never pauses and is never stopped. */
export const noTurns: Turn = async () => {};

/** Something that says when it has closed: a response, as far as this file needs one. */
export interface Closes {
  once(event: 'close', listener: () => void): unknown;
}

/** The requests being answered now that have not become long work: what long work stands aside for. */
let waiting = 0;
const counted = new WeakMap<Closes, {long: boolean; closed: boolean}>();

/** Counts a request from its arrival until its answer has gone out, or its connection has gone. */
export function arrived(res: Closes): void {
  const state = {long: false, closed: false};
  counted.set(res, state);
  waiting++;
  res.once('close', () => {
    state.closed = true;
    if (!state.long) waiting--;
  });
}

/**
 * The turns of one request. `gone` says whether its connection has closed. `res` is its
 * response, when {@link arrived} counted it: from its first pause it is long work itself, and
 * other long work no longer stands aside for it.
 */
export function turns(gone: () => boolean, res?: Closes): Turn {
  const state = res && counted.get(res);
  let since = performance.now();
  return async () => {
    if (performance.now() - since < TURN_MS) return;
    if (state && !state.long) {
      state.long = true;
      if (!state.closed) waiting--;
    }
    // After the requests that have arrived, and while any of them is being answered: a closed connection is among what is seen then.
    const until = performance.now() + ASIDE_MS;
    do await new Promise<void>(resolve => setImmediate(resolve));
    while (waiting > 0 && performance.now() < until);
    if (gone()) throw new Abandoned();
    since = performance.now();
  };
}

/** Runs steps to their end, a turn at a time. */
export async function finish<T>(steps: Steps<T>, turn: Turn): Promise<T> {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    await turn();
  }
}
