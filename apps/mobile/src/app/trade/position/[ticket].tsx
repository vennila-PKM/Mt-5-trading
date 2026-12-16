import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  formatPrice,
  formatVolume,
  parseDecimal,
  positionSide,
  stepPrice,
  stepVolume,
  validateCloseVolume,
  validateStops,
  type FormField,
} from '@mt5/trading-core';

import { LoadError } from '@/components/LoadError';
import { NumberStepper, PricesStoppedNote, profitColor, TradeButton, TradingBlockedNote } from '@/components/trade';
import { Button, Card, EmptyState, ErrorText, KeyValue, ListRow, Note, SectionHeader } from '@/components/ui';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import { useGatewayFeatures, useSubmitTrade, useSymbolDetails, useTradingPermission } from '@/gateway/hooks';
import { useQuote } from '@/gateway/ticks';
import { usePosition, usePositions } from '@/gateway/trade';
import { oppositePositions, positionTitle, useTradeActions } from '@/gateway/tradeActions';
import type { Position, SymbolDetails } from '@/gateway/types';
import { formatMoney, formatProfit, formatServerDateTime } from '@/lib/format';
import { settings } from '@/lib/settings';
import { formSpec } from '@/lib/spec';
import { usePalette } from '@/theme/colors';

export default function PositionScreen() {
  const { ticket } = useLocalSearchParams<{ ticket: string }>();
  const { trade, refreshTrade } = useGateway();
  const position = usePosition(trade, Number(ticket));
  const { symbol, error, retry } = useSymbolDetails(position?.symbol);

  // Opened from a link before the stream delivered positions: load them now.
  useEffect(() => {
    if (position === undefined) refreshTrade().catch(() => undefined);
  }, [position, refreshTrade]);

  if (position === null) {
    return (
      <>
        <Stack.Screen options={{ title: `Position #${ticket}` }} />
        <EmptyState
          title="Position closed"
          message="This position is no longer open. Its deals are in the account history."
          action={<Button title="Back" onPress={() => router.back()} />}
        />
      </>
    );
  }

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: `Position #${ticket}` }} />
      <LoadError message={error} onRetry={retry} />
      {position && symbol ? <PositionDetails position={position} symbol={symbol} /> : <ActivityIndicator style={styles.loading} />}
    </ScrollView>
  );
}

