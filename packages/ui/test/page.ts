import {cleanup} from '@testing-library/react';
import {afterEach, vi} from 'vitest';

// For the tests that render a component. Each such file is a .test.tsx and starts with
// "// @vitest-environment jsdom", which gives it a page; the other tests have none.
// What one test rendered is taken down before the next.
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A reply that is a refusal: the status and the sentence the server would give. */
export const refuse = (status: number, error: string, more: Record<string, unknown> = {}) => ({refused: {status, body: {error, ...more}}});

type Reply = unknown | ((body: unknown, url: string) => unknown);

interface Request {
  method: string;
  path: string;
  body: unknown;
  signal?: AbortSignal;
}

/** A reply that is given later: by answer(), or as a failure by fail(). */
export function later<T = unknown>() {
  let answer!: (value: T) => void;
  let fail!: (reason: unknown) => void;
  const reply = new Promise<T>((resolve, reject) => {
    answer = resolve;
    fail = reject;
  });
  return {reply, answer, fail};
}

/**
 * Stands in for the server: answers each request of the interface from a table by path (the
 * part before any ?). An entry is the reply, or a function that gives it or a promise of it; a
 * reply made by refuse() is sent as that failure. A path with no entry is never answered, as
 * from a server that is still working. Gives back the requests made, in order, each with the
 * signal that tells whether the page has since closed it.
 */
export function serve(routes: Record<string, Reply>): Request[] {
  const calls: Request[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: {method?: string; body?: string; signal?: AbortSignal}) => {
    const path = url.split('?')[0]!;
    const body = init?.body === undefined ? undefined : JSON.parse(init.body);
    calls.push({method: init?.method ?? 'GET', path, body, signal: init?.signal});
    if (!(path in routes)) return new Promise(() => {});
    const entry = routes[path];
    const reply = await (typeof entry === 'function' ? entry(body, url) : entry);
    const refused = (reply as {refused?: {status: number; body: unknown}} | null)?.refused;
    return refused
      ? {ok: false, status: refused.status, statusText: 'Refused', json: async () => refused.body}
      : {ok: true, status: 200, statusText: 'OK', json: async () => reply};
  });
  return calls;
}

export {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
export {default as userEvent} from '@testing-library/user-event';
