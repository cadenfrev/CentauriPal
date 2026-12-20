import { Tabs } from 'expo-router';
import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/ui';
import { useTheme } from '@/constants/Colors';

// iPhones with a home bar (no Home button) have tall screens. When the
// web app can't read the safe area, keep the tabs clear of the home bar
// and the rounded screen corners anyway.
function webHomeBar() {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return 0;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!ios) return 0;
  const tall = Math.max(screen.width, screen.height) >= 812;
  return tall ? 28 : 6;
}

export default function TabLayout() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const webBottom = Platform.OS === 'web' ? Math.max(insets.bottom, webHomeBar()) : null;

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
          ...(webBottom != null ? { height: 62 + webBottom, paddingBottom: webBottom, paddingTop: 6 } : null),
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
