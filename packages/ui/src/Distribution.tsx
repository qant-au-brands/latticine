import {useEffect, useRef} from 'react';
import uPlot from 'uplot';
import type {EventInstrument} from './api.ts';
import {cssVar} from './model.ts';
import {useThemeVersion} from './theme.ts';

interface Props {
  histogram: EventInstrument['histograms'][number];
}

const HEIGHT = 180;

/** The share of each bin, in percent, with the last repeated so a step line reaches the last edge. */
function shares(counts: number[]): number[] {
  const total = counts.reduce((a, b) => a + b, 0) || 1;
  const out = counts.map(c => (c / total) * 100);
  return [...out, out.at(-1) ?? 0];
}

/** Forward returns at one horizon: after events against every bar (the random filter), as shares. */
export function Distribution({histogram}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const themeVersion = useThemeVersion();

  useEffect(() => {
    const root = host.current;
    if (!root) return;
    const events = cssVar('--accent');
    const all = cssVar('--axis');
    const axis = (side?: number): uPlot.Axis => ({stroke: all, grid: {stroke: cssVar('--grid'), width: 1}, ticks: {stroke: cssVar('--grid')}, ...(side === undefined ? {} : {side})});
    const step = uPlot.paths.stepped!({align: 1});
    const plot = new uPlot(
      {
        width: root.clientWidth || 300,
        height: HEIGHT,
        legend: {show: false},
        cursor: {show: false},
        scales: {x: {time: false}},
        axes: [
          {...axis(), values: (_u, splits) => splits.map(v => `${Math.round(v)}`)},
          {...axis(), size: 52, values: (_u, splits) => splits.map(v => `${v.toFixed(v < 10 ? 1 : 0)}%`)},
        ],
        series: [
          {},
          {label: 'All Bars', stroke: all, width: 1.25, fill: all + '22', paths: step, points: {show: false}},
          {label: 'After Events', stroke: events, width: 1.75, paths: step, points: {show: false}},
        ],
      },
      [histogram.edges, shares(histogram.all), shares(histogram.events)],
      root,
    );
    const observer = new ResizeObserver(() => plot.setSize({width: root.clientWidth, height: HEIGHT}));
    observer.observe(root);
    return () => {
      observer.disconnect();
      plot.destroy();
    };
  }, [histogram, themeVersion]);

  return (
    <figure className="distribution">
      <figcaption>
        {histogram.horizon} Bar{histogram.horizon === 1 ? '' : 's'} Ahead <span className="muted">(Basis Points)</span>
      </figcaption>
      <div ref={host} />
    </figure>
  );
}
