import {afterEach, describe, expect, it, vi} from 'vitest';

// The list of indicators is asked for once and kept for the life of the page. A failed answer
// was kept as well, so that no window opened afterwards could get the list.

const refused = {ok: false, status: 500, statusText: 'Refused', json: async () => ({error: 'the indicator files could not be read'})};
const list = {ok: true, status: 200, statusText: 'OK', json: async () => [{id: 'sma'}]};

afterEach(() => vi.unstubAllGlobals());

/** A copy of the module with nothing kept, and a server that gives these replies in turn. */
async function fresh(replies: unknown[]) {
  vi.resetModules();
  const state = {asked: 0};
  vi.stubGlobal('fetch', async () => replies[Math.min(state.asked++, replies.length - 1)]);
  const {api} = await import('../src/api.ts');
  return {api, state};
}

describe('the list of indicators', () => {
  it('is asked for again after a failure', async () => {
    const {api, state} = await fresh([refused, list]);
    await expect(api.indicators()).rejects.toThrow('the indicator files could not be read');
    await expect(api.indicators()).resolves.toEqual([{id: 'sma'}]);
    expect(state.asked).toBe(2);
  });

  it('is kept once it has arrived', async () => {
    const {api, state} = await fresh([list]);
    await api.indicators();
    await api.indicators();
    expect(state.asked).toBe(1);
  });

  it('is asked for once by two that ask together, and fails for both', async () => {
    const {api, state} = await fresh([refused, list]);
    const both = await Promise.allSettled([api.indicators(), api.indicators()]);
    expect(both.map(b => b.status)).toEqual(['rejected', 'rejected']);
    expect(state.asked).toBe(1);
  });
});
