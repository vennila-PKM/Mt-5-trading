import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  allowedExpirations,
  EXPIRATION_LABELS,
  expirationFromMt5,
  expirationProblem,
  formatPrice,
  formatVolume,
  isStopLimit,
  ORDER_TYPE_LABELS,
  orderTypeFromMt5,
  parseDecimal,
  sideOf,
  stepPrice,
  validateOrder,
  type FormField,
  type OrderType,
} from '@mt5/trading-core';

import { ExpirationField, serverNow, type ExpirationValue } from '@/components/ExpirationField';
import { LoadError } from '@/components/LoadError';
import { NumberStepper, PricesStoppedNote, TradeButton, TradingBlockedNote } from '@/components/trade';
import { Button, Card, EmptyState, ErrorText, KeyValue, Note, SectionHeader } from '@/components/ui';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import { useGatewayFeatures, useSymbolDetails, useTradingPermission } from '@/gateway/hooks';
import { useQuote } from '@/gateway/ticks';
import { usePendingOrder } from '@/gateway/trade';
import type { PendingOrder, SymbolDetails } from '@/gateway/types';
import { formatServerDateTime } from '@/lib/format';
import { formSpec } from '@/lib/spec';
import { usePalette } from '@/theme/colors';

export default function PendingOrderScreen() {
  const { ticket } = useLocalSearchParams<{ ticket: string }>();
  const { trade, refreshTrade } = useGateway();
  const order = usePendingOrder(trade, Number(ticket));
  const { symbol, error, retry } = useSymbolDetails(order?.symbol);

  useEffect(() => {
    if (order === undefined) refreshTrade().catch(() => undefined);
  }, [order, refreshTrade]);

  if (order === null) {
    return (
      <>
        <Stack.Screen options={{ title: `Order #${ticket}` }} />
        <EmptyState
          title="Order no longer pending"
          message="It was filled, cancelled or expired. You can find it in the account history."
          action={<Button title="Back" onPress={() => router.back()} />}
        />
      </>
    );
  }

  const type = order ? orderTypeFromMt5(order.type) : undefined;

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: `Order #${ticket}` }} />
      <LoadError message={error} onRetry={retry} />
      {order && symbol && type ? (
        <OrderDetails order={order} type={type} symbol={symbol} />
      ) : order && !type ? (
        <EmptyState title="Unknown order type" message={`The terminal reported order type ${order.type}.`} />
      ) : (
        <ActivityIndicator style={styles.loading} />
      )}
    </ScrollView>
  );
}

