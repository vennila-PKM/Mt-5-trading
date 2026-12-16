import { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  balanceDealLabel,
  dealEntryLabel,
  dealTypeLabel,
  formatPrice,
  isTradeDeal,
  ORDER_TYPE_LABELS,
  orderStateLabel,
  orderTypeFromMt5,
  type ClosedPosition,
  type HistoryDeal,
  type HistoryOrder,
  type HistorySummary,
} from '@mt5/trading-core';

import { formatMoney, formatProfit, formatServerDateTime } from '@/lib/format';
import { usePalette } from '@/theme/colors';

import { profitColor } from './trade';
import { Card, KeyValue } from './ui';

/** Symbol → digits; prices of unknown symbols are shown as they come. */
export type DigitsMap = Record<string, number>;

function priceFormatter(digits: DigitsMap, symbol: string) {
  const d = digits[symbol];
  return (p: number) => (d === undefined ? String(p) : formatPrice(p, d));
}

/** A row that shows more when tapped, the way trading terminals list history. */
function ExpandableRow({ children, details, mark }: { children: React.ReactNode; details: React.ReactNode; mark?: string | null }) {
  const c = usePalette();
  const [open, setOpen] = useState(false);
  return (
    <Pressable
      onPress={() => setOpen((o) => !o)}
      accessibilityState={{ expanded: open }}
      style={({ pressed }) => [styles.row, { borderBottomColor: c.border, backgroundColor: pressed ? c.surfaceAlt : 'transparent' }]}
    >
      {mark ? <View style={[styles.mark, { backgroundColor: mark }]} /> : null}
      <View style={styles.rowTop}>{children}</View>
      {open ? <View style={styles.details}>{details}</View> : null}
    </Pressable>
  );
}

function Title({ symbol, label, color }: { symbol: string; label: string; color: string }) {
  const c = usePalette();
  return (
    <Text style={[styles.title, { color: c.text }]}>
      {symbol ? `${symbol}, ` : ''}
      <Text style={{ color }}>{label}</Text>
    </Text>
  );
}

/** How trading terminals mark positions their stops closed: a red line for the loss side, green for the profit side. */
const CLOSED_BY: Record<NonNullable<ClosedPosition['closedBy']>, { label: string; color: string }> = {
  sl: { label: 'Stop loss', color: '#E5484D' },
  tp: { label: 'Take profit', color: '#2FA866' },
  so: { label: 'Stop out: too little margin', color: '#E5484D' },
};

export const ClosedPositionRow = memo(function ClosedPositionRow({ position: p, digits }: { position: ClosedPosition; digits: DigitsMap }) {
  const c = usePalette();
  const fmt = priceFormatter(digits, p.symbol);
  return (
    <ExpandableRow
      mark={p.closedBy ? CLOSED_BY[p.closedBy].color : null}
      details={
        <>
          <KeyValue label="Opened" value={p.openTime ? formatServerDateTime(p.openTime) : 'before this period'} />
          <KeyValue label="Closed" value={formatServerDateTime(p.closeTime)} />
          {p.closedBy ? <KeyValue label="Closed by" value={CLOSED_BY[p.closedBy].label} /> : null}
          <KeyValue label="Profit" value={formatMoney(p.profit)} />
          <KeyValue label="Swap" value={formatMoney(p.swap)} />
          <KeyValue label="Commission" value={formatMoney(p.commission)} />
          {p.fee ? <KeyValue label="Fee" value={formatMoney(p.fee)} /> : null}
          <KeyValue label="Position" value={String(p.positionId)} />
          <KeyValue label="Deals" value={p.deals.map((d) => `${dealEntryLabel(d.entry)} ${d.volume}`).join(', ')} />
        </>
      }
    >
      <View style={styles.main}>
        <Title symbol={p.symbol} label={`${p.side} ${p.volume}`} color={p.side === 'buy' ? c.up : c.down} />
        <Text style={[styles.sub, { color: c.textMuted }]}>
          {p.openPrice !== undefined ? fmt(p.openPrice) : '…'} → {fmt(p.closePrice)}
        </Text>
      </View>
      <View style={styles.right}>
        <Text style={[styles.amount, { color: profitColor(c, p.net) }]}>{formatProfit(p.net)}</Text>
        <Text style={[styles.time, { color: c.textMuted }]}>{formatServerDateTime(p.closeTime)}</Text>
      </View>
    </ExpandableRow>
  );
});

