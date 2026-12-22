import { LinearGradient } from 'expo-linear-gradient';
import { useMemo } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { Skeleton } from '@/components/motion';
import { BigNumber, Card, Icon, Label } from '@/components/ui';
import { hero, heroGradient, useTheme } from '@/constants/Colors';
import type { PrinterStatus } from '@/lib/api';
import { cleanFilename, duration, finishTime } from '@/lib/format';

// Pieces of the printer dashboard shared by the home screen and the
// printer screen.
export function HeroCard({ s, live, local, offlineHint }: { s: PrinterStatus; live: boolean; local: boolean; offlineHint?: string }) {
  const t = useTheme();
  const state = s.connected ? s.state : 'offline';
  const job = s.job;
  const working = ['printing', 'preparing', 'pausing', 'paused', 'complete'].includes(state);
  const eta = finishTime(job.remainingSec);
  const dot = state === 'offline' ? t.bad : state === 'paused' || state === 'pausing' ? '#fbbf24' : state === 'complete' ? '#4ade80' : '#ffffff';

  return (
    <LinearGradient colors={heroGradient[t.scheme]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[dash.hero, t.scheme === 'dark' && dash.heroDark]}>
      <View style={dash.rowBetween}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={[dash.dot, { backgroundColor: dot }]} />
          <Text style={dash.heroLabel}>{s.connected ? s.stateLabel : 'Offline'}</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {job.layer != null && working ? (
            <View style={dash.chip}><Text style={dash.chipText}>Layer {job.layer}/{job.totalLayers ?? '?'}</Text></View>
          ) : null}
          <View style={dash.chip}><Text style={dash.chipText}>{live ? '● Live' : local ? 'Connecting' : 'Polling'}</Text></View>
        </View>
      </View>

      {working ? (
        <>
          <View style={{ marginTop: 8 }}>
            <BigNumber value={job.progress ?? 0} decimals={state === "complete" || Number.isInteger(job.progress ?? 0) ? 0 : 1} suffix="%" size={46} color={hero.text} dimColor={hero.muted} />
            <Text style={dash.heroSub} numberOfLines={1}>{cleanFilename(job.filename)}</Text>
          </View>
          {eta && state !== 'complete' ? (
            <View style={dash.floatChip}>
              <Text style={dash.floatBig}>{eta}</Text>
              <Text style={dash.floatSmall}>Done · {duration(job.remainingSec)} left</Text>
            </View>
          ) : null}
          <LayerBars progress={job.progress ?? 0} seed={job.filename || 'x'} />
        </>
      ) : (
        <View style={{ marginTop: 12, gap: 6, paddingBottom: 8 }}>
          <Text style={{ color: hero.text, fontSize: 30, fontWeight: '500', letterSpacing: -0.8 }}>
            {state === 'offline' ? 'Printer offline' : 'Ready to print'}
          </Text>
          <Text style={dash.heroSub}>
            {state === 'offline'
              ? offlineHint
                ? offlineHint
                : local
                ? "Can't reach the printer. Make sure it's on and this phone is on the same Wi-Fi."
                : 'The bridge cannot reach the printer. Check that it is on and connected to Wi-Fi.'
              : job.filename ? `Last job: ${cleanFilename(job.filename)}` : 'Start a print from the printer or your slicer.'}
          </Text>
        </View>
      )}
      <ProblemNote s={s} />
    </LinearGradient>
  );
}

// A row of bars like the reference chart: printed layers glow white and the
// rest stay faint. Heights come from the file name so they don't jump around.
// What the printer says went wrong (a jam, a runout...), in its own words.
export function ProblemNote({ s }: { s: PrinterStatus | null | undefined }) {
  const list = s?.connected ? s.job?.problems : null;
  if (!list?.length) return null;
  const url = list.find((p) => p.url)?.url;
  return (
    <View style={dash.problem} accessibilityRole="alert">
      <Icon name="warning" size={18} color="#b45309" />
      <View style={{ flex: 1, gap: 4 }}>
        {list.slice(0, 2).map((p, i) => <Text key={i} style={dash.problemText}>{p.text}</Text>)}
        {url ? <Text style={dash.problemLink} onPress={() => Linking.openURL(url)} suppressHighlighting>How to fix it</Text> : null}
      </View>
    </View>
  );
}

