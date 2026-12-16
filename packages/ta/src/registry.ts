import {
  ADX,
  ATR,
  BollingerBands,
  CCI,
  DonchianChannels,
  EMA,
  KeltnerChannels,
  MACD,
  RSI,
  SMA,
  StochasticOscillator,
  WMA,
} from 'trading-signals';
import {SessionVWAP} from './own/SessionVWAP.ts';
import {Streak} from './own/Streak.ts';
import {readingValue} from './reading.ts';

/** One bar as an indicator sees it. `day` is the trading day from the chart's calendar. */
export interface BarInput {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  day: number;
}

export interface ParamDef {
  key: string;
  label: string;
  default: number;
  min: number;
  max: number;
  step: number;
}

export interface OutputDef {
  key: string;
  label: string;
  style?: 'line' | 'histogram';
}

/** Takes the next bar, returns the indicator's outputs for it, or null while it warms up. */
export type Stepper = (bar: BarInput) => Record<string, number> | null;

export interface IndicatorDef {
  id: string;
  name: string;
  /** 'price' draws over the bars; 'separate' gets a pane of its own under them. */
  pane: 'price' | 'separate';
  params: ParamDef[];
  outputs: OutputDef[];
  create(params: Record<string, number>): Stepper;
}

const period = (label = 'Period', value = 20): ParamDef => ({key: 'period', label, default: value, min: 1, max: 1000, step: 1});
const multiplier = (value = 2): ParamDef => ({key: 'multiplier', label: 'Multiplier', default: value, min: 0.1, max: 10, step: 0.1});
const bands: OutputDef[] = [
  {key: 'upper', label: 'Upper'},
  {key: 'middle', label: 'Middle'},
  {key: 'lower', label: 'Lower'},
];

const single = (indicator: {add(value: number): number | null}): Stepper => bar => {
  const value = indicator.add(bar.close);
  return value === null ? null : {value};
};

const hlc = (indicator: {add(candle: {high: number; low: number; close: number}): number | null}): Stepper => bar => {
  const value = indicator.add(bar);
  return value === null ? null : {value};
};

export const INDICATORS: IndicatorDef[] = [
  {
    id: 'sma',
    name: 'Simple moving average',
    pane: 'price',
    params: [period()],
    outputs: [{key: 'value', label: 'SMA'}],
    create: p => single(new SMA(p.period!)),
  },
  {
    id: 'ema',
    name: 'Exponential moving average',
    pane: 'price',
    params: [period()],
    outputs: [{key: 'value', label: 'EMA'}],
    create: p => single(new EMA(p.period!)),
  },
  {
    id: 'wma',
    name: 'Weighted moving average',
    pane: 'price',
    params: [period()],
    outputs: [{key: 'value', label: 'WMA'}],
    create: p => single(new WMA(p.period!)),
  },
  {
    id: 'bbands',
    name: 'Bollinger bands',
    pane: 'price',
    params: [period(), {...multiplier(), label: 'Deviations'}],
    outputs: bands,
    create: p => {
      const indicator = new BollingerBands(p.period!, p.multiplier!);
      return bar => indicator.add(bar.close);
    },
  },
  {
    id: 'keltner',
    name: 'Keltner channels',
    pane: 'price',
    params: [period('EMA period', 20), {...period('ATR period', 10), key: 'atrPeriod'}, multiplier()],
    outputs: bands,
    create: p => {
      const indicator = new KeltnerChannels({emaInterval: p.period!, atrInterval: p.atrPeriod!, multiplier: p.multiplier!});
      return bar => indicator.add(bar);
    },
  },
  {
    id: 'donchian',
    name: 'Donchian channels',
    pane: 'price',
    params: [period()],
    outputs: bands,
    create: p => {
      const indicator = new DonchianChannels(p.period!);
      return bar => indicator.add(bar);
    },
  },
  {
    id: 'session-vwap',
    name: 'Session VWAP',
    pane: 'price',
    params: [],
    outputs: [{key: 'value', label: 'Session VWAP'}],
    create: () => {
      const indicator = new SessionVWAP();
      return bar => {
        const value = indicator.add(bar);
        return value === null ? null : {value};
      };
    },
  },
  {
    id: 'ma-streak',
    name: 'Moving average streak',
    pane: 'separate',
    params: [period('MA period', 20), {...period('Streak bars', 14), key: 'bars'}],
    outputs: [
      {key: 'streak', label: 'Streak', style: 'histogram'},
      {key: 'reading', label: 'Reading'},
    ],
    // Our streak stacked on the library's moving average: the average's output is the streak's input.
    create: p => {
      const average = new SMA(p.period!);
      const streak = new Streak(p.bars!);
      return bar => {
        const value = average.add(bar.close);
        if (value === null) return null;
        const count = streak.add(value);
        return count === null ? null : {streak: count, reading: readingValue(streak.getSignal().state)};
      };
    },
  },
  {
    id: 'rsi',
    name: 'Relative strength index',
    pane: 'separate',
    params: [period('Period', 14)],
    outputs: [{key: 'value', label: 'RSI'}],
    create: p => single(new RSI(p.period!)),
  },
  {
    id: 'macd',
    name: 'MACD',
    pane: 'separate',
    params: [
      {...period('Fast', 12), key: 'fast'},
      {...period('Slow', 26), key: 'slow'},
      {...period('Signal', 9), key: 'signal'},
    ],
    outputs: [
      {key: 'macd', label: 'MACD'},
      {key: 'signal', label: 'Signal'},
      {key: 'histogram', label: 'Histogram', style: 'histogram'},
    ],
    create: p => {
      const indicator = new MACD(new EMA(p.fast!), new EMA(p.slow!), new EMA(p.signal!));
      return bar => indicator.add(bar.close);
    },
  },
  {
    id: 'stoch',
    name: 'Stochastic oscillator',
    pane: 'separate',
    params: [
      {...period('%K period', 14), key: 'k'},
      {...period('%K slowing', 3), key: 'slowing'},
      {...period('%D period', 3), key: 'd'},
    ],
    outputs: [
      {key: 'stochK', label: '%K'},
      {key: 'stochD', label: '%D'},
    ],
    create: p => {
      const indicator = new StochasticOscillator({kPeriod: p.k!, kSlowingPeriod: p.slowing!, dPeriod: p.d!});
      return bar => {
        const r = indicator.add(bar);
        return r === null ? null : {stochK: r.stochK, stochD: r.stochD};
      };
    },
  },
  {
    id: 'atr',
    name: 'Average true range',
    pane: 'separate',
    params: [period('Period', 14)],
    outputs: [{key: 'value', label: 'ATR'}],
    create: p => hlc(new ATR(p.period!)),
  },
  {
    id: 'cci',
    name: 'Commodity channel index',
    pane: 'separate',
    params: [period()],
    outputs: [{key: 'value', label: 'CCI'}],
    create: p => hlc(new CCI(p.period!)),
  },
  {
    id: 'adx',
    name: 'Average directional index',
    pane: 'separate',
    params: [period('Period', 14)],
    outputs: [{key: 'value', label: 'ADX'}],
    create: p => hlc(new ADX(p.period!)),
  },
];

export function findIndicator(id: string): IndicatorDef {
  const def = INDICATORS.find(d => d.id === id);
  if (!def) throw new Error(`unknown indicator: ${id}`);
  return def;
}

export function defaultParams(def: IndicatorDef): Record<string, number> {
  return Object.fromEntries(def.params.map(p => [p.key, p.default]));
}
