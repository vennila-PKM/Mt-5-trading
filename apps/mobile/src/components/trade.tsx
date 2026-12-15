import Ionicons from '@expo/vector-icons/Ionicons';
import { memo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { formatPrice, ORDER_TYPE_LABELS, orderTypeFromMt5, positionSide, type FormIssue } from '@mt5/trading-core';

import { usePricesStopped } from '@/gateway/hooks';
import type { PendingOrder, Position } from '@/gateway/types';
import { formatProfit } from '@/lib/format';
import { usePalette } from '@/theme/colors';

interface StepperProps {
  label: string;
  value: string;
  onChangeText(text: string): void;
  onStep(direction: 1 | -1): void;
  placeholder?: string;
  hint?: string;
  /** Problems with this field; shown under it. */
  issues?: FormIssue[];
  /** Show a clear button (for optional fields like stop loss). */
  clearable?: boolean;
}

/** A numeric field with − / + buttons, the way trading terminals enter volumes and prices. */
export function NumberStepper({ label, value, onChangeText, onStep, placeholder, hint, issues, clearable }: StepperProps) {
  const c = usePalette();
  const invalid = !!issues?.length;
  return (
    <View style={styles.stepper}>
      <View style={styles.stepperLabelRow}>
        <Text style={[styles.stepperLabel, { color: c.textMuted }]}>{label}</Text>
        {hint ? <Text style={[styles.stepperHint, { color: c.textMuted }]}>{hint}</Text> : null}
      </View>
      <View style={styles.stepperRow}>
        <Pressable
          accessibilityLabel={`Decrease ${label}`}
          onPress={() => onStep(-1)}
          style={({ pressed }) => [styles.stepButton, { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
        >
          <Ionicons name="remove" size={22} color={c.accent} />
        </Pressable>
        <TextInput
          accessibilityLabel={label}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={c.textMuted}
          keyboardType="decimal-pad"
          selectTextOnFocus
          style={[
            styles.stepInput,
            { color: c.text, borderColor: invalid ? c.down : c.border, backgroundColor: c.surface },
          ]}
        />
        <Pressable
          accessibilityLabel={`Increase ${label}`}
          onPress={() => onStep(1)}
          style={({ pressed }) => [styles.stepButton, { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
        >
          <Ionicons name="add" size={22} color={c.accent} />
        </Pressable>
        {clearable ? (
          value ? (
            <Pressable accessibilityLabel={`Clear ${label}`} hitSlop={8} onPress={() => onChangeText('')}>
              <Ionicons name="close-circle" size={22} color={c.textMuted} />
            </Pressable>
          ) : (
            <View style={styles.clearSpace} />
          )
        ) : null}
      </View>
      {issues?.map((issue) => (
        <Text key={issue.message} style={[styles.issue, { color: c.down }]}>
          {issue.message}
        </Text>
      ))}
    </View>
  );
}

interface TradeButtonProps {
  title: string;
  subtitle?: string;
  side: 'buy' | 'sell' | 'neutral';
  onPress(): void;
  disabled?: boolean;
  busy?: boolean;
}

/** Filled Buy / Sell button in the side's colour. */
export function TradeButton({ title, subtitle, side, onPress, disabled, busy }: TradeButtonProps) {
  const c = usePalette();
  const bg = side === 'buy' ? c.up : side === 'sell' ? c.down : c.accent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [styles.tradeButton, { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.8 : 1 }]}
    >
      {busy ? (
        <ActivityIndicator color="#FFFFFF" />
      ) : (
        <>
          <Text style={styles.tradeButtonTitle}>{title}</Text>
          {subtitle ? <Text style={styles.tradeButtonSubtitle}>{subtitle}</Text> : null}
        </>
      )}
    </Pressable>
  );
}

/** Banner explaining why the gateway cannot trade right now. */
export function TradingBlockedNote({ reason }: { reason: string | null }) {
  const c = usePalette();
  if (!reason) return null;
  return (
    <View style={[styles.blocked, { borderColor: c.warning }]}>
      <Ionicons name="warning-outline" size={18} color={c.warning} />
      <Text style={[styles.blockedText, { color: c.text }]}>{reason}</Text>
    </View>
  );
}

/** Banner shown while live data is not arriving: the prices and profit on screen may be old. */
export function PricesStoppedNote() {
  const c = usePalette();
  if (!usePricesStopped()) return null;
  return (
    <View accessibilityRole="alert" style={[styles.blocked, { borderColor: c.warning }]}>
      <Ionicons name="cloud-offline-outline" size={18} color={c.warning} />
      <Text style={[styles.blockedText, { color: c.text }]}>Prices are not updating. Reconnecting to the gateway…</Text>
    </View>
  );
}

function sideLabel(type: string, volume: number): string {
  return `${type} ${volume}`;
}

export function profitColor(c: ReturnType<typeof usePalette>, value: number): string {
  return value > 0 ? c.up : value < 0 ? c.down : c.textMuted;
}

interface PositionRowProps {
  position: Position;
  digits: number | undefined;
  onPress(position: Position): void;
}

/** "EURUSD, buy 0.1" with open → current price and the floating profit. */
export const PositionRow = memo(function PositionRow({ position, digits, onPress }: PositionRowProps) {
  const c = usePalette();
  const side = positionSide(position.type);
  const fmt = (p: number) => (digits === undefined ? String(p) : formatPrice(p, digits));
  const stops = [position.sl ? `SL ${fmt(position.sl)}` : null, position.tp ? `TP ${fmt(position.tp)}` : null].filter(Boolean);
  return (
    <Pressable
      onPress={() => onPress(position)}
      style={({ pressed }) => [styles.row, { borderBottomColor: c.border, backgroundColor: pressed ? c.surfaceAlt : 'transparent' }]}
    >
      <View style={styles.rowMain}>
        <Text style={[styles.rowTitle, { color: c.text }]}>
          {position.symbol},{' '}
          <Text style={{ color: side === 'buy' ? c.up : c.down }}>{sideLabel(side, position.volume)}</Text>
        </Text>
        <Text style={[styles.rowSub, { color: c.textMuted }]}>
          {fmt(position.price_open)} → {fmt(position.price_current)}
        </Text>
        {stops.length ? <Text style={[styles.rowSub, { color: c.textMuted }]}>{stops.join('  ')}</Text> : null}
      </View>
      <Text style={[styles.profit, { color: profitColor(c, position.profit) }]}>{formatProfit(position.profit)}</Text>
    </Pressable>
  );
});

interface OrderRowProps {
  order: PendingOrder;
  digits: number | undefined;
  onPress(order: PendingOrder): void;
}

/** "EURUSD, buy limit 0.1 at 1.08000" with the current market price. */
export const OrderRow = memo(function OrderRow({ order, digits, onPress }: OrderRowProps) {
  const c = usePalette();
  const type = orderTypeFromMt5(order.type);
  const label = type ? ORDER_TYPE_LABELS[type].toLowerCase() : `type ${order.type}`;
  const fmt = (p: number) => (digits === undefined ? String(p) : formatPrice(p, digits));
  const stops = [order.sl ? `SL ${fmt(order.sl)}` : null, order.tp ? `TP ${fmt(order.tp)}` : null].filter(Boolean);
  return (
    <Pressable
      onPress={() => onPress(order)}
      style={({ pressed }) => [styles.row, { borderBottomColor: c.border, backgroundColor: pressed ? c.surfaceAlt : 'transparent' }]}
    >
      <View style={styles.rowMain}>
        <Text style={[styles.rowTitle, { color: c.text }]}>
          {order.symbol},{' '}
          <Text style={{ color: type?.startsWith('buy') ? c.up : c.down }}>{sideLabel(label, order.volume_current)}</Text>
        </Text>
        <Text style={[styles.rowSub, { color: c.textMuted }]}>
          at {fmt(order.price_open)}
          {order.price_stoplimit ? ` → limit ${fmt(order.price_stoplimit)}` : ''}
        </Text>
        {stops.length ? <Text style={[styles.rowSub, { color: c.textMuted }]}>{stops.join('  ')}</Text> : null}
      </View>
      <Text style={[styles.current, { color: c.textMuted }]}>{fmt(order.price_current)}</Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  stepper: { gap: 6 },
  stepperLabelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  stepperLabel: { fontSize: 13 },
  stepperHint: { fontSize: 12 },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepButton: { width: 44, height: 44, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepInput: {
    flex: 1,
    height: 44,
    borderWidth: 1,
    borderRadius: 8,
    textAlign: 'center',
    fontSize: 17,
    fontVariant: ['tabular-nums'],
  },
  clearSpace: { width: 22 },
  issue: { fontSize: 13 },
  tradeButton: { flex: 1, minHeight: 54, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingVertical: 6 },
  tradeButtonTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  tradeButtonSubtitle: { color: '#FFFFFF', fontSize: 13, opacity: 0.9, fontVariant: ['tabular-nums'] },
  blocked: {
    flexDirection: 'row',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 12,
    padding: 12,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'flex-start',
  },
  blockedText: { flex: 1, fontSize: 13, lineHeight: 19 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  rowMain: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowSub: { fontSize: 13, fontVariant: ['tabular-nums'] },
  profit: { fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
  current: { fontSize: 15, fontVariant: ['tabular-nums'] },
});
