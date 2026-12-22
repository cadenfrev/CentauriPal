import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AwayLink } from '@/components/AwayLink';
import { dash, ProblemNote } from '@/components/dashboard';
import { FadeIn, Pill, PillTabs, PressScale, Skeleton } from '@/components/motion';
import { BigNumber, Card, Empty, Icon, ScreenHeader } from '@/components/ui';
import { ThemeToggle } from '@/components/ThemeToggle';
import { WebFrame } from '@/components/WebFrame';
import { hero, heroGradient, useTheme } from '@/constants/Colors';
import { BRAND_LABEL, PrinterEntry, PrinterStatus } from '@/lib/api';
import { cleanFilename, duration, finishTime, temp } from '@/lib/format';
import { usePrinters } from '@/lib/printers';
import { CameraMode, useSettings } from '@/lib/settings';
import { useWebSource } from '@/lib/useWebSource';

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

const ACTIVE = ['printing', 'preparing', 'pausing', 'paused'];

// Home: a summary card with live camera for every printer. Tap a card for
// that printer's full stats and controls.
export default function HomeScreen() {
  const t = useTheme();
  const { api, cameraMode, setCameraMode } = useSettings();
  const { printers, statuses, error, reload } = usePrinters();
  const [refreshing, setRefreshing] = useState(false);
  const [cameraKey, setCameraKey] = useState(0);

  if (!api) {
    return (
      <View style={{ flex: 1, backgroundColor: t.background, paddingHorizontal: 20 }}>
        <ScreenHeader eyebrow="Spoolink" title="Connect your printers" />
        <Empty title="Not connected yet" body="Connect to the Spoolink helper on your computer to watch your printers from anywhere.">
          <Pill title="Connect to my computer" icon="computer" onPress={() => router.push('/pair')} style={{ marginTop: 8 }} />
          {Platform.OS !== 'web' ? (
            <Pill title="Home Wi-Fi only, no computer" icon="wifi" kind="soft" onPress={() => router.push('/settings')} style={{ marginTop: 4 }} />
          ) : null}
        </Empty>
      </View>
    );
  }

  const list = printers || [];
  const printing = list.filter((p) => ACTIVE.includes(statuses[p.id]?.state)).length;
  const eyebrow = printers == null
    ? 'Your printers, from anywhere'
    : list.length === 0
    ? 'No printers yet'
    : printing
    ? `${printing} of ${list.length} printing`
    : `${list.length} printer${list.length === 1 ? '' : 's'} · all idle`;

  return (
    <ScrollView
      style={{ backgroundColor: t.background }}
      contentContainerStyle={dash.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={t.muted}
          onRefresh={async () => {
            setRefreshing(true);
            setCameraKey((k) => k + 1);
            await reload();
            setRefreshing(false);
          }}
        />
      }>
      <ScreenHeader
        eyebrow={eyebrow}
        title={greeting()}
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <ThemeToggle size="sm" />
            <Pill title="Add" icon="plus" kind="soft" small onPress={() => router.push('/printers/add')} />
          </View>
        }
      />
      <AwayLink />

      {error && printers == null ? (
        <Card>
          <Text style={{ color: t.bad, fontSize: 15, fontWeight: '600' }}>{api.kind === 'local' ? "Can't load your printers" : "Can't reach the bridge"}</Text>
          <Text style={{ color: t.muted, fontSize: 14 }}>{error}</Text>
        </Card>
      ) : null}

      {list.length > 0 && api.kind === 'bridge' ? (
        <View style={styles.cameraMode}>
          <Text style={{ color: t.muted, fontSize: 13 }}>Cameras</Text>
          <PillTabs<CameraMode>
            value={cameraMode}
            onChange={setCameraMode}
            options={[{ value: 'live', label: 'Live' }, { value: 'snapshot', label: 'Data saver' }]}
          />
        </View>
      ) : null}

      {printers == null && !error ? <SummarySkeleton /> : null}

      {list.map((p) => (
        <FadeIn key={p.id}>
          <PrinterSummary p={p} s={statuses[p.id] || p.status} cameraKey={cameraKey} />
        </FadeIn>
      ))}

      {printers != null && list.length === 0 ? (
        <Empty title="Add your first printer" body="Elegoo Centauri Carbon and Bambu Lab A1, P1S and P1P printers are supported.">
          <Pill title="Add printer" icon="plus" onPress={() => router.push('/printers/add')} style={{ marginTop: 8 }} />
        </Empty>
      ) : null}

      {list.length === 1 ? (
        <PressScale onPress={() => router.push('/printers/add')}>
          <View style={[styles.addRow, { borderColor: t.border }]}>
            <Icon name="plus" size={16} color={t.muted} />
            <Text style={{ color: t.muted, fontSize: 14, fontWeight: '600' }}>Add another printer</Text>
          </View>
        </PressScale>
      ) : null}
    </ScrollView>
  );
}

