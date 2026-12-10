import { StyleSheet, Text, View } from 'react-native';

import { ACCOUNT_CONTEST, ACCOUNT_DEMO, type Account } from '@/gateway/types';
import { formatMoney, formatPercent } from '@/lib/format';
import { usePalette } from '@/theme/colors';

import { Badge, Card, KeyValue } from './ui';

export function accountModeLabel(mode: number): string {
  if (mode === ACCOUNT_DEMO) return 'DEMO';
  if (mode === ACCOUNT_CONTEST) return 'CONTEST';
  return 'REAL';
}

/** Name, login, server and the funds summary of a trading account. */
export function AccountCard({ account, detailed = false }: { account: Account; detailed?: boolean }) {
  const c = usePalette();
  return (
    <Card>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={[styles.name, { color: c.text }]} numberOfLines={1}>
            {account.name || `Account ${account.login}`}
          </Text>
          <Text style={[styles.sub, { color: c.textMuted }]}>
            {account.login} · {account.server}
          </Text>
        </View>
        <Badge label={accountModeLabel(account.trade_mode)} tone={account.trade_mode === ACCOUNT_DEMO ? 'accent' : 'warning'} />
      </View>
      <KeyValue label="Balance" value={formatMoney(account.balance, account.currency)} />
      <KeyValue label="Equity" value={formatMoney(account.equity, account.currency)} />
      {detailed ? (
        <>
          <KeyValue label="Margin" value={formatMoney(account.margin, account.currency)} />
          <KeyValue label="Free margin" value={formatMoney(account.margin_free, account.currency)} />
          <KeyValue label="Margin level" value={account.margin > 0 ? formatPercent(account.margin_level) : '—'} />
          <KeyValue label="Leverage" value={`1:${account.leverage}`} />
          <KeyValue label="Broker" value={account.company} />
        </>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 6 },
  headerText: { flex: 1, gap: 2 },
  name: { fontSize: 17, fontWeight: '600' },
  sub: { fontSize: 13 },
});
