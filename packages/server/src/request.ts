import type http from 'node:http';

/** The most bytes a request body may hold. */
export const BODY_LIMIT = 1_000_000;

/**
 * A mistake in the request itself, such as a body that is not JSON or a field left out. It is
 * answered with its status and its message and is not printed: nothing went wrong in the server.
 */
export class ClientError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The JSON a request carries. The body is kept as bytes until all of it has arrived and is
 * decoded once: a character whose bytes fall either side of two chunks is then whole, where
 * decoding chunk by chunk turned it into replacement characters. The limit counts bytes.
 */
export async function readBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  // The request is left open when it is refused part-way, so the answer can still be sent.
  for await (const chunk of req.iterator({destroyOnReturn: false}) as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > BODY_LIMIT) break;
    chunks.push(chunk);
  }
  if (bytes > BODY_LIMIT) {
    // The rest of the body is let through and not kept. Left unread it held the connection: the
    // next request on it was never read, and was cut off when the connection timed out.
    req.resume();
    throw new ClientError(413, `the request body is over the limit of ${BODY_LIMIT.toLocaleString('en')} bytes`);
  }
  let text: string;
  try {
    // Bytes that are not UTF-8 are refused: decoded leniently they would be saved as replacement characters.
    text = new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks));
  } catch {
    throw new ClientError(400, 'the request body is not UTF-8 text');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ClientError(400, 'the request body is not valid JSON');
  }
}

/** The address a request asks for. */
export function address(target: string | undefined, host: string): URL {
  try {
    return new URL(target ?? '/', `http://${host}`);
  } catch {
    throw new ClientError(400, 'the address cannot be read');
  }
}

/** A part of an address with its percent-escapes read. */
export function unescaped(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    throw new ClientError(400, 'the address holds a malformed escape');
  }
}

type Kind = 'text' | 'number' | 'list';
const KINDS: Record<Kind, {is: (value: unknown) => boolean; word: string}> = {
  text: {is: value => typeof value === 'string', word: 'text'},
  number: {is: value => typeof value === 'number' && Number.isFinite(value), word: 'a number'},
  list: {is: Array.isArray, word: 'a list'},
};

/**
 * A request body as the object a route reads: a JSON object in which each field named is of
 * its kind. A field whose name ends in `?` may be left out. A route checks here only what it
 * would otherwise trip over; what a value may be (a known data file, a timeframe, a number in
 * range) is checked where it is used, with a message of its own.
 */
export function shape<T>(body: unknown, fields: Record<string, Kind>, what = 'the request'): T {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ClientError(400, `${what} must be a JSON object`);
  for (const [key, kind] of Object.entries(fields)) {
    const optional = key.endsWith('?');
    const name = optional ? key.slice(0, -1) : key;
    const value = (body as Record<string, unknown>)[name];
    if (value === undefined) {
      if (optional) continue;
      throw new ClientError(400, `${what} needs "${name}"`);
    }
    if (!KINDS[kind].is(value)) throw new ClientError(400, `"${name}" in ${what} must be ${KINDS[kind].word}`);
  }
  return body as T;
}
