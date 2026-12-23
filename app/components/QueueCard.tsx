// The print queue, up top on the Projects tab.
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { Pill, PressScale } from '@/components/motion';
import { IconBadge, SETTING_COLORS } from '@/components/SettingsRow';
import { Card } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import type { QueueItem } from '@/lib/api';
import { usePrinters } from '@/lib/printers';
import { useSettings } from '@/lib/settings';

export function QueueCard() {
  const t = useTheme();
  const { api } = useSettings();
  const { printers } = usePrinters();
  const extras = api?.extras;
  const [items, setItems] = useState<QueueItem[] | null>(null);
  useFocusEffect(useCallback(() => {
    if (!extras) return;
    let live = true;
    extras.queue().then((r) => { if (live) setItems(r.items.filter((x) => x.state === 'waiting')); }).catch(() => { if (live) setItems([]); });
    return () => { live = false; };
  }, [extras]));
  if (!extras) return null;
  const n = items?.length ?? 0;
  const next = items?.[0];
  const printerName = (id: string) => printers?.find((p) => p.id === id)?.name;
  return (
    <PressScale onPress={() => router.push('/queue')}>
      <Card style={{ borderWidth: 1.5, borderColor: n ? SETTING_COLORS.queue : t.border }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <IconBadge icon="queue" color={SETTING_COLORS.queue} size={42} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: t.text, fontSize: 17, fontWeight: '700' }}>Print queue{n ? ` · ${n} waiting` : ''}</Text>
            <Text style={{ color: t.muted, fontSize: 13, lineHeight: 18 }} numberOfLines={2}>
              {next ? `Next: ${next.name}${printerName(next.printerId) ? ` on ${printerName(next.printerId)}` : ''}` : items ? 'Nothing lined up. Slice a model, then tap Add to queue.' : 'Loading…'}
            </Text>
          </View>
          <Pill small title={n ? 'Open' : 'View'} kind={n ? 'ink' : 'soft'} onPress={() => router.push('/queue')} />
        </View>
      </Card>
    </PressScale>
  );
}
