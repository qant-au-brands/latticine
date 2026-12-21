/**
 * Work written as steps, so that whoever runs it can pause between them, or stop: a generator
 * that gives nothing at each pause and returns its result at the end.
 */
export type Steps<T> = Generator<void, T, void>;

/** Runs steps to their end without a pause. */
export function whole<T>(steps: Steps<T>): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
