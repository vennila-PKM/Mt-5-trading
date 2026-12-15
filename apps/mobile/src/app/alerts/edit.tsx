import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  alertDistancePoints,
  alertMet,
  formatPrice,
  parseDecimal,
  stepPrice,
  type AlertCondition,
  type AlertField,
} from '@mt5/trading-core';

import { LoadError } from '@/components/LoadError';
import { NumberStepper } from '@/components/trade';
import { Button, ErrorText, Field, ListRow, Note, Segmented } from '@/components/ui';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import { useSymbolDetails } from '@/gateway/hooks';
import { useQuote } from '@/gateway/ticks';
import type { PriceAlert, WatchedSymbol } from '@/gateway/types';
import { formSpec } from '@/lib/spec';
import { usePalette } from '@/theme/colors';

const FIELDS: { id: AlertField; label: string }[] = [
  { id: 'bid', label: 'Bid' },
  { id: 'ask', label: 'Ask' },
];
const CONDITIONS: { id: AlertCondition; label: string }[] = [
  { id: 'above', label: 'At or above' },
  { id: 'below', label: 'At or below' },
];

/** New price alert (optionally for ?symbol=) or, with ?id=, an existing one. */
export default function EditAlertScreen() {
  const params = useLocalSearchParams<{ id?: string; symbol?: string }>();
  const { client } = useGateway();
  const id = params.id ? Number(params.id) : undefined;
  const [existing, setExisting] = useState<PriceAlert | null | undefined>(id === undefined ? null : undefined);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (id === undefined || !client) return;
    client
      .alerts()
      .then((list) => {
        setError(null);
        const found = list.find((a) => a.id === id) ?? null;
        setExisting(found);
        if (!found) setError('This alert no longer exists.');
      })
      .catch((err) => setError(errorMessage(err)));
  }, [client, id]);
  useEffect(load, [load]);

  return (
    <>
      <Stack.Screen options={{ title: id === undefined ? 'New price alert' : 'Price alert' }} />
      <LoadError message={error} onRetry={load} />
      {existing === undefined && !error ? <ActivityIndicator style={styles.loading} /> : null}
      {existing !== undefined && !(id !== undefined && existing === null) ? (
        <AlertForm existing={existing} initialSymbol={existing?.symbol ?? params.symbol} />
      ) : null}
    </>
  );
}

