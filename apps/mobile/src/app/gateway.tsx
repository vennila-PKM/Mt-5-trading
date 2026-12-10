import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';

import { Button, ErrorText, Field, Note } from '@/components/ui';
import { GatewayClient, errorMessage, normalizeBaseUrl } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';

export default function GatewayScreen() {
  const { config, saveConfig, clearConfig } = useGateway();
  const [url, setUrl] = useState(config?.url ?? '');
  const [token, setToken] = useState(config?.token ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connect() {
    setError(null);
    const base = normalizeBaseUrl(url);
    if (!/^https?:\/\/.+/.test(base)) {
      setError('Enter the gateway address, starting with http:// or https://');
      return;
    }
    if (!token.trim()) {
      setError('Enter the access token.');
      return;
    }
    setBusy(true);
    try {
      // Verify address and token before saving them.
      await new GatewayClient(base, token.trim()).status();
      await saveConfig({ url: base, token: token.trim() });
      router.back();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    await clearConfig();
    setUrl('');
    setToken('');
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Note>
          The app reaches your MT5 trading accounts through your own gateway server (apps/gateway). Enter its address
          and the access token set in its GATEWAY_API_TOKEN.
        </Note>
        <Field
          label="Gateway address"
          value={url}
          onChangeText={setUrl}
          placeholder="https://gateway.example.com"
          keyboardType="url"
          textContentType="URL"
        />
        <Field
          label="Access token"
          value={token}
          onChangeText={setToken}
          placeholder="Token"
          secureTextEntry
          textContentType="password"
        />
        <ErrorText message={error} />
        <Button title="Save and connect" onPress={connect} busy={busy} />
        {config ? <Button title="Disconnect and forget" variant="danger" onPress={disconnect} /> : null}
        <Note>The address and token are kept in this device&apos;s secure storage.</Note>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: { padding: 16, gap: 14 },
});
