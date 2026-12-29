import {type Bars, Calendar} from '@latticine/core';
import {describe, expect, it} from 'vitest';
import {
  buildFrame,
  CONDITION_LIMIT,
  CONDITION_SECONDS,
  evaluate,
  eventStudy,
  eventStudySteps,
  expressionWork,
  type ExprContext,
  ExprError,
  INDICATOR_SECONDS,
  Rng,
  seasonality,
  seasonalitySteps,
  type Source,
  WORK_LIMIT,
} from '../src/index.ts';
import {sample, utc} from './fixtures.ts';

// What one expression, and one study, may ask the program to work out. Each refusal here is
// tested by something that would take seconds if it ran, so that a limit which has stopped
// working shows as a test that is slow as well as one that fails.

const UTC = new Calendar({id: 'utc', name: 'UTC', timezone: 'UTC', dayStart: '00:00', weekdays: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']});

/** Hourly bars from their highs and lows, each opening and closing half way between. */
function hours(highs: number[], lows: number[], symbol = 'TEST'): Source {
  const bars: Bars = {t: [], o: [], h: [], l: [], c: [], v: []};
  highs.forEach((h, i) => {
    bars.t.push(utc(2026, 3, 2, 0) + i * 3600);
    bars.h.push(h);
    bars.l.push(lows[i]!);
    bars.o.push((h + lows[i]!) / 2);
    bars.c.push((h + lows[i]!) / 2);
    bars.v.push(1);
  });
  return {symbol, bars, timeframe: 'H1', calendar: UTC};
}

const context = (source: Source): ExprContext => ({frame: buildFrame(source, {timeframe: source.timeframe}), source});

describe('the work an expression may ask for', () => {
  // 3,000 hourly bars: enough for a long distance correlation to pass the limit, and few enough that nothing here is slow.
  const rng = Rng.fromSeed(41);
  const highs = Array.from({length: 3000}, () => 10 + rng.below(90));
  const lows = highs.map(h => h - 1 - rng.below(5));
  const ctx = context(hours(highs, lows));
  const refusal = (text: string, on: ExprContext = ctx): ExprError => {
    try {
      evaluate(text, on);
    } catch (e) {
      expect(e).toBeInstanceOf(ExprError);
      return e as ExprError;
    }
    throw new Error('it was taken');
  };

  it('counts the work of a function before it runs, and refuses one that asks too much', () => {
    const started = performance.now();
    const e = refusal('close + distCorrel(H, L, 1000)');
    // Worked out, this is some ten seconds.
    expect(performance.now() - started).toBeLessThan(500);
    expect(e.at).toBe(8);
    expect(e.message).toBe('distCorrel over 1000 bars is too much work on 3,000 bars (about 9,000 million steps, where one expression may take 5,000 million); use a period of at most 745, a longer timeframe or fewer dates');
    // The period it names is the longest that fits.
    expect(expressionWork('distCorrel(H, L, 745)', 3000)).toBeLessThanOrEqual(WORK_LIMIT);
    expect(() => expressionWork('distCorrel(H, L, 746)', 3000)).toThrow('too much work');
    expect(WORK_LIMIT).toBe(5_000_000_000);
  });

  it('adds up the functions of one expression, and refuses it at the one that goes past', () => {
    const text = 'distCorrel(H, L, 600) > distCorrel(L, H, 600)';
    const started = performance.now();
    const e = refusal(text);
    // Nothing was worked out: the first of the two alone takes seconds.
    expect(performance.now() - started).toBeLessThan(500);
    expect(e.at).toBe(text.lastIndexOf('distCorrel'));
    expect(e.message).toBe(
      'distCorrel over 600 bars is too much work on 3,000 bars (about 3,240 million steps on top of 3,240 million, where one expression may take 5,000 million); use a period of at most 442, a longer timeframe or fewer dates',
    );
    // One inside another, or handed to an indicator, counts the same.
    expect(refusal('SMA(5, distCorrel(H, distCorrel(L, H, 600), 600))').at).toBe(7);
    // With nothing left for even the shortest period, it says so.
    const full = 'distCorrel(H, L, 745) + correl(H, L, 530) + covar(H, L, 2)';
    expect(refusal(full).at).toBe(full.indexOf('covar'));
    expect(refusal(full).message).toContain('use shorter periods, a longer timeframe or fewer dates');
  });

  it('takes nothing for sum, count and the exponentially weighted pair, and says what an expression took', () => {
    expect(evaluate('sum(H, 2000) + count(H > 50, 2500) + SMA(20)', ctx).work).toBe(0);
    expect(evaluate('ewCorrel(H, L, 2000) + ewCovar(H, L, 2500)', ctx).work).toBe(0);
    expect(expressionWork('ewCorrel(H, L, 100000)', 3_000_000)).toBe(0);
    expect(evaluate('correl(H, L, 50)', ctx).work).toBe(expressionWork('correl(H, L, 50)', 3000));
    expect(evaluate('correl(H, L, 50) + kendall(H, L, 20)', ctx).work).toBe(expressionWork('correl(H, L, 50)', 3000) + expressionWork('kendall(H, L, 20)', 3000));
  });

  it('grows with the bars and with the period: by its square for distCorrel, and a little faster than the period for those that sort each window', () => {
    const work = (name: string, period: number, bars = 3000) => expressionWork(`${name}(${name === 'partialCorrel' ? 'H, L, C' : /^(auto|trend|partialAuto)/.test(name) ? 'H' : 'H, L'}, ${period})`, bars);
    for (const name of ['correl', 'concord', 'rsquared', 'covar', 'beta', 'alpha', 'resid', 'stdErr', 'orthoBeta', 'partialCorrel', 'autoCorrel', 'partialAutoCorrel', 'trendCorrel', 'kendall', 'spearman', 'quadrant', 'xiCorrel', 'distCorrel']) {
      expect(work(name, 100), name).toBeGreaterThan(0);
      expect(work(name, 100, 6000) / work(name, 100), name).toBe(2);
      const doubled = work(name, 200) / work(name, 100);
      if (name === 'distCorrel') expect(doubled, name).toBe(4);
      else if (['spearman', 'quadrant', 'xiCorrel'].includes(name)) expect(doubled, name).toBeCloseTo(2 * (Math.log2(200) / Math.log2(100)), 12);
      else expect(doubled, name).toBe(2);
    }
    // Sorting each window, spearman is the dearest of those that grow with the period; quadrant sorts plain numbers, at less.
    expect(work('spearman', 100)).toBeGreaterThan(work('kendall', 100));
    expect(work('spearman', 100)).toBeGreaterThan(work('quadrant', 100));
    expect(work('quadrant', 100)).toBeGreaterThan(work('correl', 100));
    expect(work('kendall', 100)).toBeGreaterThan(work('partialCorrel', 100));
    expect(work('partialCorrel', 100)).toBeGreaterThan(work('correl', 100));
    // The partial autocorrelation reads its window once for every lag up to its own.
    const lagged = (lag: number) => expressionWork(`partialAutoCorrel(H, 100, ${lag})`, 3000);
    expect(lagged(1)).toBe(work('partialAutoCorrel', 100));
    expect(lagged(4) / lagged(2)).toBe(2);
    expect(lagged(20) / lagged(1)).toBe(20);
  });

  it('leaves a fault in the numbers to be reported as itself', () => {
    expect(refusal('distCorrel(H, L, 5000)').message).toBe("distcorrel's period must be a whole number from 2 to 1000, written out");
    expect(refusal('correl(H, L, H)').message).toContain('must be a whole number');
    expect(() => expressionWork('correl(H, L, 2.5) + nothing(1', 3000)).toThrow(ExprError);
  });

  it('stops the indicators of one expression when they have run too long between them', () => {
    // A clock that moves a second each time it is read. An indicator reads it when it starts, every 64 bars and when it ends: five times on 200 bars.
    const short = hours(highs.slice(0, 200), lows.slice(0, 200));
    const slow = (): ExprContext => {
      let t = 0;
      return {...context(short), now: () => (t += 1000)};
    };
    expect(INDICATOR_SECONDS).toBe(5);
    // Four seconds on that clock.
    expect(evaluate('RSI(14)', slow()).outputs[0]!.values.length).toBe(200);
    const e = refusal('RSI(14) + CCI(20)', slow());
    expect(e.at).toBe(10);
    expect(e.message).toBe('CCI was stopped: the indicators of one expression may run for 5 s between them; use a shorter period, a longer timeframe or fewer dates');
    // The same for one given a series to work on, and the clock of the machine stops nothing here.
    expect(refusal('SMA(5, volume + 1) + EMA(9, close * 2)', slow()).at).toBe(21);
    expect(evaluate('RSI(14) + CCI(20) + SMA(5, volume + 1) + EMA(9, close * 2)', context(short)).outputs[0]!.values.length).toBe(200);
  });
});

// For the studies: 1,500 hourly bars of a random walk, and another instrument that is 2 on one bar in four and 1 on the rest.
const walk = Rng.fromSeed(31);
let price = 100;
const closes = Array.from({length: 1500}, () => (price *= Math.exp(walk.normal() * 0.001)));
const test = hours(closes.map(c => c * 1.0002), closes.map(c => c * 0.9998));
const flag = Array.from({length: 1500}, (_, i) => (Math.floor(i / 6) % 4 === 0 ? 2 : 1));
const others = new Map([['FLAG', hours(flag, flag, 'FLAG')]]);

describe('the work a study may ask of its condition', () => {
  /** A clock that moves on each time it is read. On 1,500 bars an indicator reads it 25 times, so it takes 24 of the steps. */
  const clock = (step: (reads: number) => number) => {
    let t = 0;
    let reads = 0;
    return () => (t += step(reads++));
  };
  // On 1,500 bars a rank correlation over 60 is 30 x 60 x log2(60) x 1,500 steps, 15.9 million, each time.
  const dear = 'spearman(C, C[1], 60) > 0';

  it('counts the work of its functions once for every simulation that works the condition out again', () => {
    // The clock would have the indicator refused next, so the count is known to come first, and nothing is rebuilt to find that out.
    expect(() => eventStudy([test], {condition: `${dear} and RSI(14) < 50`, timeframe: 'H1', simulations: 999, now: clock(() => 10)})).toThrow(
      "the condition's functions take about 16 million steps each time it is worked out, too much for 999 simulations; use at most 627 simulations, or a shorter period",
    );
    // Two instruments are twice the work.
    expect(() => eventStudy([test, {...test, symbol: 'COPY'}], {condition: dear, timeframe: 'H1', simulations: 400})).toThrow('use at most 313 simulations');
    // With no room for the fewest simulations a study may have, it says what else to change.
    expect(() => eventStudy([test], {condition: 'distCorrel(C, C[1], 400) > 0.5', timeframe: 'H1', simulations: 19})).toThrow(
      "the condition's functions take about 720 million steps each time it is worked out, too much for 19 simulations; use a shorter period, a longer timeframe or fewer dates",
    );
    // A cheap one is taken, and so is a dear one that reads only another instrument: it is worked out once.
    expect(eventStudy([test], {condition: 'correl(C, C[1], 20) > 0', timeframe: 'H1', simulations: 99}).test).toBe('rebuilt');
    expect(eventStudy([test], {condition: 'spearman(FLAG.close, FLAG.close[1], 60) > 0', timeframe: 'H1', simulations: 999}, others).test).toBe('shift');
    expect(CONDITION_LIMIT).toBe(10_000_000_000);
  });

  it("goes by the clock for its indicators: how long they took once, times the simulations", () => {
    const rsi = 'RSI(14) < 30';
    // At 10 ms a step that is 0.24 s each time: a minute holds 250 of them.
    expect(() => eventStudy([test], {condition: rsi, timeframe: 'H1', simulations: 999, now: clock(() => 10)})).toThrow(
      "the condition's indicators take about 0.24 s each time it is worked out, too long for 999 simulations; use at most 250 simulations, or a shorter period",
    );
    expect(() => eventStudy([test, {...test, symbol: 'COPY'}], {condition: rsi, timeframe: 'H1', simulations: 200, now: clock(() => 10)})).toThrow('use at most 125 simulations');
    expect(() => eventStudy([test], {condition: rsi, timeframe: 'H1', simulations: 19, now: clock(() => 150)})).toThrow(
      'take about 3.60 s each time it is worked out, too long for 19 simulations; use a shorter period, a longer timeframe or fewer dates',
    );
    expect(eventStudy([test], {condition: rsi, timeframe: 'H1', simulations: 250, now: clock(() => 10)}).test).toBe('rebuilt');
    // Slow the first time only, as a program is: it is timed again, and taken.
    expect(eventStudy([test], {condition: rsi, timeframe: 'H1', simulations: 999, now: clock(reads => (reads < 25 ? 10 : 0.01))}).test).toBe('rebuilt');
    // A condition on another instrument is worked out once, however long it takes.
    expect(eventStudy([test], {condition: 'RSI(14, FLAG) < 30', timeframe: 'H1', simulations: 999, now: clock(() => 10)}, others).test).toBe('shift');
    expect(CONDITION_SECONDS).toBe(60);
  });
});

describe('work done a step at a time', () => {
  /** Runs the steps to their end, counting the pauses between them. */
  const run = <T>(steps: Generator<void, T>): {result: T; pauses: number} => {
    let pauses = 0;
    for (;;) {
      const step = steps.next();
      if (step.done) return {result: step.value, pauses};
      pauses++;
    }
  };

  it('gives the same event study as the whole run, pausing once a simulation', () => {
    const rebuilt = {condition: 'RSI(14) < 30', timeframe: 'H1', simulations: 99, seed: 3} as const;
    const stepped = run(eventStudySteps([test], rebuilt));
    expect(stepped.pauses).toBe(99);
    expect(stepped.result.test).toBe('rebuilt');
    expect(stepped.result).toEqual(eventStudy([test], rebuilt));

    const shift = {condition: 'FLAG.close > 1.5', timeframe: 'H1', simulations: 199} as const;
    const moved = run(eventStudySteps([test], shift, others));
    expect(moved.pauses).toBe(199);
    expect(moved.result.test).toBe('shift');
    expect(moved.result).toEqual(eventStudy([test], shift, others));
  });

  it('has done nothing of an event study that is refused, and no more than it was asked of one that is stopped', () => {
    // A refusal comes with the first step, before any simulation.
    const refused = eventStudySteps([test], {condition: 'close', timeframe: 'H1'});
    expect(() => refused.next()).toThrow('must be true or false');
    // Three steps of 20,000 simulations are three simulations: far less than a second, where the whole run is many.
    const long = eventStudySteps([test], {condition: 'RSI(14) < 30', timeframe: 'H1', simulations: 13_000});
    const started = performance.now();
    for (let k = 0; k < 3; k++) expect(long.next().done).toBe(false);
    expect(performance.now() - started).toBeLessThan(500);
    expect(long.return(undefined as never).done).toBe(true);
  });

  it('gives the same seasonality grid as the whole run, pausing once a simulation of each measure', () => {
    const gold = sample('XAUUSD-H1-2025-11-to-2026-10');
    const options = {timeframe: 'H1', simulations: 999, seed: 5} as const;
    const stepped = run(seasonalitySteps(gold, options));
    // Returns by sign flips, then range and volume by day blocks.
    expect(stepped.result.measures.map(m => m.test)).toEqual(['sign flips', 'day blocks', 'day blocks']);
    expect(stepped.pauses).toBe(3 * 999);
    expect(stepped.result).toEqual(seasonality(gold, options));
  });
});
