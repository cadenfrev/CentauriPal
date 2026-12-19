// "What the camera sees" next to "what the slice should look like by now".
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';

import { SlicePreview } from '@/components/SlicePreview';
import { useTheme } from '@/constants/Colors';
import { Detection, SlicePreview as Preview } from '@/lib/api';
import { useSettings } from '@/lib/settings';

export function CameraWithBoxes({ uri, detections }: { uri: string | null; detections?: Detection[] | null }) {
  const t = useTheme();
  const [ratio, setRatio] = useState(16 / 9);
  const [shown, setShown] = useState<string | null>(uri);
  // Keep the last frame up while the next one loads, so it doesn't flash.
  useEffect(() => { if (uri) Image.prefetch(uri).then(() => setShown(uri)).catch(() => setShown(uri)); }, [uri]);
  return (
    <View style={[styles.frame, { aspectRatio: ratio, backgroundColor: '#000' }]}>
      {shown ? (
        <Image
          source={{ uri: shown }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          onLoad={(e) => { const s = e.nativeEvent.source; if (s?.width && s?.height) setRatio(s.width / s.height); }}
        />
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.center]}><ActivityIndicator color="#999" /></View>
      )}
      {(detections || []).map((d, i) => {
        const [x1, y1, x2, y2] = d.box;
        return (
          <View key={i} pointerEvents="none" style={[styles.box, { left: `${x1 * 100}%`, top: `${y1 * 100}%`, width: `${(x2 - x1) * 100}%`, height: `${(y2 - y1) * 100}%`, borderColor: t.bad }]}>
            <Text style={[styles.boxLabel, { backgroundColor: t.bad }]}>{Math.round(d.c * 100)}%</Text>
          </View>
        );
      })}
    </View>
  );
}

export function SliceAtLayer({ sliceId, layer, color, height = 220 }: { sliceId: string | null; layer: number | null; color: string; height?: number }) {
  const t = useTheme();
  const { api } = useSettings();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setPreview(null); setFailed(false);
    if (!sliceId || !api?.extras) return;
    api.extras.slicePreview(sliceId).then(setPreview).catch(() => setFailed(true));
  }, [api, sliceId]);
  if (!sliceId || failed) {
    return (
      <View style={[styles.center, { height: 120, borderRadius: 16, backgroundColor: t.track, padding: 16 }]}>
        <Text style={{ color: t.muted, fontSize: 13, textAlign: 'center', lineHeight: 18 }}>
          No slice preview for this print. Prints you slice and start in the app show what they should look like here.
        </Text>
      </View>
    );
  }
  if (!preview) return <View style={[styles.center, { height }]}><ActivityIndicator color={t.muted} /></View>;
  return <SlicePreview preview={preview} color={color} upTo={layer ?? 0} height={height} />;
}

const styles = StyleSheet.create({
  frame: { width: '100%', borderRadius: 16, overflow: 'hidden' },
  center: { alignItems: 'center', justifyContent: 'center' },
  box: { position: 'absolute', borderWidth: 2, borderRadius: 4 },
  boxLabel: { position: 'absolute', top: -1, left: -1, color: '#fff', fontSize: 10, fontWeight: '700', paddingHorizontal: 4, paddingVertical: 1, borderBottomRightRadius: 4, overflow: 'hidden' },
});
