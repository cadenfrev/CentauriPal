import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { HistoryRow } from '@/components/HistoryRow';
import { FadeIn, HoldButton, Pill, PillTabs, PressScale, Skeleton, Toggle } from '@/components/motion';
import { dash as styles, HeroCard, HeroSkeleton, Tile } from '@/components/dashboard';
import { QueueNext } from '@/components/QueueNext';
import { ShareLive } from '@/components/ShareLive';
import { Card, Empty, Icon, ScreenHeader } from '@/components/ui';
import { WebFrame } from '@/components/WebFrame';
import { useTheme } from '@/constants/Colors';
import { BRAND_LABEL, HistoryItem } from '@/lib/api';
import { printAgain } from '@/lib/history';
import { WatchCard } from '@/components/WatchCard';
import { notify } from '@/lib/confirm';
import { duration } from '@/lib/format';
import { usePrinter } from '@/lib/printers';
import { CameraMode, useSettings } from '@/lib/settings';
import { useWebSource } from '@/lib/useWebSource';

// Everything about one printer: big progress card, camera, temperatures,
// recent prints and controls.
export default function PrinterScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api: conn, cameraMode, setCameraMode } = useSettings();
  const { client: api, info, status, error, live, reload, loading } = usePrinter(id);
  const refresh = async () => {
    if (!api) return;
    try { await api.status(); } catch {}
    await reload();
  };
  const isBambu = info?.brand === 'bambu';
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

  if (!api || !conn || (!info && !loading)) {
    return (
      <View style={[styles.fill, { backgroundColor: t.background, paddingHorizontal: 20 }]}>
        <Stack.Screen options={{ title: 'Printer' }} />
        <Empty title="Printer not found" body="It may have been removed. Go back to see all your printers.">
          <Pill title="All printers" icon="printer" onPress={() => router.replace('/')} style={{ marginTop: 8 }} />
        </Empty>
      </View>
    );
  }

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      const r: any = await fn();
      await refresh();
      if (r && typeof r.note === 'string') notify('Sent to the printer', r.note);
      // Bambu printers silently ignore commands unless Developer mode is on.
      if (isBambu && key !== 'light') setTimeout(reload, 2500);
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
      <Stack.Screen options={{ title: '', headerRight: () => info ? <PressScale onPress={() => router.push({ pathname: '/printers/add', params: { id: info.id } })} accessibilityLabel="Edit printer"><Icon name="gear" size={20} color={t.text} /></PressScale> : null }} />
      <ScreenHeader
        eyebrow={info ? `${BRAND_LABEL[info.brand]} ${info.model} · ${info.ip}${s?.printer.firmware ? ` · ${s.printer.firmware}` : ''}` : ' '}
        title={info?.name || ' '}
        right={headerAction}
        noInset
      />

      {error && !s ? (
        <Card>
          <Text style={{ color: t.bad, fontSize: 15, fontWeight: '600' }}>{conn.kind === 'local' ? "Can't reach the printer" : "Can't reach the bridge"}</Text>
          <Text style={{ color: t.muted, fontSize: 14 }}>{error}</Text>
        </Card>
      ) : null}

      {s ? <FadeIn><HeroCard s={s} live={live} local={conn.kind === 'local'} offlineHint={isBambu ? 'The bridge cannot reach this printer. Check that it is on, on Wi-Fi, and that the access code is still right (it changes if you reset LAN mode).' : undefined} /></FadeIn> : <HeroSkeleton />}

      {conn.kind === 'bridge' && id ? <QueueNext printerId={String(id)} /> : null}

      <Card style={{ padding: 0, overflow: 'hidden', gap: 0 }}>
        <View style={styles.cardHead}>
          <Text style={[styles.cardTitle, { color: t.text }]}>Camera</Text>
          {conn.kind === 'bridge' ? (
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
              <Pressable style={StyleSheet.absoluteFill} onPress={() => router.push({ pathname: '/camera', params: { printer: id } })} accessibilityLabel="Open camera fullscreen" />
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

      {conn.kind === 'bridge' && info ? <WatchCard printerId={info.id} state={s?.state} /> : null}

      <View style={styles.grid}>
        <Tile label="Nozzle" value={s?.temps.nozzle} suffix="°" sub={s?.temps.nozzleTarget ? `Target ${Math.round(s.temps.nozzleTarget)}°` : 'Off'} loading={!s} />
        <Tile label="Bed" value={s?.temps.bed} suffix="°" sub={s?.temps.bedTarget ? `Target ${Math.round(s.temps.bedTarget)}°` : 'Off'} loading={!s} />
      </View>
      <View style={styles.grid}>
        {isBambu ? (
          <Tile label="Part fan" text={s?.fans.model != null ? `${s.fans.model}%` : '–'} sub={s?.job.layer != null ? `Layer ${s.job.layer}/${s.job.totalLayers ?? '?'}` : ' '} loading={!s} />
        ) : (
          <Tile label="Chamber" value={s?.temps.chamber} suffix="°" sub={s?.fans.box != null ? `Chamber fan ${s.fans.box}%` : ' '} loading={!s} />
        )}
        <Tile label="Elapsed" text={duration(s?.job.elapsedSec)} sub={s?.printSpeedPct != null ? `Speed ${s.printSpeedPct}%` : ' '} loading={!s} />
      </View>

      <Card>
        <View style={styles.rowBetween}>
          <Text style={[styles.cardTitle, { color: t.text }]}>Recent prints</Text>
          <PressScale onPress={() => router.push({ pathname: '/history', params: { printer: id } })}>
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
            <Text style={{ color: t.muted, fontSize: 13 }}>{isBambu ? 'Prints show up here once the bridge has seen them finish.' : 'Shows up when the printer is online.'}</Text>
          )
        ) : recent.length ? (
          recent.map((h) => <HistoryRow key={h.id} item={h} compact onPress={info?.capabilities.startPrint === false ? undefined : () => printAgain(api, h).then((ok) => { if (ok) refresh(); })} />)
        ) : (
          <Text style={{ color: t.muted, fontSize: 13 }}>{isBambu ? 'No prints recorded yet. The bridge logs each job it sees finish.' : 'No prints yet.'}</Text>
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
        {isBambu && info?.capabilities.controlsNeedDevMode ? (
          <Text style={{ color: t.muted, fontSize: 12, lineHeight: 17 }}>
            Bambu printers only accept pause, stop and light commands when LAN Only mode and Developer mode are on (printer screen, Settings, Network). Status and camera work either way.
          </Text>
        ) : null}
      </Card>
      {conn.kind === 'bridge' && id && info ? <ShareLive printerId={String(id)} printerName={info.name} /> : null}
    </ScrollView>
  );
}
