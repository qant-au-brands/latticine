import type uPlot from 'uplot';
import type {Bars} from '@latticine/core';

/** The visible bar indexes, clamped to the data. */
function visible(u: uPlot, n: number): [number, number] {
  return [Math.max(0, Math.floor(u.scales.x.min!)), Math.min(n - 1, Math.ceil(u.scales.x.max!))];
}

/**
 * Draws open-high-low-close candles. It draws in the `drawAxes` hook, after the grid and before
 * the series, so indicator lines sit on top of the bars.
 */
export function candlesPlugin(bars: Bars, up: string, down: string): uPlot.Plugin {
  return {
    hooks: {
      drawAxes: u => {
        const n = bars.t.length;
        const [i0, i1] = visible(u, n);
        const {ctx, bbox} = u;
        const pxPerBar = bbox.width / (u.scales.x.max! - u.scales.x.min!);
        const body = Math.max(1, Math.floor(pxPerBar * 0.7));
        const line = Math.max(1, Math.round(devicePixelRatio));
        ctx.save();
        ctx.beginPath();
        ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
        ctx.clip();
        for (let i = i0; i <= i1; i++) {
          const rising = bars.c[i]! >= bars.o[i]!;
          const x = Math.round(u.valToPos(i, 'x', true));
          const high = Math.round(u.valToPos(bars.h[i]!, 'y', true));
          const low = Math.round(u.valToPos(bars.l[i]!, 'y', true));
          ctx.fillStyle = rising ? up : down;
          ctx.fillRect(x - Math.floor(line / 2), high, line, Math.max(line, low - high));
          if (body > 2) {
            const open = Math.round(u.valToPos(bars.o[i]!, 'y', true));
            const close = Math.round(u.valToPos(bars.c[i]!, 'y', true));
            ctx.fillRect(x - Math.floor(body / 2), Math.min(open, close), body, Math.max(line, Math.abs(close - open)));
          }
        }
        ctx.restore();
      },
    },
  };
}

/** Faint vertical lines where a new trading day starts, on intraday charts. */
export function sessionLinesPlugin(days: number[], daily: boolean, colour: string): uPlot.Plugin {
  return {
    hooks: {
      drawAxes: u => {
        if (daily) return;
        const [i0, i1] = visible(u, days.length);
        const {ctx, bbox} = u;
        ctx.save();
        ctx.strokeStyle = colour;
        ctx.lineWidth = Math.max(1, Math.round(devicePixelRatio));
        ctx.setLineDash([4 * devicePixelRatio, 4 * devicePixelRatio]);
        ctx.beginPath();
        for (let i = Math.max(1, i0); i <= i1; i++) {
          if (days[i] === days[i - 1]) continue;
          const x = Math.round(u.valToPos(i - 0.5, 'x', true)) + 0.5;
          ctx.moveTo(x, bbox.top);
          ctx.lineTo(x, bbox.top + bbox.height);
        }
        ctx.stroke();
        ctx.restore();
      },
    },
  };
}

/** Wheel to zoom about the pointer, horizontal wheel or drag to pan, double-click for the latest bars. */
export function navigationPlugin(n: number, plots: () => uPlot[], initialBars: number): uPlot.Plugin {
  const clamp = (min: number, max: number): {min: number; max: number} => {
    const span = Math.min(Math.max(max - min, 10), n + 20);
    let lo = min;
    lo = Math.max(lo, -0.5 - span * 0.5);
    lo = Math.min(lo, n - 0.5 - span * 0.5);
    return {min: lo, max: lo + span};
  };
  const listeners = new AbortController();
  const signal = listeners.signal;
  return {
    hooks: {
      destroy: () => listeners.abort(),
      ready: u => {
        const over = u.over;
        over.addEventListener(
          'wheel',
          e => {
            e.preventDefault();
            const {min, max} = u.scales.x as {min: number; max: number};
            const span = max - min;
            if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
              const shift = (e.deltaX / over.clientWidth) * span;
              u.setScale('x', clamp(min + shift, max + shift));
              return;
            }
            const factor = e.deltaY > 0 ? 1.15 : 1 / 1.15;
            const anchor = u.posToVal(e.offsetX, 'x');
            u.setScale('x', clamp(anchor - (anchor - min) * factor, anchor + (max - anchor) * factor));
          },
          {passive: false, signal}
        );

        let dragFrom: {x: number; min: number; max: number} | null = null;
        over.addEventListener('mousedown', e => {
          if (e.button !== 0) return;
          dragFrom = {x: e.clientX, min: u.scales.x.min!, max: u.scales.x.max!};
          over.style.cursor = 'grabbing';
        }, {signal});
        window.addEventListener('mousemove', e => {
          if (!dragFrom) return;
          const shift = ((dragFrom.x - e.clientX) / over.clientWidth) * (dragFrom.max - dragFrom.min);
          u.setScale('x', clamp(dragFrom.min + shift, dragFrom.max + shift));
        }, {signal});
        window.addEventListener('mouseup', () => {
          dragFrom = null;
          over.style.cursor = '';
        }, {signal});

        over.addEventListener('dblclick', () => {
          const target = plots()[0] ?? u;
          target.setScale('x', {min: Math.max(-0.5, n - initialBars - 0.5), max: n - 0.5 + 3});
        }, {signal});
      },
    },
  };
}
