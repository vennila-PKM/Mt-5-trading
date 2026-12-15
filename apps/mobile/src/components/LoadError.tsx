import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useGateway } from '@/gateway/GatewayProvider';

import { Button, ErrorText } from './ui';

/**
 * Why something could not be loaded, with a Retry button. Tries again by itself when live data comes
 * back after a lost connection, so a screen opened while offline fills in without being reopened.
 */
export function LoadError({ message, onRetry }: { message: string | null; onRetry: () => unknown }) {
  const { streamState } = useGateway();
  const connected = streamState === 'open';
  const wasDown = useRef(false);
  const retry = useRef(onRetry);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    retry.current = onRetry;
  }, [onRetry]);

  // When onRetry returns a promise, the button is busy until it settles, so a second failure is noticed.
  const run = useCallback(async () => {
    setBusy(true);
    try {
      await retry.current();
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!message) {
      wasDown.current = false;
    } else if (!connected) {
      wasDown.current = true;
    } else if (wasDown.current) {
      wasDown.current = false;
      run().catch(() => undefined);
    }
  }, [message, connected, run]);

  if (!message) return null;
  return (
    <View style={styles.box}>
      <ErrorText message={message} />
      <Button title="Retry" variant="secondary" onPress={() => run().catch(() => undefined)} busy={busy} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
});
