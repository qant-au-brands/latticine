/**
 * The expression language: one line that names a series, a calculation or a condition.
 *
 *   close                       the close; also open, high, low, volume, hl2, hlc3 (typical), ohlc4,
 *                               and the short forms O, H, L, C, V
 *   close[3]                    three bars back; [0] is this bar. Any series can be shifted.
 *   RSI(14)                     an indicator; its parameters in order, then its input
 *   SMA(14, HH(12))             an indicator on another's output: HH is the highest high
 *   SMA(14, 'H1.close')         an indicator on a named column
 *   ATR(24, XAUUSD)             an indicator on another instrument's bars, lined up on these
 *   ATR(14, H4)                 an indicator on a longer timeframe of this instrument
 *   XAUUSD.close, H4.high       a field of another instrument or timeframe
 *   BBANDS(20, 2).upper         one output of an indicator with several
 *   RSI(14).reading             an indicator's reading: +1 bullish, -1 bearish, 0 sideways
 *   H[1] > H[2] and L[1] < L[2] a condition: true or false on each bar
 *   signal(long = crossesAbove(close, SMA(50)), short = crossesBelow(close, SMA(50)))
 *
 * Arithmetic (+ - * /), comparisons (> >= < <= == !=) and `and`, `or`, `not` work on any series.
 */

export type Node =
  | {type: 'number'; value: number; at: number}
  | {type: 'column'; name: string; at: number}
  | {type: 'name'; name: string; at: number}
  | {type: 'call'; name: string; args: Arg[]; at: number}
  | {type: 'shift'; of: Node; bars: number; at: number}
  | {type: 'field'; of: Node; field: string; at: number}
  | {type: 'unary'; op: '-' | 'not'; of: Node; at: number}
  | {type: 'binary'; op: BinaryOp; left: Node; right: Node; at: number};

export type BinaryOp = '+' | '-' | '*' | '/' | '%' | '^' | '>' | '>=' | '<' | '<=' | '==' | '!=' | 'and' | 'or';

export interface Arg {
  name?: string;
  value: Node;
}

export class ExprError extends Error {
  constructor(
    message: string,
    readonly at: number,
  ) {
    super(message);
  }
}

interface Token {
  kind: 'number' | 'ident' | 'string' | 'op' | 'end';
  text: string;
  at: number;
}

const OPS = ['>=', '<=', '==', '!=', '<>', '&&', '||', '>', '<', '+', '-', '*', '/', '%', '^', '(', ')', '[', ']', ',', '.', '=', '!'];

/** Comparisons as written, and the operator each means: `=` is `==` and `<>` is `!=`. */
const COMPARISONS: Record<string, BinaryOp> = {'>': '>', '>=': '>=', '<': '<', '<=': '<=', '==': '==', '=': '==', '!=': '!=', '<>': '!='};

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const at = i;
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i))!;
      tokens.push({kind: 'number', text: m[0], at});
      i += m[0].length;
    } else if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      tokens.push({kind: 'ident', text: m[0], at});
      i += m[0].length;
    } else if (ch === "'" || ch === '"') {
      const end = src.indexOf(ch, i + 1);
      if (end < 0) throw new ExprError('a quoted column name is not closed', at);
      tokens.push({kind: 'string', text: src.slice(i + 1, end), at});
      i = end + 1;
    } else {
      const op = OPS.find(o => src.startsWith(o, i));
      if (!op) throw new ExprError(`unexpected "${ch}"`, at);
      tokens.push({kind: 'op', text: op, at});
      i += op.length;
    }
  }
  tokens.push({kind: 'end', text: '', at: src.length});
  return tokens;
}

/**
 * How deep an expression may go. Reading one and working it out both descend a level for each
 * bracket, call, sign or operator inside another, and without a limit a long enough expression
 * ends in a stack fault with no position. On the server the stack gives way near 850 brackets
 * and near 2,300 operators in a row; these are well inside that.
 */
export const NEST_LIMIT = 100;
export const CHAIN_LIMIT = 500;