function PositionDetails({ position, symbol }: { position: Position; symbol: SymbolDetails }) {
  const c = usePalette();
  const { client, quotes, trade, account, addStreamSymbol, refreshTrade } = useGateway();
  const permission = useTradingPermission();
  const submit = useSubmitTrade();
  const actions = useTradeActions();
  const features = useGatewayFeatures();
  const all = usePositions(trade);
  const opposite = features?.closeBy ? oppositePositions(position, all, account?.margin_mode) : [];
  const live = useQuote(quotes, symbol.name);
  const spec = useMemo(() => formSpec(symbol), [symbol]);
  const digits = symbol.digits;
  const fmt = (p: number | undefined) => (p ? formatPrice(p, digits) : '');
  const side = positionSide(position.type);

  const [slText, setSlText] = useState(fmt(position.sl));
  const [tpText, setTpText] = useState(fmt(position.tp));
  const [closeText, setCloseText] = useState(formatVolume(position.volume, spec));
  const [busy, setBusy] = useState<'modify' | 'close' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => addStreamSymbol(symbol.name), [symbol.name, addStreamSymbol]);

  // The live quote when streaming, else the position's own current price (updated every second).
  const bid = live?.bid ?? position.price_current;
  const ask = live?.ask ?? position.price_current;
  const closePrice = side === 'buy' ? bid : ask;

  const sl = parseDecimal(slText);
  const tp = parseDecimal(tpText);
  const stopsIssues = validateStops(side, { bid, ask }, sl, tp, spec);
  const stopsChanged = (sl ?? 0) !== position.sl || (tp ?? 0) !== position.tp;
  const closeVolume = parseDecimal(closeText);
  const closeIssues = validateCloseVolume(closeVolume, position.volume, spec);
  const partial = closeVolume !== undefined && closeVolume < position.volume - spec.volumeStep * 1e-6;
  const byField = (field: FormField) => stopsIssues.filter((i) => i.field === field);

  const run = async (kind: 'modify' | 'close', action: () => Promise<unknown>, done: () => void) => {
    setBusy(kind);
    setActionError(null);
    try {
      await action();
      await refreshTrade().catch(() => undefined);
      done();
    } catch (err) {
      setActionError(errorMessage(err));
      refreshTrade().catch(() => undefined);
    } finally {
      setBusy(null);
    }
  };

  const modify = () =>
    run(
      'modify',
      () => client!.modifyPosition(position.ticket, sl ?? 0, tp ?? 0),
      () => Alert.alert('Position modified', `Stop loss ${sl ? fmt(sl) : 'none'}, take profit ${tp ? fmt(tp) : 'none'}.`),
    );

  const close = () => {
    const volume = closeVolume ?? position.volume;
    const what = partial
      ? `Close ${formatVolume(volume, spec)} of ${formatVolume(position.volume, spec)} lots`
      : `Close ${formatVolume(position.volume, spec)} lots`;
    Alert.alert(
      `${what} ${position.symbol}?`,
      `At market, about ${formatPrice(closePrice, digits)}. Current profit ${formatProfit(position.profit)} ${account?.currency ?? ''}.\nThe trade server decides the fill price.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Close',
          style: 'destructive',
          onPress: () =>
            run(
              'close',
              () =>
                // The position's volume is part of the key: closing the same amount of what is left is a new close.
                submit({ close: position.ticket, of: position.volume, volume: partial ? volume : null }, (requestId) =>
                  client!.closePosition(position.ticket, requestId, partial ? volume : undefined, settings.get().trading.deviation ?? undefined),
                ),
              () => {
                if (!partial) router.back();
              },
            ),
        },
      ],
    );
  };

  const blocked = permission.allowed === false || busy !== null || actions.busy;

  return (
    <View style={styles.body}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: c.text }]}>
          {position.symbol} <Text style={{ color: side === 'buy' ? c.up : c.down }}>{side} {formatVolume(position.volume, spec)}</Text>
        </Text>
        <Text style={[styles.profit, { color: profitColor(c, position.profit) }]}>
          {formatProfit(position.profit)} {account?.currency}
        </Text>
      </View>
      <PricesStoppedNote />
      <TradingBlockedNote reason={permission.reason} />

      <Card>
        <KeyValue label="Open price" value={formatPrice(position.price_open, digits)} />
        <KeyValue label="Current price" value={formatPrice(closePrice, digits)} />
        <KeyValue label="Stop loss" value={position.sl ? fmt(position.sl) : '—'} />
        <KeyValue label="Take profit" value={position.tp ? fmt(position.tp) : '—'} />
        <KeyValue label="Swap" value={formatMoney(position.swap, account?.currency)} />
        <KeyValue label="Opened (server time)" value={formatServerDateTime(position.time)} />
        <KeyValue label="Ticket" value={String(position.ticket)} />
        {position.comment ? <KeyValue label="Comment" value={position.comment} /> : null}
      </Card>

      {actionError ? (
        <View style={styles.pad}>
          <ErrorText message={actionError} />
        </View>
      ) : null}

      <SectionHeader title="Stop loss / take profit" />
      <View style={styles.fields}>
        <NumberStepper
          label="Stop loss"
          placeholder="not set"
          clearable
          value={slText}
          onChangeText={setSlText}
          onStep={(dir) => setSlText(fmt(stepPrice(sl, dir, closePrice, spec)))}
          issues={byField('sl')}
        />
        <NumberStepper
          label="Take profit"
          placeholder="not set"
          clearable
          value={tpText}
          onChangeText={setTpText}
          onStep={(dir) => setTpText(fmt(stepPrice(tp, dir, closePrice, spec)))}
          issues={byField('tp')}
        />
        <View style={styles.row}>
          <TradeButton
            title="Modify"
            side="neutral"
            onPress={modify}
            disabled={blocked || !stopsChanged || stopsIssues.length > 0}
            busy={busy === 'modify'}
          />
        </View>
      </View>

      <SectionHeader title="Close" />
      <View style={styles.fields}>
        <NumberStepper
          label="Volume to close (lots)"
          hint={`position ${formatVolume(position.volume, spec)}`}
          value={closeText}
          onChangeText={setCloseText}
          onStep={(dir) =>
            setCloseText(formatVolume(stepVolume(closeVolume, dir, { ...spec, volumeMax: position.volume }), spec))
          }
          issues={closeIssues}
        />
        <View style={styles.row}>
          <TradeButton
            title={partial ? 'Partial close' : 'Close position'}
            subtitle={formatPrice(closePrice, digits)}
            side={side === 'buy' ? 'sell' : 'buy'}
            onPress={close}
            disabled={blocked || closeIssues.length > 0}
            busy={busy === 'close'}
          />
        </View>
        <Note>
          Closing a buy sells at the bid; closing a sell buys at the ask. Stop loss and take profit are checked against
          the same price
          {symbol.trade_stops_level > 0 ? `, at least ${symbol.trade_stops_level} points away.` : '.'}
        </Note>
      </View>

      {opposite.length ? (
        <>
          <SectionHeader title="Close by an opposite position" />
          {opposite.map((o) => (
            <ListRow
              key={o.ticket}
              title={positionTitle(o)}
              subtitle={`#${o.ticket}`}
              value={formatProfit(o.profit)}
              disabled={blocked}
              onPress={() => actions.closeBy(position, o)}
            />
          ))}
        </>
      ) : null}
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
  profit: { fontSize: 28, fontWeight: '600', fontVariant: ['tabular-nums'] },
  fields: { gap: 14, paddingHorizontal: 16 },
  row: { flexDirection: 'row' },
});
