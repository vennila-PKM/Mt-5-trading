import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button, ErrorText, Note, SectionHeader, SwitchRow } from '@/components/ui';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import type { PhoneNotificationPrefs } from '@/gateway/storage';
import type { PushStatus, PushTicket } from '@/gateway/types';
import {
  getPhonePrefs,
  phonePermissionGranted,
  requestPhonePermission,
  sendTestPush,
  setPhonePrefs,
  syncRemotePush,
  useRemotePush,
} from '@/lib/phoneNotifications';
import { usePalette } from '@/theme/colors';

/** What the push service's error codes mean for the person setting it up. */
const PUSH_ERROR_HINTS: Record<string, string> = {
  DeviceNotRegistered: 'The push service no longer knows this phone. Turn phone notifications off and on again.',
  InvalidCredentials: 'The Expo project has no valid Firebase (FCM V1) key. Upload it with `eas credentials`.',
  MismatchSenderId: 'The Firebase key and the app’s google-services.json belong to different Firebase projects.',
  MessageRateExceeded: 'Too many messages to this phone in a short time; try again in a minute.',
};

function ticketText(ticket: PushTicket): string {
  if (ticket.status === 'ok') return 'Sent to the push service. It should arrive within a few seconds.';
  const code = ticket.details?.error;
  return (code && PUSH_ERROR_HINTS[code]) || ticket.message || 'The push service refused the message.';
}

const KINDS: { key: Exclude<keyof PhoneNotificationPrefs, 'enabled'>; title: string; subtitle: string }[] = [
  { key: 'priceAlerts', title: 'Price alerts', subtitle: 'When an alert you set is reached' },
  { key: 'trades', title: 'Trades', subtitle: 'Positions opened and closed, stop loss, take profit, stop out' },
  { key: 'orders', title: 'Pending orders', subtitle: 'Placed, cancelled, expired or rejected' },
  { key: 'balance', title: 'Balance', subtitle: 'Deposits, withdrawals and credit' },
];

export default function PhoneNotificationSettings() {
  const c = usePalette();
  const [prefs, setPrefs] = useState(getPhonePrefs);
  const [denied, setDenied] = useState(false);

  const update = async (next: PhoneNotificationPrefs) => {
    setPrefs(next);
    await setPhonePrefs(next);
  };

  const toggleEnabled = async (on: boolean) => {
    if (on && !phonePermissionGranted() && !(await requestPhonePermission())) {
      setDenied(true);
      return;
    }
    setDenied(false);
    await update({ ...prefs, enabled: on });
  };

  return (
    <ScrollView>
      <SectionHeader title="Phone notifications" />
      <SwitchRow
        title="Show on this phone"
        subtitle="Alerts and trade events as phone notifications"
        value={prefs.enabled}
        onChange={toggleEnabled}
      />
      {denied ? (
        <View style={styles.denied}>
          <Note>Notifications are blocked for this app. Allow them in the phone&apos;s settings, then turn this on again.</Note>
          <Button title="Open phone settings" variant="secondary" onPress={() => Linking.openSettings()} />
        </View>
      ) : null}

      <SectionHeader title="Show" />
      {KINDS.map((k) => (
        <SwitchRow
          key={k.key}
          title={k.title}
          subtitle={k.subtitle}
          value={prefs[k.key]}
          disabled={!prefs.enabled}
          onChange={(on) => update({ ...prefs, [k.key]: on })}
        />
      ))}

      <RemotePushSection />

      <Text style={[styles.footnote, { color: c.textMuted }]}>
        The gateway checks price alerts and trading activity around the clock and keeps every notification in the list,
        whatever is chosen here. While this app runs, the phone shows them straight from the app’s live connection.
      </Text>
    </ScrollView>
  );
}

/** Remote push: whether this phone gets notifications while the app is closed, and a test. */
function RemotePushSection() {
  const c = usePalette();
  const { client } = useGateway();
  const remote = useRemotePush();
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      client
        ?.pushStatus()
        .then((s) => active && setStatus(s))
        .catch(() => active && setStatus(null));
      return () => {
        active = false;
      };
    }, [client]),
  );

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      const ticket = await sendTestPush();
      setResult({ ok: ticket.status === 'ok', text: ticketText(ticket) });
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err) });
    } finally {
      setTesting(false);
    }
  };

  let text: string;
  switch (remote.state) {
    case 'unavailable':
      text = remote.reason;
      break;
    case 'off':
      text = client ? 'Turn on “Show on this phone” to get notifications while the app is closed too.' : 'Connect to a gateway first.';
      break;
    case 'no-permission':
      text = 'Allow notifications for this app first.';
      break;
    case 'registering':
      text = 'Registering this phone with the gateway…';
      break;
    case 'on':
      text =
        status && !status.enabled
          ? 'This phone is registered, but remote push is switched off on the gateway (GATEWAY_PUSH).'
          : `On: the gateway sends notifications to this phone through Expo's push service, also while the app is closed.${
              status?.content === 'generic' ? ' Messages only say what kind of event it was (GATEWAY_PUSH_CONTENT=generic).' : ''
            }`;
      break;
    case 'error':
      text = `Could not register this phone: ${remote.reason}`;
      break;
  }

  return (
    <>
      <SectionHeader title="When the app is closed" />
      <View style={styles.remote}>
        <Text style={[styles.remoteText, { color: remote.state === 'on' ? c.text : c.textMuted }]}>{text}</Text>
        {remote.state === 'error' ? <Button title="Try again" variant="secondary" onPress={() => syncRemotePush()} /> : null}
        {remote.state === 'on' && status?.enabled !== false ? (
          <Button title="Send a test notification" variant="secondary" busy={testing} onPress={test} />
        ) : null}
        {result ? result.ok ? <Note>{result.text}</Note> : <ErrorText message={result.text} /> : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  denied: { paddingHorizontal: 16, paddingTop: 8, gap: 8 },
  footnote: { fontSize: 13, padding: 16, lineHeight: 19 },
  remote: { paddingHorizontal: 16, paddingVertical: 10, gap: 10 },
  remoteText: { fontSize: 14, lineHeight: 20 },
});