function OrderDetails({ order, type, symbol }: { order: PendingOrder; type: OrderType; symbol: SymbolDetails }) {
  const c = usePalette();
  const { client, quotes, addStreamSymbol, refreshTrade } = useGateway();
  const permission = useTradingPermission();
  const features = useGatewayFeatures();
  const live = useQuote(quotes, symbol.name);
  const spec = useMemo(() => formSpec(symbol), [symbol]);
  const digits = symbol.digits;
  const fmt = (p: number | undefined) => (p ? formatPrice(p, digits) : '');
  const side = sideOf(type);
  const stopLimit = isStopLimit(type);

  const [priceText, setPriceText] = useState(fmt(order.price_open));
  const [stoplimitText, setStoplimitText] = useState(fmt(order.price_stoplimit));
  const [slText, setSlText] = useState(fmt(order.sl));
  const [tpText, setTpText] = useState(fmt(order.tp));
  const savedKind = expirationFromMt5(order.type_time);
  const [expiration, setExpiration] = useState<ExpirationValue>({ kind: savedKind, time: order.time_expiration || undefined });
  const allowed = useMemo(() => allowedExpirations(symbol.expiration_mode), [symbol.expiration_mode]);
  // An older gateway keeps the expiration whatever is asked, so changing it is not offered there.
  const canExpire = features?.expiration === true && allowed.length > 0;
  const expirationChanged = canExpire && (expiration.kind !== savedKind || (expiration.time ?? 0) !== order.time_expiration);
  const [busy, setBusy] = useState<'modify' | 'cancel' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => addStreamSymbol(symbol.name), [symbol.name, addStreamSymbol]);

  const bid = live?.bid ?? symbol.bid;
  const ask = live?.ask ?? symbol.ask;
  const price = parseDecimal(priceText);
  const stoplimit = parseDecimal(stoplimitText);
  const sl = parseDecimal(slText);
  const tp = parseDecimal(tpText);
  const issues = validateOrder(
    { type, volume: order.volume_current, price, stoplimit: stopLimit ? stoplimit : undefined, sl, tp },
    { bid, ask },
    spec,
  );
  const byField = (field: FormField) => issues.filter((i) => i.field === field);
  const changed =
    price !== order.price_open ||
    (sl ?? 0) !== order.sl ||
    (tp ?? 0) !== order.tp ||
    (stopLimit && stoplimit !== order.price_stoplimit) ||
    expirationChanged;
  const stopsBase = (stopLimit ? stoplimit : price) ?? order.price_open;

  const run = async (kind: 'modify' | 'cancel', action: () => Promise<unknown>, done: () => void) => {
    setBusy(kind);
    setActionError(null);
    try {
      await action();
      await refreshTrade().catch(() => undefined);
      done();
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const modify = () => {
    const problem = expirationChanged ? expirationProblem(expiration.kind, expiration.time, serverNow(features?.serverOffset)) : null;
    if (problem) {
      setActionError(problem);
      return;
    }
    run(
      'modify',
      () =>
        client!.modifyOrder(order.ticket, {
          price: price!,
          sl: sl ?? 0,
          tp: tp ?? 0,
          ...(stopLimit && stoplimit ? { stoplimit } : {}),
          ...(expirationChanged ? { expiration: expiration.kind, ...(expiration.time !== undefined ? { expiration_time: expiration.time } : {}) } : {}),
        }),
      () => Alert.alert('Order modified', `${ORDER_TYPE_LABELS[type]} at ${fmt(price)}.`),
    );
  };

  const cancel = () =>
    Alert.alert(`Cancel order #${order.ticket}?`, `${ORDER_TYPE_LABELS[type]} ${formatVolume(order.volume_current, spec)} ${order.symbol} at ${fmt(order.price_open)}`, [
      { text: 'Keep', style: 'cancel' },
      { text: 'Cancel order', style: 'destructive', onPress: () => run('cancel', () => client!.cancelOrder(order.ticket), () => router.back()) },
    ]);

  const blocked = permission.allowed === false || busy !== null;

  return (
    <View style={styles.body}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: c.text }]}>
          {order.symbol}{' '}
          <Text style={{ color: side === 'buy' ? c.up : c.down }}>
            {ORDER_TYPE_LABELS[type].toLowerCase()} {formatVolume(order.volume_current, spec)}
          </Text>
        </Text>
        <Text style={[styles.sub, { color: c.textMuted }]}>
          Market: bid {formatPrice(bid, digits)} · ask {formatPrice(ask, digits)}
        </Text>
      </View>
      <PricesStoppedNote />
      <TradingBlockedNote reason={permission.reason} />

      <Card>
        <KeyValue label={stopLimit ? 'Stop price' : 'Price'} value={formatPrice(order.price_open, digits)} />
        {stopLimit ? <KeyValue label="Limit price" value={formatPrice(order.price_stoplimit, digits)} /> : null}
        <KeyValue label="Stop loss" value={order.sl ? fmt(order.sl) : '—'} />
        <KeyValue label="Take profit" value={order.tp ? fmt(order.tp) : '—'} />
        <KeyValue label="Volume" value={`${formatVolume(order.volume_current, spec)} of ${formatVolume(order.volume_initial, spec)}`} />
        <KeyValue label="Expiration" value={EXPIRATION_LABELS[savedKind]} />
        {order.time_expiration ? <KeyValue label="Expires (server time)" value={formatServerDateTime(order.time_expiration)} /> : null}
        <KeyValue label="Placed (server time)" value={formatServerDateTime(order.time_setup)} />
        <KeyValue label="Ticket" value={String(order.ticket)} />
        {order.comment ? <KeyValue label="Comment" value={order.comment} /> : null}
      </Card>

      {actionError ? (
        <View style={styles.pad}>
          <ErrorText message={actionError} />
        </View>
      ) : null}

      <SectionHeader title="Modify" />
      <View style={styles.fields}>
        <NumberStepper
          label={stopLimit ? 'Stop price' : 'Price'}
          value={priceText}
          onChangeText={setPriceText}
          onStep={(dir) => setPriceText(fmt(stepPrice(price, dir, side === 'buy' ? ask : bid, spec)))}
          issues={byField('price')}
        />
        {stopLimit ? (
          <NumberStepper
            label="Limit price"
            value={stoplimitText}
            onChangeText={setStoplimitText}
            onStep={(dir) => setStoplimitText(fmt(stepPrice(stoplimit, dir, price ?? order.price_open, spec)))}
            issues={byField('stoplimit')}
          />
        ) : null}
        <NumberStepper
          label="Stop loss"
          placeholder="not set"
          clearable
          value={slText}
          onChangeText={setSlText}
          onStep={(dir) => setSlText(fmt(stepPrice(sl, dir, stopsBase, spec)))}
          issues={byField('sl')}
        />
        <NumberStepper
          label="Take profit"
          placeholder="not set"
          clearable
          value={tpText}
          onChangeText={setTpText}
          onStep={(dir) => setTpText(fmt(stepPrice(tp, dir, stopsBase, spec)))}
          issues={byField('tp')}
        />
        {canExpire ? <ExpirationField value={expiration} allowed={allowed} serverOffset={features?.serverOffset ?? null} onChange={setExpiration} /> : null}
        <View style={styles.row}>
          <TradeButton
            title="Modify order"
            side="neutral"
            onPress={modify}
            disabled={blocked || !changed || issues.length > 0}
            busy={busy === 'modify'}
          />
        </View>
        <View style={styles.row}>
          <TradeButton title="Cancel order" side="sell" onPress={cancel} disabled={blocked} busy={busy === 'cancel'} />
        </View>
        <Note>
          {canExpire ? '' : 'The order keeps its expiration. '}
          {symbol.trade_stops_level > 0
            ? `Prices must stay at least ${symbol.trade_stops_level} points from the market.`
            : 'The broker sets no minimum distance from the market for this symbol.'}
        </Note>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 40 },
  loading: { marginTop: 24 },
  pad: { paddingHorizontal: 16 },
  body: { gap: 8 },
  header: { padding: 16, gap: 4 },
  title: { fontSize: 20, fontWeight: '700' },
  sub: { fontSize: 13, fontVariant: ['tabular-nums'] },
  fields: { gap: 14, paddingHorizontal: 16 },
  row: { flexDirection: 'row' },
});