function PrinterSummary({ p, s, cameraKey }: { p: PrinterEntry; s: PrinterStatus | null; cameraKey: number }) {
  const t = useTheme();
  const { api, cameraMode } = useSettings();
  const online = !!s?.connected;
  const state = s ? (online ? s.state : 'offline') : 'loading';
  const working = ACTIVE.includes(state) || state === 'complete';
  const job = s?.job;
  const eta = finishTime(job?.remainingSec);
  const camera = useWebSource(api && online ? () => api.printer(p.id).cameraSource(cameraMode) : null, [api, p.id, online, cameraMode, cameraKey]);
  const dot = state === 'offline' ? t.bad : state === 'paused' || state === 'pausing' ? '#fbbf24' : state === 'complete' ? '#4ade80' : '#ffffff';
  const open = () => router.push({ pathname: '/printer/[id]', params: { id: p.id } });

  return (
    <Card style={{ padding: 0, overflow: 'hidden', gap: 0 }}>
      <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={`${p.name}, ${s?.stateLabel || 'loading'}. Open details`}>
        <LinearGradient colors={heroGradient[t.scheme]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
          <View style={dash.rowBetween}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.name} numberOfLines={1}>{p.name}</Text>
              <Text style={styles.brand} numberOfLines={1}>
                {p.name.toLowerCase().includes(p.model.toLowerCase()) ? `${BRAND_LABEL[p.brand]} · ${p.ip}` : `${BRAND_LABEL[p.brand]} ${p.model}`}
              </Text>
            </View>
            <View style={[dash.chip, { flexDirection: 'row', alignItems: 'center', gap: 6 }]}>
              <View style={[dash.dot, { backgroundColor: dot }]} />
              <Text style={dash.chipText}>{s ? (online ? s.stateLabel : 'Offline') : 'Connecting'}</Text>
            </View>
          </View>

          {working && job ? (
            <View style={styles.progressRow}>
              <View style={{ flex: 1 }}>
                <BigNumber value={job.progress ?? 0} decimals={0} suffix="%" size={38} color={hero.text} dimColor={hero.muted} />
                <Text style={dash.heroSub} numberOfLines={1}>{cleanFilename(job.filename)}</Text>
              </View>
              {eta && state !== 'complete' ? (
                <View style={styles.eta}>
                  <Text style={dash.floatBig}>{eta}</Text>
                  <Text style={dash.floatSmall}>{duration(job.remainingSec)} left</Text>
                </View>
              ) : null}
            </View>
          ) : (
            <Text style={[dash.heroSub, { marginTop: 14 }]} numberOfLines={2}>
              {state === 'offline' ? 'Not reachable right now.' : state === 'loading' ? ' ' : 'Ready to print.'}
            </Text>
          )}

          {working && job ? (
            <View style={styles.track}><View style={[styles.fill, { width: `${Math.max(2, Math.min(100, job.progress ?? 0))}%` }]} /></View>
          ) : null}
          <ProblemNote s={s} />
        </LinearGradient>
      </Pressable>

      <View style={[dash.camera, { backgroundColor: '#000' }]}>
        {online ? (
          <>
            <WebFrame key={`${cameraKey}-${cameraMode}`} source={camera} style={StyleSheet.absoluteFill} interactive={false} />
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => router.push({ pathname: '/camera', params: { printer: p.id } })}
              accessibilityLabel={`Open ${p.name} camera fullscreen`}
            />
            <View style={dash.expand} pointerEvents="none"><Icon name="expand" size={14} color="#fff" /></View>
          </>
        ) : (
          <View style={[StyleSheet.absoluteFill, dash.center]}>
            <Icon name="camera" size={26} color="#5f6368" />
            <Text style={{ color: '#9aa0a6', marginTop: 6, fontSize: 13 }}>{s ? 'Printer is offline' : 'Connecting…'}</Text>
          </View>
        )}
      </View>

      <Pressable onPress={open} accessibilityLabel={`${p.name} details`}>
        <View style={styles.stats}>
          <Stat label="Nozzle" value={temp(s?.temps.nozzle)} loading={!s} />
          <Stat label="Bed" value={temp(s?.temps.bed)} loading={!s} />
          <Stat label="Layer" value={job?.layer != null && working ? `${job.layer}/${job.totalLayers ?? '?'}` : '–'} loading={!s} />
          <View style={[styles.more, { backgroundColor: t.track }]}>
            <Icon name="chevron" size={14} color={t.text} />
          </View>
        </View>
      </Pressable>
    </Card>
  );
}

function Stat({ label, value, loading }: { label: string; value: string; loading?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ flex: 1, gap: 3 }}>
      <Text style={{ color: t.muted, fontSize: 11, fontWeight: '600', letterSpacing: 0.4, textTransform: 'uppercase' }}>{label}</Text>
      {loading ? <Skeleton w="60%" h={18} /> : <Text style={{ color: t.text, fontSize: 18, fontWeight: '600', letterSpacing: -0.3 }}>{value}</Text>}
    </View>
  );
}

function SummarySkeleton() {
  const t = useTheme();
  return (
    <Card style={{ padding: 0, overflow: 'hidden', gap: 0 }}>
      <LinearGradient colors={heroGradient[t.scheme]} style={[styles.hero, { gap: 12 }]}>
        <View style={{ width: 140, height: 18, borderRadius: 9, backgroundColor: hero.chip }} />
        <View style={{ width: 90, height: 36, borderRadius: 10, backgroundColor: hero.chip }} />
      </LinearGradient>
      <View style={[dash.camera, { backgroundColor: '#000' }]} />
      <View style={styles.stats}><Skeleton w="80%" h={30} /></View>
    </Card>
  );
}

const styles = StyleSheet.create({
  hero: { padding: 18, paddingBottom: 16 },
  name: { color: '#fff', fontSize: 20, fontWeight: '600', letterSpacing: -0.4 },
  brand: { color: hero.muted, fontSize: 13 },
  progressRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 12, marginTop: 12 },
  eta: { backgroundColor: '#fff', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, alignItems: 'flex-end' },
  track: { height: 6, borderRadius: 3, backgroundColor: hero.dim, marginTop: 14, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3, backgroundColor: '#fff' },
  stats: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, paddingVertical: 14 },
  more: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  cameraMode: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4 },
  addRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 52, borderRadius: 18, borderWidth: 1, borderStyle: 'dashed' },
});
