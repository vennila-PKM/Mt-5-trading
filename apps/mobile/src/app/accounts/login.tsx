import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';

import { Button, ErrorText, Field, Note } from '@/components/ui';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';

export default function AccountLoginScreen() {
  const params = useLocalSearchParams<{ login?: string; server?: string }>();
  const { login } = useGateway();
  const [accountNumber, setAccountNumber] = useState(params.login ?? '');
  const [password, setPassword] = useState('');
  const [server, setServer] = useState(params.server ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    const number = Number(accountNumber.trim());
    if (!Number.isInteger(number) || number <= 0) {
      setError('Enter your account number (digits only).');
      return;
    }
    if (!password) {
      setError('Enter the account password.');
      return;
    }
    if (!server.trim()) {
      setError('Enter the trading server name, e.g. "BrokerName-Demo".');
      return;
    }
    setBusy(true);
    try {
      await login(number, password, server.trim());
      setPassword('');
      router.dismissTo('/accounts');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Field
          label="Account number"
          value={accountNumber}
          onChangeText={setAccountNumber}
          keyboardType="number-pad"
          placeholder="e.g. 5060186913"
        />
        <Field
          label="Password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          textContentType="password"
          placeholder="Trading or investor password"
        />
        <Field
          label="Trading server"
          value={server}
          onChangeText={setServer}
          placeholder="e.g. MetaQuotes-Demo"
        />
        <ErrorText message={error} />
        <Button title="Log in" onPress={submit} busy={busy} />
        <Note>
          The password is sent to your gateway to log the MT5 terminal in. It is not saved on this phone; you will
          enter it again to switch back to this account. Logging in replaces the account the gateway&apos;s terminal
          is currently using.
        </Note>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: { padding: 16, gap: 14 },
});
