import { NotImplemented } from '@/components/NotImplemented';

export default function TradeScreen() {
  return (
    <NotImplemented
      title="Trade"
      blockedBy="the trading gateway (integration route not chosen yet)"
      planned={[
        'Balance, equity, margin, free margin and margin level',
        'Open positions with live profit',
        'Market and pending orders (limit, stop, stop limit)',
        'Stop loss / take profit, modify, close and partial close',
      ]}
    />
  );
}
