import { useState } from 'react';
import { Linking, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { Button, Note, SectionHeader } from '@/components/ui';
import type { PhoneNotificationPrefs } from '@/gateway/storage';
import { getPhonePrefs, phonePermissionGranted, requestPhonePermission, setPhonePrefs } from '@/lib/phoneNotifications';
import { usePalette } from '@/theme/colors';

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

      <Text style={[styles.footnote, { color: c.textMuted }]}>
        The gateway checks price alerts and trading activity around the clock and keeps every notification in the list,
        whatever is chosen here. The phone shows them while this app is running, in front or in the background. When the
        app has been closed, they wait in the list until you open it.
      </Text>
    </ScrollView>
  );
}

function SwitchRow(props: { title: string; subtitle: string; value: boolean; disabled?: boolean; onChange(on: boolean): void }) {
  const c = usePalette();
  return (
    <View style={[styles.row, { borderBottomColor: c.border }]}>
      <View style={styles.rowText}>
        <Text style={[styles.title, { color: props.disabled ? c.textMuted : c.text }]}>{props.title}</Text>
        <Text style={[styles.subtitle, { color: c.textMuted }]}>{props.subtitle}</Text>
      </View>
      <Switch
        accessibilityLabel={props.title}
        value={props.value}
        disabled={props.disabled}
        onValueChange={props.onChange}
        trackColor={{ true: c.accent, false: c.border }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, gap: 12 },
  rowText: { flex: 1, gap: 2 },
  title: { fontSize: 16 },
  subtitle: { fontSize: 13 },
  denied: { paddingHorizontal: 16, paddingTop: 8, gap: 8 },
  footnote: { fontSize: 13, padding: 16, lineHeight: 19 },
});
