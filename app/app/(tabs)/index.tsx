import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { HistoryRow } from '@/components/HistoryRow';
import { FadeIn, HoldButton, Pill, PillTabs, PressScale, Skeleton, Toggle } from '@/components/motion';
import { BigNumber, Card, Empty, Icon, Label, ScreenHeader } from '@/components/ui';
import { WebFrame } from '@/components/WebFrame';
import { hero, heroGradient, useTheme } from '@/constants/Colors';
import { HistoryItem, PrinterStatus, useLiveStatus } from '@/lib/api';
import { printAgain } from '@/lib/history';
import { notify } from '@/lib/confirm';
import { cleanFilename, duration, finishTime } from '@/lib/format';
import { CameraMode, useSettings } from '@/lib/settings';
import { useWebSource } from '@/lib/useWebSource';

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export default function PrinterScreen() {
  const t = useTheme();
  const { api, cameraMode, setCameraMode } = useSettings();
  const { status, error, live, refresh } = useLiveStatus(api);
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [cameraKey, setCameraKey] = useState(0);
  const online = !!status?.connected;
  const [recent, setRecent] = useState<HistoryItem[] | null>(null);
  const loadRecent = useCallback(async () => {
    if (!api) return;
    try { setRecent((await api.history()).slice(0, 3)); } catch { /* printer offline: keep the last list */ }
  }, [api]);
  // Refresh the list when the printer comes online and whenever a job ends.
  const jobState = status?.connected ? status.state : 'offline';
  useEffect(() => { if (jobState !== 'offline') loadRecent(); }, [jobState, loadRecent]);
  const camera = useWebSource(api && online ? () => api.cameraSource(cameraMode) : null, [api, online, cameraMode, cameraKey]);

  if (!api) {
    return (
      <View style={[styles.fill, { backgroundColor: t.background, paddingHorizontal: 20 }]}>
        <ScreenHeader eyebrow="Centauri Anywhere" title="Connect your printer" />
        <Empty title="Not connected yet" body="Find your printer on your home Wi-Fi, or connect to your bridge to watch it from anywhere.">
          <Pill title="Open Settings" icon="gear" onPress={() => router.push('/settings')} style={{ marginTop: 8 }} />
        </Empty>
      </View>
    );
  }

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
      await refresh();
    } catch (e: any) {
      notify('Something went wrong', e.message);
    } finally {
      setBusy(null);
    }
  };

  const s = status;
  const state = s ? (s.connected ? s.state : 'offline') : 'loading';
  const active = ['printing', 'preparing', 'pausing', 'paused'].includes(state);
  const paused = state === 'paused' || state === 'pausing';

  const headerAction = s?.connected && active ? (
    paused
      ? <Pill title="Resume" icon="play" busy={busy === 'resume'} onPress={() => run('resume', () => api.resume())} />
      : <Pill title="Pause" icon="pause" busy={busy === 'pause'} onPress={() => run('pause', () => api.pause())} />
  ) : null;

  return (
    <ScrollView
      style={{ backgroundColor: t.background }}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={t.muted}
          onRefresh={async () => {
            setRefreshing(true);
            setCameraKey((k) => k + 1);
            await Promise.all([refresh(), loadRecent()]);
            setRefreshing(false);
          }}
        />
      }>
      <ScreenHeader
        eyebrow={s ? `${s.printer.name}${s.printer.firmware ? ` · ${s.printer.firmware}` : ''}` : 'Your printer, from anywhere'}
        title={greeting()}
        right={headerAction}
      />

      {error && !s ? (
        <Card>
          <Text style={{ color: t.bad, fontSize: 15, fontWeight: '600' }}>Can't reach the bridge</Text>
          <Text style={{ color: t.muted, fontSize: 14 }}>{error}</Text>
        </Card>
      ) : null}

      {s ? <FadeIn><HeroCard s={s} live={live} local={api.kind === 'local'} /></FadeIn> : <HeroSkeleton />}

      <Card style={{ padding: 0, overflow: 'hidden', gap: 0 }}>
        <View style={styles.cardHead}>
          <Text style={[styles.cardTitle, { color: t.text }]}>Camera</Text>
          {api.kind === 'bridge' ? (
            <PillTabs<CameraMode>
              value={cameraMode}
              onChange={setCameraMode}
              options={[{ value: 'live', label: 'Live' }, { value: 'snapshot', label: 'Data saver' }]}
            />
          ) : (
            <Text style={{ color: t.muted, fontSize: 13 }}>Home Wi-Fi</Text>
          )}
        </View>
        <View style={[styles.camera, { backgroundColor: '#000' }]}>
          {s?.connected ? (
            <>
              <WebFrame key={`${cameraKey}-${cameraMode}`} source={camera} style={StyleSheet.absoluteFill} interactive={false} />
              <Pressable style={StyleSheet.absoluteFill} onPress={() => router.push('/camera')} accessibilityLabel="Open camera fullscreen" />
              <View style={styles.expand} pointerEvents="none">
                <Icon name="expand" size={14} color="#fff" />
              </View>
            </>
          ) : (
            <View style={[StyleSheet.absoluteFill, styles.center]}>
              <Icon name="camera" size={30} color="#5f6368" />
              <Text style={{ color: '#9aa0a6', marginTop: 8 }}>{s ? 'Printer is offline' : 'Connecting…'}</Text>
            </View>
          )}
        </View>
      </Card>

      <View style={styles.grid}>
        <Tile label="Nozzle" value={s?.temps.nozzle} suffix="°" sub={s?.temps.nozzleTarget ? `Target ${Math.round(s.temps.nozzleTarget)}°` : 'Off'} loading={!s} />
        <Tile label="Bed" value={s?.temps.bed} suffix="°" sub={s?.temps.bedTarget ? `Target ${Math.round(s.temps.bedTarget)}°` : 'Off'} loading={!s} />
      </View>
      <View style={styles.grid}>
        <Tile label="Chamber" value={s?.temps.chamber} suffix="°" sub={s?.fans.box != null ? `Chamber fan ${s.fans.box}%` : ' '} loading={!s} />
        <Tile label="Elapsed" text={duration(s?.job.elapsedSec)} sub={s?.printSpeedPct != null ? `Speed ${s.printSpeedPct}%` : ' '} loading={!s} />
      </View>

      <Card>
        <View style={styles.rowBetween}>
          <Text style={[styles.cardTitle, { color: t.text }]}>Recent prints</Text>
          <PressScale onPress={() => router.push('/history')}>
            <Text style={{ color: t.muted, fontSize: 13, fontWeight: '600' }}>See all</Text>
          </PressScale>
        </View>
        {recent == null ? (
          s?.connected ? (
            [0, 1].map((i) => (
              <View key={i} style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                <Skeleton w={48} h={48} r={14} />
                <View style={{ flex: 1, gap: 8 }}><Skeleton w="60%" h={13} /><Skeleton w="40%" h={10} /></View>
              </View>
            ))
          ) : (
            <Text style={{ color: t.muted, fontSize: 13 }}>Shows up when the printer is online.</Text>
          )
        ) : recent.length ? (
          recent.map((h) => <HistoryRow key={h.id} item={h} compact onPress={() => printAgain(api, h).then((ok) => { if (ok) refresh(); })} />)
        ) : (
          <Text style={{ color: t.muted, fontSize: 13 }}>No prints yet.</Text>
        )}
      </Card>

      <Card>
        <View style={styles.rowBetween}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}>
            <View style={[styles.iconBubble, { backgroundColor: t.track }]}>
              <Icon name="light" size={16} color={s?.lightOn ? t.warn : t.muted} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.cardTitle, { color: t.text }]}>Chamber light</Text>
              <Text style={{ color: t.muted, fontSize: 13 }}>Helps the camera at night</Text>
            </View>
          </View>
          <Toggle
            value={!!s?.lightOn}
            disabled={!s?.connected || busy === 'light'}
            onChange={(on) => run('light', () => api.setLight(on))}
          />
        </View>
        {active && s?.connected ? (
          <View style={{ gap: 8, marginTop: 6 }}>
            <HoldButton title="Hold to stop print" holdingTitle="Keep holding to stop…" onConfirm={() => run('stop', () => api.stop())} />
            <Text style={{ color: t.muted, fontSize: 12, textAlign: 'center' }}>Stopping cancels the job. It can't be resumed.</Text>
          </View>
        ) : null}
      </Card>
    </ScrollView>
  );
}

