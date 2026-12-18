import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import * as Network from 'expo-network';

import { PillTabs, PressScale } from '@/components/motion';
import { Body, Button, Card, Field, Icon, Label, ProgressBar, ScreenHeader } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { client, normalizeUrl } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { Appearance } from '@/lib/appearance';
import { FoundPrinter, probePrinter, scanSubnet } from '@/lib/sdcp';
import { CameraMode, ConnectionMode, useSettings } from '@/lib/settings';

export default function SettingsScreen() {
  const t = useTheme();
  const settings = useSettings();
  const [url, setUrl] = useState(settings.url);
  const [token, setToken] = useState(settings.token);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const [tab, setTab] = useState<ConnectionMode>(settings.mode);
  const [ip, setIp] = useState(settings.printerIp);
  const [scan, setScan] = useState<number | null>(null);
  const [found, setFound] = useState<FoundPrinter[] | null>(null);
  const [localMsg, setLocalMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const canLocal = Platform.OS !== 'web';

  useEffect(() => { setUrl(settings.url); setToken(settings.token); }, [settings.url, settings.token]);
  useEffect(() => { setIp(settings.printerIp); }, [settings.printerIp]);
  useEffect(() => { setTab(settings.mode); }, [settings.mode]);

  const search = async () => {
    setFound(null);
    setLocalMsg(null);
    setScan(0);
    try {
      const phoneIp = await Network.getIpAddressAsync();
      const hits = await scanSubnet(phoneIp, (d, total) => setScan(d / total));
      setFound(hits);
      if (!hits.length) setLocalMsg({ ok: false, text: 'No printer found. Check the printer is on and on the same Wi-Fi as this phone, or type its IP address below.' });
    } catch (e: any) {
      setLocalMsg({ ok: false, text: e.message });
    } finally {
      setScan(null);
    }
  };

  const connectTo = async (target: string, name?: string) => {
    setChecking(true);
    setLocalMsg(null);
    const hit = name ? { ip: target, name } : await probePrinter(target.trim());
    setChecking(false);
    if (!hit) return setLocalMsg({ ok: false, text: `No printer answered at ${target}. Check the address on the printer's network screen.` });
    await settings.connectLocal(hit.ip);
    setIp(hit.ip);
    setLocalMsg({ ok: true, text: `Connected to ${hit.name} at ${hit.ip}.` });
  };

  const dirty = normalizeUrl(url) !== settings.url || token.trim() !== settings.token;

  const testAndSave = async () => {
    setTesting(true);
    setResult(null);
    try {
      const api = client({ url, token: token.trim() });
      const h = await api.health();
      if (!h?.ok) throw new Error('That address is not a Centauri Anywhere bridge.');
      await api.status(); // checks the token
      await settings.save({ url, token });
      await settings.setConnectionMode('bridge');
      setResult({ ok: true, text: h.printerConnected ? 'Connected. The bridge can see your printer.' : 'Connected to the bridge, but it cannot reach the printer right now.' });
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
        {canLocal ? (
          <Card>
            <Label>How to connect</Label>
            <PillTabs<ConnectionMode>
              value={tab}
              onChange={(m) => { setTab(m); if (m === 'bridge' && settings.url && settings.token) settings.setConnectionMode('bridge'); if (m === 'local' && settings.printerIp) settings.setConnectionMode('local'); }}
              options={[{ value: 'local', label: 'Home Wi-Fi only' }, { value: 'bridge', label: 'Anywhere' }]}
            />
            <Body style={{ color: t.muted, fontSize: 13, lineHeight: 19 }}>
              {tab === 'local'
                ? 'Connects straight to your printer. Nothing else to set up, but it only works while this phone is on the same Wi-Fi as the printer. Projects are kept on this phone.'
                : 'Works from anywhere through a small bridge running at home, reached with Tailscale or Cloudflare. Projects are shared between your phones.'}
            </Body>
            {settings.api ? (
              <Text style={{ color: t.good, fontSize: 13, fontWeight: '600' }}>
                In use: {settings.mode === 'local' ? `Home Wi-Fi (${settings.printerIp})` : 'Anywhere (bridge)'}
              </Text>
            ) : null}
          </Card>
        ) : null}

        {tab === 'local' && canLocal ? (
          <Card>
            <Label>Find your printer</Label>
            {scan != null ? (
              <View style={{ gap: 8 }}>
                <ProgressBar value={scan * 100} color={t.ink} />
                <Text style={{ color: t.muted, fontSize: 13 }}>Searching your network… {Math.round(scan * 100)}%</Text>
              </View>
            ) : (
              <Button title="Search my network" icon="printer" onPress={search} />
            )}
            {found?.map((p) => {
              const current = settings.mode === 'local' && settings.printerIp === p.ip;
              return (
                <PressScale key={p.ip} onPress={() => connectTo(p.ip, p.name)}>
                  <View style={[styles.found, { backgroundColor: t.track }]}>
                    <Icon name="printer" size={18} color={t.tint} />
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }}>{p.name}</Text>
                      <Text style={{ color: t.muted, fontSize: 12 }}>{p.ip}</Text>
                    </View>
                    <Text style={{ color: current ? t.good : t.text, fontSize: 13, fontWeight: '600' }}>{current ? 'Connected' : 'Use this'}</Text>
                  </View>
                </PressScale>
              );
            })}
            <Field label="Or type the printer's IP address" value={ip} onChangeText={setIp} placeholder="192.168.1.50" keyboardType="numbers-and-punctuation" />
            <Button title="Connect" kind="secondary" onPress={() => connectTo(ip)} busy={checking} disabled={!/^\d+\.\d+\.\d+\.\d+$/.test(ip.trim())} />
            {localMsg ? <Body style={{ color: localMsg.ok ? t.good : t.bad, fontSize: 14 }}>{localMsg.text}</Body> : null}
          </Card>
        ) : (
          <Card>
            <Label>Bridge connection</Label>
            <Field
              label="Bridge address"
              value={url}
              onChangeText={setUrl}
              placeholder="https://printer-pi.your-tailnet.ts.net"
              keyboardType="url"
              textContentType="URL"
            />
            <Field label="Access token" value={token} onChangeText={setToken} placeholder="Shown when the bridge starts" secureTextEntry />
            <Button title={dirty || settings.mode !== 'bridge' || !settings.api ? 'Test and save' : 'Test connection'} onPress={testAndSave} busy={testing} disabled={!url.trim() || !token.trim()} />
            {result ? <Body style={{ color: result.ok ? t.good : t.bad }}>{result.text}</Body> : null}
          </Card>
        )}

        <Card>
          <Label>Appearance</Label>
          <PillTabs<Appearance>
            value={settings.appearance}
            onChange={settings.setAppearance}
            options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]}
          />
          <Body style={{ color: t.muted, fontSize: 13 }}>System follows your phone's dark mode setting.</Body>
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
            onPress={async () => { if (await confirm('Disconnect?', 'This removes the saved printer, bridge address and token from this device.', 'Disconnect', true)) settings.forget(); }}
          />
        ) : null}

        <View style={{ alignItems: 'center', marginTop: 8 }}>
          <Text style={{ color: t.muted, fontSize: 12 }}>Centauri Anywhere 1.1</Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  found: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16, padding: 14 },
  content: { paddingHorizontal: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
});
