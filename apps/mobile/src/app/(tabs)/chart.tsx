import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import {
  applyTick,
  barsToRefresh,
  formatPrice,
  hasHoles,
  isTimeframeId,
  mergeBars,
  mergeNewest,
  ORDER_TYPE_LABELS,
  orderTypeFromMt5,
  positionSide,
  TIMEFRAMES,
  type ChartBar,
  type TimeframeId,
  type Viewport,
} from '@mt5/trading-core';

import { LoadError } from '@/components/LoadError';
import { PriceChart, type ChartLevel, type ChartType } from '@/components/PriceChart';
import { QuickTradePanel } from '@/components/QuickTrade';
import { PricesStoppedNote } from '@/components/trade';
import { Button, Chip, EmptyState, ListRow } from '@/components/ui';
import { errorMessage, GatewayError } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import { useSymbolDetails } from '@/gateway/hooks';
import { loadChartPrefs, saveChartPrefs, type ChartPrefs } from '@/gateway/storage';
import { useQuote } from '@/gateway/ticks';
import { usePendingOrders, usePositions } from '@/gateway/trade';
import type { WatchedSymbol } from '@/gateway/types';
import { useSettings } from '@/lib/settings';
import { usePalette } from '@/theme/colors';

const CHART_TYPES: { id: ChartType; label: string }[] = [
  { id: 'candles', label: 'Candles' },
  { id: 'bars', label: 'Bars' },
  { id: 'line', label: 'Line' },
];
const FIRST_PAGE = 300;
const PAGE = 500;
const MAX_BARS = 5000;
/** At most one "fetch the newest bars" request per this many ms, whatever the tick rate. */
const REFRESH_GAP_MS = 2000;
/** Most bars fetched to catch up after a pause. */
const MAX_REFRESH = 1000;
/**
 * The terminal answers at once from the history it has on disk, and downloads what is missing after
 * that. So when the first answer has holes, ask again this much later, until they are gone.
 */
const RECHECK_MS = [2000, 5000, 15_000];

function isChartType(value: unknown): value is ChartType {
  return CHART_TYPES.some((t) => t.id === value);
}

