import { router } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { SpoolDot } from '@/components/controls';
import { FadeIn, Pill, PressScale, Skeleton } from '@/components/motion';
import { BigNumber, Card, Empty, Icon, Label, ScreenHeader } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import type { Spool } from '@/lib/api';
import { grams, reorder, spoolLabel, useFilament } from '@/lib/filamentState';
import { usePrinters } from '@/lib/printers';
import { useSettings } from '@/lib/settings';

// Every spool with what's left on it, what you've used lately, and a nudge
// to reorder when a spool runs low.
export default function FilamentScreen() {
  const t = useTheme();
  const { api } = useSettings();
  const { data, error, reload, act } = useFilament();
  const [refreshing, setRefreshing] = useState(false);
  const [showEmpty, setShowEmpty] = useState(false);

  if (!api) {
    return (
      <View style={{ flex: 1, backgroundColor: t.background, paddingHorizontal: 20 }}>
        <ScreenHeader title="Filament" />
        <Empty title="Not connected yet" body="Connect in Settings first." />
      </View>
    );
  }

  const active = data?.spools.filter((s) => s.remainingG > 0) || [];
  const empty = data?.spools.filter((s) => s.remainingG <= 0) || [];
  const low = active.filter((s) => s.remainingG <= s.lowAtG);
  const stats = data?.stats;

  return (
    <ScrollView
      style={{ backgroundColor: t.background }}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} tintColor={t.muted} onRefresh={async () => { setRefreshing(true); await reload(); setRefreshing(false); }} />}>
      <ScreenHeader
        eyebrow={stats ? `${stats.spoolCount} spool${stats.spoolCount === 1 ? '' : 's'} · ${grams(stats.onHandG)} on hand` : 'Your spools'}
        title="Filament"
        right={<Pill title="Add spool" icon="plus" kind="soft" small onPress={() => router.push({ pathname: '/spool/[id]', params: { id: 'new' } })} />}
      />

      {error && !data ? <Card><Text style={{ color: t.bad }}>{error}</Text></Card> : null}

      {[...low, ...empty.filter((s) => !s.emptiedAt || Date.now() - Date.parse(s.emptiedAt) < 30 * 86400000)].slice(0, 3).map((s) => (
        <FadeIn key={`alert-${s.id}`}>
          <Card style={{ borderWidth: 1, borderColor: s.remainingG <= 0 ? t.bad : t.warn }}>
            <View style={styles.row}>
              <SpoolDot color={s.color} size={34} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{spoolLabel(s) || 'Spool'}</Text>
                <Text style={{ color: s.remainingG <= 0 ? t.bad : t.warn, fontSize: 13, fontWeight: '600' }}>
                  {s.remainingG <= 0 ? 'Used up' : `Running low · ${grams(s.remainingG)} left`}
                </Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Pill title="Reorder" icon="cart" small onPress={() => reorder(s)} />
              <Pill title="New roll arrived" icon="plus" kind="soft" small onPress={() => act(() => api.restockSpool(s.id))} />
            </View>
          </Card>
        </FadeIn>
      ))}

      <Card>
        <View style={styles.rowBetween}>
          <View style={{ gap: 4 }}>
            <Label>Used this month</Label>
            {stats ? <BigNumber value={stats.monthG >= 1000 ? stats.monthG / 1000 : stats.monthG} decimals={stats.monthG >= 1000 ? 2 : 0} suffix={stats.monthG >= 1000 ? ' kg' : ' g'} size={34} /> : <Skeleton w={120} h={34} />}
          </View>
          {stats?.monthCost ? (
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
              <Label>Cost</Label>
              <Text style={{ color: t.text, fontSize: 22, fontWeight: '600' }}>${stats.monthCost.toFixed(2)}</Text>
            </View>
          ) : null}
        </View>
        {stats ? <WeekBars weeks={stats.weeks} /> : <Skeleton w="100%" h={90} />}
        {stats?.byMaterial.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {stats.byMaterial.map((m) => (
              <View key={m.material} style={[styles.chip, { backgroundColor: t.track }]}>
                <Text style={{ color: t.text, fontSize: 12, fontWeight: '600' }}>{m.material}</Text>
                <Text style={{ color: t.muted, fontSize: 12 }}>{grams(m.grams)}</Text>
              </View>
            ))}
          </View>
        ) : null}
        <Text style={{ color: t.muted, fontSize: 12 }}>Last 8 weeks. Log filament from the Calendar or a spool's page.</Text>
      </Card>

      {data == null && !error ? [0, 1].map((i) => <Card key={i}><Skeleton w="60%" h={16} /><Skeleton w="100%" h={8} /></Card>) : null}

      {data && !data.spools.length ? (
        <Empty title="No spools yet" body="Add the filament you have. Then log what each print uses and the app tells you when to reorder.">
          <Pill title="Add spool" icon="plus" onPress={() => router.push({ pathname: '/spool/[id]', params: { id: 'new' } })} style={{ marginTop: 8 }} />
        </Empty>
      ) : null}

      {active.map((s) => <FadeIn key={s.id}><SpoolCard s={s} /></FadeIn>)}

      {empty.length ? (
        <PressScale onPress={() => setShowEmpty((v) => !v)}>
          <View style={[styles.rowBetween, { paddingHorizontal: 6, paddingVertical: 8 }]}>
            <Text style={{ color: t.muted, fontSize: 14, fontWeight: '600' }}>Used up ({empty.length})</Text>
            <Text style={{ color: t.muted, fontSize: 13 }}>{showEmpty ? 'Hide' : 'Show'}</Text>
          </View>
        </PressScale>
      ) : null}
      {showEmpty ? empty.map((s) => <SpoolCard key={s.id} s={s} />) : null}
    </ScrollView>
  );
}

