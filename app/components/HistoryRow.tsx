import { Image, StyleSheet, Text, View } from 'react-native';

import { PressScale } from '@/components/motion';
import { Icon } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import type { HistoryItem } from '@/lib/api';
import { cleanFilename, duration } from '@/lib/format';
import { historyStatusLabel, historyWhen } from '@/lib/history';

export function HistoryRow({ item, onPress, compact }: { item: HistoryItem; onPress?: () => void; compact?: boolean }) {
  const t = useTheme();
  const color = item.status === 'completed' ? t.good : item.status === 'failed' ? t.bad : item.status === 'stopped' ? t.warn : t.muted;
  const size = compact ? 48 : 64;
  return (
    <PressScale onPress={onPress} disabled={!onPress} dimWhenDisabled={false}>
      <View style={styles.row}>
        <View style={[styles.thumb, { width: size, height: size, backgroundColor: t.track }]}>
          {item.thumbnail ? (
            <Image source={{ uri: item.thumbnail }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          ) : (
            <Icon name="cube" size={20} color={t.muted} />
          )}
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }} numberOfLines={compact ? 1 : 2}>{cleanFilename(item.name)}</Text>
          <Text style={{ color: t.muted, fontSize: 12 }} numberOfLines={1}>
            {historyWhen(item.endedAt || item.startedAt)}{item.durationSec ? ` · ${duration(item.durationSec)}` : ''}
            {item.status !== 'completed' && item.layers != null && item.totalLayers ? ` · layer ${item.layers}/${item.totalLayers}` : ''}
          </Text>
        </View>
        <View style={[styles.chip, { backgroundColor: t.track }]}>
          <View style={[styles.dot, { backgroundColor: color }]} />
          <Text style={{ color: t.text, fontSize: 12, fontWeight: '600' }}>{historyStatusLabel(item.status)}</Text>
        </View>
      </View>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  thumb: { borderRadius: 14, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 26, paddingHorizontal: 10, borderRadius: 13 },
  dot: { width: 7, height: 7, borderRadius: 4 },
});