function HeroCard({ s, live, local }: { s: PrinterStatus; live: boolean; local: boolean }) {
  const t = useTheme();
  const state = s.connected ? s.state : 'offline';
  const job = s.job;
  const working = ['printing', 'preparing', 'pausing', 'paused', 'complete'].includes(state);
  const eta = finishTime(job.remainingSec);
  const dot = state === 'offline' ? t.bad : state === 'paused' || state === 'pausing' ? '#fbbf24' : state === 'complete' ? '#4ade80' : '#ffffff';

  return (
    <LinearGradient colors={heroGradient[t.scheme]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.hero, t.scheme === 'dark' && styles.heroDark]}>
      <View style={styles.rowBetween}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={[styles.dot, { backgroundColor: dot }]} />
          <Text style={styles.heroLabel}>{s.connected ? s.stateLabel : 'Offline'}</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {job.layer != null && working ? (
            <View style={styles.chip}><Text style={styles.chipText}>Layer {job.layer}/{job.totalLayers ?? '?'}</Text></View>
          ) : null}
          <View style={styles.chip}><Text style={styles.chipText}>{live ? '● Live' : local ? 'Connecting' : 'Polling'}</Text></View>
        </View>
      </View>

      {working ? (
        <>
          <View style={{ marginTop: 8 }}>
            <BigNumber value={job.progress ?? 0} decimals={state === "complete" || Number.isInteger(job.progress ?? 0) ? 0 : 1} suffix="%" size={46} color={hero.text} dimColor={hero.muted} />
            <Text style={styles.heroSub} numberOfLines={1}>{cleanFilename(job.filename)}</Text>
          </View>
          {eta && state !== 'complete' ? (
            <View style={styles.floatChip}>
              <Text style={styles.floatBig}>{eta}</Text>
              <Text style={styles.floatSmall}>Done · {duration(job.remainingSec)} left</Text>
            </View>
          ) : null}
          <LayerBars progress={job.progress ?? 0} seed={job.filename || 'x'} />
        </>
      ) : (
        <View style={{ marginTop: 12, gap: 6, paddingBottom: 8 }}>
          <Text style={{ color: hero.text, fontSize: 30, fontWeight: '500', letterSpacing: -0.8 }}>
            {state === 'offline' ? 'Printer offline' : 'Ready to print'}
          </Text>
          <Text style={styles.heroSub}>
            {state === 'offline'
              ? local
                ? "Can't reach the printer. Make sure it's on and this phone is on the same Wi-Fi."
                : 'The bridge cannot reach the printer. Check that it is on and connected to Wi-Fi.'
              : job.filename ? `Last job: ${cleanFilename(job.filename)}` : 'Start a print from the printer or your slicer.'}
          </Text>
        </View>
      )}
    </LinearGradient>
  );
}

// A row of bars like the reference chart: printed layers glow white and the
// rest stay faint. Heights come from the file name so they don't jump around.
function LayerBars({ progress, seed }: { progress: number; seed: string }) {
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
    <View style={styles.bars}>
      {heights.map((v, i) => (
        <View key={i} style={{ flex: 1, height: `${v * 100}%`, borderRadius: 2, backgroundColor: i < filled ? '#ffffff' : hero.dim }} />
      ))}
    </View>
  );
}

function HeroSkeleton() {
  const t = useTheme();
  return (
    <LinearGradient colors={heroGradient[t.scheme]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.hero, t.scheme === 'dark' && styles.heroDark, { gap: 14 }]}>
      <View style={{ width: 90, height: 14, borderRadius: 7, backgroundColor: hero.chip }} />
      <View style={{ width: 160, height: 44, borderRadius: 10, backgroundColor: hero.chip }} />
      <View style={{ width: '60%', height: 12, borderRadius: 6, backgroundColor: hero.chip }} />
      <View style={{ height: 70, borderRadius: 10, backgroundColor: hero.chip }} />
    </LinearGradient>
  );
}

function Tile({ label, value, suffix, text, sub, loading }: {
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

const styles = StyleSheet.create({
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