export const HistoryOrderRow = memo(function HistoryOrderRow({ order: o, digits, fillPrice }: { order: HistoryOrder; digits: DigitsMap; fillPrice?: number }) {
  const c = usePalette();
  const fmt = priceFormatter(digits, o.symbol);
  const type = orderTypeFromMt5(o.type);
  const label = type ? ORDER_TYPE_LABELS[type].toLowerCase() : `type ${o.type}`;
  const filled = o.state === 4 || o.state === 3;
  // Market orders have no price of their own; show the deal's fill price when there is one.
  const price = o.price_open ? `at ${fmt(o.price_open)}` : fillPrice ? `filled at ${fmt(fillPrice)}` : 'at market';
  return (
    <ExpandableRow
      details={
        <>
          {o.price_stoplimit ? <KeyValue label="Limit price" value={fmt(o.price_stoplimit)} /> : null}
          <KeyValue label="Stop loss" value={o.sl ? fmt(o.sl) : '—'} />
          <KeyValue label="Take profit" value={o.tp ? fmt(o.tp) : '—'} />
          <KeyValue label="Placed" value={formatServerDateTime(o.time_setup)} />
          <KeyValue label="Done" value={formatServerDateTime(o.time_done)} />
          <KeyValue label="Order" value={String(o.ticket)} />
          {o.position_id ? <KeyValue label="Position" value={String(o.position_id)} /> : null}
          {o.comment ? <KeyValue label="Comment" value={o.comment} /> : null}
        </>
      }
    >
      <View style={styles.main}>
        <Title symbol={o.symbol} label={`${label} ${o.volume_initial}`} color={type?.startsWith('buy') ? c.up : c.down} />
        <Text style={[styles.sub, { color: c.textMuted }]}>{price}</Text>
      </View>
      <View style={styles.right}>
        <Text style={[styles.state, { color: filled ? c.textMuted : c.warning }]}>{orderStateLabel(o.state)}</Text>
        <Text style={[styles.time, { color: c.textMuted }]}>{formatServerDateTime(o.time_done)}</Text>
      </View>
    </ExpandableRow>
  );
});

export const DealRow = memo(function DealRow({ deal: d, digits }: { deal: HistoryDeal; digits: DigitsMap }) {
  const c = usePalette();
  const fmt = priceFormatter(digits, d.symbol);
  const trade = isTradeDeal(d);
  const amount = d.profit;
  return (
    <ExpandableRow
      details={
        <>
          <KeyValue label="Deal" value={String(d.ticket)} />
          {d.order ? <KeyValue label="Order" value={String(d.order)} /> : null}
          {d.position_id ? <KeyValue label="Position" value={String(d.position_id)} /> : null}
          {trade ? <KeyValue label="Commission" value={formatMoney(d.commission)} /> : null}
          {trade ? <KeyValue label="Swap" value={formatMoney(d.swap)} /> : null}
          {d.fee ? <KeyValue label="Fee" value={formatMoney(d.fee)} /> : null}
          {d.comment ? <KeyValue label="Comment" value={d.comment} /> : null}
        </>
      }
    >
      <View style={styles.main}>
        {trade ? (
          <>
            <Title
              symbol={d.symbol}
              label={`${dealTypeLabel(d.type).toLowerCase()} ${d.volume} ${dealEntryLabel(d.entry)}`}
              color={d.type === 0 ? c.up : c.down}
            />
            <Text style={[styles.sub, { color: c.textMuted }]}>at {fmt(d.price)}</Text>
          </>
        ) : (
          <>
            <Title symbol="" label={balanceDealLabel(d)} color={c.text} />
            {d.comment ? <Text style={[styles.sub, { color: c.textMuted }]}>{d.comment}</Text> : null}
          </>
        )}
      </View>
      <View style={styles.right}>
        <Text style={[styles.amount, { color: trade ? profitColor(c, amount) : c.text }]}>
          {trade ? formatProfit(amount) : formatMoney(amount)}
        </Text>
        <Text style={[styles.time, { color: c.textMuted }]}>{formatServerDateTime(d.time)}</Text>
      </View>
    </ExpandableRow>
  );
});

/** Results of the period, as trading terminals total them under the history list. */
export function HistorySummaryCard({ summary: s, currency, symbolFiltered }: { summary: HistorySummary; currency?: string; symbolFiltered: boolean }) {
  const c = usePalette();
  const money = (v: number) => formatMoney(v, currency);
  return (
    <Card>
      {!symbolFiltered ? <KeyValue label="Deposits" value={money(s.deposit)} /> : null}
      {!symbolFiltered ? <KeyValue label="Withdrawals" value={money(s.withdrawal)} /> : null}
      {s.credit ? <KeyValue label="Credit" value={money(s.credit)} /> : null}
      <KeyValue label="Profit" value={money(s.profit)} />
      <KeyValue label="Swap" value={money(s.swap)} />
      <KeyValue label="Commission" value={money(s.commission)} />
      {s.fee ? <KeyValue label="Fees" value={money(s.fee)} /> : null}
      {s.other ? <KeyValue label="Other" value={money(s.other)} /> : null}
      <View style={[styles.total, { borderTopColor: c.border }]}>
        <KeyValue
          label={symbolFiltered ? 'Trading result' : 'Balance change'}
          value={money(symbolFiltered ? s.profit + s.swap + s.commission + s.fee : s.balanceChange)}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  mark: { position: 'absolute', left: 0, top: 4, bottom: 4, width: 3, borderRadius: 2 },
  rowTop: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  main: { flex: 1, gap: 2 },
  right: { alignItems: 'flex-end', gap: 2 },
  title: { fontSize: 15, fontWeight: '600' },
  sub: { fontSize: 13, fontVariant: ['tabular-nums'] },
  amount: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  state: { fontSize: 14, fontWeight: '500' },
  time: { fontSize: 12, fontVariant: ['tabular-nums'] },
  details: { marginTop: 8, gap: 0 },
  total: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 4, paddingTop: 4 },
});
