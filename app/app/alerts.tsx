// Phone alerts (straight to Spoolink, or the free ntfy app) and the camera
// failure check.
import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Image, Linking, Platform, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { PillTabs, Pill, PressScale, Toggle } from '@/components/motion';
import { Card, Empty, Icon, Label, ProgressBar } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { AlertEvent, AlertSettings, AlertsSnapshot } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { relativeDate } from '@/lib/format';
import { phoneNotifyNote, phoneNotifyOn, phoneNotifySupport, turnOffPhoneNotify, turnOnPhoneNotify } from '@/lib/phoneNotify';
import { useSettings } from '@/lib/settings';

const SENS = [{ value: '0.7', label: 'Relaxed' }, { value: '1', label: 'Normal' }, { value: '1.4', label: 'Eager' }];
const KIND_ICON = { error: 'warning', failure: 'eye', paused: 'pause', done: 'check', next: 'calendar' } as const;

function randomTopic() {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  let s = 'printer-';
  for (let i = 0; i < 12; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

export default function AlertsScreen() {
  const t = useTheme();
  const { api } = useSettings();
  const extras = api?.extras;
  const [data, setData] = useState<AlertsSnapshot | null>(null);
  const [topic, setTopic] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [testing, setTesting] = useState(false);

  const load = useCallback(async () => {
    if (!extras) return;
    try {
      const d = await extras.alerts();
      setData(d);
      setTopic((cur) => cur || d.settings.ntfyTopic);
      setError(null);
    } catch (e: any) { setError(e.message); }
  }, [extras]);

  useFocusEffect(useCallback(() => {
    load();
    const i = setInterval(load, 5000);
    return () => clearInterval(i);
  }, [load]));

  if (!extras) return <View style={{ flex: 1, backgroundColor: t.background }}><Empty title="Alerts need the bridge" body="Alerts and the camera check run on the bridge at home, so they work even when the app is closed. Connect through the bridge in Settings." /></View>;
  if (error && !data) return <View style={{ flex: 1, backgroundColor: t.background }}><Empty title="Could not load alerts" body={error.includes('404') || error.includes('not found') ? 'Update the bridge to 1.5 to get alerts.' : error} /></View>;

  const s = data?.settings;
  const change = async (patch: Partial<AlertSettings>) => {
    if (!data) return;
    setData({ ...data, settings: { ...data.settings, ...patch } });
    try { setData(await extras.updateAlerts(patch)); }
    catch (e: any) { notify('Could not save', e.message); load(); }
  };

  const saveTopic = async (value: string) => {
    const v = value.trim();
    setTopic(v);
    if (v !== s?.ntfyTopic) await change({ ntfyTopic: v });
  };

  const openNtfy = () => {
    const name = topic || s?.ntfyTopic;
    if (!name) return;
    const url = Platform.OS === 'web' ? `${s?.ntfyServer || 'https://ntfy.sh'}/${name}` : `ntfy://${(s?.ntfyServer || 'https://ntfy.sh').replace(/^https?:\/\//, '')}/${name}`;
    Linking.openURL(url).catch(() => Linking.openURL(Platform.OS === 'ios' ? 'https://apps.apple.com/app/ntfy/id1625396347' : 'https://play.google.com/store/apps/details?id=io.heckel.ntfy'));
  };

  const test = async () => {
    setTesting(true);
    try { await extras.testAlert(); notify('Test sent', 'Check ntfy for the message.'); }
    catch (e: any) { notify('Could not send', e.message); }
    finally { setTesting(false); }
  };

  const m = data?.model;

  return (
    <ScrollView
      style={{ backgroundColor: t.background }}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <Stack.Screen options={{ title: 'Alerts' }} />

      <PhoneCard extras={extras} />

      {s ? (
        <Card>
          <Label>Tell me about</Label>
          <View style={{ gap: 4 }}>
            <Row title="Printer errors and pauses" sub="Jams, runouts, a print that paused by itself" value={s.notifyErrors} onChange={(v) => change({ notifyErrors: v })} />
            <Row title="Print finished" sub="Time to clear the bed" value={s.notifyDone} onChange={(v) => change({ notifyDone: v })} />
            <Row title="Possible failure" sub="When the camera check gets worried" value={s.notifyFailures} onChange={(v) => change({ notifyFailures: v })} />
          </View>
        </Card>
      ) : null}

      <Card>
        <Label>ntfy app (optional)</Label>
        <Text style={{ color: t.muted, fontSize: 13, lineHeight: 19 }}>
          If you also use the free ntfy app, alerts can go there too. Pick a private topic name and subscribe to the same name in ntfy.
        </Text>
        <View style={[styles.topicRow, { borderColor: t.border }]}>
          <TextInput
            value={topic}
            onChangeText={setTopic}
            onEndEditing={(e) => saveTopic(e.nativeEvent.text)}
            onBlur={() => saveTopic(topic)}
            placeholder="Topic name"
            placeholderTextColor={t.muted}
            autoCapitalize="none"
            autoCorrect={false}
            style={{ flex: 1, minWidth: 0, color: t.text, fontSize: 15, paddingVertical: 10 }}
          />
          <Pill small kind="soft" title="Make one" onPress={() => saveTopic(randomTopic())} />
        </View>
        <View style={styles.actions}>
          <Pill title="Open in ntfy" icon="bell" onPress={openNtfy} disabled={!topic} />
          <Pill kind="soft" title="Send test" onPress={test} busy={testing} disabled={!s?.ntfyTopic} />
        </View>
      </Card>

      <Card>
        <Label>Camera failure check</Label>
        <Text style={{ color: t.muted, fontSize: 13, lineHeight: 19 }}>
          While a print runs, the bridge checks the camera every {s?.intervalSec ?? 10} seconds with an AI model trained to spot spaghetti, blobs and loose parts.
          It runs on the bridge itself, nothing is uploaded.
        </Text>
        {s ? (
          <>
            <Row title="Watch my prints" sub="Uses the bridge computer's processor" value={s.aiWatch} onChange={(v) => change({ aiWatch: v })} />
            {s.aiWatch && m ? (
              m.ready ? null : m.downloading ? (
                <View style={{ gap: 6 }}>
                  <ProgressBar value={Math.round((m.progress || 0) * 100)} />
                  <Text style={{ color: t.muted, fontSize: 12 }}>Downloading the detector (about 200 MB, once)…</Text>
                </View>
              ) : (
                <Text style={{ color: t.warn, fontSize: 13 }}>{m.reason || 'The detector will download shortly.'}</Text>
              )
            ) : null}
            <Row title="Pause when it looks failed" sub="Only when it's quite sure. You get an alert either way." value={s.autoPause} onChange={(v) => change({ autoPause: v })} disabled={!s.aiWatch} />
            <Text style={{ color: t.muted, fontSize: 13, marginTop: 4 }}>How easily it worries</Text>
            <PillTabs<string>
              value={SENS.reduce((best, o) => (Math.abs(Number(o.value) - s.sensitivity) < Math.abs(Number(best) - s.sensitivity) ? o.value : best), '1')}
              onChange={(v) => change({ sensitivity: Number(v) })}
              options={SENS}
            />
          </>
        ) : null}
      </Card>

      <Card>
        <View style={styles.rowBetween}>
          <Label>Recent alerts</Label>
          {data?.events.length ? (
            <PressScale onPress={async () => { if (await confirm('Clear alerts?', 'This removes the list and its snapshots.', 'Clear', true)) setData(await extras.clearAlerts()); }}>
              <Text style={{ color: t.muted, fontSize: 13, fontWeight: '600' }}>Clear</Text>
            </PressScale>
          ) : null}
        </View>
        {data?.events.length ? data.events.map((e) => <EventRow key={e.id} e={e} thumb={e.hasSnapshot ? extras.alertSnapshotUrl(e.id) : null} />) : (
          <Text style={{ color: t.muted, fontSize: 13 }}>Nothing yet. Errors, finished prints and camera warnings show up here.</Text>
        )}
      </Card>
    </ScrollView>
  );
}

function Row({ title, sub, value, onChange, disabled }: { title: string; sub: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const t = useTheme();
  return (
    <View style={[styles.rowBetween, { paddingVertical: 6, opacity: disabled ? 0.5 : 1 }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: t.text, fontSize: 15, fontWeight: '500' }}>{title}</Text>
        <Text style={{ color: t.muted, fontSize: 12 }}>{sub}</Text>
      </View>
      <Toggle value={value} onChange={onChange} disabled={disabled} />
    </View>
  );
}

function EventRow({ e, thumb }: { e: AlertEvent; thumb: string | null }) {
  const t = useTheme();
  const tone = e.kind === 'done' || e.kind === 'next' ? t.good : e.kind === 'error' ? t.bad : t.warn;
  return (
    <PressScale onPress={() => router.push({ pathname: '/alert/[id]', params: { id: e.id } })}>
      <View style={styles.event}>
        {thumb ? <Image source={{ uri: thumb }} style={styles.thumb} /> : (
          <View style={[styles.thumb, { backgroundColor: t.track, alignItems: 'center', justifyContent: 'center' }]}><Icon name={KIND_ICON[e.kind]} size={18} color={tone} /></View>
        )}
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={[styles.dot, { backgroundColor: tone }]} />
            <Text numberOfLines={1} style={{ color: t.text, fontSize: 14, fontWeight: '600', flex: 1 }}>{e.title}</Text>
          </View>
          <Text numberOfLines={2} style={{ color: t.muted, fontSize: 12, lineHeight: 16 }}>{e.message}</Text>
          <Text style={{ color: t.muted, fontSize: 11 }}>{relativeDate(e.at)}</Text>
        </View>
        <Icon name="chevron" size={14} color={t.muted} />
      </View>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  topicRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingLeft: 14, paddingRight: 6 },
  actions: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  event: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 },
  thumb: { width: 64, height: 48, borderRadius: 10 },
  dot: { width: 7, height: 7, borderRadius: 4 },
});

// Notifications straight to Spoolink on this phone.
function PhoneCard({ extras }: { extras: NonNullable<ReturnType<typeof useSettings>['api']>['extras'] & {} }) {
  const t = useTheme();
  const support = phoneNotifySupport();
  const [on, setOn] = useState<boolean | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    let alive = true;
    extras.pushInfo().then((i) => alive && setKey(i.publicKey)).catch(() => {});
    phoneNotifyOn(extras).then((v) => alive && setOn(v)).catch(() => alive && setOn(false));
    return () => { alive = false; };
  }, [extras]);

  const old = !key && on === false;
  const toggle = async () => {
    setBusy(true);
    try {
      if (on) { await turnOffPhoneNotify(extras); setOn(false); }
      else { await turnOnPhoneNotify(extras, key); setOn(true); }
    } catch (e: any) { notify('Notifications', e.message); }
    finally { setBusy(false); }
  };
  const test = async () => {
    setTesting(true);
    try {
      if (Platform.OS === 'web') await extras.pushTest();
      else await extras.testAlert().catch(() => {});
      notify('Test sent', Platform.OS === 'web' ? 'A notification should appear in a few seconds.' : 'It shows up within 30 seconds while Spoolink is open.');
    } catch (e: any) { notify('Could not send', e.message); }
    finally { setTesting(false); }
  };

  return (
    <Card>
      <Label>Notifications on this phone</Label>
      <Text style={{ color: t.muted, fontSize: 13, lineHeight: 19 }}>
        {support.ok ? `Spoolink tells you when a printer jams, runs out, pauses by itself or finishes. ${phoneNotifyNote}` : support.reason}
      </Text>
      {support.ok ? (
        <View style={styles.actions}>
          <Pill title={on ? 'Turn off' : 'Turn on notifications'} kind={on ? 'soft' : undefined} icon="bell" onPress={toggle} busy={busy} disabled={on === null || (Platform.OS === 'web' && !key)} />
          {on ? <Pill kind="soft" title="Send test" onPress={test} busy={testing} /> : null}
        </View>
      ) : null}
      {support.ok && old && Platform.OS === 'web' ? <Text style={{ color: t.warn, fontSize: 13 }}>Update Spoolink on your computer to turn this on.</Text> : null}
      {on ? <Text style={{ color: t.good, fontSize: 13 }}>On for this phone.</Text> : null}
    </Card>
  );
}
