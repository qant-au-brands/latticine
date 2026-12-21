import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {request, sendParts, startServer, type TestServer} from './server.ts';

let server: TestServer;
let utc: Record<string, unknown>;
beforeAll(async () => {
  server = await startServer();
  const exchanges = (await request(server.port, 'GET', '/api/exchanges')).json() as {spec: Record<string, unknown>}[];
  utc = exchanges.find(e => e.spec.id === 'utc')!.spec;
}, 30_000);
afterAll(() => server?.stop());

/** The body that saves an exchange of the test's own, with the description given. */
const body = (id: string, description: string) => Buffer.from(JSON.stringify({...utc, id, name: id, description}));
const saved = (id: string) => path.join(server.home, `exchanges/${id}.json`);
const description = (id: string) => (JSON.parse(readFileSync(saved(id), 'utf8')) as {description: string}).description;

describe('the body of a request', () => {
  it('keeps a character whose bytes arrive in two chunks', async () => {
    const text = 'Zürich, São Paulo and Kraków: 取引所';
    const bytes = body('split', text);
    // Every character outside ASCII starts with a byte of 0xC2 or more; cut after the first such byte.
    const cut = bytes.findIndex(b => b >= 0xc2) + 1;
    expect(bytes[cut]! & 0xc0, 'the cut falls inside a character').toBe(0x80);
    const reply = await sendParts(server.port, 'PUT', '/api/exchanges/split', [bytes.subarray(0, cut), bytes.subarray(cut)]);
    expect(reply.status).toBe(200);
    expect(description('split')).toBe(text);
  });

  it('keeps every character of a long body sent in many chunks', async () => {
    const text = 'é'.repeat(20_000);
    const bytes = body('many', text);
    // Odd sizes, so most cuts fall inside a two-byte character.
    const parts: Buffer[] = [];
    for (let at = 0; at < bytes.length; at += 4001) parts.push(bytes.subarray(at, at + 4001));
    const reply = await sendParts(server.port, 'PUT', '/api/exchanges/many', parts, 5);
    expect(reply.status).toBe(200);
    expect(description('many')).toBe(text);
  });

  it('is limited by its bytes, not by its characters', async () => {
    // 600,000 two-byte letters are 1.2 MB, over the limit of 1,000,000 bytes.
    const over = await sendParts(server.port, 'PUT', '/api/exchanges/over', [body('over', 'é'.repeat(600_000))]);
    expect(over.status).toBeGreaterThanOrEqual(400);
    expect(existsSync(saved('over'))).toBe(false);
    // The server still answers, and takes a body just under the limit.
    const under = body('under', 'e'.repeat(998_000));
    expect(under.length).toBeLessThan(1_000_000);
    expect((await sendParts(server.port, 'PUT', '/api/exchanges/under', [under])).status).toBe(200);
    expect(description('under')).toHaveLength(998_000);
  });

  it('refuses bytes that are not UTF-8, where it once saved them as replacement characters', async () => {
    const good = body('bytes', 'caf?');
    const bad = Buffer.from(good);
    bad[bad.indexOf('?')] = 0xe9; // "é" in Latin-1, which is not UTF-8 on its own
    const reply = await sendParts(server.port, 'PUT', '/api/exchanges/bytes', [bad]);
    expect(reply.status).toBeGreaterThanOrEqual(400);
    expect(existsSync(saved('bytes'))).toBe(false);
  });
});
