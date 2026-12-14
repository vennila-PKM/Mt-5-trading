import * as Notifications from 'expo-notifications';
import { router, Stack, useRootNavigationState } from 'expo-router';
import { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';

import { GatewayProvider } from '@/gateway/GatewayProvider';
import { settings } from '@/lib/settings';
import { usePalette } from '@/theme/colors';

/**
 * Tapping a phone notification opens the notification list. When the tap starts the app, the
 * response is there before the router can navigate, so it waits until the root navigator is ready.
 */
function useOpenTappedNotification() {
  const response = Notifications.useLastNotificationResponse();
  const navigationReady = !!useRootNavigationState()?.key;
  useEffect(() => {
    if (!navigationReady || !response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    router.push('/notifications');
    Notifications.clearLastNotificationResponse();
  }, [response, navigationReady]);
}

export default function RootLayout() {
  const c = usePalette();
  useOpenTappedNotification();
  useEffect(() => {
    settings.load();
  }, []);
  return (
    <GatewayProvider>
      <StatusBar style="auto" />
      <Stack
        screenOptions={{
          contentStyle: { backgroundColor: c.background },
          headerStyle: { backgroundColor: c.tabBar },
          headerTintColor: c.text,
          headerShadowVisible: false,
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="gateway" options={{ title: 'Gateway connection' }} />
        <Stack.Screen name="accounts/index" options={{ title: 'Accounts' }} />
        <Stack.Screen name="accounts/login" options={{ title: 'Log in to an account' }} />
        <Stack.Screen name="symbols/add" options={{ title: 'Add symbol' }} />
        <Stack.Screen name="symbols/[name]" options={{ title: 'Symbol' }} />
        <Stack.Screen name="depth/[name]" options={{ title: 'Market depth' }} />
        <Stack.Screen name="notifications/index" options={{ title: 'Notifications' }} />
        <Stack.Screen name="notifications/settings" options={{ title: 'Phone notifications' }} />
        <Stack.Screen name="alerts/index" options={{ title: 'Price alerts' }} />
        <Stack.Screen name="alerts/edit" options={{ title: 'Price alert' }} />
        <Stack.Screen name="settings/chart" options={{ title: 'Chart settings' }} />
        <Stack.Screen name="settings/trading" options={{ title: 'Trading settings' }} />
        <Stack.Screen name="trade/new" options={{ title: 'New order' }} />
        <Stack.Screen name="trade/position/[ticket]" options={{ title: 'Position' }} />
        <Stack.Screen name="trade/order/[ticket]" options={{ title: 'Order' }} />
      </Stack>
    </GatewayProvider>
  );
}
