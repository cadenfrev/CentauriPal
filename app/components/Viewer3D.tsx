import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { PressScale } from '@/components/motion';
import { Icon } from '@/components/ui';
import { WebFrame } from '@/components/WebFrame';
import { useTheme } from '@/constants/Colors';
import type { WebSource } from '@/lib/api';

export type Viewer3DOpen = { model: string; slice?: string; scale?: number; color?: string; plateName?: string; printer?: string };

// The 3D view on a screen that scrolls. While a finger is on the model the
// screen stops scrolling (onTouching), so dragging turns the model instead.
export function Viewer3D({ source, message, height = 340, onTouching, open, tools }: {
  source: WebSource | null; message?: object; height?: number; onTouching?: (on: boolean) => void; open?: Viewer3DOpen; tools?: boolean;
}) {
  const t = useTheme();
  return (
    <View>
      <View
        style={{ height, width: '100%' }}
        onTouchStart={() => onTouching?.(true)}
        onTouchEnd={() => onTouching?.(false)}
        onTouchCancel={() => onTouching?.(false)}>
        <WebFrame source={source} message={message} style={StyleSheet.absoluteFill} />
      </View>
      {open ? (
        <View style={[styles.bar, { borderTopColor: t.border }]}>
          <Text style={{ color: t.muted, fontSize: 12, flex: 1 }}>Build plate shown to scale</Text>
          <PressScale onPress={() => router.push({ pathname: '/viewer3d', params: Object.fromEntries(Object.entries(open).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])) })}>
            <View style={[styles.full, { backgroundColor: t.track }]}>
              <Icon name="expand" size={13} color={t.text} />
              <Text style={{ color: t.text, fontSize: 13, fontWeight: '600' }}>{tools ? 'Full screen and tools' : 'Full screen'}</Text>
            </View>
          </PressScale>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
  full: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
});