function AlertForm({ existing, initialSymbol }: { existing: PriceAlert | null; initialSymbol?: string }) {
  const c = usePalette();
  const { client, quotes, addStreamSymbol } = useGateway();
  const [symbolName, setSymbolName] = useState(initialSymbol);
  const [watched, setWatched] = useState<WatchedSymbol[] | null>(null);
  const [pickerOpen, setPickerOpen] = useState(!initialSymbol);
  const [field, setField] = useState<AlertField>(existing?.field ?? 'bid');
  const [condition, setCondition] = useState<AlertCondition>(existing?.condition ?? 'above');
  const [priceText, setPriceText] = useState(existing ? String(existing.price) : '');
  const [comment, setComment] = useState(existing?.comment ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { symbol, error: symbolError, retry } = useSymbolDetails(symbolName);
  const quote = useQuote(quotes, symbolName ?? '');

  const [listError, setListError] = useState<string | null>(null);
  const loadList = useCallback(() => {
    client
      ?.watchedSymbols()
      .then((list) => {
        setWatched(list);
        setListError(null);
      })
      .catch((err) => setListError(errorMessage(err)));
  }, [client]);
  useEffect(loadList, [loadList]);

  useEffect(() => {
    if (symbolName) addStreamSymbol(symbolName);
  }, [symbolName, addStreamSymbol]);

  const bid = quote?.bid ?? symbol?.bid ?? 0;
  const ask = quote?.ask ?? symbol?.ask ?? 0;
  const current = field === 'bid' ? bid : ask;
  const price = parseDecimal(priceText);
  const rule = price !== undefined ? { field, condition, price } : undefined;
  const digits = symbol?.digits ?? 5;

  const step = (direction: 1 | -1) => {
    if (!symbol) return;
    setPriceText(formatPrice(stepPrice(price, direction, current, formSpec(symbol)), symbol.digits));
  };

  const save = async () => {
    if (!client || !symbolName || price === undefined || price <= 0) return;
    setBusy(true);
    setError(null);
    try {
      if (existing) {
        // Saving re-arms the alert, whether or not it had fired.
        await client.updateAlert(existing.id, { field, condition, price, comment: comment.trim(), enabled: true });
      } else {
        await client.addAlert({ symbol: symbolName, field, condition, price, comment: comment.trim() });
      }
      router.back();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  const remove = () => {
    if (!existing) return;
    Alert.alert('Delete alert', `Delete the ${existing.symbol} alert?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await client?.deleteAlert(existing.id);
            router.back();
          } catch (err) {
            setError(errorMessage(err));
          }
        },
      },
    ]);
  };

  let note: string | null = null;
  if (rule && current > 0) {
    note = alertMet(rule, bid, ask)
      ? `${field === 'bid' ? 'Bid' : 'Ask'} is already there (${formatPrice(current, digits)}): the alert fires as soon as it is saved.`
      : `${field === 'bid' ? 'Bid' : 'Ask'} is ${formatPrice(current, digits)}, ${alertDistancePoints(rule, bid, ask, symbol?.point ?? 0)} points away.`;
  }

  return (
    <ScrollView keyboardShouldPersistTaps="handled">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Choose symbol"
        disabled={!!existing}
        onPress={() => setPickerOpen((o) => !o)}
        style={[styles.symbolRow, { borderBottomColor: c.border }]}
      >
        <View style={styles.flex}>
          <Text style={[styles.symbol, { color: c.text }]}>{symbolName ?? 'Choose a symbol'}</Text>
          {symbol ? <Text style={[styles.description, { color: c.textMuted }]}>{symbol.description}</Text> : null}
        </View>
        {existing ? null : <Ionicons name={pickerOpen ? 'chevron-up' : 'chevron-down'} size={20} color={c.textMuted} />}
      </Pressable>

      <LoadError
        message={pickerOpen ? listError : symbolError}
        onRetry={pickerOpen ? loadList : retry}
      />

      {pickerOpen ? (
        watched ? (
          watched.map((s) => (
            <ListRow
              key={s.name}
              title={s.name}
              subtitle={s.description}
              onPress={() => {
                setSymbolName(s.name);
                setPriceText('');
                setPickerOpen(false);
              }}
            />
          ))
        ) : listError ? null : (
          <ActivityIndicator style={styles.loading} />
        )
      ) : symbolName ? (
        <View style={styles.form}>
          <Text style={[styles.label, { color: c.textMuted }]}>When</Text>
          <Segmented options={FIELDS} value={field} onChange={setField} />
          <Segmented options={CONDITIONS} value={condition} onChange={setCondition} />
          <NumberStepper
            label="Price"
            value={priceText}
            onChangeText={setPriceText}
            onStep={step}
            placeholder={current > 0 ? formatPrice(current, digits) : undefined}
            hint={current > 0 ? `${field === 'bid' ? 'Bid' : 'Ask'} ${formatPrice(current, digits)}` : undefined}
          />
          {note ? <Note>{note}</Note> : null}
          <Field label="Comment (optional)" value={comment} onChangeText={setComment} maxLength={100} placeholder="Shown in the notification" />
          <ErrorText message={error} />
          <Button title={existing ? 'Save and switch on' : 'Create alert'} onPress={save} busy={busy} disabled={!price || price <= 0} />
          {existing ? <Button title="Delete alert" variant="danger" onPress={remove} /> : null}
          <Note>
            The gateway checks the alert every second, also while this app is closed. It fires once, adds a notification
            and then switches off.
          </Note>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  loading: { marginTop: 24 },
  symbolRow: { flexDirection: 'row', alignItems: 'center', padding: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  symbol: { fontSize: 20, fontWeight: '700' },
  description: { fontSize: 13, marginTop: 2 },
  form: { padding: 16, gap: 14 },
  label: { fontSize: 13 },
});