export function LayerBars({ progress, seed }: { progress: number; seed: string }) {
  const N = 44;
  const heights = useMemo(() => {
    let h = 0;
    for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return Array.from({ length: N }, (_, i) => {
      h = (h * 1103515245 + 12345) >>> 0;
      const wave = 0.55 + 0.25 * Math.sin(i / 4.5) + 0.12 * Math.sin(i / 1.7);
      return Math.max(0.18, Math.min(1, wave + ((h % 100) / 100 - 0.5) * 0.3));
    });
  }, [seed]);
  const filled = Math.round((progress / 100) * N);
  return (
    <View style={dash.bars}>
      {heights.map((v, i) => (
        <View key={i} style={{ flex: 1, height: `${v * 100}%`, borderRadius: 2, backgroundColor: i < filled ? '#ffffff' : hero.dim }} />
      ))}
    </View>
  );
}

export function HeroSkeleton() {
  const t = useTheme();
  return (
    <LinearGradient colors={heroGradient[t.scheme]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[dash.hero, t.scheme === 'dark' && dash.heroDark, { gap: 14 }]}>
      <View style={{ width: 90, height: 14, borderRadius: 7, backgroundColor: hero.chip }} />
      <View style={{ width: 160, height: 44, borderRadius: 10, backgroundColor: hero.chip }} />
      <View style={{ width: '60%', height: 12, borderRadius: 6, backgroundColor: hero.chip }} />
      <View style={{ height: 70, borderRadius: 10, backgroundColor: hero.chip }} />
    </LinearGradient>
  );
}

export function Tile({ label, value, suffix, text, sub, loading }: {
  label: string; value?: number | null; suffix?: string; text?: string; sub?: string; loading?: boolean;
}) {
  const t = useTheme();
  return (
    <Card style={{ flex: 1, gap: 8, padding: 16 }}>
      <Label>{label}</Label>
      {loading ? (
        <>
          <Skeleton w="70%" h={28} />
          <Skeleton w="50%" h={12} />
        </>
      ) : (
        <>
          {text != null ? (
            <Text style={{ color: t.text, fontSize: 28, fontWeight: '500', letterSpacing: -0.8 }}>{text}</Text>
          ) : (
            <BigNumber value={value} suffix={suffix} size={28} />
          )}
          <Text style={{ color: t.muted, fontSize: 12 }} numberOfLines={1}>{sub}</Text>
        </>
      )}
    </Card>
  );
}

export const dash = StyleSheet.create({
  problem: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', backgroundColor: '#fffbeb', borderRadius: 14, padding: 12, marginTop: 14 },
  problemText: { color: '#451a03', fontSize: 14, lineHeight: 20, fontWeight: '500' },
  problemLink: { color: '#b45309', fontSize: 14, fontWeight: '600' },
  fill: { flex: 1 },
  content: { paddingHorizontal: 16, gap: 12, paddingBottom: 32, maxWidth: 720, width: '100%', alignSelf: 'center' },
  hero: { borderRadius: 26, padding: 20, minHeight: 240, overflow: 'hidden' },
  heroDark: { borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(140,165,255,0.35)' },
  heroLabel: { color: '#fff', fontSize: 15, fontWeight: '500' },
  heroSub: { color: hero.muted, fontSize: 14, marginTop: 2 },
  chip: { backgroundColor: hero.chip, borderRadius: 13, paddingHorizontal: 10, height: 26, justifyContent: 'center' },
  chipText: { color: '#fff', fontSize: 12, fontWeight: '500' },
  floatChip: {
    position: 'absolute', right: 20, top: 66, backgroundColor: '#fff', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10,
    shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 4,
  },
  floatBig: { color: '#0b0d12', fontSize: 18, fontWeight: '600', letterSpacing: -0.4 },
  floatSmall: { color: '#8a8f98', fontSize: 11, marginTop: 1 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 74, marginTop: 18 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 12 },
  cardTitle: { fontSize: 16, fontWeight: '600', letterSpacing: -0.2 },
  camera: { width: '100%', aspectRatio: 16 / 9 },
  center: { alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', gap: 12 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  expand: { position: 'absolute', right: 10, bottom: 10, width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  iconBubble: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
