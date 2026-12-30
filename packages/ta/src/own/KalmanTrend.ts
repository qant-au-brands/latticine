import {IndicatorInputShape, TradingSignal, type TradingSignals, TrendIndicator} from 'trading-signals';

export interface TrendEstimate {
  level: number;
  slope: number;
}

interface Filter {
  /** False until the first input, which the level starts at. */
  started: boolean;
  level: number;
  slope: number;
  /** How unsure the filter is of the level and of the slope, as variances, and what the two share. */
  levelVariance: number;
  shared: number;
  slopeVariance: number;
}

/**
 * The local linear trend filter, which is a Kalman filter that follows two things: a level, and a
 * slope that the level moves on by each bar. An input is taken as the level with noise on it. On
 * each bar the filter says where the level should be, sees how far the input is from that, and
 * gives a share of that surprise to the level and a share to the slope. The shares are its gains.
 * They come from how unsure it is of each, which it keeps as three numbers and works again on
 * every bar, and not from the inputs: the same settings give the same gains on any series.
 *
 * The two settings are the variance of the level's own move in a bar and of the slope's, each as
 * a share of the variance of the noise on the input, which is taken as 1. Only the shares matter,
 * so a series a thousand times the size has a level and a slope a thousand times the size. With
 * more level noise the level keeps closer to the input, and with more slope noise the slope turns
 * sooner.
 *
 * It starts sure of both: the level is the first input and the slope is 0. So the first bars lean
 * on that start, and the gains grow from nothing to where they settle. With the slope noise at 0
 * the slope stays at 0 and the level is an average of the inputs, and with both at 0 nothing
 * moves from the first input.
 *
 * The reading is bullish with the slope above 0, bearish with it below, and neither at 0.
 */
export class KalmanTrend extends TrendIndicator<TrendEstimate, number, Filter> {
  override readonly inputShape = IndicatorInputShape.PRICE;

  constructor(
    readonly levelNoise: number,
    readonly slopeNoise: number
  ) {
    super();
    if (!(levelNoise >= 0)) throw new Error(`the level noise must be 0 or more, not ${levelNoise}`);
    if (!(slopeNoise >= 0)) throw new Error(`the slope noise must be 0 or more, not ${slopeNoise}`);
    this.state = {started: false, level: 0, slope: 0, levelVariance: 0, shared: 0, slopeVariance: 0};
  }

  override getRequiredInputs() {
    return 1;
  }

  override update(price: number, replace: boolean) {
    this.trackState(replace);
    const s = this.state;
    if (!s.started) {
      s.started = true;
      s.level = price;
    } else {
      // A bar on, the level has moved by the slope, and both are less sure by their noise.
      const level = s.levelVariance + 2 * s.shared + s.slopeVariance + this.levelNoise;
      const shared = s.shared + s.slopeVariance;
      const slope = s.slopeVariance + this.slopeNoise;
      // The gains: the share of the surprise each takes, with the noise on the input at 1.
      const levelGain = level / (level + 1);
      const slopeGain = shared / (level + 1);
      const surprise = price - (s.level + s.slope);
      s.level += s.slope + levelGain * surprise;
      s.slope += slopeGain * surprise;
      // Having seen the input, it is surer of both.
      s.levelVariance = (1 - levelGain) * level;
      s.shared = (1 - levelGain) * shared;
      s.slopeVariance = slope - slopeGain * shared;
    }
    return this.setResult({level: s.level, slope: s.slope}, replace);
  }

  /** Bullish with the slope above 0, bearish with it below, and neither at 0. */
  protected calculateSignalState(result?: TrendEstimate | null): TradingSignals {
    if (!result) return TradingSignal.UNKNOWN;
    if (result.slope > 0) return TradingSignal.BULLISH;
    return result.slope < 0 ? TradingSignal.BEARISH : TradingSignal.SIDEWAYS;
  }
}
