import { Canvas, DashPathEffect, Group, Line, Path, rect, vec } from '@shopify/react-native-skia';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import {
  barAtX,
  barX,
  distanceToDrawing,
  drawingSegments,
  fiboLines,
  formatPrice,
  heikinAshi,
  indexToTime,
  niceTicks,
  pan,
  periodStarts,
  plotRange,
  priceRange,
  priceToY,
  RIGHT_MARGIN_BARS,
  snapToBar,
  timeLabel,
  timeLabelIndexes,
  timeToIndex,
  visibleRange,
  yToPrice,
  zoom,
  type ChartBar,
  type Drawing,
  type DrawingPoint,
  type IndicatorDef,
  type IndicatorResult,
  type PriceRange,
  type Px,
  type TimeframeId,
  type Viewport,
} from '@mt5/trading-core';

import { formatServerDateTime } from '@/lib/format';
import type { ChartColors } from '@/theme/colors';

import { fillPath, plotPaths } from './paths';

export type ChartType = 'candles' | 'bars' | 'line' | 'heikin';

/** A horizontal price level drawn across the chart: a position, its stops, a pending order. */
export interface ChartLevel {
  key: string;
  price: number;
  color: string;
  label: string;
  /** The finger can move it; it gets a price tag on the axis. */
  draggable?: boolean;
}

/** An indicator with its values, ready to draw. */
export interface ChartIndicator {
  uid: string;
  label: string;
  def: IndicatorDef;
  colors: string[];
  result: IndicatorResult;
}

/** A place on the chart that was tapped. */
export interface ChartTap {
  x: number;
  y: number;
  /** Null for a tap outside the price area, such as in an indicator window. */
  point: DrawingPoint | null;
  hit: { kind: 'level' | 'drawing'; key: string } | null;
}

interface Props {
  bars: ChartBar[];
  digits: number;
  timeframe: TimeframeId;
  type: ChartType;
  colors: ChartColors;
  viewport: Viewport;
  onViewportChange(v: Viewport): void;
  /** Current bid, drawn as a line with a tag on the price axis. */
  bid?: number;
  /** Current ask, drawn as a second line when given. */
  ask?: number;
  levels?: ChartLevel[];
  /** Prices the scale must include. Keep them still while a level is dragged, or the scale runs away. */
  fitPrices?: number[];
  indicators?: ChartIndicator[];
  drawings?: Drawing[];
  /** Drawing with handles: its points can be moved. */
  selectedDrawing?: string | null;
  /** Points already placed of a drawing in the making. */
  pendingPoints?: DrawingPoint[];
  /** The crosshair stays on and follows the finger, instead of scrolling. */
  crosshairMode?: boolean;
  /** What is drawn besides the bars: grid and OHLC line on, volumes and separators off unless set. */
  display?: { grid?: boolean; ohlc?: boolean; volumes?: boolean; separators?: boolean };
  /** First line in the top left corner. */
  title?: string;
  /** Called when the view nears the oldest loaded bar, to load older bars. */
  onNearStart?(): void;
  onTap?(tap: ChartTap): void;
  /** `done` once the finger is lifted. */
  onLevelDrag?(key: string, price: number, done: boolean): void;
  onDrawingChange?(uid: string, points: DrawingPoint[], done: boolean): void;
}

const AXIS_WIDTH = 68;
const TIME_AXIS_HEIGHT = 22;
const LONG_PRESS_MS = 350;
const MOVE_SLOP = 6;
/** Share of the plot height given to the volume strip when volumes are shown. */
const VOLUME_SHARE = 0.16;
/** Share of the plot height for one indicator window, and the most for all of them. */
const WINDOW_SHARE = 0.2;
const WINDOWS_MAX_SHARE = 0.6;
/** Height of a price tag on the axis. */
const TAG_HEIGHT = 18;
/** How near a touch must be to a line or a handle, in pixels. */
const TOUCH_RADIUS = 18;
/** A dragged price sticks to a bar's open, high, low or close this near, in pixels. */
const SNAP_RADIUS = 7;
/** Bars that can be scrolled to after the newest one when something is drawn there. */
const DRAWING_FUTURE = 20;
const LINE_HEIGHT = 16;

function touchDistance(e: GestureResponderEvent): number {
  const [a, b] = e.nativeEvent.touches;
  if (!a || !b) return 0;
  return Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
}

