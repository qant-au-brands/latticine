import type http from 'node:http';

/** The most bytes a request body may hold. */
export const BODY_LIMIT = 1_000_000;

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
    if (bytes > BODY_LIMIT) throw new Error('request too large');
    chunks.push(chunk);
  }
  // Bytes that are not UTF-8 are refused: decoded leniently they would be saved as replacement characters.
  return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks)));
}
