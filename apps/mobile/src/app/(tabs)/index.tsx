import { NotImplemented } from '@/components/NotImplemented';

export default function QuotesScreen() {
  return (
    <NotImplemented
      title="Quotes"
      blockedBy="the trading gateway (integration route not chosen yet)"
      planned={[
        'Live bid / ask with up and down colouring',
        'Spread, daily high / low and change %',
        'Symbol search, add, remove and reorder',
        'Symbol details and market status (session open / closed)',
        'Simple and advanced list views',
      ]}
    />
  );
}
