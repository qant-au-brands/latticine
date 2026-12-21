import {describe, expect, it, vi} from 'vitest';
import {newUid} from '../src/model.ts';

describe('newUid', () => {
  it('draws from the platform random source, not Math.random, and does not repeat', () => {
    const random = vi.spyOn(Math, 'random');
    const ids = Array.from({length: 2000}, newUid);
    expect(random.mock.calls.length).toBe(0);
    random.mockRestore();
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{12}$/);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