function SpoolCard({ s }: { s: Spool }) {
  const t = useTheme();
  const { printers } = usePrinters();
  const pct = Math.max(0, Math.min(100, (s.remainingG / s.totalG) * 100));
  const low = s.remainingG > 0 && s.remainingG <= s.lowAtG;
  const loadedOn = s.printerId ? printers?.find((p) => p.id === s.printerId) : null;
  return (
    <PressScale onPress={() => router.push({ pathname: '/spool/[id]', params: { id: s.id } })}>
      <Card style={{ opacity: s.remainingG <= 0 ? 0.6 : 1 }}>
        <View style={styles.row}>
          <SpoolDot color={s.color} size={44} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>{spoolLabel(s) || s.material}</Text>
            <Text style={{ color: t.muted, fontSize: 13 }} numberOfLines={1}>{[s.brand, loadedOn ? `On ${loadedOn.name}` : null].filter(Boolean).join(' · ') || ' '}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ color: low ? t.warn : t.text, fontSize: 18, fontWeight: '600' }}>{grams(s.remainingG)}</Text>
            <Text style={{ color: t.muted, fontSize: 12 }}>of {grams(s.totalG)}</Text>
          </View>
        </View>
        <View style={[styles.track, { backgroundColor: t.track }]}>
          <View style={[styles.fill, { width: `${pct}%`, backgroundColor: low ? t.warn : s.color.toLowerCase() === '#f2f2f2' || s.color.toLowerCase() === '#ffffff' ? t.muted : s.color }]} />
        </View>
      </Card>
    </PressScale>
  );
}

function WeekBars({ weeks }: { weeks: { start: string; grams: number }[] }) {
  const t = useTheme();
  const max = Math.max(50, ...weeks.map((w) => w.grams));
  return (
    <View style={{ gap: 6 }}>
      <View style={styles.bars}>
        {weeks.map((w, i) => (
          <View key={w.start} style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end', height: '100%', gap: 4 }}>
            {w.grams ? <Text style={{ color: t.muted, fontSize: 10 }}>{Math.round(w.grams)}</Text> : null}
            <View style={{ width: '70%', height: `${Math.max(3, (w.grams / max) * 78)}%`, borderRadius: 6, backgroundColor: i === weeks.length - 1 ? t.tint : t.scheme === 'dark' ? '#2a2e37' : '#d9dde4' }} />
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row' }}>
        {weeks.map((w, i) => (
          <Text key={w.start} style={{ flex: 1, textAlign: 'center', color: t.muted, fontSize: 10 }}>
            {i === weeks.length - 1 ? 'Now' : new Date(w.start + 'T12:00:00').toLocaleDateString([], { month: 'numeric', day: 'numeric' })}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chip: { flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: 10, height: 28, borderRadius: 14 },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', height: 96 },
});
