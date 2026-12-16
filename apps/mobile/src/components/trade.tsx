import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  EXPIRATION_LABELS,
  expirationFromMt5,
  formatPrice,
  ORDER_TYPE_LABELS,
  orderTypeFromMt5,
  positionSide,
  type FormIssue,
} from '@mt5/trading-core';

import { NumberInput } from '@/components/NumberInput';
import { usePricesStopped } from '@/gateway/hooks';
import type { PendingOrder, Position } from '@/gateway/types';
import { formatMoney, formatProfit, formatServerDateTime } from '@/lib/format';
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
        <NumberInput
          accessibilityLabel={label}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={c.textMuted}
          boxStyle={[styles.stepInput, { borderColor: invalid ? c.down : c.border, backgroundColor: c.surface }]}
          style={[styles.stepInputText, { color: c.text }]}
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

interface VolumeStripProps {
  value: string;
  onChangeText(text: string): void;
  /** Steps of one and of ten times the symbol's volume step. */
  step: number;
  onStep(steps: number): void;
  hint?: string;
  issues?: FormIssue[];
}

/** Volume with small and large steps on both sides, the way mobile terminals enter it. */
export function VolumeStrip({ value, onChangeText, step, onStep, hint, issues }: VolumeStripProps) {
  const c = usePalette();
  const invalid = !!issues?.length;
  const button = (steps: number) => {
    const label = `${steps > 0 ? '+' : '−'}${Number((Math.abs(steps) * step).toFixed(8))}`;
    return (
      <Pressable
        key={steps}
        accessibilityRole="button"
        accessibilityLabel={`Volume ${label}`}
        onPress={() => onStep(steps)}
        style={({ pressed }) => [styles.volumeStep, { backgroundColor: pressed ? c.surfaceAlt : 'transparent' }]}
      >
        <Text style={[styles.volumeStepText, { color: c.accent }]} numberOfLines={1} adjustsFontSizeToFit>
          {label}
        </Text>
      </Pressable>
    );
  };
  return (
    <View style={styles.stepper}>
      <View style={[styles.volumeStrip, { borderColor: invalid ? c.down : c.border, backgroundColor: c.surface }]}>
        {[-10, -1].map(button)}
        <NumberInput
          accessibilityLabel="Volume in lots"
          value={value}
          onChangeText={onChangeText}
          boxStyle={styles.volumeInput}
          style={[styles.volumeInputText, { color: c.text }]}
        />
        {[1, 10].map(button)}
      </View>
      {hint ? <Text style={[styles.stepperHint, styles.center, { color: c.textMuted }]}>{hint}</Text> : null}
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

export function profitColor(c: ReturnType<typeof usePalette>, value: number): string {
  return value > 0 ? c.up : value < 0 ? c.down : c.textMuted;
}

interface PositionRowProps {
  position: Position;
  digits: number | undefined;
  /** Held, or "More" in the opened row: what can be done with it. */
  onMenu(position: Position): void;
}

/** "EURUSD, buy 0.1" with open → current price and the floating profit; a tap opens the details. */
export const PositionRow = memo(function PositionRow({ position: p, digits, onMenu }: PositionRowProps) {
  const c = usePalette();
  const side = positionSide(p.type);
  const fmt = (price: number) => (digits === undefined ? String(price) : formatPrice(price, digits));
  return (
    <TradeRow
      title={p.symbol}
      action={`${side} ${p.volume}`}
      actionColor={side === 'buy' ? c.up : c.down}
      subtitle={`${fmt(p.price_open)} → ${fmt(p.price_current)}`}
      right={<Text style={[styles.profit, { color: profitColor(c, p.profit) }]}>{formatProfit(p.profit)}</Text>}
      details={[
        ['Opened', formatServerDateTime(p.time)],
        ['S / L', p.sl ? fmt(p.sl) : '—'],
        ['T / P', p.tp ? fmt(p.tp) : '—'],
        ['Swap', formatMoney(p.swap)],
        ['Ticket', String(p.ticket)],
        ...(p.comment ? [['Comment', p.comment] as [string, string]] : []),
      ]}
      onMenu={() => onMenu(p)}
    />
  );
});

interface OrderRowProps {
  order: PendingOrder;
  digits: number | undefined;
  onMenu(order: PendingOrder): void;
}

/** "EURUSD, buy limit 0.1 at 1.08000" with the current market price; a tap opens the details. */
export const OrderRow = memo(function OrderRow({ order: o, digits, onMenu }: OrderRowProps) {
  const c = usePalette();
  const type = orderTypeFromMt5(o.type);
  const label = type ? ORDER_TYPE_LABELS[type].toLowerCase() : `type ${o.type}`;
  const fmt = (price: number) => (digits === undefined ? String(price) : formatPrice(price, digits));
  const expiration = EXPIRATION_LABELS[expirationFromMt5(o.type_time)];
  return (
    <TradeRow
      title={o.symbol}
      action={`${label} ${o.volume_current}`}
      actionColor={type?.startsWith('buy') ? c.up : c.down}
      subtitle={`at ${fmt(o.price_open)}${o.price_stoplimit ? ` → limit ${fmt(o.price_stoplimit)}` : ''}`}
      right={<Text style={[styles.current, { color: c.textMuted }]}>{fmt(o.price_current)}</Text>}
      details={[
        ['Placed', formatServerDateTime(o.time_setup)],
        ['S / L', o.sl ? fmt(o.sl) : '—'],
        ['T / P', o.tp ? fmt(o.tp) : '—'],
        ['Expiration', o.time_expiration ? formatServerDateTime(o.time_expiration) : expiration],
        ['Ticket', String(o.ticket)],
        ...(o.comment ? [['Comment', o.comment] as [string, string]] : []),
      ]}
      onMenu={() => onMenu(o)}
    />
  );
});

function TradeRow(props: {
  title: string;
  action: string;
  actionColor: string;
  subtitle: string;
  right: ReactNode;
  details: [string, string][];
  onMenu(): void;
}) {
  const c = usePalette();
  const [open, setOpen] = useState(false);
  return (
    <Pressable
      onPress={() => setOpen((o) => !o)}
      onLongPress={props.onMenu}
      accessibilityState={{ expanded: open }}
      accessibilityHint="Hold for what can be done with it"
      style={({ pressed }) => [styles.row, { borderBottomColor: c.border, backgroundColor: pressed ? c.surfaceAlt : open ? c.surface : 'transparent' }]}
    >
      <View style={styles.rowTop}>
        <View style={styles.rowMain}>
          <Text style={[styles.rowTitle, { color: c.text }]}>
            {props.title}, <Text style={{ color: props.actionColor }}>{props.action}</Text>
          </Text>
          <Text style={[styles.rowSub, { color: c.textMuted }]}>{props.subtitle}</Text>
        </View>
        {props.right}
      </View>
      {open ? (
        <>
          <View style={styles.details}>
            {props.details.map(([label, value]) => (
              <View key={label} style={styles.detail}>
                <Text style={[styles.rowSub, { color: c.textMuted }]}>{label}</Text>
                <Text style={[styles.rowSub, styles.detailValue, { color: c.text }]} numberOfLines={1}>
                  {value}
                </Text>
              </View>
            ))}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={`More for ${props.title} ${props.action}`} hitSlop={6} onPress={props.onMenu} style={styles.more}>
            <Text style={[styles.moreText, { color: c.accent }]}>More…</Text>
          </Pressable>
        </>
      ) : null}
    </Pressable>
  );
}

/** "Balance ........ 10,000.00", the way trading terminals list an account. */
export function SummaryLine({ label, value }: { label: string; value: string }) {
  const c = usePalette();
  return (
    <View style={styles.summaryLine}>
      <Text style={[styles.summaryText, { color: c.text }]}>{label}</Text>
      <View style={[styles.leader, { borderBottomColor: c.textMuted }]} />
      <Text style={[styles.summaryText, styles.summaryValue, { color: c.text }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stepper: { gap: 6 },
  stepperLabelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  stepperLabel: { fontSize: 13 },
  stepperHint: { fontSize: 12 },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepButton: { width: 44, height: 44, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepInput: { flex: 1, height: 44, borderWidth: 1, borderRadius: 8, overflow: 'hidden' },
  stepInputText: { fontSize: 17 },
  clearSpace: { width: 22 },
  volumeStrip: { flexDirection: 'row', alignItems: 'stretch', borderWidth: 1, borderRadius: 8, overflow: 'hidden', minHeight: 48 },
  volumeStep: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  volumeStepText: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  volumeInput: { flex: 1.3 },
  volumeInputText: { fontSize: 19, fontWeight: '700' },
  center: { textAlign: 'center' },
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
  row: { paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  details: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 20, rowGap: 3, marginTop: 8 },
  detail: { width: '46%', flexGrow: 1, flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  detailValue: { flexShrink: 1 },
  more: { alignSelf: 'flex-end', paddingTop: 8, paddingBottom: 2 },
  moreText: { fontSize: 14, fontWeight: '600' },
  summaryLine: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  summaryText: { fontSize: 14, fontWeight: '500' },
  summaryValue: { fontVariant: ['tabular-nums'] },
  leader: { flex: 1, borderBottomWidth: 1, borderStyle: 'dotted', opacity: 0.6 },
  rowMain: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowSub: { fontSize: 13, fontVariant: ['tabular-nums'] },
  profit: { fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
  current: { fontSize: 15, fontVariant: ['tabular-nums'] },
});
