import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { router, useLocalSearchParams } from 'expo-router';

import { PillTabs, PressScale, Toggle } from '@/components/motion';
import { MoveCard } from '@/components/MoveCard';
import { ThemeToggle } from '@/components/ThemeToggle';
import { Body, Button, Card, Field, ScreenHeader } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { UpdatesCard } from '@/components/UpdatesCard';
import { SoundSetting } from '@/components/SoundSetting';
import { client, normalizeUrl } from '@/lib/api';
import { appVersion } from '@/lib/appUpdate';
import { CardHeader, SectionLabel, SETTING_COLORS, SettingsRow } from '@/components/SettingsRow';
import { UpdateComputer } from '@/components/UpdateComputer';
import { confirm } from '@/lib/confirm';
import { usePrinters } from '@/lib/printers';
import { CameraMode, ConnectionMode, useSettings } from '@/lib/settings';

export default function SettingsScreen() {
  const t = useTheme();
  const settings = useSettings();
  const [url, setUrl] = useState(settings.url);
  const [token, setToken] = useState(settings.token);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const [tab, setTab] = useState<ConnectionMode>(settings.mode);
  const { printers } = usePrinters();
  const canLocal = Platform.OS !== 'web';
  const params = useLocalSearchParams<{ advanced?: string }>();
  const [advanced, setAdvanced] = useState(params.advanced === '1');
  useEffect(() => { if (params.advanced === '1') setAdvanced(true); }, [params.advanced]);
  const paired = settings.mode === 'bridge' && !!settings.token && !!settings.api;
  const host = (u: string) => u.replace(/^https?:\/\//, '').replace(/:\d+$/, '');

  useEffect(() => { setUrl(settings.url); setToken(settings.token); }, [settings.url, settings.token]);
  useEffect(() => { setTab(settings.mode); }, [settings.mode]);

  const dirty = normalizeUrl(url) !== settings.url || token.trim() !== settings.token;

  const testAndSave = async () => {
    setTesting(true);
    setResult(null);
    try {
      const api = client({ url, token: token.trim() });
      const h = await api.health();
      if (!h?.ok) throw new Error('That address is not a Spoolink bridge.');
      await api.printers(); // checks the token
      await settings.save({ url, token });
      await settings.setConnectionMode('bridge');
      setResult({ ok: true, text: h.printerConnected ? 'Connected. The bridge can see your printers.' : 'Connected to the bridge. Add a printer below, or check that your printer is on.' });
    } catch (e: any) {
      setResult({ ok: false, text: e.message });
    } finally {
      setTesting(false);
    }
  };

  const fullySetUp = paired || (settings.mode === 'local' && !!settings.api && !!printers?.length);
  const [connOpen, setConnOpen] = useState(false);
  const showConn = !fullySetUp || connOpen;
  const connTitle = settings.mode === 'local'
    ? 'Connected on home Wi-Fi'
    : settings.via === 'home' ? 'Connected on home Wi-Fi' : settings.via === 'away' ? 'Connected from anywhere' : 'Connected';
  const connSub = settings.mode === 'local'
    ? 'Straight to your printers. Tap to change.'
    : settings.publicUrl ? 'Switches between home Wi-Fi and the internet by itself. Tap to change.'
    : settings.lanUrl ? 'Home Wi-Fi only for now. Tap to turn on away from home.'
    : `${host(settings.url)}. Tap to change.`;
  const printerNames = printers?.map((p) => p.name).join(', ');

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={{ backgroundColor: t.background }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <ScreenHeader eyebrow="Connection, printers and app" title="Settings" />

        <SectionLabel>Connection</SectionLabel>
        {!showConn ? (
          <SettingsRow
            icon={settings.mode === 'local' || settings.via === 'home' ? 'wifi' : 'globe'}
            color={SETTING_COLORS.connection}
            title={connTitle}
            subtitle={connSub}
            onPress={() => setConnOpen(true)}
            right={<View style={[styles.dot, { backgroundColor: t.good }]} />}
          />
        ) : null}

        {showConn && canLocal && !(settings.token && (settings.lanUrl || settings.publicUrl)) ? (
          <Card>
            <CardHeader icon="wifi" color={SETTING_COLORS.connection} title="How to connect" />
            <PillTabs<ConnectionMode>
              value={tab}
              onChange={(m) => { setTab(m); if (m === 'bridge' && settings.url && settings.token) { settings.setConnectionMode('bridge'); settings.recheckRoute(); } if (m === 'local') settings.setConnectionMode('local'); }}
              options={[{ value: 'local', label: 'Home Wi-Fi only' }, { value: 'bridge', label: 'Anywhere' }]}
            />
            <Body style={{ color: t.muted, fontSize: 13, lineHeight: 19 }}>
              {tab === 'local'
                ? 'Connects straight to your printer. Nothing else to set up, but it only works while this phone is on the same Wi-Fi as the printer. Projects are kept on this phone.'
                : 'Works from anywhere through the Spoolink helper on your home computer. Projects are shared between your phones.'}
            </Body>
            {settings.api ? (
              <Text style={{ color: t.good, fontSize: 13, fontWeight: '600' }}>
                In use: {settings.mode === 'local' ? 'Home Wi-Fi' : 'Anywhere (bridge)'}
              </Text>
            ) : null}
          </Card>
        ) : null}

        {showConn && (tab === 'bridge' || !canLocal) ? (
          <Card>
            <CardHeader icon="computer" color={SETTING_COLORS.connection} title="Your computer" />
            {paired ? (
              <View style={{ gap: 8 }}>
                <View style={styles.statusLine}>
                  <View style={[styles.dot, { backgroundColor: t.good }]} />
                  <Text style={{ color: t.text, fontSize: 16, fontWeight: '600', flex: 1 }}>
                    {settings.via === 'home' ? 'Connected on home Wi-Fi' : settings.via === 'away' ? 'Connected from anywhere' : 'Connected'}
                  </Text>
                </View>
                {settings.lanUrl || settings.publicUrl ? (
                  <Body style={{ color: t.muted, fontSize: 13, lineHeight: 19 }}>
                    {settings.publicUrl
                      ? 'Uses your home Wi-Fi when you are home and switches to the internet when you leave. Nothing to change.'
                      : 'Works on your home Wi-Fi. To use it away from home, turn on "Away from home" on your computer\'s setup page, then connect again.'}
                  </Body>
                ) : (
                  <Body style={{ color: t.muted, fontSize: 13 }}>{host(settings.url)}</Body>
                )}
                <UpdateComputer />
                <Button title="Connect again" icon="qr" kind="secondary" onPress={() => router.push('/pair')} />
              </View>
            ) : (
              <View style={{ gap: 10 }}>
                <Body style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>Open Spoolink setup on your computer, then scan its QR code or type its 6-digit code.</Body>
                <Button title="Connect to my computer" icon="computer" onPress={() => router.push('/pair')} />
              </View>
            )}
            <PressScale onPress={() => setAdvanced((v) => !v)}>
              <Text style={{ color: t.muted, fontSize: 13, paddingTop: 4 }}>{advanced ? 'Hide advanced' : 'Advanced: enter address and token by hand'}</Text>
            </PressScale>
            {advanced ? (
              <View style={{ gap: 12 }}>
                <Field
                  label="Bridge address"
                  value={url}
                  onChangeText={setUrl}
                  placeholder="https://my-pc.your-tailnet.ts.net"
                  keyboardType="url"
                  textContentType="URL"
                />
                <Field label="Access token" value={token} onChangeText={setToken} placeholder="From the bridge's data folder" secureTextEntry />
                <Button title={dirty || settings.mode !== 'bridge' || !settings.api ? 'Test and save' : 'Test connection'} onPress={testAndSave} busy={testing} disabled={!url.trim() || !token.trim()} />
                {settings.token && canLocal ? (
                  <Button title="Disconnect from my computer" kind="secondary" onPress={async () => {
                    if (await confirm('Disconnect from your computer?', 'This phone goes back to Home Wi-Fi only mode. Your computer keeps everything.', 'Disconnect')) {
                      await settings.forget();
                      await settings.setConnectionMode('local');
                    }
                  }} />
                ) : null}
              </View>
            ) : null}
            {result ? <Body style={{ color: result.ok ? t.good : t.bad }}>{result.text}</Body> : null}
          </Card>
        ) : null}

        {showConn && fullySetUp ? (
          <PressScale onPress={() => setConnOpen(false)}>
            <Text style={{ color: t.muted, fontSize: 13, textAlign: 'center', paddingVertical: 4 }}>Done, fold this away</Text>
          </PressScale>
        ) : null}

        {paired && canLocal && showConn ? <MoveCard /> : null}

        {settings.api && settings.mode === tab ? (
          <>
            <SectionLabel>Printing</SectionLabel>
            <SettingsRow
              icon="printer"
              color={SETTING_COLORS.printers}
              title={printers?.length ? `Printers (${printers.length})` : 'Printers'}
              subtitle={printers?.length ? printerNames : 'Add your first printer'}
              onPress={() => router.push('/printers')}
            />
          </>
        ) : null}

        {settings.mode === 'bridge' ? (
          <>
            <SettingsRow icon="bell" color={SETTING_COLORS.alerts} title="Alerts and print watch" subtitle="Phone alerts, camera failure check, auto-pause" onPress={() => router.push('/alerts')} />
            <SettingsRow icon="pro" color={SETTING_COLORS.pro} title="Spoolink Pro" subtitle="The slicer, and a free 3DBenchy try" onPress={() => router.push('/pro')} />
          </>
        ) : null}

        <SectionLabel>App</SectionLabel>
        <Card>
          <CardHeader
            icon={t.scheme === 'dark' ? 'moon' : 'sun'}
            color={SETTING_COLORS.look}
            title={t.scheme === 'dark' ? 'Dark mode' : 'Light mode'}
            subtitle="Tap the switch to change"
            right={<ThemeToggle />}
          />
          <View style={[styles.rowBetween, { marginTop: 4 }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: t.text, fontSize: 15, fontWeight: '500' }}>Match my phone</Text>
              <Text style={{ color: t.muted, fontSize: 13 }}>Follows your phone's dark mode setting</Text>
            </View>
            <Toggle value={settings.appearance === 'system'} onChange={(on) => settings.setAppearance(on ? 'system' : t.scheme)} />
          </View>
        </Card>

        <Card>
          <CardHeader icon="camera" color={SETTING_COLORS.camera} title="Camera" subtitle="Data saver shows a fresh still every 2 seconds instead of live video." />
          <PillTabs<CameraMode>
            value={settings.cameraMode}
            onChange={settings.setCameraMode}
            options={[{ value: 'live', label: 'Live video' }, { value: 'snapshot', label: 'Data saver' }]}
          />
        </Card>

        <SoundSetting />

        <UpdatesCard />

        {settings.api ? (
          <Button
            title="Disconnect this device"
            kind="secondary"
            onPress={async () => { if (await confirm('Disconnect?', 'This removes the saved bridge address and token from this device and switches off Home Wi-Fi mode.', 'Disconnect', true)) settings.forget(); }}
          />
        ) : null}

        <View style={{ alignItems: 'center', marginTop: 8 }}>
          <Text style={{ color: t.muted, fontSize: 12 }}>Spoolink {appVersion}</Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  statusLine: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  brandDot: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  found: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16, padding: 14 },
  content: { paddingHorizontal: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
});
