import type {SessionBars} from '@latticine/core';
import type {ParamValue} from './descriptor.ts';
import type {IndicatorDef} from './registry.ts';

/**
 * One array per output, the same length as the bars, null where the indicator has no value. A
 * look-ahead output is placed on the bar before the one that gave it, so the last bar has none.
 */
export type IndicatorOutputs = Record<string, (number | null)[]>;

export function computeIndicator(def: IndicatorDef, params: Record<string, ParamValue>, bars: SessionBars): IndicatorOutputs {
  const step = def.create(params);
  const outputs: IndicatorOutputs = Object.fromEntries(def.outputs.map(o => [o.key, new Array(bars.t.length).fill(null)]));
  for (let i = 0; i < bars.t.length; i++) {
    const result = step({open: bars.o[i]!, high: bars.h[i]!, low: bars.l[i]!, close: bars.c[i]!, volume: bars.v[i]!, day: bars.d[i]!});
    if (result === null) continue;
    for (const output of def.outputs) {
      const value = result[output.key];
      const at = output.lookAhead ? i - 1 : i;
      if (at >= 0 && value !== undefined && Number.isFinite(value)) outputs[output.key]![at] = value;
    }
  }
  return outputs;
}
