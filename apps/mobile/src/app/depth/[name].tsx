import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { buildDepth, formatBookVolume, formatPrice, spreadPoints, type BookLevel, type DepthRow } from '@mt5/trading-core';

import { LoadError } from '@/components/LoadError';
import { PriceText } from '@/components/PriceText';
import { TradeButton } from '@/components/trade';
import { EmptyState, ErrorText } from '@/components/ui';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import { useSymbolDetails } from '@/gateway/hooks';
import { useQuote } from '@/gateway/ticks';
import { usePalette, type Palette } from '@/theme/colors';

/** How often the book is asked for while the screen is open. The terminal has no push for depth. */
const POLL_MS = 500;

type BookState = { status: 'loading' } | { status: 'unavailable' } | { status: 'ready'; levels: BookLevel[] };

/** Polls the gateway for the symbol's depth while the screen is focused, and releases it after. */
function useMarketBook(name: string) {
  const { client } = useGateway();
  const [book, setBook] = useState<BookState>({ status: 'loading' });
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!client) return;
      let active = true;
      let busy = false;
      const poll = async () => {
        if (busy) return;
        busy = true;
        try {
          const res = await client.marketBook(name);
          if (!active) return;
          setError(null);
          if (res.available) {
            setBook({ status: 'ready', levels: res.levels });
          } else {
            // Whether a symbol has depth is the broker's choice; asking again will not change it.
            setBook({ status: 'unavailable' });
            clearInterval(timer);
          }
        } catch (err) {
          if (active) setError(errorMessage(err));
        } finally {
          busy = false;
        }
      };
      poll();
      const timer = setInterval(poll, POLL_MS);
      return () => {
        active = false;
        clearInterval(timer);
        client.releaseMarketBook(name).catch(() => undefined);
      };
    }, [client, name]),
  );

  return { book, error };
}

export default function DepthScreen() {
  const { name } = useLocalSearchParams<{ name: string }>();
  const c = usePalette();
  const { quotes, addStreamSymbol } = useGateway();
  const { symbol, error: symbolError, retry } = useSymbolDetails(name);
  const live = useQuote(quotes, name);
  const { book, error } = useMarketBook(name);
  const insets = useSafeAreaInsets();

  useEffect(() => addStreamSymbol(name), [name, addStreamSymbol]);

  const depth = useMemo(() => buildDepth(book.status === 'ready' ? book.levels : []), [book]);
  const digits = symbol?.digits ?? 5;
  const bid = live?.bid ?? symbol?.bid;
  const ask = live?.ask ?? symbol?.ask;

  // Centre the ladder on the spread the first time it is laid out.
  const scroller = useRef<ScrollViewInstance>(null);
  const viewHeight = useRef(0);
  const centred = useRef(false);

  const newOrder = () => router.push({ pathname: '/trade/new', params: { symbol: name } });

  return (
    <View style={styles.flex}>
      <Stack.Screen options={{ title: `${name} · Market depth` }} />
      {symbol && bid !== undefined && ask !== undefined ? (
        <View style={[styles.header, { borderBottomColor: c.border }]}>
          <View style={styles.priceBox}>
            <Text style={[styles.label, { color: c.textMuted }]}>Bid</Text>
            <PriceText price={bid} digits={digits} direction={live?.bidDir ?? 'none'} size={24} />
          </View>
          <View style={styles.spreadBox}>
            <Text style={[styles.label, { color: c.textMuted }]}>Spread</Text>
            <Text style={[styles.spread, { color: c.text }]}>{spreadPoints(bid, ask, symbol.point)}</Text>
          </View>
          <View style={[styles.priceBox, styles.right]}>
            <Text style={[styles.label, { color: c.textMuted }]}>Ask</Text>
            <PriceText price={ask} digits={digits} direction={live?.askDir ?? 'none'} size={24} />
          </View>
        </View>
      ) : null}
      <LoadError message={symbolError} onRetry={retry} />
      <ErrorText message={symbolError ? null : error} />
      <View style={styles.flex}>
        {book.status === 'loading' ? <ActivityIndicator style={styles.loading} /> : null}

        {book.status === 'unavailable' ? (
          <EmptyState title="No market depth" message={`Your broker does not publish market depth for ${name}.`} />
        ) : null}

        {book.status === 'ready' && depth.asks.length === 0 && depth.bids.length === 0 ? (
          <EmptyState
            title="No depth levels right now"
            message="They appear as soon as the broker sends an update. Outside trading hours the book can stay empty."
          />
        ) : null}

        {book.status === 'ready' && (depth.asks.length > 0 || depth.bids.length > 0) ? (
          <>
            <View style={[styles.columns, { borderBottomColor: c.border }]}>
              <Text style={[styles.colPrice, styles.colHead, { color: c.textMuted }]}>Price</Text>
              <Text style={[styles.colVolume, styles.colHead, { color: c.textMuted }]}>Volume</Text>
              <Text style={[styles.colTotal, styles.colHead, { color: c.textMuted }]}>Total</Text>
            </View>
            <ScrollView
              ref={scroller}
              style={styles.flex}
              onLayout={(e) => {
                viewHeight.current = e.nativeEvent.layout.height;
              }}
            >
              {depth.asks.map((row) => (
                <LadderRow key={`a${row.market ? 'm' : row.price}`} row={row} digits={digits} max={depth.maxVolume} c={c} />
              ))}
              <View
                style={[styles.spreadRow, { backgroundColor: c.surface }]}
                onLayout={(e) => {
                  if (centred.current || viewHeight.current === 0) return;
                  centred.current = true;
                  const y = e.nativeEvent.layout.y - viewHeight.current / 2 + e.nativeEvent.layout.height / 2;
                  scroller.current?.scrollTo({ y: Math.max(0, y), animated: false });
                }}
              >
                <Text style={[styles.spreadText, { color: c.textMuted }]}>
                  {depth.bestBid !== undefined && depth.bestAsk !== undefined && symbol
                    ? `Book spread ${spreadPoints(depth.bestBid, depth.bestAsk, symbol.point)} points`
                    : 'Book spread —'}
                </Text>
              </View>
              {depth.bids.map((row) => (
                <LadderRow key={`b${row.market ? 'm' : row.price}`} row={row} digits={digits} max={depth.maxVolume} c={c} />
              ))}
            </ScrollView>
            <VolumeBalance sell={depth.askVolume} buy={depth.bidVolume} c={c} />
          </>
        ) : null}
      </View>

      {symbol?.visible ? (
        <View style={[styles.actions, { borderTopColor: c.border, paddingBottom: 12 + insets.bottom }]}>
          <TradeButton title="New order" side="neutral" onPress={newOrder} />
        </View>
      ) : null}
    </View>
  );
}

