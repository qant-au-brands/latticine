/**
 * Random numbers, specified exactly so that a seed gives the same stream on every machine
 * and in any language that follows the same steps.
 */

const MASK64 = 0xffffffffffffffffn;

/**
 * SplitMix64 (Steele, Lea and Flood, 2014). Used to expand a seed into the xoshiro256**
 * state. BigInt arithmetic: it runs a few times per seed, not per draw.
 */
export class SplitMix64 {
  state: bigint;
  constructor(seed: bigint | number) {
    this.state = BigInt.asUintN(64, BigInt(seed));
  }
  nextU64(): bigint {
    this.state = (this.state + 0x9e3779b97f4a7c15n) & MASK64;
    let z = this.state;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
    return z ^ (z >> 31n);
  }
}

/**
 * xoshiro256** (Blackman and Vigna, "Scrambled linear pseudorandom number generators",
 * 2018; reference code xoshiro256starstar.c). The 64-bit words are held as 32-bit halves so
 * each draw needs no BigInt.
 */
export class Rng {
  // s[i] = h[i] * 2^32 + l[i]
  private h = new Uint32Array(4);
  private l = new Uint32Array(4);
  private oh = 0;
  private ol = 0;

  private constructor() {}

  /** The state filled with four consecutive SplitMix64 outputs of the seed. */
  static fromSeed(seed: bigint | number): Rng {
    const sm = new SplitMix64(seed);
    return Rng.fromState([sm.nextU64(), sm.nextU64(), sm.nextU64(), sm.nextU64()]);
  }

  static fromState(s: readonly (bigint | number)[]): Rng {
    const r = new Rng();
    for (let i = 0; i < 4; i++) {
      const v = BigInt.asUintN(64, BigInt(s[i]!));
      r.h[i] = Number(v >> 32n);
      r.l[i] = Number(v & 0xffffffffn);
    }
    return r;
  }

  /** A generator for one named step of a larger job: the same (seed, step) always gives the same stream. */
  static forStep(seed: bigint | number, step: number): Rng {
    const sm = new SplitMix64(BigInt.asUintN(64, BigInt(seed) ^ (BigInt(step + 1) * 0x9e3779b97f4a7c15n)));
    return Rng.fromState([sm.nextU64(), sm.nextU64(), sm.nextU64(), sm.nextU64()]);
  }

  /** Advances the state and leaves the output in (oh, ol). */
  private step(): void {
    const h = this.h;
    const l = this.l;
    // result = rotl(s1 * 5, 7) * 9
    let xh = h[1]!;
    let xl = l[1]!;
    let sl = (xl << 2) >>> 0;
    let sh = ((xh << 2) | (xl >>> 30)) >>> 0;
    let lo = sl + xl;
    let hi = (sh + xh + (lo > 0xffffffff ? 1 : 0)) >>> 0;
    lo >>>= 0;
    const rh = ((hi << 7) | (lo >>> 25)) >>> 0;
    const rl = ((lo << 7) | (hi >>> 25)) >>> 0;
    sl = (rl << 3) >>> 0;
    sh = ((rh << 3) | (rl >>> 29)) >>> 0;
    lo = sl + rl;
    hi = (sh + rh + (lo > 0xffffffff ? 1 : 0)) >>> 0;
    this.oh = hi;
    this.ol = lo >>> 0;
    // t = s1 << 17
    const th = ((xh << 17) | (xl >>> 15)) >>> 0;
    const tl = (xl << 17) >>> 0;
    h[2] ^= h[0]!;
    l[2] ^= l[0]!;
    h[3] ^= h[1]!;
    l[3] ^= l[1]!;
    h[1] ^= h[2]!;
    l[1] ^= l[2]!;
    h[0] ^= h[3]!;
    l[0] ^= l[3]!;
    h[2] ^= th;
    l[2] ^= tl;
    // s3 = rotl(s3, 45), which is the halves swapped then rotated left by 13
    xh = l[3]!;
    xl = h[3]!;
    h[3] = ((xh << 13) | (xl >>> 19)) >>> 0;
    l[3] = ((xl << 13) | (xh >>> 19)) >>> 0;
  }

  nextU64(): bigint {
    this.step();
    return (BigInt(this.oh) << 32n) | BigInt(this.ol);
  }

  /** Uniform in [0, 1): the top 53 bits divided by 2^53. */
  nextF64(): number {
    this.step();
    return (this.oh * 2097152 + (this.ol >>> 11)) / 9007199254740992;
  }

  /** An integer in [0, n), by scaling `nextF64`. */
  below(n: number): number {
    return Math.trunc(this.nextF64() * n);
  }

  /** A standard normal draw (Box-Muller, the cosine branch only, so each call uses two uniforms). */
  normal(): number {
    const u = 1 - this.nextF64();
    const v = this.nextF64();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
}

/** Fisher-Yates shuffle in place: for i from n - 1 down to 1, swap items i and below(i + 1). */
export function shuffle<T>(rng: Rng, items: T[] | Int32Array | Float64Array): void {
  for (let i = items.length - 1; i >= 1; i--) {
    const j = rng.below(i + 1);
    const t = items[i]!;
    items[i] = items[j]!;
    items[j] = t;
  }
}