export default function ChartScreen() {
  const params = useLocalSearchParams<{ symbol?: string }>();
  const c = usePalette();
  const { ready, config, client } = useGateway();
  const [prefs, setPrefs] = useState<ChartPrefs | null>(null);
  const [watched, setWatched] = useState<WatchedSymbol[] | null>(null);
  const [timeframeChoice, setTimeframe] = useState<TimeframeId | null>(null);
  const [typeChoice, setType] = useState<ChartType | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tfRow = useRef<ScrollViewInstance>(null);
  const tfScrolled = useRef(false);

  useEffect(() => {
    loadChartPrefs()
      .then(setPrefs)
      .catch(() => setPrefs({}));
  }, []);

  const loadWatched = useCallback(() => {
    client
      ?.watchedSymbols()
      .then((list) => {
        setWatched(list);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
  }, [client]);
  useFocusEffect(loadWatched);

  // The symbol comes from the route (Quotes → Chart, or the picker), else the last one shown.
  const symbol = params.symbol ?? prefs?.symbol ?? watched?.[0]?.name;
  const timeframe: TimeframeId = timeframeChoice ?? (prefs?.timeframe && isTimeframeId(prefs.timeframe) ? prefs.timeframe : 'H1');
  const type: ChartType = typeChoice ?? (isChartType(prefs?.type) ? prefs.type : 'candles');

  useEffect(() => {
    if (prefs && symbol) saveChartPrefs({ symbol, timeframe, type }).catch(() => undefined);
  }, [prefs, symbol, timeframe, type]);

  if (!ready) return null;
  if (!config) {
    return (
      <EmptyState
        title="Not connected"
        message="Connect to your gateway to see charts."
        action={<Button title="Connect to gateway" onPress={() => router.push('/gateway')} />}
      />
    );
  }
  if (!prefs) return <ActivityIndicator style={styles.loading} />;

  const nextType = () => {
    const i = CHART_TYPES.findIndex((t) => t.id === type);
    setType(CHART_TYPES[(i + 1) % CHART_TYPES.length]!.id);
  };

  return (
    <View style={styles.flex}>
      <View style={[styles.toolbar, { borderBottomColor: c.border }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Choose symbol" onPress={() => setPickerOpen((o) => !o)} style={styles.symbolButton}>
          <Text style={[styles.symbol, { color: c.text }]}>{symbol ?? 'No symbol'}</Text>
          <Ionicons name={pickerOpen ? 'chevron-up' : 'chevron-down'} size={18} color={c.textMuted} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`Chart type ${type}`} onPress={nextType} hitSlop={8} style={[styles.typeButton, { borderColor: c.border }]}>
          <Text style={[styles.typeText, { color: c.text }]}>{CHART_TYPES.find((t) => t.id === type)!.label}</Text>
        </Pressable>
        {symbol ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Market depth"
            hitSlop={8}
            onPress={() => router.push({ pathname: '/depth/[name]', params: { name: symbol } })}
          >
            <Ionicons name="layers-outline" size={24} color={c.text} />
          </Pressable>
        ) : null}
        {symbol ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="New order"
            hitSlop={8}
            onPress={() => router.push({ pathname: '/trade/new', params: { symbol } })}
          >
            <Ionicons name="add-circle-outline" size={26} color={c.accent} />
          </Pressable>
        ) : null}
      </View>
      <ScrollView ref={tfRow} horizontal showsHorizontalScrollIndicator={false} style={styles.tfRow} contentContainerStyle={styles.tfChips}>
        {TIMEFRAMES.map((tf) => (
          <View
            key={tf.id}
            onLayout={(e) => {
              // Bring the saved timeframe into view once, when the row is first laid out.
              if (tf.id !== timeframe || tfScrolled.current) return;
              tfScrolled.current = true;
              tfRow.current?.scrollTo({ x: Math.max(0, e.nativeEvent.layout.x - 60), animated: false });
            }}
          >
            <Chip label={tf.id} selected={tf.id === timeframe} onPress={() => setTimeframe(tf.id)} />
          </View>
        ))}
      </ScrollView>
      <LoadError message={pickerOpen || !symbol ? error : null} onRetry={loadWatched} />
      {pickerOpen ? (
        <ScrollView style={styles.flex}>
          {watched?.map((s) => (
            <ListRow
              key={s.name}
              title={s.name}
              subtitle={s.description}
              onPress={() => {
                router.setParams({ symbol: s.name });
                setPickerOpen(false);
              }}
              right={s.name === symbol ? <Ionicons name="checkmark" size={20} color={c.accent} /> : undefined}
            />
          ))}
        </ScrollView>
      ) : symbol ? (
        <SymbolChart key={`${symbol}|${timeframe}`} symbol={symbol} timeframe={timeframe} type={type} />
      ) : watched ? (
        <EmptyState title="No symbols" message="Add a symbol to Market Watch from the Quotes tab." />
      ) : (
        <ActivityIndicator style={styles.loading} />
      )}
    </View>
  );
}

/** Bars of one symbol and timeframe, kept live from the tick stream. */
function SymbolChart({ symbol, timeframe, type }: { symbol: string; timeframe: TimeframeId; type: ChartType }) {
  const c = usePalette();
  const { client, quotes, trade, addStreamSymbol } = useGateway();
  const { symbol: details, error: detailsError, retry: retryDetails } = useSymbolDetails(symbol);
  const quote = useQuote(quotes, symbol);
  const positions = usePositions(trade);
  const orders = usePendingOrders(trade);
  const { chart: display, trading } = useSettings();
  const [bars, setBars] = useState<ChartBar[] | null>(null);
  const [viewport, setViewport] = useState<Viewport>({ spacing: 8, offset: 0 });
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const barsRef = useRef<ChartBar[]>([]);
  const busy = useRef({ older: false, newest: false, exhausted: false, lastRefresh: 0 });

  const show = useCallback((next: ChartBar[]) => {
    barsRef.current = next;
    setBars(next);
  }, []);

  useEffect(() => addStreamSymbol(symbol), [symbol, addStreamSymbol]);

  useEffect(() => {
    if (!client) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const recheck = (attempt: number) => {
      if (attempt >= RECHECK_MS.length || !hasHoles(barsRef.current, timeframe)) return;
      timer = setTimeout(() => {
        client
          .rates(symbol, timeframe, FIRST_PAGE)
          .then((list) => active && show(mergeBars(barsRef.current, list)))
          .catch(() => undefined)
          .finally(() => active && recheck(attempt + 1));
      }, RECHECK_MS[attempt]);
    };
    client
      .rates(symbol, timeframe, FIRST_PAGE)
      .then((list) => {
        if (!active) return;
        show(list);
        recheck(0);
      })
      .catch((err) => active && setError(errorMessage(err)));
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, symbol, timeframe, show, attempt]);

  // Each tick moves the newest bar; a tick past it fetches the bars the server has opened since.
  useEffect(
    () =>
      quotes.subscribe(symbol, () => {
        const q = quotes.get(symbol);
        if (!q || barsRef.current.length === 0) return;
        const result = applyTick(barsRef.current, q.bid, q.time, timeframe);
        if (result.changed) show(result.bars);
        const state = busy.current;
        if (result.needsRefresh && client && !state.newest && Date.now() - state.lastRefresh > REFRESH_GAP_MS) {
          state.newest = true;
          state.lastRefresh = Date.now();
          client
            .rates(symbol, timeframe, barsToRefresh(barsRef.current.at(-1)!.time, q.time, timeframe, MAX_REFRESH))
            .then((newest) => {
              const had = barsRef.current;
              const next = mergeNewest(had, newest);
              if (next[0]?.time !== had[0]?.time) state.exhausted = false; // older bars were dropped: they can be loaded again
              show(next);
            })
            .catch(() => undefined)
            .finally(() => {
              state.newest = false;
            });
        }
      }),
    [quotes, symbol, timeframe, client, show],
  );

  const loadOlder = useCallback(() => {
    const state = busy.current;
    const have = barsRef.current.length;
    if (!client || state.older || state.exhausted || have === 0) return;
    if (have >= MAX_BARS) {
      state.exhausted = true;
      return;
    }
    state.older = true;
    const oldest = barsRef.current[0]!.time;
    client
      .rates(symbol, timeframe, PAGE, have)
      .then((older) => {
        // Catching up may have dropped old bars meanwhile; these would then leave a hole.
        if (barsRef.current[0]?.time !== oldest) return;
        const merged = mergeBars(older, barsRef.current);
        if (merged.length === have) state.exhausted = true;
        show(merged);
      })
      .catch((err) => {
        // MT5 has no older bars: stop asking. After a connection problem, scrolling back asks again.
        if (err instanceof GatewayError && err.body?.error === 'terminal' && (err.body.code ?? 0) > -10000) state.exhausted = true;
      })
      .finally(() => {
        state.older = false;
      });
  }, [client, symbol, timeframe, show]);

  const levels = useMemo<ChartLevel[]>(() => {
    const out: ChartLevel[] = [];
    if (!display.tradeLevels) return out;
    for (const p of positions ?? []) {
      if (p.symbol !== symbol) continue;
      const side = positionSide(p.type);
      out.push({ key: `p${p.ticket}`, price: p.price_open, color: side === 'buy' ? c.up : c.down, label: `${side} ${p.volume}` });
      if (p.sl) out.push({ key: `s${p.ticket}`, price: p.sl, color: c.down, label: 'SL' });
      if (p.tp) out.push({ key: `t${p.ticket}`, price: p.tp, color: c.up, label: 'TP' });
    }
    for (const o of orders ?? []) {
      if (o.symbol !== symbol) continue;
      const t = orderTypeFromMt5(o.type);
      out.push({ key: `o${o.ticket}`, price: o.price_open, color: c.warning, label: `${t ? ORDER_TYPE_LABELS[t].toLowerCase() : 'order'} ${o.volume_current}` });
    }
    return out;
  }, [positions, orders, symbol, c, display.tradeLevels]);

  const digits = details?.digits;

  return (
    <View style={styles.flex}>
      <View style={styles.quoteLine}>
        <Text style={[styles.description, { color: c.textMuted }]} numberOfLines={1}>
          {details?.description ?? ''} · {timeframe}
        </Text>
        {quote && digits !== undefined ? (
          <Text style={[styles.prices, { color: c.text }]}>
            <Text style={{ color: c.down }}>{formatPrice(quote.bid, digits)}</Text>
            {'  '}
            <Text style={{ color: c.up }}>{formatPrice(quote.ask, digits)}</Text>
          </Text>
        ) : null}
      </View>
      <LoadError
        message={error ?? detailsError}
        onRetry={() => {
          if (detailsError) retryDetails();
          if (error) {
            setError(null);
            setAttempt((n) => n + 1);
          }
        }}
      />
      <PricesStoppedNote />
      {bars && digits !== undefined ? (
        bars.length > 0 ? (
          <PriceChart
            bars={bars}
            digits={digits}
            timeframe={timeframe}
            type={type}
            viewport={viewport}
            onViewportChange={setViewport}
            bid={quote?.bid}
            ask={display.askLine ? quote?.ask : undefined}
            levels={levels}
            display={display}
            onNearStart={loadOlder}
          />
        ) : (
          <EmptyState title="No bars" message="The trade server has no price history for this symbol and timeframe." />
        )
      ) : error || detailsError ? null : (
        <ActivityIndicator style={styles.loading} />
      )}
      {trading.oneTap && details ? <QuickTradePanel symbol={details} bid={quote?.bid} ask={quote?.ask} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  loading: { marginTop: 32 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  symbolButton: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4 },
  symbol: { fontSize: 18, fontWeight: '700' },
  typeButton: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 4 },
  typeText: { fontSize: 14 },
  tfRow: { flexGrow: 0 },
  tfChips: { gap: 6, paddingHorizontal: 12, paddingVertical: 8 },
  quoteLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingBottom: 4 },
  description: { flex: 1, fontSize: 13 },
  prices: { fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
});
