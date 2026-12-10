import { NotImplemented } from '@/components/NotImplemented';

export default function HistoryScreen() {
  return (
    <NotImplemented
      title="History"
      blockedBy="the trading gateway (integration route not chosen yet)"
      planned={[
        'Closed positions, orders and deals',
        'Deposits and withdrawals (balance operations)',
        'Profit / loss summary',
        'Date range filter and per-symbol filter',
      ]}
    />
  );
}
