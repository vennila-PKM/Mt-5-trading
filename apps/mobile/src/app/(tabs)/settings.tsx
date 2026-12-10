import { NotImplemented } from '@/components/NotImplemented';

export default function SettingsScreen() {
  return (
    <NotImplemented
      title="Settings"
      planned={[
        'Accounts: login, demo / real, multiple accounts and switching',
        'Trading server selection',
        'Theme (currently follows the system light / dark setting)',
        'Market depth, alerts and notifications',
        'Chart and trading preferences',
      ]}
    />
  );
}