function LadderRow({ row, digits, max, c }: { row: DepthRow; digits: number; max: number; c: Palette }) {
  const color = row.side === 'sell' ? c.down : c.up;
  const width = max > 0 ? `${Math.max(2, (row.volume / max) * 100)}%` : '0%';
  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={`${row.side === 'sell' ? 'Sell' : 'Buy'} ${row.market ? 'at market' : formatPrice(row.price, digits)}, volume ${formatBookVolume(row.volume)}`}
    >
      <View style={[styles.bar, { width: width as `${number}%`, backgroundColor: color }]} />
      <Text style={[styles.colPrice, styles.cell, { color }]}>{row.market ? 'Market' : formatPrice(row.price, digits)}</Text>
      <Text style={[styles.colVolume, styles.cell, { color: c.text }]}>{formatBookVolume(row.volume)}</Text>
      <Text style={[styles.colTotal, styles.cell, { color: c.textMuted }]}>{formatBookVolume(row.cumulative)}</Text>
    </View>
  );
}

/** Share of volume on each side of the book. */
function VolumeBalance({ sell, buy, c }: { sell: number; buy: number; c: Palette }) {
  const total = sell + buy;
  if (total <= 0) return null;
  const sellPct = Math.round((sell / total) * 100);
  return (
    <View style={[styles.balance, { borderTopColor: c.border }]}>
      <View style={styles.balanceLabels}>
        <Text style={[styles.label, { color: c.down }]}>
          Sell {formatBookVolume(sell)} · {sellPct}%
        </Text>
        <Text style={[styles.label, { color: c.up }]}>
          {100 - sellPct}% · {formatBookVolume(buy)} Buy
        </Text>
      </View>
      <View style={[styles.balanceBar, { backgroundColor: c.up }]}>
        <View style={{ width: `${sellPct}%`, backgroundColor: c.down }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  loading: { marginTop: 24 },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  priceBox: { flex: 1, gap: 2 },
  right: { alignItems: 'flex-end' },
  spreadBox: { alignItems: 'center', paddingHorizontal: 8 },
  spread: { fontSize: 18, fontWeight: '600', fontVariant: ['tabular-nums'] },
  label: { fontSize: 13 },
  columns: { flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  colHead: { fontSize: 12 },
  colPrice: { flex: 1.1 },
  colVolume: { flex: 1, textAlign: 'right' },
  colTotal: { flex: 1, textAlign: 'right' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, height: 34 },
  bar: { position: 'absolute', right: 0, top: 3, bottom: 3, opacity: 0.14, borderRadius: 2 },
  cell: { fontSize: 15, fontVariant: ['tabular-nums'] },
  spreadRow: { paddingVertical: 6, alignItems: 'center' },
  spreadText: { fontSize: 12 },
  balance: { paddingHorizontal: 16, paddingVertical: 8, gap: 4, borderTopWidth: StyleSheet.hairlineWidth },
  balanceLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  balanceBar: { height: 6, borderRadius: 3, overflow: 'hidden', flexDirection: 'row' },
  actions: { padding: 12, borderTopWidth: StyleSheet.hairlineWidth },
});
