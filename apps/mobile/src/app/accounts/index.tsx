import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AccountCard } from '@/components/AccountCard';
import { Button, EmptyState, ListRow, Note, SectionHeader } from '@/components/ui';
import { useGateway } from '@/gateway/GatewayProvider';
import type { KnownAccount } from '@/gateway/storage';
import { usePalette } from '@/theme/colors';

export default function AccountsScreen() {
  const c = usePalette();
  const { config, account, knownAccounts, forgetAccount } = useGateway();

  if (!config) {
    return (
      <EmptyState
        title="No gateway connected"
        message="Connect to your gateway first."
        action={<Button title="Connect" onPress={() => router.push('/gateway')} />}
      />
    );
  }

  const isCurrent = (a: KnownAccount) => account?.login === a.login && account?.server === a.server;
  const others = knownAccounts.filter((a) => !isCurrent(a));

  function confirmForget(a: KnownAccount) {
    Alert.alert('Remove account', `Remove ${a.login} (${a.server}) from this list?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => forgetAccount(a) },
    ]);
  }

  return (
    <ScrollView>
      <SectionHeader title="Current account" />
      {account ? (
        <AccountCard account={account} detailed />
      ) : (
        <View style={styles.pad}>
          <Note>The gateway&apos;s terminal is not logged in to an account, or the gateway cannot be reached.</Note>
        </View>
      )}

      <SectionHeader title="Switch to" />
      {others.length === 0 ? (
        <View style={styles.pad}>
          <Note>Accounts you log in to appear here.</Note>
        </View>
      ) : (
        others.map((a) => (
          <ListRow
            key={`${a.login}@${a.server}`}
            title={a.name || String(a.login)}
            subtitle={`${a.login} · ${a.server}`}
            onPress={() => router.push({ pathname: '/accounts/login', params: { login: String(a.login), server: a.server } })}
            right={
              <Pressable accessibilityLabel={`Remove ${a.login}`} hitSlop={10} onPress={() => confirmForget(a)}>
                <Ionicons name="close-circle-outline" size={22} color={c.textMuted} />
              </Pressable>
            }
          />
        ))
      )}

      <View style={styles.pad}>
        <Button title="Log in to an account" onPress={() => router.push('/accounts/login')} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  pad: { padding: 16 },
});
