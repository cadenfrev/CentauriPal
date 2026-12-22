import * as ScreenOrientation from 'expo-screen-orientation';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { StyleSheet, Text, View } from 'react-native';

import { Pill } from '@/components/motion';
import { UpdateComputer } from '@/components/UpdateComputer';
import { canSlice, usePro } from '@/lib/pro';
import { WebFrame } from '@/components/WebFrame';
import { useTheme } from '@/constants/Colors';
import { useSettings } from '@/lib/settings';
import { useWebSource } from '@/lib/useWebSource';

// The 3D view filling the screen: nothing to scroll, so every drag turns it.
export default function Viewer3DScreen() {
  const t = useTheme();
  const { api } = useSettings();
  const p = useLocalSearchParams<{ model: string; slice?: string; scale?: string; color?: string; plateName?: string; printer?: string; panel?: string }>();
  // Editing tools need the bridge (they save to your computer).
  const tools = !!api?.extras;
  const source = useWebSource(
    api && p.model ? () => api.viewerSource(String(p.model), t.scheme, {
      scale: p.scale ? Number(p.scale) : undefined, color: p.color, slice: p.slice, plateName: p.plateName,
      edit: tools, printer: p.printer, panel: p.panel === '1',
    }) : null,
    [api, p.model, p.slice, t.scheme, tools],
  );
  const { license } = usePro(api?.extras);
  const locked = tools && !!license && !canSlice(license, String(p.model));
  // Turn the phone sideways for the tools as a side bar next to the model.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    ScreenOrientation.unlockAsync().catch(() => {});
    return () => { ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {}); };
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: t.background }}>
      <Stack.Screen options={{ title: tools ? 'Slicer' : p.slice ? 'Sliced preview' : '3D preview' }} />
      <WebFrame source={source} style={StyleSheet.absoluteFill} />
      {tools ? <View style={{ position: 'absolute', left: 10, right: 10, bottom: 10 }} pointerEvents="none"><UpdateComputer compact /></View> : null}
      {locked ? (
        <View style={[styles.lock, { backgroundColor: t.card, borderColor: t.border }]}>
          <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>Look around and edit freely. Slicing needs Spoolink Pro{license?.freeTry.used ? '' : ', or try it free on a 3DBenchy'}.</Text>
          <Pill small title="Options" onPress={() => router.push('/pro')} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  lock: { position: 'absolute', left: 10, right: 10, bottom: 44, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, paddingLeft: 14, borderRadius: 16, borderWidth: 1 },
});
