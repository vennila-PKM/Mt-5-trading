import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  allowedExpirations,
  EXPIRATION_LABELS,
  expirationProblem,
  formatPrice,
  formatVolume,
  initialOrderVolume,
  isPendingOrderType,
  isStopLimit,
  ORDER_TYPE_LABELS,
  parseDecimal,
  sideOf,
  spreadPoints,
  stepPrice,
  stepVolume,
  validateOrder,
  type FormField,
  type FormIssue,
  type OrderType,
} from '@mt5/trading-core';

import { accountModeLabel } from '@/components/AccountCard';
import { ExpirationField, serverNow, type ExpirationValue } from '@/components/ExpirationField';
import { LoadError } from '@/components/LoadError';
import { PriceText } from '@/components/PriceText';
import { ActionSheet } from '@/components/Sheet';
import { NumberStepper, PricesStoppedNote, TradeButton, TradingBlockedNote, VolumeStrip } from '@/components/trade';
import { Card, EmptyState, ErrorText, KeyValue, ListRow, Note, SectionHeader } from '@/components/ui';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import { useGatewayFeatures, useSubmitTrade, useSymbolDetails, useTradingPermission } from '@/gateway/hooks';
import { useQuote } from '@/gateway/ticks';
import {
  ACCOUNT_DEMO,
  TRADE_MODE_FULL,
  TRADE_MODE_LABELS,
  type OrderCheckResult,
  type OrderRequest,
  type SymbolDetails,
  type WatchedSymbol,
} from '@/gateway/types';
import { formatMoney, formatPercent, formatServerDateTime } from '@/lib/format';
import { useSettings } from '@/lib/settings';
import { formSpec, sideAllowed } from '@/lib/spec';
import { usePalette } from '@/theme/colors';

type Kind = 'market' | Exclude<OrderType, 'buy' | 'sell'>;

const KINDS: { kind: Kind; label: string }[] = [
  { kind: 'market', label: 'Market execution' },
  { kind: 'buy_limit', label: 'Buy limit' },
  { kind: 'sell_limit', label: 'Sell limit' },
  { kind: 'buy_stop', label: 'Buy stop' },
  { kind: 'sell_stop', label: 'Sell stop' },
  { kind: 'buy_stop_limit', label: 'Buy stop limit' },
  { kind: 'sell_stop_limit', label: 'Sell stop limit' },
];

/** A new order as the chart passes it on: the type and the prices that were dragged into place. */
type Draft = {
  type?: string;
  price?: string;
  sl?: string;
  tp?: string;
};

export default function NewOrderScreen() {
  const params = useLocalSearchParams<{ symbol?: string } & Draft>();
  const c = usePalette();
  const { client } = useGateway();
  const [symbols, setSymbols] = useState<WatchedSymbol[] | null>(null);
  const [chosen, setChosen] = useState<string | undefined>(params.symbol);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const loadList = useCallback(() => {
    client
      ?.watchedSymbols()
      .then((list) => {
        setSymbols(list);
        setListError(null);
      })
      .catch((err) => setListError(errorMessage(err)));
  }, [client]);
  useEffect(loadList, [loadList]);

  const name = chosen ?? symbols?.[0]?.name;
  const { symbol, error, retry } = useSymbolDetails(name);

  if (symbols && symbols.length === 0 && !chosen) {
    return <EmptyState title="No symbols" message="Add a symbol to Market Watch first, from the Quotes tab." />;
  }

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <LoadError
        message={error ?? listError}
        onRetry={() => {
          if (error) retry();
          if (listError) loadList();
        }}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Choose symbol"
        onPress={() => setPickerOpen((open) => !open)}
        style={[styles.symbolRow, { borderBottomColor: c.border }]}
      >
        <View style={styles.flex}>
          <Text style={[styles.symbolName, { color: c.text }]}>{name ?? '…'}</Text>
          {symbol ? <Text style={[styles.muted, { color: c.textMuted }]}>{symbol.description}</Text> : null}
        </View>
        <Ionicons name={pickerOpen ? 'chevron-up' : 'chevron-down'} size={20} color={c.textMuted} />
      </Pressable>
      {pickerOpen
        ? symbols?.map((s) => (
            <ListRow
              key={s.name}
              title={s.name}
              subtitle={s.description}
              onPress={() => {
                setChosen(s.name);
                setPickerOpen(false);
              }}
              right={s.name === name ? <Ionicons name="checkmark" size={20} color={c.accent} /> : undefined}
            />
          ))
        : null}
      {!pickerOpen && symbol ? <OrderForm key={symbol.name} symbol={symbol} draft={symbol.name === params.symbol ? params : {}} /> : null}
      {!pickerOpen && !symbol && !error ? <ActivityIndicator style={styles.loading} /> : null}
    </ScrollView>
  );
}

