// Small "is this print OK?" card on the printer screen.
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PressScale } from '@/components/motion';
import { RiskMeter } from '@/components/Risk';
import { Card, Icon } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { PrinterWatch } from '@/lib/api';
import { useSettings } from '@/lib/settings';

export function WatchCard({ printerId, state }: { printerId: string; state?: string }) {
  const t = useTheme();
  const { api } = useSettings();
  const [w, setW] = useState<PrinterWatch | null>(null);
  const [missing, setMissing] = useState(false);

  useFocusEffect(useCallback(() => {
    const ex = api?.extras;
    if (!ex) return;
    let stop = false;
    const load = () => ex.printerWatch(printerId).then((r) => !stop && setW(r)).catch(() => !stop && setMissing(true));
    load();
    const i = setInterval(load, 6000);
    return () => { stop = true; clearInterval(i); };
  }, [api, printerId]));

  if (!api?.extras || missing) return null;
  const active = state === 'printing' || state === 'preparing' || state === 'paused';
  const live = w?.live;
  const on = w?.settings.aiWatch;
  return (
    <PressScale onPress={() => router.push({ pathname: '/watch/[id]', params: { id: printerId } })}>
      <Card>
        <View style={styles.row}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
            <Icon name="eye" size={17} color={t.text} />
            <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>Print watch</Text>
          </View>
          <Text style={{ color: t.muted, fontSize: 13 }}>{on ? (active ? 'Watching' : 'On') : 'Off'}</Text>
          <Icon name="chevron" size={14} color={t.muted} />
        </View>
        {on && active && live && live.frames > 0 ? (
          <RiskMeter risk={live.risk} />
        ) : (
          <Text style={{ color: t.muted, fontSize: 13, lineHeight: 18 }}>
            {on ? 'Compare the camera with the slice, and get an alert if the print looks like it failed.' : 'Turn on the camera check to get alerts (and an optional pause) if a print fails.'}
          </Text>
        )}
      </Card>
    </PressScale>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'center', gap: 8 } });
