import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { GatewayProvider } from '@/gateway/GatewayProvider';
import { usePalette } from '@/theme/colors';

export default function RootLayout() {
  const c = usePalette();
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
        <Stack.Screen name="trade/new" options={{ title: 'New order' }} />
        <Stack.Screen name="trade/position/[ticket]" options={{ title: 'Position' }} />
        <Stack.Screen name="trade/order/[ticket]" options={{ title: 'Order' }} />
      </Stack>
    </GatewayProvider>
  );
}
