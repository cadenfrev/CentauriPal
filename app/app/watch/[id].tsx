// Print watch: the live camera with what the failure check sees, next to
// what the slice should look like at the current layer.
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { CameraWithBoxes, SliceAtLayer } from '@/components/Compare';
import { Pill, Toggle } from '@/components/motion';
import { RiskMeter } from '@/components/Risk';
import { Card, Empty, Label } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { PrinterWatch } from '@/lib/api';
import { notify } from '@/lib/confirm';
import { relativeDate } from '@/lib/format';
import { usePrinter } from '@/lib/printers';
import { useSettings } from '@/lib/settings';

export default function WatchScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api } = useSettings();
  const { info, status: s, client } = usePrinter(id);
  const extras = api?.extras;
  const [watch, setWatch] = useState<PrinterWatch | null>(null);
  const [frame, setFrame] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useFocusEffect(useCallback(() => {
    if (!extras || !id) return;
    let stop = false;
    const step = async () => {
      try {
        const w = await extras.printerWatch(String(id));
        if (stop) return;
        setWatch(w);
        setFrame(extras.cameraSnapshotUrl(String(id)));
      } catch { /* keep the last */ }
      if (!stop) timer.current = setTimeout(step, 4000);
    };
    step();
    return () => { stop = true; clearTimeout(timer.current); };
  }, [extras, id]));

  if (!extras) return <View style={{ flex: 1, backgroundColor: t.background }}><Empty title="Print watch needs the bridge" body="The camera check runs on the bridge. Connect through the bridge in Settings." /></View>;

  const printing = s?.state === 'printing' || s?.state === 'preparing';
  const paused = s?.state === 'paused';
  const ai = watch?.settings.aiWatch;
  const live = watch?.live;
  const color = watch?.slice?.settings.color || t.tint;

  const turnOn = async () => {
    setBusy(true);
    try { setWatch((w) => (w ? { ...w, ...{ settings: { ...w.settings, aiWatch: true } } } : w)); await extras.updateAlerts({ aiWatch: true }); }
    catch (e: any) { notify('Could not turn it on', e.message); }
    finally { setBusy(false); }
  };

  return (
    <ScrollView style={{ backgroundColor: t.background }} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: info ? `Watch ${info.name}` : 'Print watch' }} />

      <Card>
        <View style={styles.rowBetween}>
          <Label>Camera now</Label>
          {live?.checkedAt ? <Text style={{ color: t.muted, fontSize: 12 }}>Checked {relativeDate(new Date(live.checkedAt).toISOString())}</Text> : null}
        </View>
        <CameraWithBoxes uri={s?.connected ? frame : null} detections={ai ? live?.detections : null} />
        {ai ? (
          printing || paused ? (
            live && live.frames > 0 ? (
              <>
                <RiskMeter risk={live.risk} />
                <Text style={{ color: t.muted, fontSize: 12, lineHeight: 17 }}>
                  {live.frames < 30 ? `Learning what this print normally looks like (${live.frames}/30 checks). ` : ''}
                  Red boxes mark what looks like spaghetti or a loose part.
                </Text>
              </>
            ) : <Text style={{ color: t.muted, fontSize: 13 }}>{watch?.model.ready ? 'The first check runs in a few seconds.' : watch?.model.downloading ? `Downloading the detector… ${Math.round((watch.model.progress || 0) * 100)}%` : watch?.model.reason || 'The detector is getting ready.'}</Text>
          ) : <Text style={{ color: t.muted, fontSize: 13 }}>The check runs while a print is going.</Text>
        ) : (
          <View style={styles.rowBetween}>
            <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>Camera failure check is off</Text>
            <Toggle value={false} onChange={turnOn} disabled={busy} />
          </View>
        )}
      </Card>

      <Card>
        <View style={styles.rowBetween}>
          <Label>Should look like</Label>
          {s?.job.layer != null ? <Text style={{ color: t.muted, fontSize: 12 }}>Layer {s.job.layer}{s.job.totalLayers ? ` of ${s.job.totalLayers}` : ''}</Text> : null}
        </View>
        <SliceAtLayer sliceId={watch?.slice?.id || null} layer={s?.job.layer ?? null} color={color} />
        {watch?.slice && s?.job.totalLayers && watch.slice.summary?.layers && Math.abs(watch.slice.summary.layers - s.job.totalLayers) > 2 ? (
          <Text style={{ color: t.warn, fontSize: 12 }}>The printer reports {s.job.totalLayers} layers but this slice has {watch.slice.summary.layers}. It may be printing a different file.</Text>
        ) : null}
      </Card>

      {(printing || paused) && client ? (
        <View style={styles.actions}>
          {paused ? (
            <Pill title="Resume" icon="play" onPress={() => client.resume().catch((e) => notify('Could not resume', e.message))} />
          ) : (
            <Pill title="Pause" icon="pause" onPress={() => client.pause().catch((e) => notify('Could not pause', e.message))} />
          )}
        </View>
      ) : null}

      <Pill kind="soft" title="Alert settings" icon="bell" onPress={() => router.push('/alerts')} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  actions: { flexDirection: 'row', gap: 10 },
});
