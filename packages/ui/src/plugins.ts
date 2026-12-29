import type uPlot from 'uplot';
import type {Bars} from '@latticine/core';
import {clampView, latestView, ZOOM_STEP} from './chartKeys.ts';
import {type Level, levelText} from './panes.ts';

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

/** What the shading plugin draws: a colour for each bar (or none), and one bar picked out. */
export interface Shading {
  colourOf: ((i: number) => string | null) | null;
  picked: number | null;
  pickedColour: string;
}

/**
 * Shades whole bars from top to bottom, behind everything else: each bar in the colour
 * `colourOf` gives it, and the picked bar over that. It reads `shading()` at every draw, so a
 * change needs only a redraw. Register it before the plugins that draw in `drawAxes`.
 */
export function shadingPlugin(n: number, shading: () => Shading): uPlot.Plugin {
  return {
    hooks: {
      drawAxes: u => {
        const {colourOf, picked, pickedColour} = shading();
        if (!colourOf && picked === null) return;
        const [i0, i1] = visible(u, n);
        const {ctx, bbox} = u;
        const fill = (i: number, colour: string) => {
          const left = Math.round(u.valToPos(i - 0.5, 'x', true));
          const right = Math.round(u.valToPos(i + 0.5, 'x', true));
          ctx.fillStyle = colour;
          ctx.fillRect(left, bbox.top, Math.max(1, right - left), bbox.height);
        };
        ctx.save();
        ctx.beginPath();
        ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
        ctx.clip();
        if (colourOf) {
          for (let i = i0; i <= i1; i++) {
            const colour = colourOf(i);
            if (colour) fill(i, colour);
          }
        }
        if (picked !== null && picked >= i0 && picked <= i1) fill(picked, pickedColour);
        ctx.restore();
      },
    },
  };
}

/** Calls `onPick` with the bar under a click that did not move the pointer (a drag pans instead). */
export function pickPlugin(n: number, onPick: (i: number) => void): uPlot.Plugin {
  const listeners = new AbortController();
  return {
    hooks: {
      destroy: () => listeners.abort(),
      ready: u => {
        let down: {x: number; y: number} | null = null;
        u.over.addEventListener('mousedown', e => (down = {x: e.clientX, y: e.clientY}), {signal: listeners.signal});
        u.over.addEventListener(
          'click',
          e => {
            const still = down && Math.abs(e.clientX - down.x) < 4 && Math.abs(e.clientY - down.y) < 4;
            down = null;
            if (!still) return;
            const i = Math.round(u.posToVal(e.offsetX, 'x'));
            if (i >= 0 && i < n) onPick(i);
          },
          {signal: listeners.signal},
        );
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

/**
 * Draws the levels of a pane: a dashed line across it at each, named at its right end, where the
 * room past the latest bar is. Drawn under the lines of the indicator, as the session lines are.
 */
export function levelsPlugin(levels: Level[], colour: string, textColour: string): uPlot.Plugin {
  return {
    hooks: {
      drawAxes: u => {
        const {ctx, bbox} = u;
        const size = 11 * devicePixelRatio;
        ctx.save();
        ctx.strokeStyle = colour;
        ctx.fillStyle = textColour;
        ctx.lineWidth = Math.max(1, Math.round(devicePixelRatio));
        ctx.setLineDash([4 * devicePixelRatio, 4 * devicePixelRatio]);
        ctx.font = `${size}px system-ui, sans-serif`;
        ctx.textAlign = 'right';
        for (const level of levels) {
          const y = Math.round(u.valToPos(level.value, 'y', true)) + 0.5;
          if (y < bbox.top || y > bbox.top + bbox.height) continue;
          ctx.beginPath();
          ctx.moveTo(bbox.left, y);
          ctx.lineTo(bbox.left + bbox.width, y);
          ctx.stroke();
          // Above the line, or under it where the line is at the top of the pane.
          const above = y - bbox.top > size + 4 * devicePixelRatio;
          ctx.textBaseline = above ? 'bottom' : 'top';
          ctx.fillText(levelText(level), bbox.left + bbox.width - 4 * devicePixelRatio, y + (above ? -2 : 2) * devicePixelRatio);
        }
        ctx.restore();
      },
    },
  };
}

/**
 * Wheel to zoom about the pointer, horizontal wheel or drag to pan, double-click for the latest
 * bars. `places` is the places of the bar axis: the bars, and the room after the last of them.
 */
export function navigationPlugin(places: number, plots: () => uPlot[], initialBars: number): uPlot.Plugin {
  const clamp = (min: number, max: number) => clampView(min, max, places);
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
            const factor = e.deltaY > 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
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
          target.setScale('x', latestView(places, initialBars));
        }, {signal});
      },
    },
  };
}

/**
 * A true/false, reading or signal series, drawn as marks on the bars where its value changes;
 * or an event study's events, a dot under every event bar.
 */
export interface MarkerSeries {
  kind: 'bool' | 'reading' | 'signal' | 'event';
  values: (number | null)[];
}

/** The mark for a value: its glyph, whether it sits above the bar or below it, and its colour. */
function mark(kind: MarkerSeries['kind'], v: number): {glyph: string; above: boolean; tone: 'up' | 'down' | 'neutral' | 'event'} {
  if (kind === 'event') return {glyph: '●', above: false, tone: 'event'};
  if (kind === 'bool') return v ? {glyph: '✓', above: false, tone: 'up'} : {glyph: '✗', above: true, tone: 'down'};
  if (v === 1) return {glyph: '↑', above: false, tone: 'up'};
  if (v === -1) return {glyph: '↓', above: true, tone: 'down'};
  if (kind === 'signal' && v === 0) return {glyph: '○', above: false, tone: 'neutral'};
  return {glyph: '↔', above: true, tone: 'neutral'};
}

/**
 * Marks each series on the price pane where its value changes: a tick or a cross for true and
 * false, up and down arrows for long or bullish and short or bearish, a two-headed arrow for
 * hold or sideways, and a ring for flat. Marks above the bar sit over its high, marks below
 * under its low, and each series has its own row so they do not overlap. Events are marked on
 * every event bar, since a run of events is a run of separate events.
 */
export function markersPlugin(bars: Bars, series: MarkerSeries[], colours: {up: string; down: string; neutral: string; event?: string}): uPlot.Plugin {
  return {
    hooks: {
      draw: u => {
        if (series.length === 0) return;
        const n = bars.t.length;
        const [i0, i1] = visible(u, n);
        const {ctx, bbox} = u;
        const size = 12 * devicePixelRatio;
        ctx.save();
        ctx.beginPath();
        ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
        ctx.clip();
        ctx.font = `${size}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        series.forEach((s, row) => {
          const offset = (6 + row * 14) * devicePixelRatio;
          for (let i = i0; i <= i1; i++) {
            const v = s.values[i];
            if (v == null) continue;
            if (s.kind === 'event' ? v !== 1 : i > 0 && s.values[i - 1] === v) continue;
            const m = mark(s.kind, v);
            const x = u.valToPos(i, 'x', true);
            ctx.fillStyle = m.tone === 'event' ? (colours.event ?? colours.neutral) : colours[m.tone];
            ctx.textBaseline = m.above ? 'bottom' : 'top';
            const y = m.above ? u.valToPos(bars.h[i]!, 'y', true) - offset : u.valToPos(bars.l[i]!, 'y', true) + offset;
            ctx.fillText(m.glyph, x, y);
          }
        });
        ctx.restore();
      },
    },
  };
}
