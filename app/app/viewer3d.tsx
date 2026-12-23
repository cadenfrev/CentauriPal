import * as ScreenOrientation from 'expo-screen-orientation';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { StyleSheet, Text, View } from 'react-native';

import { ProPopup } from '@/components/ProPopup';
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
  // Pro offer: shows once when the slicer opens, then again on every Slice tap.
  const [offer, setOffer] = useState(false);
  const [offered, setOffered] = useState(false);
  useEffect(() => { if (locked && !offered) { setOffer(true); setOffered(true); } }, [locked, offered]);
  // Turn the phone sideways for the tools as a side bar next to the model.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    ScreenOrientation.unlockAsync().catch(() => {});
    return () => { ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {}); };
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: t.background }}>
      <Stack.Screen options={{ title: tools ? 'Slicer' : p.slice ? 'Sliced preview' : '3D preview' }} />
      <WebFrame source={source} style={StyleSheet.absoluteFill} onMessage={(m) => { if (m?.type === 'spoolink-pro') setOffer(true); }} />
      {tools ? <View style={{ position: 'absolute', left: 10, right: 10, bottom: 10 }} pointerEvents="none"><UpdateComputer compact /></View> : null}
      <ProPopup visible={offer} license={license} onClose={() => setOffer(false)} />
    </View>
  );
}