/** Parses one expression. Errors carry the character position they were found at. */
export function parse(src: string): Node {
  const tokens = tokenize(src);
  let p = 0;
  let level = 0;
  /** Reads what is inside a bracket, a call, a sign or a power, one level further in. */
  const inside = <T>(at: number, read: () => T): T => {
    if (++level > NEST_LIMIT) throw new ExprError(`the expression nests more than ${NEST_LIMIT} levels deep`, at);
    const inner = read();
    level--;
    return inner;
  };
  /** How many operations deep each node built so far is; a name or a number is 0. */
  const depths = new WeakMap<Node, number>();
  const partsOf = (node: Node): Node[] =>
    node.type === 'binary' ? [node.left, node.right] : node.type === 'call' ? node.args.map(arg => arg.value) : node.type === 'unary' || node.type === 'shift' || node.type === 'field' ? [node.of] : [];
  const made = <T extends Node>(node: T): T => {
    const depth = 1 + Math.max(0, ...partsOf(node).map(part => depths.get(part) ?? 0));
    if (depth > CHAIN_LIMIT) throw new ExprError(`the expression chains more than ${CHAIN_LIMIT} operations, one inside the next`, node.at);
    depths.set(node, depth);
    return node;
  };
  const peek = () => tokens[p]!;
  const next = () => tokens[p++]!;
  const isOp = (text: string) => peek().kind === 'op' && peek().text === text;
  const isWord = (word: string) => peek().kind === 'ident' && peek().text.toLowerCase() === word;
  const expect = (text: string) => {
    if (!isOp(text)) throw new ExprError(`expected "${text}"${peek().kind === 'end' ? ' at the end' : ` before "${peek().text}"`}`, peek().at);
    return next();
  };

  const or = (): Node => {
    let left = and();
    while (isWord('or') || isOp('||')) {
      const at = next().at;
      left = made({type: 'binary', op: 'or', left, right: and(), at});
    }
    return left;
  };
  const and = (): Node => {
    let left = not();
    while (isWord('and') || isOp('&&')) {
      const at = next().at;
      left = made({type: 'binary', op: 'and', left, right: not(), at});
    }
    return left;
  };
  const not = (): Node => {
    if (isWord('not') || isOp('!')) {
      const at = next().at;
      return made({type: 'unary', op: 'not', of: inside(at, not), at});
    }
    return compare();
  };
  const compare = (): Node => {
    const left = sum();
    const t = peek();
    if (t.kind === 'op' && t.text in COMPARISONS) {
      next();
      return made({type: 'binary', op: COMPARISONS[t.text]!, left, right: sum(), at: t.at});
    }
    return left;
  };
  const sum = (): Node => {
    let left = product();
    while (isOp('+') || isOp('-')) {
      const t = next();
      left = made({type: 'binary', op: t.text as BinaryOp, left, right: product(), at: t.at});
    }
    return left;
  };
  const product = (): Node => {
    let left = unary();
    while (isOp('*') || isOp('/') || isOp('%')) {
      const t = next();
      left = made({type: 'binary', op: t.text as BinaryOp, left, right: unary(), at: t.at});
    }
    return left;
  };
  const unary = (): Node => {
    if (isOp('-')) {
      const at = next().at;
      return made({type: 'unary', op: '-', of: inside(at, unary), at});
    }
    return power();
  };
  // Binds tighter than a leading minus and groups to the right: -2 ^ 2 is -4, 2 ^ 3 ^ 2 is 2 ^ 9.
  const power = (): Node => {
    const base = postfix();
    if (!isOp('^')) return base;
    const at = next().at;
    return made({type: 'binary', op: '^', left: base, right: inside(at, unary), at});
  };
  const postfix = (): Node => {
    let node = primary();
    for (;;) {
      if (isOp('[')) {
        const at = next().at;
        const t = next();
        if (t.kind !== 'number' || !/^\d+$/.test(t.text)) {
          throw new ExprError('bars back must be a whole number of 0 or more; a value from a later bar is not known yet', t.at);
        }
        expect(']');
        node = made({type: 'shift', of: node, bars: Number(t.text), at});
      } else if (isOp('.')) {
        const at = next().at;
        const t = next();
        if (t.kind !== 'ident') throw new ExprError('expected a field name after "."', t.at);
        node = made({type: 'field', of: node, field: t.text, at});
      } else return node;
    }
  };
  const primary = (): Node => {
    const t = next();
    if (t.kind === 'number') return {type: 'number', value: Number(t.text), at: t.at};
    if (t.kind === 'string') return {type: 'column', name: t.text, at: t.at};
    if (t.kind === 'op' && t.text === '(') {
      const inner = inside(t.at, or);
      expect(')');
      return inner;
    }
    if (t.kind === 'ident') {
      if (!isOp('(')) return {type: 'name', name: t.text, at: t.at};
      next();
      const args: Arg[] = [];
      if (!isOp(')')) {
        do {
          if (peek().kind === 'ident' && tokens[p + 1]?.kind === 'op' && tokens[p + 1]!.text === '=') {
            const name = next().text;
            next();
            args.push({name, value: inside(t.at, or)});
          } else args.push({value: inside(t.at, or)});
        } while (isOp(',') && next());
      }
      expect(')');
      return made({type: 'call', name: t.text, args, at: t.at});
    }
    throw new ExprError(t.kind === 'end' ? 'the expression ends too soon' : `unexpected "${t.text}"`, t.at);
  };

  const node = or();
  if (peek().kind !== 'end') throw new ExprError(`unexpected "${peek().text}"`, peek().at);
  return node;
}
