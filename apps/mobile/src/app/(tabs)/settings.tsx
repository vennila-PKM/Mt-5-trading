import { router } from 'expo-router';
import { ScrollView } from 'react-native';

import { AccountCard } from '@/components/AccountCard';
import { ListRow, SectionHeader } from '@/components/ui';
import { useGateway } from '@/gateway/GatewayProvider';

const STREAM_LABELS = {
  off: 'Not configured',
  connecting: 'Connecting…',
  open: 'Connected',
  closed: 'Disconnected, retrying',
  unauthorized: 'Token rejected',
} as const;

export default function SettingsScreen() {
  const { config, streamState, account } = useGateway();

  return (
    <ScrollView>
      <SectionHeader title="Account" />
      {account ? <AccountCard account={account} /> : null}
      <ListRow
        title="Accounts"
        subtitle={account ? 'Switch account or log in to another' : 'Log in to a trading account'}
        onPress={() => router.push('/accounts')}
        disabled={!config}
      />

      <SectionHeader title="Gateway" />
      <ListRow
        title="Gateway connection"
        subtitle={config ? config.url : 'Not configured'}
        value={STREAM_LABELS[streamState]}
        onPress={() => router.push('/gateway')}
      />

      <SectionHeader title="Notifications" />
      <ListRow title="Notifications" subtitle="Triggered alerts and trade events" onPress={() => router.push('/notifications')} disabled={!config} />
      <ListRow title="Price alerts" subtitle="Checked by the gateway, also while the app is closed" onPress={() => router.push('/alerts')} disabled={!config} />
      <ListRow title="Phone notifications" subtitle="Which notifications this phone shows" onPress={() => router.push('/notifications/settings')} />

      <SectionHeader title="Not implemented yet" />
      <ListRow title="Theme" subtitle="Currently follows the system light / dark setting" disabled />
      <ListRow title="Charts" subtitle="Chart and indicator preferences" disabled />
      <ListRow title="Trading" subtitle="One-tap trading, default volume" disabled />
    </ScrollView>
  );
}
