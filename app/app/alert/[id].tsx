// One alert: the camera frame that triggered it beside the slice at that layer.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { CameraWithBoxes, SliceAtLayer } from '@/components/Compare';
import { Pill } from '@/components/motion';
import { Card, Empty, Label } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { AlertEvent } from '@/lib/api';
import { relativeDate } from '@/lib/format';
import { useSettings } from '@/lib/settings';

export default function AlertScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api } = useSettings();
  const extras = api?.extras;
  const [e, setE] = useState<AlertEvent | null | undefined>(undefined);
  const [color, setColor] = useState<string | null>(null);

  useEffect(() => {
    if (!extras) return;
    extras.alerts().then((d) => setE(d.events.find((x) => x.id === id) || null)).catch(() => setE(null));
  }, [extras, id]);
  useEffect(() => {
    if (extras && e?.sliceId) extras.slice(e.sliceId).then((j) => setColor(j.settings?.color || j.filaments?.[0]?.color?.slice(0, 7) || null)).catch(() => {});
  }, [extras, e?.sliceId]);

  if (!extras || e === null) return <View style={{ flex: 1, backgroundColor: t.background }}><Empty title="Alert not found" body="It may have been cleared." /></View>;
  if (!e) return <View style={{ flex: 1, backgroundColor: t.background }} />;

  return (
    <ScrollView style={{ backgroundColor: t.background }} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: e.printerName }} />
      <View style={{ gap: 4 }}>
        <Text style={{ color: t.text, fontSize: 22, fontWeight: '700' }}>{e.title}</Text>
        <Text style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>{e.message}</Text>
        <Text style={{ color: t.muted, fontSize: 12 }}>{relativeDate(e.at)}</Text>
      </View>
      {e.hasSnapshot ? (
        <Card>
          <Label>What the camera saw</Label>
          <CameraWithBoxes uri={extras.alertSnapshotUrl(e.id)} detections={e.detections} />
        </Card>
      ) : null}
      {e.kind === 'failure' || e.kind === 'paused' ? (
        <Card>
          <View style={styles.rowBetween}>
            <Label>What it should look like</Label>
            {e.layer != null ? <Text style={{ color: t.muted, fontSize: 12 }}>Layer {e.layer}</Text> : null}
          </View>
          <SliceAtLayer sliceId={e.sliceId} layer={e.layer} color={color || t.tint} />
        </Card>
      ) : null}
      {e.kind !== 'done' ? <Pill title="Fix it: what to change next time" icon="layers" kind="soft" onPress={() => router.push({ pathname: '/fix', params: { alertId: e.id } })} /> : null}
      <Pill title="Open print watch" icon="eye" onPress={() => router.push({ pathname: '/watch/[id]', params: { id: e.printerId } })} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
