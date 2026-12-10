import { Canvas, DashPathEffect, Line, Path, vec } from '@shopify/react-native-skia';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import {
  barAtX,
  barX,
  formatPrice,
  niceTicks,
  pan,
  priceRange,
  priceToY,
  timeLabel,
  timeLabelIndexes,
  visibleRange,
  yToPrice,
  zoom,
  type ChartBar,
  type TimeframeId,
  type Viewport,
} from '@mt5/trading-core';

import { formatServerDateTime } from '@/lib/format';
import { usePalette } from '@/theme/colors';

export type ChartType = 'candles' | 'bars' | 'line';

/** A horizontal price level drawn across the chart: a position, its stops, a pending order. */
export interface ChartLevel {
  key: string;
  price: number;
  color: string;
  label: string;
}

interface Props {
  bars: ChartBar[];
  digits: number;
  timeframe: TimeframeId;
  type: ChartType;
  viewport: Viewport;
  onViewportChange(v: Viewport): void;
  /** Current bid, drawn as a line with a tag on the price axis. */
  bid?: number;
  levels?: ChartLevel[];
  /** Called when the view nears the oldest loaded bar, to load older bars. */
  onNearStart?(): void;
}

const AXIS_WIDTH = 68;
const TIME_AXIS_HEIGHT = 22;
const LONG_PRESS_MS = 350;
const MOVE_SLOP = 6;
/** Price labels above this y would run into the OHLC line. */
const LABEL_TOP = 30;

function touchDistance(e: GestureResponderEvent): number {
  const [a, b] = e.nativeEvent.touches;
  if (!a || !b) return 0;
  return Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
}

/**
 * Price chart drawn with Skia: candles, OHLC bars or a close line, grid, bid line and trade
 * levels. Drag to scroll, pinch to zoom, press and hold for a crosshair.
 */