type CheckOutcome = { ok: true; result: OrderCheckResult } | { ok: false; message: string };

function OrderForm({ symbol, draft }: { symbol: SymbolDetails; draft: Draft }) {
  const c = usePalette();
  const { client, quotes, account, addStreamSymbol, refreshTrade } = useGateway();
  const permission = useTradingPermission();
  const submit = useSubmitTrade();
  const features = useGatewayFeatures();
  const { trading } = useSettings();
  const live = useQuote(quotes, symbol.name);
  const spec = useMemo(() => formSpec(symbol), [symbol]);
  const digits = symbol.digits;

  const [kind, setKind] = useState<Kind>(() => KINDS.find((k) => k.kind === draft.type)?.kind ?? 'market');
  const [kindsOpen, setKindsOpen] = useState(false);
  const [volumeText, setVolumeText] = useState(() => formatVolume(initialOrderVolume(trading.defaultVolume, spec), spec));
  const [priceText, setPriceText] = useState(draft.price ?? '');
  const [stoplimitText, setStoplimitText] = useState('');
  const [slText, setSlText] = useState(draft.sl ?? '');
  const [tpText, setTpText] = useState(draft.tp ?? '');
  const allowed = useMemo(() => allowedExpirations(symbol.expiration_mode), [symbol.expiration_mode]);
  const [expiration, setExpiration] = useState<ExpirationValue>(() => ({ kind: allowed.includes('gtc') ? 'gtc' : (allowed[0] ?? 'gtc') }));
  // An older gateway would place the order without its expiration, so it is not offered there.
  const canExpire = features?.expiration === true && allowed.length > 0;
  const [checks, setChecks] = useState<{ key: string; outcomes: Partial<Record<OrderType, CheckOutcome>> }>({
    key: '',
    outcomes: {},
  });
  const [busy, setBusy] = useState<OrderType | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  useEffect(() => addStreamSymbol(symbol.name), [symbol.name, addStreamSymbol]);

  const bid = live?.bid ?? symbol.bid;
  const ask = live?.ask ?? symbol.ask;
  const market = useMemo(() => ({ bid, ask }), [bid, ask]);
  const pending = kind !== 'market';

  const volume = parseDecimal(volumeText);
  const price = parseDecimal(priceText);
  const stoplimit = parseDecimal(stoplimitText);
  const sl = parseDecimal(slText);
  const tp = parseDecimal(tpText);

  // The order types this form would send, and the problems with each.
  const types: OrderType[] = pending ? [kind] : ['sell', 'buy'];
  const issuesByType = Object.fromEntries(
    types.map((type) => [
      type,
      validateOrder({ type, volume, price: pending ? price : undefined, stoplimit: isStopLimit(type) ? stoplimit : undefined, sl, tp }, market, spec),
    ]),
  ) as Partial<Record<OrderType, FormIssue[]>>;

  // Field problems shared by every type go under the field. For a market order, stops valid for
  // one side are always wrong for the other, so those are shown per side under the buttons.
  const fieldIssues = (field: FormField): FormIssue[] => {
    if (pending) return (issuesByType[kind] ?? []).filter((i) => i.field === field);
    if (field !== 'volume') return [];
    return (issuesByType.buy ?? []).filter((i) => i.field === 'volume');
  };

  const request = (type: OrderType): OrderRequest => ({
    symbol: symbol.name,
    type,
    volume: volume ?? 0,
    ...(isPendingOrderType(type) && price !== undefined ? { price } : {}),
    ...(isStopLimit(type) && stoplimit !== undefined ? { stoplimit } : {}),
    ...(sl !== undefined ? { sl } : {}),
    ...(tp !== undefined ? { tp } : {}),
    ...(isPendingOrderType(type) && canExpire && expiration.kind !== 'gtc'
      ? { expiration: expiration.kind, ...(expiration.time !== undefined ? { expiration_time: expiration.time } : {}) }
      : {}),
    ...(!isPendingOrderType(type) && trading.deviation !== null ? { deviation: trading.deviation } : {}),
  });

  // Ask the terminal for the margin each valid order needs, shortly after the inputs settle.
  const inputsKey = [symbol.name, kind, volumeText, priceText, stoplimitText, slText, tpText, canExpire, expiration.kind, expiration.time].join('|');
  const checkable = types.filter((t) => (issuesByType[t] ?? []).length === 0);
  const checkableKey = checkable.join(',');
  useEffect(() => {
    if (!client || !checkableKey) return;
    const timer = setTimeout(async () => {
      const outcomes: Partial<Record<OrderType, CheckOutcome>> = {};
      await Promise.all(
        checkableKey.split(',').map(async (t) => {
          const type = t as OrderType;
          try {
            outcomes[type] = { ok: true, result: await client.checkOrder(request(type)) };
          } catch (err) {
            outcomes[type] = { ok: false, message: errorMessage(err) };
          }
        }),
      );
      setChecks({ key: inputsKey, outcomes });
    }, 400);
    return () => clearTimeout(timer);
    // request() reads the same inputs that make up inputsKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, inputsKey, checkableKey]);
  const outcomes = checks.key === inputsKey ? checks.outcomes : {};

  const chooseKind = (next: Kind) => {
    setKind(next);
    setSendError(null);
    if (next !== 'market' && priceText === '') {
      setPriceText(formatPrice(sideOf(next) === 'buy' ? ask : bid, digits));
    }
    if (next !== 'market' && isStopLimit(next) && stoplimitText === '') {
      setStoplimitText(formatPrice(sideOf(next) === 'buy' ? ask : bid, digits));
    }
  };

  const fmtPrice = (p: number | undefined) => (p === undefined ? '' : formatPrice(p, digits));
  const priceStep = (text: string, setText: (t: string) => void, from: number) => (dir: 1 | -1) =>
    setText(fmtPrice(stepPrice(parseDecimal(text), dir, from, spec)));
  const stopsBase = pending ? (isStopLimit(kind) ? (stoplimit ?? price) : price) ?? bid : bid;

  const send = async (req: OrderRequest) => {
    if (!client) return;
    setBusy(req.type);
    setSendError(null);
    try {
      const result = await submit({ order: req }, (requestId) => client.placeOrder(req, requestId));
      const message = isPendingOrderType(req.type)
        ? `Order #${result.order} placed: ${ORDER_TYPE_LABELS[req.type]} ${formatVolume(req.volume, spec)} ${req.symbol} at ${fmtPrice(req.price)}.`
        : `Deal #${result.deal}: ${ORDER_TYPE_LABELS[req.type]} ${formatVolume(result.volume, spec)} ${req.symbol} at ${fmtPrice(result.price)}.`;
      const title = isPendingOrderType(req.type) ? 'Order placed' : 'Order filled';
      const repeat = '\n\nThis is the order you sent before; it was not sent a second time.';
      Alert.alert(result.duplicate ? `${title} earlier` : title, result.duplicate ? message + repeat : message, [
        { text: 'OK', onPress: () => router.back() },
      ]);
    } catch (err) {
      setSendError(errorMessage(err));
    } finally {
      setBusy(null);
      // Also after an error: an order without an answer may be there.
      refreshTrade().catch(() => undefined);
    }
  };

  const confirm = (type: OrderType) => {
    const req = request(type);
    const problem = req.expiration ? expirationProblem(req.expiration, req.expiration_time, serverNow(features?.serverOffset)) : null;
    if (problem) {
      setSendError(problem);
      return;
    }
    if (trading.oneTap) {
      send(req); // one-tap trading: the trader chose to skip the confirmation step
      return;
    }
    const title = isPendingOrderType(type)
      ? `${ORDER_TYPE_LABELS[type]} ${formatVolume(req.volume, spec)} ${symbol.name} at ${fmtPrice(req.price)}`
      : `${ORDER_TYPE_LABELS[type]} ${formatVolume(req.volume, spec)} ${symbol.name} at market`;
    const lines = [
      isStopLimit(type) ? `Limit price: ${fmtPrice(req.stoplimit)}` : null,
      `Stop loss: ${req.sl ? fmtPrice(req.sl) : 'none'}`,
      `Take profit: ${req.tp ? fmtPrice(req.tp) : 'none'}`,
      isPendingOrderType(type) ? `Expiration: ${req.expiration_time ? formatServerDateTime(req.expiration_time) : EXPIRATION_LABELS[req.expiration ?? 'gtc'].toLowerCase()}` : 'The trade server decides the fill price.',
      account ? `\n${accountModeLabel(account.trade_mode)} account ${account.login}` : null,
      account && account.trade_mode !== ACCOUNT_DEMO ? 'This is not a demo account: the order uses real money.' : null,
    ].filter((l): l is string => l !== null);
    Alert.alert(title, lines.join('\n'), [
      { text: 'Cancel', style: 'cancel' },
      { text: isPendingOrderType(type) ? 'Place' : ORDER_TYPE_LABELS[type], onPress: () => send(req) },
    ]);
  };

  const restricted = symbol.trade_mode !== TRADE_MODE_FULL;
  const canSend = (type: OrderType) =>
    permission.allowed !== false && sideAllowed(symbol.trade_mode, sideOf(type)) && (issuesByType[type] ?? []).length === 0 && !busy;

  const marginLine = (type: OrderType) => {
    const outcome = outcomes[type];
    if (!outcome) return '…';
    if (!outcome.ok) return 'refused';
    const { margin, margin_added, margin_order } = outcome.result;
    // A pending order adds nothing until it fills, so show what it will need then.
    const value = pending ? margin_order : (margin_added ?? margin - (account?.margin ?? 0));
    return typeof value === 'number' ? formatMoney(value, account?.currency) : '—';
  };

  return (
    <View style={styles.form}>
      <PricesStoppedNote />
      <TradingBlockedNote reason={permission.reason} />
      {trading.oneTap ? (
        <View style={styles.pad}>
          <Note>One-tap trading is on: orders go to the trade server as soon as you press Sell, Buy or Place, without a confirmation step.</Note>
        </View>
      ) : null}
      {restricted ? (
        <View style={styles.pad}>
          <Note>This symbol is restricted: {TRADE_MODE_LABELS[symbol.trade_mode] ?? 'restricted'}.</Note>
        </View>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Order type: ${KINDS.find((k) => k.kind === kind)!.label}`}
        onPress={() => setKindsOpen(true)}
        style={({ pressed }) => [styles.kind, { borderBottomColor: c.border, backgroundColor: pressed ? c.surfaceAlt : 'transparent' }]}
      >
        <Text style={[styles.kindText, { color: c.text }]}>{KINDS.find((k) => k.kind === kind)!.label}</Text>
        <Ionicons name="chevron-down" size={20} color={c.textMuted} />
      </Pressable>
      <ActionSheet
        onClose={() => setKindsOpen(false)}
        menu={
          kindsOpen
            ? { title: 'Order type', actions: KINDS.map((k) => ({ label: k.label, selected: k.kind === kind, onPress: () => chooseKind(k.kind) })) }
            : null
        }
      />

      <View style={styles.fields}>
        <VolumeStrip
          hint={`min ${formatVolume(spec.volumeMin, spec)} · step ${formatVolume(spec.volumeStep, spec)} · max ${formatVolume(spec.volumeMax, spec)}`}
          value={volumeText}
          onChangeText={setVolumeText}
          step={spec.volumeStep}
          onStep={(steps) => {
            let next = volume;
            for (let i = 0; i < Math.abs(steps); i++) next = stepVolume(next, steps > 0 ? 1 : -1, spec);
            setVolumeText(formatVolume(next ?? spec.volumeMin, spec));
          }}
          issues={fieldIssues('volume')}
        />
      </View>

      <View style={styles.prices}>
        <View style={styles.priceBox}>
          <Text style={[styles.muted, { color: c.textMuted }]}>Bid (sell)</Text>
          <PriceText price={bid} digits={digits} direction={live?.bidDir ?? 'none'} size={26} />
        </View>
        <View style={[styles.priceBox, styles.right]}>
          <Text style={[styles.muted, { color: c.textMuted }]}>Ask (buy)</Text>
          <PriceText price={ask} digits={digits} direction={live?.askDir ?? 'none'} size={26} />
        </View>
      </View>
      <Text style={[styles.muted, styles.center, { color: c.textMuted }]}>Spread {spreadPoints(bid, ask, symbol.point)} points</Text>

      <View style={styles.fields}>
        {pending ? (
          <NumberStepper
            label={isStopLimit(kind) ? 'Stop price' : 'Price'}
            value={priceText}
            onChangeText={setPriceText}
            onStep={priceStep(priceText, setPriceText, sideOf(kind) === 'buy' ? ask : bid)}
            issues={fieldIssues('price')}
          />
        ) : null}
        {pending && isStopLimit(kind) ? (
          <NumberStepper
            label="Limit price"
            hint="placed when the stop price is reached"
            value={stoplimitText}
            onChangeText={setStoplimitText}
            onStep={priceStep(stoplimitText, setStoplimitText, price ?? bid)}
            issues={fieldIssues('stoplimit')}
          />
        ) : null}
        <NumberStepper
          label="Stop loss"
          placeholder="not set"
          clearable
          value={slText}
          onChangeText={setSlText}
          onStep={priceStep(slText, setSlText, stopsBase)}
          issues={fieldIssues('sl')}
        />
        <NumberStepper
          label="Take profit"
          placeholder="not set"
          clearable
          value={tpText}
          onChangeText={setTpText}
          onStep={priceStep(tpText, setTpText, stopsBase)}
          issues={fieldIssues('tp')}
        />
        {pending && canExpire ? (
          <ExpirationField value={expiration} allowed={allowed} serverOffset={features?.serverOffset ?? null} onChange={setExpiration} />
        ) : null}
      </View>

      {sendError ? (
        <View style={styles.pad}>
          <ErrorText message={sendError} />
        </View>
      ) : null}

      {pending ? (
        <View style={styles.buttons}>
          <TradeButton
            title={`Place ${ORDER_TYPE_LABELS[kind].toLowerCase()}`}
            side={sideOf(kind)}
            onPress={() => confirm(kind)}
            disabled={!canSend(kind)}
            busy={busy === kind}
          />
        </View>
      ) : (
        <View style={styles.buttons}>
          <TradeButton title="Sell by market" subtitle={formatPrice(bid, digits)} side="sell" onPress={() => confirm('sell')} disabled={!canSend('sell')} busy={busy === 'sell'} />
          <TradeButton title="Buy by market" subtitle={formatPrice(ask, digits)} side="buy" onPress={() => confirm('buy')} disabled={!canSend('buy')} busy={busy === 'buy'} />
        </View>
      )}
      {!pending
        ? (['sell', 'buy'] as const).flatMap((side) =>
            (issuesByType[side] ?? [])
              .filter((i) => i.field !== 'volume')
              .map((i) => (
                <Text key={`${side}-${i.message}`} style={[styles.sideIssue, { color: c.down }]}>
                  {side === 'buy' ? 'Buy' : 'Sell'}: {i.message}
                </Text>
              )),
          )
        : null}

      <SectionHeader title="Margin check (from the terminal)" />
      <Card>
        {types.map((type) => (
          <KeyValue key={type} label={pending ? 'Margin when filled' : `Margin added (${type})`} value={marginLine(type)} />
        ))}
        {types.map((type) => {
          const outcome = outcomes[type];
          if (!outcome) return null;
          if (!outcome.ok) return <ErrorText key={`${type}-err`} message={`${ORDER_TYPE_LABELS[type]}: ${outcome.message}`} />;
          return (
            <KeyValue
              key={`${type}-free`}
              label={pending ? 'Free margin after' : `Free margin after (${type})`}
              value={`${formatMoney(outcome.result.margin_free, account?.currency)}${
                outcome.result.margin_level ? ` · ${formatPercent(outcome.result.margin_level)}` : ''
              }`}
            />
          );
        })}
      </Card>
      <View style={styles.pad}>
        <Note>
          {pending
            ? 'A pending order waits until it is filled, cancelled or expires. MT5 charges no margin for a pending order until it fills. '
            : 'Market orders fill at the price the trade server gives; it can differ from the quote shown. An order against a position you already have may add little or no margin. '}
          The order is checked by the MT5 terminal before it is sent, and the trade server has the final word.
        </Note>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 40 },
  flex: { flex: 1 },
  loading: { marginTop: 24 },
  symbolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  symbolName: { fontSize: 20, fontWeight: '700' },
  muted: { fontSize: 13 },
  center: { textAlign: 'center' },
  form: { gap: 12, paddingTop: 4 },
  kind: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, minHeight: 46, borderBottomWidth: StyleSheet.hairlineWidth },
  kindText: { fontSize: 16, fontWeight: '600' },
  prices: { flexDirection: 'row', paddingHorizontal: 16, paddingTop: 8 },
  priceBox: { flex: 1, gap: 2 },
  right: { alignItems: 'flex-end' },
  fields: { gap: 14, paddingHorizontal: 16 },
  buttons: { flexDirection: 'row', gap: 12, paddingHorizontal: 16 },
  sideIssue: { fontSize: 13, paddingHorizontal: 16 },
  pad: { paddingHorizontal: 16 },
});
