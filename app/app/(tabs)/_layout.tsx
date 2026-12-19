import { Tabs } from 'expo-router';

import { Icon } from '@/components/ui';
import { useTheme } from '@/constants/Colors';

export default function TabLayout() {
  const t = useTheme();

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: t.tabIconSelected,
        tabBarInactiveTintColor: t.tabIconDefault,
        // Each screen draws its own large header.
        headerShown: false,
        tabBarStyle: {
          backgroundColor: t.card,
          borderTopWidth: 0,
          elevation: 0,
          shadowColor: '#0b0d12',
          shadowOpacity: t.scheme === 'light' ? 0.06 : 0,
          shadowRadius: 12,
        },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
      }}>
      <Tabs.Screen
        name="index"
        options={{ title: 'Printers', tabBarIcon: ({ color }) => <Icon name="printer" size={24} color={color as string} /> }}
      />
      <Tabs.Screen
        name="calendar"
        options={{ title: 'Calendar', tabBarIcon: ({ color }) => <Icon name="calendar" size={24} color={color as string} /> }}
      />
      <Tabs.Screen
        name="projects"
        options={{ title: 'Projects', tabBarIcon: ({ color }) => <Icon name="folder" size={24} color={color as string} /> }}
      />
      <Tabs.Screen
        name="filament"
        options={{ title: 'Filament', tabBarIcon: ({ color }) => <Icon name="spool" size={24} color={color as string} /> }}
      />
      <Tabs.Screen
        name="settings"
        options={{ title: 'Settings', tabBarIcon: ({ color }) => <Icon name="gear" size={24} color={color as string} /> }}
      />
    </Tabs>
  );
}
