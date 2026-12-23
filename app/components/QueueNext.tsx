// "Up next" from the print queue, on a printer's screen.
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { Pill } from '@/components/motion';
import { Card, Label } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import type { QueueItem } from '@/lib/api';
import { useSettings } from '@/lib/settings';

export function QueueNext({ printerId }: { printerId: string }) {
  const t = useTheme();
  const { api } = useSettings();
  const extras = api?.extras;
  const [items, setItems] = useState<QueueItem[]>([]);
  useFocusEffect(useCallback(() => {
    if (!extras) return;
    let live = true;
    extras.queue().then((r) => { if (live) setItems(r.items.filter((x) => x.printerId === printerId && x.state === 'waiting')); }).catch(() => {});
    return () => { live = false; };
  }, [extras, printerId]));
  if (!items.length) return null;
  return (
    <Card>
      <Label>Up next</Label>
      <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{items[0].name}</Text>
      {items.length > 1 ? <Text style={{ color: t.muted, fontSize: 13 }}>and {items.length - 1} more in the queue</Text> : null}
      <View style={{ flexDirection: 'row' }}>
        <Pill title="Open queue" icon="history" kind="soft" onPress={() => router.push('/queue')} />
      </View>
    </Card>
  );
}