const NO_LEVELS: ChartLevel[] = [];
const NO_PRICES: number[] = [];
const NO_INDICATORS: ChartIndicator[] = [];
const NO_DRAWINGS: Drawing[] = [];
const NO_POINTS: DrawingPoint[] = [];

type Grab = { mode: 'level'; key: string } | { mode: 'handle'; index: number } | { mode: 'shape'; from: Px[] } | null;

/** A window under the prices: its place and scale. */
interface Pane {
  indicator: ChartIndicator;
  top: number;
  height: number;
  range: PriceRange;
}

/**
 * Price chart drawn with Skia: candles, OHLC bars or a close line, indicators over the prices and in
 * windows below them, the trader's drawings, the bid line and trade levels. Drag to scroll, pinch to
 * zoom, press and hold for a crosshair; a tap is reported to the screen.
 */
export function PriceChart({
  bars,
  digits,
  timeframe,
  type,
  colors: c,
  viewport,
  onViewportChange,
  bid,
  ask,
  levels = NO_LEVELS,
  fitPrices = NO_PRICES,
  indicators = NO_INDICATORS,
  drawings = NO_DRAWINGS,
  selectedDrawing = null,
  pendingPoints = NO_POINTS,
  crosshairMode = false,
  display = {},
  title,
  onNearStart,
  onTap,
  onLevelDrag,
  onDrawingChange,
}: Props) {
  const showGrid = display.grid ?? true;
  const showOhlc = display.ohlc ?? true;
  const showVolumes = display.volumes ?? false;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [touched, setTouched] = useState<Px | null>(null);
  const plotW = Math.max(0, size.width - AXIS_WIDTH);
  const plotH = Math.max(0, size.height - TIME_AXIS_HEIGHT);

  const n = bars.length;
  const overlays = indicators.filter((i) => i.def.window === 'main');
  const windows = indicators.filter((i) => i.def.window === 'separate');
  const windowH = windows.length ? Math.floor(plotH * Math.min(WINDOW_SHARE, WINDOWS_MAX_SHARE / windows.length)) : 0;
  const stripH = showVolumes ? Math.round(plotH * VOLUME_SHARE) : 0;
  /** Height of the price area; the volume strip and the indicator windows take the rest of the plot. */
  const priceH = Math.max(0, plotH - stripH - windowH * windows.length);

  const future = Math.max(
    drawings.length || pendingPoints.length ? DRAWING_FUTURE : 0,
    ...indicators.flatMap((i) => i.result.plots.map((p) => p.shift)),
  );
  const { start, end } = visibleRange(n, viewport, plotW);
  /** Last place on screen for lines that reach beyond the newest bar. */
  const reach = end + Math.max(0, Math.ceil(RIGHT_MARGIN_BARS - viewport.offset)) + 1;
  const x = (index: number) => barX(index, n, viewport, plotW);

  const drawn = useMemo(() => (type === 'heikin' ? heikinAshi(bars) : bars), [bars, type]);
  const live = [bid, ask].filter((p): p is number => p !== undefined);
  const range = priceRange(drawn.slice(start, end), [...(viewport.offset < 1 ? live : []), ...fitPrices]);
  const priceY = (p: number) => (range ? priceToY(p, range, priceH) : 0);
  const fmt = (p: number) => formatPrice(p, digits);

  const toPx = (p: DrawingPoint): Px => ({ x: x(timeToIndex(p.time, bars, timeframe)), y: priceY(p.price) });
  const segmentsOf = (d: Drawing) => drawingSegments(d.type, d.points.map(toPx), plotW, priceH);

  /** The time and price under a touch; the price sticks to the bar's own prices when it is close to one. */
  const pointAt = (px: Px): DrawingPoint | null => {
    if (!range || n === 0 || priceH <= 0) return null;
    const fromRight = (plotW - px.x) / viewport.spacing - 0.5;
    const index = Math.round(n - 1 - viewport.offset + RIGHT_MARGIN_BARS - fromRight);
    const tolerance = ((range.max - range.min) / priceH) * SNAP_RADIUS;
    const price = snapToBar(yToPrice(Math.min(priceH, Math.max(0, px.y)), range, priceH), bars[index], tolerance);
    return { time: indexToTime(index, bars, timeframe), price: Number(price.toFixed(digits)) };
  };

  // -- touch ---------------------------------------------------------------------------------

  // Gesture state lives in a ref and changes only inside the touch handlers below. The
  // handlers are recreated each render, so they always see the current props.
  const gesture = useRef<{
    mode: 'idle' | 'pan' | 'pinch' | 'crosshair' | 'level' | 'handle' | 'shape';
    lastX: number;
    startX: number;
    startY: number;
    lastDistance: number;
    timer: ReturnType<typeof setTimeout> | null;
    /** What the finger went down on, if it can be moved. */
    grab: Grab;
    moved: DrawingPoint[] | null;
    price: number | null;
  }>({ mode: 'idle', lastX: 0, startX: 0, startY: 0, lastDistance: 0, timer: null, grab: null, moved: null, price: null });

  useEffect(() => {
    const g = gesture.current;
    return () => {
      if (g.timer) clearTimeout(g.timer);
    };
  }, []);

  const selected = drawings.find((d) => d.uid === selectedDrawing);
  const inPlot = (p: number) => range !== null && p >= range.min && p <= range.max;

  const nearestLevel = (y: number, among: ChartLevel[]): ChartLevel | null => {
    let best: ChartLevel | null = null;
    let distance = TOUCH_RADIUS;
    for (const l of among) {
      if (!inPlot(l.price)) continue;
      const d = Math.abs(priceY(l.price) - y);
      if (d < distance) {
        best = l;
        distance = d;
      }
    }
    return best;
  };

  const findGrab = (px: Px): Grab => {
    if (px.y > priceH) return null;
    const level = nearestLevel(
      px.y,
      levels.filter((l) => l.draggable),
    );
    if (level) return { mode: 'level', key: level.key };
    if (!selected) return null;
    const points = selected.points.map(toPx);
    const index = points.findIndex((p) => Math.hypot(p.x - px.x, p.y - px.y) < TOUCH_RADIUS + 4);
    if (index >= 0) return { mode: 'handle', index };
    return distanceToDrawing(px, segmentsOf(selected)) < TOUCH_RADIUS ? { mode: 'shape', from: points } : null;
  };

  const clearTimer = () => {
    const g = gesture.current;
    if (g.timer) clearTimeout(g.timer);
    g.timer = null;
  };
  const tap = (px: Px) => {
    const inPrices = px.y <= priceH && px.x <= plotW;
    let hit: ChartTap['hit'] = null;
    if (inPrices) {
      const level = nearestLevel(px.y, levels);
      if (level) hit = { kind: 'level', key: level.key };
      let distance = TOUCH_RADIUS;
      for (const d of drawings) {
        const off = distanceToDrawing(px, segmentsOf(d));
        if (off < distance) {
          distance = off;
          hit = { kind: 'drawing', key: d.uid };
        }
      }
    }
    onTap?.({ ...px, point: inPrices ? pointAt(px) : null, hit });
  };
  const endGesture = (released: boolean) => {
    const g = gesture.current;
    const wasTap = released && g.mode === 'idle' && g.timer !== null;
    clearTimer();
    if (g.mode === 'level' && g.grab?.mode === 'level' && g.price !== null) onLevelDrag?.(g.grab.key, g.price, true);
    if ((g.mode === 'handle' || g.mode === 'shape') && selected && g.moved) onDrawingChange?.(selected.uid, g.moved, true);
    g.mode = 'idle';
    g.lastDistance = 0;
    g.grab = null;
    g.moved = null;
    g.price = null;
    const at = { x: g.startX, y: g.startY };
    if (crosshairMode) {
      if (wasTap) setTouched(at);
      return;
    }
    setTouched(null);
    if (wasTap) tap(at);
  };
  const onGrant = (e: GestureResponderEvent) => {
    const g = gesture.current;
    const { locationX, locationY } = e.nativeEvent;
    g.mode = 'idle';
    g.lastX = g.startX = locationX;
    g.startY = locationY;
    g.moved = null;
    g.price = null;
    g.grab = crosshairMode ? null : findGrab({ x: locationX, y: locationY });
    clearTimer();
    g.timer = setTimeout(() => {
      g.timer = null;
      if (g.mode === 'idle' && !g.grab) {
        g.mode = 'crosshair';
        setTouched({ x: g.startX, y: g.startY });
      }
    }, LONG_PRESS_MS);
  };
  const onMove = (e: GestureResponderEvent) => {
    const g = gesture.current;
    if (e.nativeEvent.touches.length >= 2) {
      clearTimer();
      const distance = touchDistance(e);
      if (g.mode !== 'pinch') {
        g.mode = 'pinch';
        g.grab = null;
        if (!crosshairMode) setTouched(null);
      } else if (g.lastDistance > 0 && distance > 0) {
        onViewportChange(zoom(viewport, distance / g.lastDistance, n, future));
      }
      g.lastDistance = distance;
      return;
    }
    if (g.mode === 'pinch') return; // one finger was lifted: wait for the other
    const at = { x: e.nativeEvent.locationX, y: e.nativeEvent.locationY };
    if (g.mode === 'idle') {
      if (Math.abs(at.x - g.startX) + Math.abs(at.y - g.startY) < MOVE_SLOP) return;
      clearTimer();
      g.mode = crosshairMode ? 'crosshair' : (g.grab?.mode ?? 'pan');
      g.lastX = at.x;
    }
    if (g.mode === 'crosshair') {
      setTouched(at);
      return;
    }
    const grab = g.grab;
    if (grab?.mode === 'level') {
      const point = pointAt(at);
      if (point) {
        g.price = point.price;
        onLevelDrag?.(grab.key, point.price, false);
      }
      return;
    }
    if (grab && selected) {
      g.moved = selected.points.map((p, i) => {
        if (grab.mode === 'handle') return i === grab.index ? (pointAt(at) ?? p) : p;
        const from = grab.from[i]!;
        return pointAt({ x: from.x + at.x - g.startX, y: from.y + at.y - g.startY }) ?? p;
      });
      onDrawingChange?.(selected.uid, g.moved, false);
      return;
    }
    onViewportChange(pan(viewport, at.x - g.lastX, n, future));
    g.lastX = at.x;
  };

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize({ width, height });
  };

  // Near the oldest loaded bar: ask for older ones (once per bar count, the parent de-duplicates).
  const nearStart = n > 0 && plotW > 0 && start < 20;
  useEffect(() => {
    if (nearStart) onNearStart?.();
  }, [nearStart, n, onNearStart]);

  // -- bars and indicators ---------------------------------------------------------------------

  const drawing = useMemo(() => {
    if (!range || plotW <= 0 || priceH <= 0) return null;
    const y = (p: number) => priceToY(p, range, priceH);
    const body = Math.max(1, viewport.spacing * 0.7);
    // Tick volumes, scaled to the largest visible one.
    let volUp = '';
    let volDown = '';
    if (stripH > 4) {
      let maxVolume = 0;
      for (let i = start; i < end; i++) maxVolume = Math.max(maxVolume, bars[i]!.tick_volume);
      const bottom = priceH + stripH;
      for (let i = start; maxVolume > 0 && i < end; i++) {
        const b = bars[i]!;
        const cx = barX(i, n, viewport, plotW);
        const h = Math.max(1, (b.tick_volume / maxVolume) * (stripH - 4));
        const bar = `M${cx - body / 2} ${bottom - h}H${cx + body / 2}V${bottom}H${cx - body / 2}Z`;
        if (b.close >= b.open) volUp += bar;
        else volDown += bar;
      }
    }
    let up = '';
    let down = '';
    let upLines = '';
    let downLines = '';
    let line = '';
    for (let i = start; i < end; i++) {
      const b = drawn[i]!;
      const cx = barX(i, n, viewport, plotW);
      const rising = b.close >= b.open;
      if (type === 'line') {
        line += `${line ? 'L' : 'M'}${cx} ${y(b.close)}`;
        continue;
      }
      const wick = `M${cx} ${y(b.high)}L${cx} ${y(b.low)}`;
      if (type === 'bars') {
        const tick = body / 2;
        const ohlc = `${wick}M${cx - tick} ${y(b.open)}L${cx} ${y(b.open)}M${cx} ${y(b.close)}L${cx + tick} ${y(b.close)}`;
        if (rising) upLines += ohlc;
        else downLines += ohlc;
        continue;
      }
      const top = y(Math.max(b.open, b.close));
      const bottom = Math.max(top + 1, y(Math.min(b.open, b.close)));
      const box = `M${cx - body / 2} ${top}H${cx + body / 2}V${bottom}H${cx - body / 2}Z`;
      if (rising) {
        upLines += wick;
        if (viewport.spacing >= 3) up += box;
      } else {
        downLines += wick;
        if (viewport.spacing >= 3) down += box;
      }
    }
    return { up, down, upLines, downLines, line, volUp, volDown };
  }, [bars, drawn, start, end, n, viewport, plotW, priceH, stripH, range?.min, range?.max, type]); // eslint-disable-line react-hooks/exhaustive-deps

  const scaleFor = (y: (v: number) => number) => ({ start, end: reach, spacing: viewport.spacing, x, y });

  const panes: Pane[] = windows.map((indicator, i) => {
    const values = indicator.def.range ?? plotRange(indicator.result.plots, start, reach) ?? { min: 0, max: 1 };
    const pad = (values.max - values.min) * 0.08 || Math.abs(values.max) * 0.1 || 1;
    return {
      indicator,
      top: priceH + stripH + i * windowH,
      height: windowH,
      range: { min: values.min - pad, max: values.max + pad },
    };
  });
  const paneY = (pane: Pane, v: number) => pane.top + priceToY(v, pane.range, pane.height);
  const paneFormat = (pane: Pane, v: number) => v.toFixed(pane.indicator.def.decimals ?? digits);

  const plotElements = (i: ChartIndicator, y: (v: number) => number) =>
    i.result.plots.flatMap((plot) =>
      plotPaths(plot, scaleFor(y)).map((p) => (
        <Path
          key={`${i.uid}-${p.key}`}
          path={p.path}
          color={i.colors[p.color] ?? c.line}
          style={p.fill ? 'fill' : 'stroke'}
          strokeWidth={1.3}
          strokeJoin="round"
        >
          {p.dashed ? <DashPathEffect intervals={[4, 4]} /> : null}
        </Path>
      )),
    );

  // -- axes and crosshair ----------------------------------------------------------------------

  const priceTicks = range && priceH > 0 ? niceTicks(range.min, range.max, Math.max(2, Math.floor(priceH / 56))) : [];
  const timeTicks = timeLabelIndexes(start, end, viewport.spacing, 96);
  const separators = display.separators ? periodStarts(bars, start, end, timeframe) : [];

  // In crosshair mode it starts in the middle of the prices.
  const crosshair = touched ?? (crosshairMode && plotW > 0 ? { x: plotW / 2, y: priceH / 2 } : null);
  const crossBar = crosshair ? barAtX(Math.min(plotW, crosshair.x), n, viewport, plotW) : -1;
  const infoIndex = crossBar >= 0 ? crossBar : n - 1;
  const infoBar = drawn[infoIndex];
  const crossX = crossBar >= 0 ? x(crossBar) : null;
  const crossY = crosshair ? Math.min(plotH, Math.max(0, crosshair.y)) : null;
  const crossPane = crossY !== null ? panes.find((p) => crossY >= p.top && crossY < p.top + p.height) : undefined;
  let crossValue: string | null = null;
  if (crossY !== null && crossPane) {
    crossValue = paneFormat(crossPane, yToPrice(crossY - crossPane.top, crossPane.range, crossPane.height));
  } else if (crossY !== null && crossY <= priceH && range) {
    crossValue = fmt(yToPrice(crossY, range, priceH));
  }

  // Axis labels are left out where they would be clipped or be covered by a tag.
  const liveY = (p: number | undefined) => (p !== undefined && inPlot(p) ? priceY(p) : null);
  const bidY = liveY(bid);
  const askY = liveY(ask);
  // The ask is never below the bid; when their tags would overlap, the ask tag sits just above.
  const askTagY = askY !== null && bidY !== null ? Math.min(askY, bidY - TAG_HEIGHT) : askY;
  const shownLevels = levels.filter((l) => inPlot(l.price));
  const movable = shownLevels.filter((l) => l.draggable);
  const tagYs = [bidY, askTagY, crossY, ...movable.map((l) => priceY(l.price))].filter((y) => y !== null);
  const axisLabels = priceTicks.filter((p) => {
    const y = priceY(p);
    return y >= 8 && y <= priceH - 8 && tagYs.every((t) => Math.abs(y - t) > TAG_HEIGHT);
  });

  /** "MA(14) 1.08450" with the values at the crosshair, else at the newest bar. */
  const indicatorText = (i: ChartIndicator) => {
    const values = i.result.plots
      .filter((p) => p.style === 'line' || p.style === 'histogram' || p.style === 'dots')
      .map((p) => p.values[infoIndex - p.shift])
      .filter((v): v is number => v !== undefined && !Number.isNaN(v));
    return [i.label, ...values.map((v) => v.toFixed(i.def.decimals ?? digits))].join('  ');
  };

  const cornerLines: { key: string; text: string; color: string }[] = [];
  if (title) cornerLines.push({ key: 'title', text: title, color: c.text });
  if (showOhlc && infoBar) {
    const text = `O ${fmt(infoBar.open)}  H ${fmt(infoBar.high)}  L ${fmt(infoBar.low)}  C ${fmt(infoBar.close)}`;
    cornerLines.push({ key: 'ohlc', text, color: c.textMuted });
  }
  for (const i of overlays) cornerLines.push({ key: i.uid, text: indicatorText(i), color: i.colors[0] ?? c.textMuted });

  // Behind the labels, so they can be read over bars.
  const labelBack = c.background;

  return (
    <View
      style={[styles.container, { backgroundColor: c.background }]}
      onLayout={onLayout}
      accessibilityLabel={title ? `Chart ${title}` : 'Chart'}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={onGrant}
      onResponderMove={onMove}
      onResponderRelease={() => endGesture(true)}
      onResponderTerminate={() => endGesture(false)}
    >
      <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
        {(showGrid ? priceTicks : []).map((p) => (
          <Line key={`g${p}`} p1={vec(0, priceY(p))} p2={vec(plotW, priceY(p))} color={c.grid} strokeWidth={1} />
        ))}
        {(showGrid ? timeTicks : []).map((i) => (
          <Line key={`t${i}`} p1={vec(x(i), 0)} p2={vec(x(i), plotH)} color={c.grid} strokeWidth={1} />
        ))}
        {separators.map((i) => (
          <Line
            key={`s${i}`}
            p1={vec(x(i) - viewport.spacing / 2, 0)}
            p2={vec(x(i) - viewport.spacing / 2, plotH)}
            color={c.textMuted}
            strokeWidth={1}
          >
            <DashPathEffect intervals={[2, 4]} />
          </Line>
        ))}

        {drawing?.volUp ? <Path path={drawing.volUp} color={c.barUp} opacity={0.45} /> : null}
        {drawing?.volDown ? <Path path={drawing.volDown} color={c.barDown} opacity={0.45} /> : null}

        {range && drawing ? (
          <Group clip={rect(0, 0, plotW, priceH)}>
            {overlays.flatMap((i) =>
              (i.result.fills ?? []).map(([a, b]) => {
                const first = i.result.plots[a]!;
                const path = fillPath(first, i.result.plots[b]!, scaleFor(priceY));
                return path ? <Path key={`${i.uid}-fill`} path={path} color={i.colors[first.color]!} opacity={0.14} /> : null;
              }),
            )}
            {drawing.line ? <Path path={drawing.line} color={c.line} style="stroke" strokeWidth={1.5} /> : null}
            {drawing.upLines ? <Path path={drawing.upLines} color={c.barUp} style="stroke" strokeWidth={1} /> : null}
            {drawing.downLines ? <Path path={drawing.downLines} color={c.barDown} style="stroke" strokeWidth={1} /> : null}
            {drawing.up ? <Path path={drawing.up} color={c.bodyUp} /> : null}
            {drawing.down ? <Path path={drawing.down} color={c.bodyDown} /> : null}
            {drawing.up && c.bodyUp !== c.barUp ? <Path path={drawing.up} color={c.barUp} style="stroke" strokeWidth={1} /> : null}
            {drawing.down && c.bodyDown !== c.barDown ? (
              <Path path={drawing.down} color={c.barDown} style="stroke" strokeWidth={1} />
            ) : null}

            {overlays.flatMap((i) => plotElements(i, priceY))}

            {drawings.map((d) => {
              const path = segmentsOf(d)
                .map(([a, b]) => `M${a.x} ${a.y}L${b.x} ${b.y}`)
                .join('');
              return <Path key={d.uid} path={path} color={d.color} style="stroke" strokeWidth={d.uid === selectedDrawing ? 2.2 : 1.4} />;
            })}
            {(selected ? selected.points : pendingPoints).map(toPx).map((p, i) => {
              const square = `M${p.x - 5} ${p.y - 5}h10v10h-10Z`;
              return (
                <Group key={`h${i}`}>
                  <Path path={square} color={c.background} />
                  <Path path={square} color={selected?.color ?? c.text} style="stroke" strokeWidth={2} />
                </Group>
              );
            })}

            {shownLevels.map((l) => (
              <Line
                key={l.key}
                p1={vec(0, priceY(l.price))}
                p2={vec(plotW, priceY(l.price))}
                color={l.color}
                strokeWidth={l.draggable ? 2 : 1}
              >
                <DashPathEffect intervals={l.draggable ? [10, 4] : [6, 4]} />
              </Line>
            ))}
            {bidY !== null ? <Line p1={vec(0, bidY)} p2={vec(plotW, bidY)} color={c.bid} strokeWidth={1} /> : null}
            {askY !== null ? <Line p1={vec(0, askY)} p2={vec(plotW, askY)} color={c.ask} strokeWidth={1} /> : null}
          </Group>
        ) : null}

        {panes.map((pane) => (
          <Group key={pane.indicator.uid} clip={rect(0, pane.top, plotW, pane.height)}>
            {(pane.indicator.def.levels ?? []).map((level) => (
              <Line key={level} p1={vec(0, paneY(pane, level))} p2={vec(plotW, paneY(pane, level))} color={c.textMuted} strokeWidth={1}>
                <DashPathEffect intervals={[2, 3]} />
              </Line>
            ))}
            {plotElements(pane.indicator, (v) => paneY(pane, v))}
          </Group>
        ))}

        {/* Borders between the price area, the volume strip, the windows and the axes */}
        {stripH ? <Line p1={vec(0, priceH)} p2={vec(size.width, priceH)} color={c.grid} strokeWidth={1} /> : null}
        {panes.map((pane) => (
          <Line key={pane.indicator.uid} p1={vec(0, pane.top)} p2={vec(size.width, pane.top)} color={c.textMuted} strokeWidth={1} />
        ))}
        <Line p1={vec(plotW, 0)} p2={vec(plotW, plotH)} color={c.grid} strokeWidth={1} />
        <Line p1={vec(0, plotH)} p2={vec(size.width, plotH)} color={c.grid} strokeWidth={1} />

        {crossX !== null ? (
          <Line p1={vec(crossX, 0)} p2={vec(crossX, plotH)} color={c.text} strokeWidth={1}>
            <DashPathEffect intervals={[4, 4]} />
          </Line>
        ) : null}
        {crossY !== null ? (
          <Line p1={vec(0, crossY)} p2={vec(plotW, crossY)} color={c.text} strokeWidth={1}>
            <DashPathEffect intervals={[4, 4]} />
          </Line>
        ) : null}
      </Canvas>

      {/* Labels never take touches, so touch coordinates stay relative to the chart. */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {/* Price axis */}
        {axisLabels.map((p) => (
          <Text key={`pl${p}`} style={[styles.axisText, { color: c.textMuted, top: priceY(p) - 8, left: plotW + 6 }]}>
            {fmt(p)}
          </Text>
        ))}
        {/* Time axis */}
        {timeTicks.map((i) => (
          <Text
            key={`tl${i}`}
            numberOfLines={1}
            style={[styles.axisText, styles.timeText, { color: c.textMuted, top: plotH + 3, left: x(i) - 45 }]}
          >
            {timeLabel(bars[i]!.time, timeframe)}
          </Text>
        ))}

        {/* Indicator windows: name with values, and the scale */}
        {panes.map((pane) => {
          const inset = (pane.range.max - pane.range.min) * 0.12;
          const marks = pane.indicator.def.levels ?? [pane.range.min + inset, pane.range.max - inset];
          return (
            <View key={pane.indicator.uid} style={StyleSheet.absoluteFill}>
              <Text
                numberOfLines={1}
                style={[styles.paneLabel, { color: pane.indicator.colors[0] ?? c.textMuted, top: pane.top + 2, maxWidth: plotW - 8, backgroundColor: labelBack }]}
              >
                {indicatorText(pane.indicator)}
              </Text>
              {marks.map((v) => (
                <Text key={v} numberOfLines={1} style={[styles.axisText, { color: c.textMuted, top: paneY(pane, v) - 8, left: plotW + 6 }]}>
                  {paneFormat(pane, v)}
                </Text>
              ))}
            </View>
          );
        })}

        {/* Fibonacci levels */}
        {drawings
          .filter((d) => d.type === 'fibo')
          .flatMap((d) => {
            const [a, b] = d.points.map(toPx);
            return fiboLines(a!, b!, plotW)
              .filter((l) => l.from.y >= 8 && l.from.y <= priceH && l.from.x < plotW - 30)
              .map((l) => (
                <Text
                  key={`${d.uid}-${l.level}`}
                  style={[styles.fibo, { color: d.color, top: l.from.y - 13, left: Math.max(4, l.from.x + 4) }]}
                >
                  {(l.level * 100).toFixed(1)}
                </Text>
              ));
          })}

        {/* Level labels */}
        {shownLevels.map((l) => (
          <Text key={`ll${l.key}`} style={[styles.levelText, { color: l.color, backgroundColor: c.background, top: priceY(l.price) - 16 }]}>
            {l.label}
          </Text>
        ))}
        {bid !== undefined && bidY !== null ? (
          <Text style={[styles.tag, { backgroundColor: c.bid, color: c.background, top: bidY - 9, left: plotW + 1 }]}>{fmt(bid)}</Text>
        ) : null}
        {ask !== undefined && askTagY !== null ? (
          <Text style={[styles.tag, { backgroundColor: c.ask, color: '#FFFFFF', top: askTagY - 9, left: plotW + 1 }]}>{fmt(ask)}</Text>
        ) : null}
        {movable.map((l) => (
          <Text
            key={`lt${l.key}`}
            style={[styles.tag, { backgroundColor: l.color, color: '#FFFFFF', top: priceY(l.price) - 9, left: plotW + 1 }]}
          >
            {fmt(l.price)}
          </Text>
        ))}

        {/* Crosshair tags */}
        {crossY !== null && crossValue !== null ? (
          <Text style={[styles.tag, { backgroundColor: c.text, color: c.background, top: crossY - 9, left: plotW + 1 }]}>{crossValue}</Text>
        ) : null}
        {crossX !== null ? (
          <Text
            style={[
              styles.tag,
              styles.timeTag,
              {
                backgroundColor: c.text,
                color: c.background,
                top: plotH + 1,
                left: Math.max(0, Math.min(plotW - 130, crossX - 65)),
              },
            ]}
          >
            {formatServerDateTime(bars[crossBar]!.time)}
          </Text>
        ) : null}

        {/* Symbol, OHLC of the bar under the crosshair (else the newest), and the indicators over the prices */}
        {cornerLines.map((l, i) => (
          <Text
            key={l.key}
            numberOfLines={1}
            style={[
              styles.info,
              l.key === 'title' ? styles.title : null,
              { color: l.color, top: 4 + i * LINE_HEIGHT, maxWidth: Math.max(0, plotW - 10), backgroundColor: labelBack },
            ]}
          >
            {l.text}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, overflow: 'hidden' },
  axisText: { position: 'absolute', fontSize: 11, fontVariant: ['tabular-nums'] },
  timeText: { width: 90, textAlign: 'center' },
  paneLabel: { position: 'absolute', left: 6, fontSize: 11, fontVariant: ['tabular-nums'] },
  fibo: { position: 'absolute', fontSize: 10, fontVariant: ['tabular-nums'] },
  levelText: { position: 'absolute', left: 4, fontSize: 11, fontWeight: '600', paddingHorizontal: 2 },
  tag: {
    position: 'absolute',
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    paddingHorizontal: 4,
    paddingVertical: 2,
    overflow: 'hidden',
    width: AXIS_WIDTH - 2,
  },
  timeTag: { width: 130, textAlign: 'center' },
  info: { position: 'absolute', left: 6, fontSize: 12, fontVariant: ['tabular-nums'] },
  title: { fontWeight: '700', fontSize: 13 },
});
