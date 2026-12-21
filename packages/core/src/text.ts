/** Words kept in lower case inside a title, unless they come first or last. */
export const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'vs']);

/** Upper-cases the first letter of a word part that starts (after any opening punctuation) with a lower-case letter. */
function capital(part: string): string {
  const at = part.search(/[^("'‘“[]/);
  if (at < 0) return part;
  const letter = part[at]!;
  return letter === letter.toLowerCase() && letter !== letter.toUpperCase() ? part.slice(0, at) + letter.toUpperCase() + part.slice(at + 1) : part;
}

const OPENERS = new Set(['(', '"', "'", '‘', '“', '[']);
const CLOSERS = new Set(['.', ',', ':', ';', ')', ']', '"', '’', '”', "'"]);

/**
 * A word part without the punctuation around it. Scanned from each end, one character at a
 * time, so a long run of punctuation costs one pass (a pattern anchored at the end would try
 * again from every character of the run).
 */
function bare(part: string): string {
  let from = 0;
  let to = part.length;
  while (from < to && OPENERS.has(part[from]!)) from++;
  while (to > from && CLOSERS.has(part[to - 1]!)) to--;
  return part.slice(from, to);
}

/**
 * A label in Title Case: each word starts with a capital, except the small words (a, an, and,
 * as, at, by, for, in, of, on, or, the, to, vs) between the first and the last; a word after a
 * colon counts as a first. Each part of a hyphenated or slashed word counts as a word
 * ("On-Balance Volume", "Accumulation/Distribution Line"). Letters after the first are left
 * alone, so acronyms (RSI, MACD) and names (McGinley, DeMarker) keep their own case.
 */
export function titleCase(text: string): string {
  const tokens = text.split(/(\s+)/);
  const words = tokens.map((t, k) => (t.trim() ? k : -1)).filter(k => k >= 0);
  const first = words[0];
  const last = words[words.length - 1];
  return tokens
    .map((token, k) => {
      if (!token.trim()) return token;
      const parts = token.split(/([-/])/);
      return parts
        .map((part, p) => {
          if (part === '-' || part === '/') return part;
          const afterColon = p === 0 && /:$/.test(tokens[k - 2] ?? '');
          const edge = (k === first && p === 0) || afterColon || (k === last && p === parts.length - 1);
          const word = bare(part);
          if (!edge && SMALL_WORDS.has(word)) return part;
          return capital(part);
        })
        .join('');
    })
    .join('');
}
