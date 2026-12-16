import type { IndicatorPlot } from '@mt5/trading-core';

/** One path to draw for an indicator. */
export interface PlotPath {
  key: string;
  path: string;
  /** Index into the indicator's colours. */
  color: number;
  fill: boolean;
  dashed: boolean;
}

interface Scale {
  /** Bars on screen: from `start` up to but not including `end`. */
  start: number;
  end: number;
  spacing: number;
  /** Centre of a bar; also works for places before the first and after the last bar. */
  x(index: number): number;
  y(value: number): number;
}

const dot = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

/** SVG paths of one plot for the part of the chart on screen, one per colour. */
export function plotPaths(plot: IndicatorPlot, s: Scale): PlotPath[] {
  const { values, shift } = plot;
  const from = Math.max(0, s.start - shift - 1);
  const to = Math.min(values.length, s.end - shift + 1);
  const result = (path: string, fill: boolean, color = plot.color): PlotPath[] =>
    path ? [{ key: `${plot.name}-${color}`, path, color, fill, dashed: plot.dashed ?? false }] : [];

  switch (plot.style) {
    case 'line': {
      let path = '';
      let open = false;
      for (let i = from; i < to; i++) {
        const v = values[i]!;
        if (Number.isNaN(v)) {
          open = false;
          continue;
        }
        path += `${open ? 'L' : 'M'}${s.x(i + shift)} ${s.y(v)}`;
        open = true;
      }
      return result(path, false);
    }
    case 'zigzag': {
      // The corners next to the screen belong to it too: their lines cross it.
      const corners: number[] = [];
      for (let i = from; i >= 0; i--) {
        if (!Number.isNaN(values[i]!)) {
          corners.push(i);
          break;
        }
      }
      for (let i = from + 1; i < values.length; i++) {
        if (Number.isNaN(values[i]!)) continue;
        corners.push(i);
        if (i >= to) break;
      }
      return result(corners.map((i, k) => `${k ? 'L' : 'M'}${s.x(i)} ${s.y(values[i]!)}`).join(''), false);
    }
    case 'histogram': {
      const half = Math.max(0.5, s.spacing * 0.3);
      const zero = s.y(0);
      const byColor = new Map<number, string>();
      for (let i = from; i < to; i++) {
        const v = values[i]!;
        if (Number.isNaN(v)) continue;
        const color = plot.barColors?.[i] ?? plot.color;
        const x = s.x(i + shift);
        const y = s.y(v);
        const top = Math.min(y, zero);
        const bottom = Math.max(Math.max(y, zero), top + 1);
        byColor.set(color, `${byColor.get(color) ?? ''}M${x - half} ${top}H${x + half}V${bottom}H${x - half}Z`);
      }
      return [...byColor].flatMap(([color, path]) => result(path, true, color));
    }
    case 'dots': {
      const r = Math.min(2.5, Math.max(1, s.spacing * 0.2));
      let path = '';
      for (let i = from; i < to; i++) if (!Number.isNaN(values[i]!)) path += dot(s.x(i + shift), s.y(values[i]!), r);
      return result(path, true);
    }
    default: {
      const sign = plot.style === 'arrow_up' ? -1 : 1;
      let path = '';
      for (let i = from; i < to; i++) {
        if (Number.isNaN(values[i]!)) continue;
        const x = s.x(i + shift);
        const y = s.y(values[i]!) + sign * 4;
        path += `M${x} ${y + sign * 5}L${x - 4} ${y}H${x + 4}Z`;
      }
      return result(path, true);
    }
  }
}

/** The area between two lines, for the cloud between Senkou spans. */
export function fillPath(a: IndicatorPlot, b: IndicatorPlot, s: Scale): string {
  const top: string[] = [];
  const bottom: string[] = [];
  for (let i = Math.max(0, s.start - a.shift - 1); i < Math.min(a.values.length, s.end - a.shift + 1); i++) {
    const va = a.values[i]!;
    const vb = b.values[i]!;
    if (Number.isNaN(va) || Number.isNaN(vb)) continue;
    const x = s.x(i + a.shift);
    top.push(`${x} ${s.y(va)}`);
    bottom.push(`${x} ${s.y(vb)}`);
  }
  return top.length > 1 ? `M${top.join('L')}L${bottom.reverse().join('L')}Z` : '';
}
