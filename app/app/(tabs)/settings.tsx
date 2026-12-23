import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { router, useLocalSearchParams } from 'expo-router';

import { PillTabs, PressScale, Toggle } from '@/components/motion';
import { MoveCard } from '@/components/MoveCard';
import { ThemeToggle } from '@/components/ThemeToggle';
import { Body, Button, Card, Field, Icon, Label, ScreenHeader } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { UpdatesCard } from '@/components/UpdatesCard';
import { SoundSetting } from '@/components/SoundSetting';
import { BRAND_LABEL, client, normalizeUrl } from '@/lib/api';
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

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={{ backgroundColor: t.background }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <ScreenHeader eyebrow="Connection, look and camera" title="Settings" />
        {canLocal && !(settings.token && (settings.lanUrl || settings.publicUrl)) ? (
          <Card>
            <Label>How to connect</Label>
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

        {tab === 'bridge' || !canLocal ? (
          <Card>
            <Label>Your computer</Label>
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

        {paired && canLocal ? <MoveCard /> : null}

        {settings.api && settings.mode === tab ? (
          <Card>
            <Label>Printers</Label>
            {printers?.map((p) => (
              <PressScale key={p.id} onPress={() => router.push({ pathname: '/printers/add', params: { id: p.id } })}>
                <View style={[styles.found, { backgroundColor: t.track }]}>
                  <View style={[styles.brandDot, { backgroundColor: p.brand === 'bambu' ? '#00ae42' : t.tint }]}>
                    <Icon name="printer" size={15} color="#fff" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{p.name}</Text>
                    <Text style={{ color: t.muted, fontSize: 12 }}>{BRAND_LABEL[p.brand]} {p.model} · {p.ip}</Text>
                  </View>
                  <Icon name="chevron" size={14} color={t.muted} />
                </View>
              </PressScale>
            ))}
            {printers && !printers.length ? (
              <Body style={{ color: t.muted, fontSize: 13 }}>
                {settings.mode === 'local' ? 'Search your Wi-Fi to find your printer.' : 'The bridge has no printers yet.'}
              </Body>
            ) : null}
            <Button title="Add printer" icon="plus" kind={printers?.length ? 'secondary' : 'primary'} onPress={() => router.push('/printers/add')} />
            {settings.mode === 'local' ? (
              <Body style={{ color: t.muted, fontSize: 12, lineHeight: 17 }}>Home Wi-Fi mode talks to Elegoo and Bambu Lab printers directly. Away from home, use Anywhere mode with the bridge.</Body>
            ) : null}
          </Card>
        ) : null}

        <UpdatesCard />

        <SoundSetting />

        {settings.mode === 'bridge' ? (
          <PressScale onPress={() => router.push('/queue')}>
            <Card>
              <View style={styles.rowBetween}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}>
                  <Icon name="history" size={18} color={t.text} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>Print queue</Text>
                    <Text style={{ color: t.muted, fontSize: 13 }}>Line up prints and start each when the plate is clear</Text>
                  </View>
                </View>
                <Icon name="chevron" size={14} color={t.muted} />
              </View>
            </Card>
          </PressScale>
        ) : null}

        {settings.mode === 'bridge' ? (
          <PressScale onPress={() => router.push('/pro')}>
            <Card>
              <View style={styles.rowBetween}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}>
                  <Icon name="layers" size={18} color={t.text} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>Spoolink Pro</Text>
                    <Text style={{ color: t.muted, fontSize: 13 }}>The slicer, and a free 3DBenchy try</Text>
                  </View>
                </View>
                <Icon name="chevron" size={14} color={t.muted} />
              </View>
            </Card>
          </PressScale>
        ) : null}

        {settings.mode === 'bridge' ? (
          <PressScale onPress={() => router.push('/alerts')}>
            <Card>
              <View style={styles.rowBetween}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}>
                  <Icon name="bell" size={18} color={t.text} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>Alerts and print watch</Text>
                    <Text style={{ color: t.muted, fontSize: 13 }}>Phone alerts, camera failure check, auto-pause</Text>
                  </View>
                </View>
                <Icon name="chevron" size={14} color={t.muted} />
              </View>
            </Card>
          </PressScale>
        ) : null}

        <Card>
          <Label>Appearance</Label>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>{t.scheme === 'dark' ? 'Dark mode' : 'Light mode'}</Text>
              <Text style={{ color: t.muted, fontSize: 13 }}>Tap the switch to change</Text>
            </View>
            <ThemeToggle />
          </View>
          <View style={[styles.rowBetween, { marginTop: 4 }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: t.text, fontSize: 15, fontWeight: '500' }}>Match my phone</Text>
              <Text style={{ color: t.muted, fontSize: 13 }}>Follows your phone's dark mode setting</Text>
            </View>
            <Toggle value={settings.appearance === 'system'} onChange={(on) => settings.setAppearance(on ? 'system' : t.scheme)} />
          </View>
        </Card>

        <Card>
          <Label>Camera</Label>
          <PillTabs<CameraMode>
            value={settings.cameraMode}
            onChange={settings.setCameraMode}
            options={[{ value: 'live', label: 'Live video' }, { value: 'snapshot', label: 'Data saver' }]}
          />
          <Body style={{ color: t.muted, fontSize: 13 }}>
            Data saver shows a fresh still every 2 seconds instead of live video, which uses much less mobile data.
          </Body>
        </Card>

        {tab === 'bridge' ? (
          <Card>
            <Label>Viewing from anywhere</Label>
            <Body style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>
              The bridge runs on a computer at home next to your printer. To reach it away from home, use its Tailscale address
              (install Tailscale on this phone and sign in with the same account) or your Cloudflare Tunnel address. See the README for setup.
            </Body>
          </Card>
        ) : null}

        {settings.api ? (
          <Button
            title="Disconnect this device"
            kind="secondary"
            onPress={async () => { if (await confirm('Disconnect?', 'This removes the saved bridge address and token from this device and switches off Home Wi-Fi mode.', 'Disconnect', true)) settings.forget(); }}
          />
        ) : null}

        <View style={{ alignItems: 'center', marginTop: 8 }}>
          <Text style={{ color: t.muted, fontSize: 12 }}>Spoolink 1.7.0</Text>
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
