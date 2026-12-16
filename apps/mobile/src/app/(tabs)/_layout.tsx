import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';

import { NotificationBell } from '@/components/NotificationBell';
import { usePalette } from '@/theme/colors';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** The five primary sections of a mobile trading terminal, in the order traders expect. */
const TABS: { name: string; title: string; icon: IconName }[] = [
  { name: 'index', title: 'Quotes', icon: 'swap-vertical' },
  { name: 'chart', title: 'Chart', icon: 'stats-chart' },
  { name: 'trade', title: 'Trade', icon: 'trending-up' },
  { name: 'history', title: 'History', icon: 'time-outline' },
  { name: 'settings', title: 'Settings', icon: 'settings-outline' },
];

export default function TabLayout() {
  const c = usePalette();
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: c.accent,
        tabBarInactiveTintColor: c.tabInactive,
        tabBarStyle: { backgroundColor: c.tabBar, borderTopColor: c.border },
        sceneStyle: { backgroundColor: c.background },
        headerStyle: { backgroundColor: c.tabBar },
        headerTintColor: c.text,
        headerShadowVisible: false,
        headerRight: () => <NotificationBell />,
      }}
    >
      {TABS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: tab.title,
            headerShown: tab.name !== 'chart', // the chart has a toolbar of its own, and needs the height
            tabBarIcon: ({ focused, size }) => (
              <Ionicons name={tab.icon} size={size} color={focused ? c.accent : c.tabInactive} />
            ),
          }}
        />
      ))}
    </Tabs>
  );
}
