import { Stack, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { WebFrame } from '@/components/WebFrame';
import { useTheme } from '@/constants/Colors';
import { useSettings } from '@/lib/settings';
import { useWebSource } from '@/lib/useWebSource';

// The 3D view filling the screen: nothing to scroll, so every drag turns it.
export default function Viewer3DScreen() {
  const t = useTheme();
  const { api } = useSettings();
  const p = useLocalSearchParams<{ model: string; slice?: string; scale?: string; color?: string; plateName?: string; title?: string }>();
  const source = useWebSource(
    api && p.model ? () => api.viewerSource(String(p.model), t.scheme, {
      scale: p.scale ? Number(p.scale) : undefined, color: p.color, slice: p.slice, plateName: p.plateName,
    }) : null,
    [api, p.model, p.slice, t.scheme],
  );
  return (
    <View style={{ flex: 1, backgroundColor: t.background }}>
      <Stack.Screen options={{ title: p.slice ? 'Sliced preview' : '3D preview' }} />
      <WebFrame source={source} style={StyleSheet.absoluteFill} />
    </View>
  );
}
