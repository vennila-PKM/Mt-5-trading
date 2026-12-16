import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useImperativeHandle, useMemo, useState, type ReactNode, type Ref } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  drawingKind,
  formatPrice,
  indicatorDef,
  indicatorLabel,
  LINE_COLORS,
  type DrawingPoint,
  type DrawingType,
  type IndicatorInstance,
  type Side,
  type TimeframeId,
  type Viewport,
} from '@mt5/trading-core';

import { LoadError } from '@/components/LoadError';
import { QuickTradePanel } from '@/components/QuickTrade';
import { PricesStoppedNote, profitColor } from '@/components/trade';
import { EmptyState } from '@/components/ui';
import { useGateway } from '@/gateway/GatewayProvider';
import { useSymbolDetails, useTradingPermission } from '@/gateway/hooks';
import { useQuote } from '@/gateway/ticks';
import { usePendingOrders, usePositions } from '@/gateway/trade';
import { useTradeActions } from '@/gateway/tradeActions';
import { formatProfit } from '@/lib/format';
import { useSettings } from '@/lib/settings';
import { formSpec } from '@/lib/spec';
import { newUid } from '@/lib/uid';
import { useChartColors, usePalette } from '@/theme/colors';

import { ColorPicker } from './IndicatorsSheet';
import { PriceChart, type ChartIndicator, type ChartLevel, type ChartTap, type ChartType } from './PriceChart';
import { RadialMenu, type RadialItem } from './RadialMenu';
import {
  editChanged,
  editIssues,
  editLevels,
  editOrder,
  editPosition,
  editType,
  moveLevel,
  newOrderEdit,
  parseLevelKey,
  toggleStop,
  typeLabel,
  usualDistance,
  type TradeEdit,
} from './tradeEdit';
import { useBars } from './useBars';
import type { DrawingsStore } from './useDrawings';

export interface SymbolChartHandle {
  /** Puts a new pending order on the chart, to be dragged into place; false while there are no prices yet. */
  newPending(): boolean;
}

interface Props {
  ref?: Ref<SymbolChartHandle>;
  symbol: string;
  timeframe: TimeframeId;
  type: ChartType;
  indicators: IndicatorInstance[];
  drawings: DrawingsStore;
  /** Drawing being placed with taps. */
  placing: DrawingType | null;
  onPlaced(): void;
  edit: TradeEdit | null;
  onEdit(edit: TradeEdit | null): void;
  crosshair: boolean;
  /** Commands of the ring menu that opens on a tap. */
  menu: RadialItem[];
}