export function PriceChart({ bars, digits, timeframe, type, viewport, onViewportChange, bid, levels = [], onNearStart }: Props) {
  const c = usePalette();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [crosshair, setCrosshair] = useState<{ x: number; y: number } | null>(null);
  const plotW = Math.max(0, size.width - AXIS_WIDTH);
  const plotH = Math.max(0, size.height - TIME_AXIS_HEIGHT);

  // Gesture state lives in a ref and changes only inside the touch handlers below. The
  // handlers are recreated each render, so they always see the current props.
  const gesture = useRef<{
    mode: 'idle' | 'pan' | 'pinch' | 'crosshair';
    lastX: number;
    startX: number;
    startY: number;
    lastDistance: number;
    timer: ReturnType<typeof setTimeout> | null;
  }>({
    mode: 'idle',
    lastX: 0,
    startX: 0,
    startY: 0,
    lastDistance: 0,
    timer: null,
  });

  useEffect(() => {
    const g = gesture.current;
    return () => {
      if (g.timer) clearTimeout(g.timer);
    };
  }, []);

  const clearTimer = () => {
    const g = gesture.current;
    if (g.timer) clearTimeout(g.timer);
    g.timer = null;
  };
  const endGesture = () => {
    clearTimer();
    const g = gesture.current;
    g.mode = 'idle';
    g.lastDistance = 0;
    setCrosshair(null);
  };
  const onGrant = (e: GestureResponderEvent) => {
    const g = gesture.current;
    const { locationX: x, locationY: y } = e.nativeEvent;
    g.mode = 'idle';
    g.lastX = g.startX = x;
    g.startY = y;
    clearTimer();
    g.timer = setTimeout(() => {
      if (g.mode === 'idle') {
        g.mode = 'crosshair';
        setCrosshair({ x: g.startX, y: g.startY });
      }
    }, LONG_PRESS_MS);
  };
  const onMove = (e: GestureResponderEvent) => {
    const g = gesture.current;
    const count = bars.length;
    if (e.nativeEvent.touches.length >= 2) {
      clearTimer();
      const distance = touchDistance(e);
      if (g.mode !== 'pinch') {
        g.mode = 'pinch';
        setCrosshair(null);
      } else if (g.lastDistance > 0 && distance > 0) {
        onViewportChange(zoom(viewport, distance / g.lastDistance, count));
      }
      g.lastDistance = distance;
      return;
    }
    const { locationX: x, locationY: y } = e.nativeEvent;
    if (g.mode === 'crosshair') {
      setCrosshair({ x, y });
      return;
    }
    if (g.mode === 'idle' && Math.abs(x - g.startX) + Math.abs(y - g.startY) < MOVE_SLOP) return;
    if (g.mode !== 'pan') {
      clearTimer();
      g.mode = 'pan';
      g.lastX = x;
      return;
    }
    onViewportChange(pan(viewport, x - g.lastX, count));
    g.lastX = x;
  };

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize({ width, height });
  };

  const n = bars.length;
  const { start, end } = visibleRange(n, viewport, plotW);
  const visible = bars.slice(start, end);

  // Near the oldest loaded bar: ask for older ones (once per bar count, the parent de-duplicates).
  const nearStart = n > 0 && plotW > 0 && start < 20;
  useEffect(() => {
    if (nearStart) onNearStart?.();
  }, [nearStart, n, onNearStart]);

  const range = priceRange(visible, bid !== undefined && viewport.offset < 1 ? [bid] : []);
  const fmt = (p: number) => formatPrice(p, digits);

  const drawing = useMemo(() => {
    if (!range || plotW <= 0 || plotH <= 0) return null;
    const y = (p: number) => priceToY(p, range, plotH);
    const body = Math.max(1, viewport.spacing * 0.7);
    let up = '';
    let down = '';
    let upLines = '';
    let downLines = '';
    let line = '';
    for (let i = start; i < end; i++) {
      const b = bars[i]!;
      const x = barX(i, n, viewport, plotW);
      const rising = b.close >= b.open;
      if (type === 'line') {
        line += `${line ? 'L' : 'M'}${x} ${y(b.close)}`;
        continue;
      }
      const wick = `M${x} ${y(b.high)}L${x} ${y(b.low)}`;
      if (type === 'bars') {
        const tick = body / 2;
        const ohlc = `${wick}M${x - tick} ${y(b.open)}L${x} ${y(b.open)}M${x} ${y(b.close)}L${x + tick} ${y(b.close)}`;
        if (rising) upLines += ohlc;
        else downLines += ohlc;
        continue;
      }
      const top = y(Math.max(b.open, b.close));
      const bottom = Math.max(top + 1, y(Math.min(b.open, b.close)));
      const rect = `M${x - body / 2} ${top}H${x + body / 2}V${bottom}H${x - body / 2}Z`;
      if (rising) {
        upLines += wick;
        if (viewport.spacing >= 3) up += rect;
      } else {
        downLines += wick;
        if (viewport.spacing >= 3) down += rect;
      }
    }
    return { up, down, upLines, downLines, line };
  }, [bars, start, end, n, viewport, plotW, plotH, range?.min, range?.max, type]); // eslint-disable-line react-hooks/exhaustive-deps

  const priceTicks = range ? niceTicks(range.min, range.max, Math.max(2, Math.floor(plotH / 56))) : [];
  const timeTicks = timeLabelIndexes(start, end, viewport.spacing, 96);

  const crossBar = crosshair ? barAtX(crosshair.x, n, viewport, plotW) : -1;
  const infoBar = crossBar >= 0 ? bars[crossBar] : bars[n - 1];
  const crossX = crossBar >= 0 ? barX(crossBar, n, viewport, plotW) : null;
  const crossY = crosshair && range ? Math.min(plotH, Math.max(0, crosshair.y)) : null;

  const inPlot = (p: number) => range !== null && p >= range.min && p <= range.max;
  // Axis labels are left out where they would be clipped, sit under the OHLC line, or be
  // covered by the bid or crosshair tag.
  const tagYs = [bid !== undefined && inPlot(bid) && range ? priceToY(bid, range, plotH) : null, crossY].filter((y) => y !== null);
  const axisLabels = range
    ? priceTicks.filter((p) => {
        const y = priceToY(p, range, plotH);
        return y >= LABEL_TOP && y <= plotH - 8 && tagYs.every((t) => Math.abs(y - t) > 18);
      })
    : [];

  return (
    <View
      style={styles.container}
      onLayout={onLayout}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={onGrant}
      onResponderMove={onMove}
      onResponderRelease={endGesture}
      onResponderTerminate={endGesture}
    >
      <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
        {range
          ? priceTicks.map((p) => (
              <Line
                key={`g${p}`}
                p1={vec(0, priceToY(p, range, plotH))}
                p2={vec(plotW, priceToY(p, range, plotH))}
                color={c.border}
                strokeWidth={1}
              />
            ))
          : null}
        {timeTicks.map((i) => (
          <Line
            key={`t${i}`}
            p1={vec(barX(i, n, viewport, plotW), 0)}
            p2={vec(barX(i, n, viewport, plotW), plotH)}
            color={c.border}
            strokeWidth={1}
          />
        ))}
        <Line p1={vec(plotW, 0)} p2={vec(plotW, plotH)} color={c.border} strokeWidth={1} />
        <Line p1={vec(0, plotH)} p2={vec(size.width, plotH)} color={c.border} strokeWidth={1} />

        {drawing ? (
          <>
            {drawing.line ? <Path path={drawing.line} color={c.accent} style="stroke" strokeWidth={1.5} /> : null}
            {drawing.upLines ? <Path path={drawing.upLines} color={c.up} style="stroke" strokeWidth={1} /> : null}
            {drawing.downLines ? <Path path={drawing.downLines} color={c.down} style="stroke" strokeWidth={1} /> : null}
            {drawing.up ? <Path path={drawing.up} color={c.up} /> : null}
            {drawing.down ? <Path path={drawing.down} color={c.down} /> : null}
          </>
        ) : null}

        {range
          ? levels
              .filter((l) => inPlot(l.price))
              .map((l) => (
                <Line
                  key={l.key}
                  p1={vec(0, priceToY(l.price, range, plotH))}
                  p2={vec(plotW, priceToY(l.price, range, plotH))}
                  color={l.color}
                  strokeWidth={1}
                >
                  <DashPathEffect intervals={[6, 4]} />
                </Line>
              ))
          : null}
        {range && bid !== undefined && inPlot(bid) ? (
          <Line p1={vec(0, priceToY(bid, range, plotH))} p2={vec(plotW, priceToY(bid, range, plotH))} color={c.textMuted} strokeWidth={1} />
        ) : null}

        {crossX !== null && crossY !== null ? (
          <>
            <Line p1={vec(crossX, 0)} p2={vec(crossX, plotH)} color={c.text} strokeWidth={1}>
              <DashPathEffect intervals={[4, 4]} />
            </Line>
            <Line p1={vec(0, crossY)} p2={vec(plotW, crossY)} color={c.text} strokeWidth={1}>
              <DashPathEffect intervals={[4, 4]} />
            </Line>
          </>
        ) : null}
      </Canvas>

      {/* Labels never take touches, so touch coordinates stay relative to the chart. */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {/* Price axis */}
        {range
          ? axisLabels.map((p) => (
              <Text
                key={`pl${p}`}
                style={[
                  styles.axisText,
                  {
                    color: c.textMuted,
                    top: priceToY(p, range, plotH) - 8,
                    left: plotW + 6,
                  },
                ]}
              >
                {fmt(p)}
              </Text>
            ))
          : null}
        {/* Time axis */}
        {timeTicks.map((i) => (
          <Text
            key={`tl${i}`}
            numberOfLines={1}
            style={[
              styles.axisText,
              styles.timeText,
              {
                color: c.textMuted,
                top: plotH + 3,
                left: barX(i, n, viewport, plotW) - 45,
              },
            ]}
          >
            {timeLabel(bars[i]!.time, timeframe)}
          </Text>
        ))}

        {/* Level labels */}
        {range
          ? levels
              .filter((l) => inPlot(l.price))
              .map((l) => (
                <Text
                  key={`ll${l.key}`}
                  style={[
                    styles.levelText,
                    {
                      color: l.color,
                      backgroundColor: c.background,
                      top: priceToY(l.price, range, plotH) - 16,
                    },
                  ]}
                >
                  {l.label}
                </Text>
              ))
          : null}
        {range && bid !== undefined && inPlot(bid) ? (
          <Text
            style={[
              styles.tag,
              {
                backgroundColor: c.textMuted,
                color: c.background,
                top: priceToY(bid, range, plotH) - 9,
                left: plotW + 1,
              },
            ]}
          >
            {fmt(bid)}
          </Text>
        ) : null}

        {/* Crosshair tags */}
        {crossY !== null && range ? (
          <Text
            style={[
              styles.tag,
              {
                backgroundColor: c.text,
                color: c.background,
                top: crossY - 9,
                left: plotW + 1,
              },
            ]}
          >
            {fmt(yToPrice(crossY, range, plotH))}
          </Text>
        ) : null}
        {crossX !== null && crossBar >= 0 ? (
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

        {/* OHLC of the bar under the crosshair, else the newest */}
        {infoBar ? (
          <Text style={[styles.info, { color: c.textMuted }]} numberOfLines={1}>
            O {fmt(infoBar.open)} H {fmt(infoBar.high)} L {fmt(infoBar.low)} C {fmt(infoBar.close)}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, overflow: 'hidden' },
  axisText: {
    position: 'absolute',
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  timeText: { width: 90, textAlign: 'center' },
  levelText: {
    position: 'absolute',
    left: 4,
    fontSize: 11,
    fontWeight: '600',
    paddingHorizontal: 2,
  },
  tag: {
    position: 'absolute',
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    paddingHorizontal: 4,
    paddingVertical: 2,
    overflow: 'hidden',
    borderRadius: 3,
    width: AXIS_WIDTH - 2,
  },
  timeTag: { width: 130, textAlign: 'center' },
  info: {
    position: 'absolute',
    top: 4,
    left: 6,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
});
