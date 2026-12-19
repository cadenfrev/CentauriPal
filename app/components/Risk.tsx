import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/constants/Colors';

export function riskWords(risk: number) {
  return risk >= 0.6 ? 'Looks like it failed' : risk >= 0.3 ? 'Something looks off' : 'Looks good';
}

export function RiskMeter({ risk, label }: { risk: number; label?: string }) {
  const t = useTheme();
  const color = risk >= 0.6 ? t.bad : risk >= 0.3 ? t.warn : t.good;
  return (
    <View style={{ gap: 8 }}>
      <View style={styles.row}>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: '700' }}>{label ?? riskWords(risk)}</Text>
        <Text style={{ color: t.muted, fontSize: 13, fontVariant: ['tabular-nums'] }}>{Math.round(risk * 100)}%</Text>
      </View>
      <View style={[styles.track, { backgroundColor: t.track }]}>
        <View style={[styles.fill, { width: `${Math.max(3, Math.min(100, risk * 100))}%`, backgroundColor: color }]} />
        <View style={[styles.tick, { left: '30%', backgroundColor: t.border }]} />
        <View style={[styles.tick, { left: '60%', backgroundColor: t.border }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  track: { height: 10, borderRadius: 5, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 5 },
  tick: { position: 'absolute', top: 0, bottom: 0, width: 2 },
});