/** The chart of one symbol and timeframe, with the trader's indicators, drawings and trade levels. */
export function SymbolChart({ ref, symbol, timeframe, type, indicators, drawings, placing, onPlaced, edit, onEdit, crosshair, menu }: Props) {
  const c = usePalette();
  const { quotes, trade } = useGateway();
  const { symbol: details, error: detailsError, retry: retryDetails } = useSymbolDetails(symbol);
  const { bars, error, retry, loadOlder } = useBars(symbol, timeframe);
  const quote = useQuote(quotes, symbol);
  const positions = usePositions(trade);
  const orders = usePendingOrders(trade);
  const permission = useTradingPermission();
  const actions = useTradeActions();
  const { chart: display, chartScheme, trading } = useSettings();
  const colors = useChartColors(chartScheme);
  const [viewport, setViewport] = useState<Viewport>({ spacing: 8, offset: 0 });
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [ring, setRing] = useState<{ x: number; y: number } | null>(null);
  const [points, setPoints] = useState<DrawingPoint[]>([]);
  const [selectedId, setSelected] = useState<string | null>(null);

  const spec = useMemo(() => (details ? formSpec(details) : null), [details]);
  const digits = details?.digits;
  const bid = quote?.bid ?? details?.bid;
  const ask = quote?.ask ?? details?.ask;
  const market = useMemo(() => (bid && ask ? { bid, ask } : null), [bid, ask]);

  // The edit ends by itself when its position or order is gone, and stays with its symbol.
  const position = edit?.kind === 'position' ? positions?.find((p) => p.ticket === edit.ticket) : undefined;
  const order = edit?.kind === 'order' ? orders?.find((o) => o.ticket === edit.ticket) : undefined;
  const active = edit && edit.symbol === symbol && (edit.kind === 'new' || position || order) ? edit : null;
  const selected = placing || active ? undefined : drawings.list.find((d) => d.uid === selectedId);

  useImperativeHandle(ref, () => ({
    newPending: () => {
      if (!spec || !market || !bars?.length) return false;
      onEdit(newOrderEdit(symbol, 'buy', market, usualDistance(bars, spec), spec));
      return true;
    },
  }));

  const point = details?.point;
  const computed = useMemo<ChartIndicator[]>(() => {
    if (!bars?.length || !point) return [];
    return indicators
      .filter((i) => !i.hidden)
      .flatMap((i) => {
        const def = indicatorDef(i.type);
        return def ? [{ uid: i.uid, label: indicatorLabel(i), def, colors: i.colors, result: def.compute(bars, i.params, point) }] : [];
      });
  }, [bars, indicators, point]);

  const levels: ChartLevel[] = [];
  const isActive = (e: TradeEdit) => active !== null && active.kind === e.kind && active.ticket === e.ticket;
  if (display.tradeLevels) {
    for (const p of positions ?? []) {
      const e = p.symbol === symbol ? editPosition(p) : null;
      if (e && !isActive(e)) levels.push(...editLevels(e, `${e.side} ${p.volume}`, colors, false));
    }
    for (const o of orders ?? []) {
      const e = o.symbol === symbol ? editOrder(o) : null;
      if (e && !isActive(e)) levels.push(...editLevels(e, `${typeLabel(e.type!)} ${o.volume_current}`, colors, false));
    }
  }
  if (active && market) {
    const label = position
      ? `${active.side} ${position.volume}`
      : [typeLabel(editType(active, market)), order?.volume_current].filter((part) => part !== undefined).join(' ');
    levels.push(...editLevels(active, label, colors, true));
  }

  const onTap = (tap: ChartTap) => {
    if (placing) {
      if (!tap.point) return;
      const next = [...points, tap.point];
      if (next.length < drawingKind(placing).steps.length) {
        setPoints(next);
        return;
      }
      const uid = newUid();
      drawings.change((list) => [...list, { uid, type: placing, points: next, color: LINE_COLORS[4]! }]);
      setPoints([]);
      setSelected(uid);
      onPlaced();
      return;
    }
    if (active) return; // it is left with its own close button, so a stray tap loses nothing
    if (tap.hit?.kind === 'drawing') {
      setSelected(tap.hit.key);
      return;
    }
    if (tap.hit?.kind === 'level') {
      const { kind, ticket } = parseLevelKey(tap.hit.key);
      const p = kind === 'position' ? positions?.find((x) => x.ticket === ticket) : undefined;
      const o = kind === 'order' ? orders?.find((x) => x.ticket === ticket) : undefined;
      setSelected(null);
      onEdit(p ? editPosition(p) : o ? editOrder(o) : null);
      return;
    }
    if (selected) setSelected(null);
    else setRing({ x: tap.x, y: tap.y });
  };

  const modify = async () => {
    if (!active) return;
    const sl = active.sl ?? 0;
    const tp = active.tp ?? 0;
    let done = false;
    if (position) done = await actions.modifyPosition(position, sl, tp);
    else if (order) {
      done = await actions.modifyOrder(order, { price: active.price, sl, tp, ...(active.stoplimit !== null ? { stoplimit: active.stoplimit } : {}) });
    }
    if (done) onEdit(null);
  };

  const toOrderForm = () => {
    if (!active || !market || digits === undefined) return;
    router.push({
      pathname: '/trade/new',
      params: {
        symbol,
        type: editType(active, market),
        price: formatPrice(active.price, digits),
        ...(active.sl !== null ? { sl: formatPrice(active.sl, digits) } : {}),
        ...(active.tp !== null ? { tp: formatPrice(active.tp, digits) } : {}),
      },
    });
    onEdit(null);
  };

  let bar: ReactNode = null;
  if (placing) {
    const kind = drawingKind(placing);
    bar = (
      <Bar
        title={kind.name}
        note={kind.steps[points.length]}
        onClose={() => {
          setPoints([]);
          onPlaced();
        }}
      />
    );
  } else if (active && market && spec && bars?.length && digits !== undefined) {
    const distance = usualDistance(bars, spec);
    const volume = position?.volume ?? order?.volume_current ?? spec.volumeMin;
    const changed = editChanged(active, position ? editPosition(position) : order ? editOrder(order) : null);
    const issues = changed ? editIssues(active, volume, market, spec) : [];
    const blocked = permission.allowed === false || actions.busy;
    const title = position
      ? `${active.side} ${position.volume} at ${formatPrice(position.price_open, digits)}`
      : [typeLabel(editType(active, market)), order?.volume_current, 'at', formatPrice(active.price, digits)].filter((part) => part !== undefined).join(' ');
    const hint = position && active.sl === null && active.tp === null ? 'Add SL or TP, then drag its line.' : 'Drag a line to move it.';
    bar = (
      <Bar
        title={title}
        right={position ? <Text style={[styles.profit, { color: profitColor(c, position.profit) }]}>{formatProfit(position.profit)}</Text> : null}
        note={permission.reason ?? issues[0]?.message ?? hint}
        problem={issues.length > 0 || permission.allowed === false}
        onClose={() => onEdit(null)}
      >
        {active.kind === 'new'
          ? (['sell', 'buy'] as Side[]).map((side) => (
              <BarButton
                key={side}
                label={side === 'buy' ? 'Buy' : 'Sell'}
                on={active.side === side}
                color={side === 'buy' ? c.up : c.down}
                onPress={() => {
                  if (active.side !== side) onEdit(newOrderEdit(symbol, side, market, distance, spec));
                }}
              />
            ))
          : null}
        {position ? <BarButton label="Close" color={c.down} disabled={blocked} onPress={() => actions.closePosition(position, digits)} /> : null}
        {order ? <BarButton label="Delete" color={c.down} disabled={blocked} onPress={() => actions.cancelOrder(order, digits)} /> : null}
        <BarButton label="SL" on={active.sl !== null} onPress={() => onEdit(toggleStop(active, 'sl', market, distance, spec))} />
        <BarButton label="TP" on={active.tp !== null} onPress={() => onEdit(toggleStop(active, 'tp', market, distance, spec))} />
        {active.kind === 'new' ? (
          <BarButton label="Continue" on disabled={issues.length > 0} onPress={toOrderForm} />
        ) : (
          <BarButton label="Modify" on={changed} disabled={blocked || !changed || issues.length > 0} onPress={modify} />
        )}
      </Bar>
    );
  } else if (selected) {
    bar = (
      <Bar
        title={drawingKind(selected.type).name}
        note="Drag it, or one of its squares, to move it."
        onClose={() => setSelected(null)}
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Delete object"
            hitSlop={8}
            onPress={() => {
              drawings.change((list) => list.filter((d) => d.uid !== selected.uid));
              setSelected(null);
            }}
          >
            <Ionicons name="trash-outline" size={22} color={c.down} />
          </Pressable>
        }
      >
        <ColorPicker
          value={selected.color}
          onChange={(color) => drawings.change((list) => list.map((d) => (d.uid === selected.uid ? { ...d, color } : d)))}
        />
      </Bar>
    );
  }

  return (
    <View style={styles.flex}>
      <LoadError
        message={error ?? detailsError}
        onRetry={() => {
          if (detailsError) retryDetails();
          if (error) retry();
        }}
      />
      <PricesStoppedNote />
      {bars && digits !== undefined ? (
        bars.length > 0 ? (
          <View style={styles.flex} onLayout={(e) => setArea({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}>
            <PriceChart
              bars={bars}
              digits={digits}
              timeframe={timeframe}
              type={type}
              colors={colors}
              title={[`${symbol}, ${timeframe}`, details?.description].filter(Boolean).join(': ')}
              viewport={viewport}
              onViewportChange={setViewport}
              bid={quote?.bid}
              ask={display.askLine ? quote?.ask : undefined}
              levels={levels}
              fitPrices={active?.fit}
              indicators={computed}
              drawings={drawings.list}
              selectedDrawing={selected?.uid ?? null}
              pendingPoints={placing ? points : undefined}
              crosshairMode={crosshair && !placing && !active}
              display={display}
              onNearStart={loadOlder}
              onTap={onTap}
              onLevelDrag={(key, price, done) => {
                if (active && spec) onEdit(moveLevel(active, parseLevelKey(key).part, price, done, spec));
              }}
              onDrawingChange={(uid, next, done) => drawings.change((list) => list.map((d) => (d.uid === uid ? { ...d, points: next } : d)), done)}
            />
            {ring ? <RadialMenu at={ring} area={area} items={menu} onClose={() => setRing(null)} /> : null}
          </View>
        ) : (
          <EmptyState title="No bars" message="The trade server has no price history for this symbol and timeframe." />
        )
      ) : error || detailsError ? null : (
        <ActivityIndicator style={styles.loading} />
      )}
      {bar}
      {!bar && trading.oneTap && details ? <QuickTradePanel symbol={details} bid={quote?.bid} ask={quote?.ask} /> : null}
    </View>
  );
}

interface BarProps {
  title: string;
  note?: string;
  problem?: boolean;
  right?: ReactNode;
  onClose(): void;
  children?: ReactNode;
}

/** What is selected on the chart, and what can be done with it. */
function Bar({ title, note, problem, right, onClose, children }: BarProps) {
  const c = usePalette();
  return (
    <View style={[styles.bar, { borderTopColor: c.border, backgroundColor: c.background }]}>
      <View style={styles.barTop}>
        <View style={styles.flex}>
          <Text style={[styles.barTitle, { color: c.text }]} numberOfLines={1}>
            {title}
          </Text>
          {note ? (
            <Text style={[styles.barNote, { color: problem ? c.down : c.textMuted }]} numberOfLines={3}>
              {note}
            </Text>
          ) : null}
        </View>
        {right}
        <Pressable accessibilityRole="button" accessibilityLabel="Done" hitSlop={10} onPress={onClose}>
          <Ionicons name="close" size={24} color={c.textMuted} />
        </Pressable>
      </View>
      {children ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.barButtons}>
          {children}
        </ScrollView>
      ) : null}
    </View>
  );
}

function BarButton({ label, on, color, disabled, onPress }: { label: string; on?: boolean; color?: string; disabled?: boolean; onPress(): void }) {
  const c = usePalette();
  const tone = color ?? c.accent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.barButton, { borderColor: tone, backgroundColor: on ? tone : 'transparent', opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }]}
    >
      <Text style={[styles.barButtonText, { color: on ? '#FFFFFF' : tone }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  loading: { marginTop: 32 },
  bar: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 8, gap: 8 },
  barTop: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 14 },
  barTitle: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  barNote: { fontSize: 12 },
  barButtons: { gap: 8, paddingHorizontal: 14 },
  barButton: { minWidth: 58, minHeight: 38, borderWidth: 1, borderRadius: 8, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  barButtonText: { fontSize: 15, fontWeight: '600' },
  profit: { fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
});
