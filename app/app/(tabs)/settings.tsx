import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { PillTabs } from '@/components/motion';
import { Body, Button, Card, Field, Label, ScreenHeader } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { client, normalizeUrl } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { Appearance } from '@/lib/appearance';
import { CameraMode, useSettings } from '@/lib/settings';

export default function SettingsScreen() {
  const t = useTheme();
  const settings = useSettings();
  const [url, setUrl] = useState(settings.url);
  const [token, setToken] = useState(settings.token);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => { setUrl(settings.url); setToken(settings.token); }, [settings.url, settings.token]);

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
          <Button title={dirty || !settings.api ? 'Test and save' : 'Test connection'} onPress={testAndSave} busy={testing} disabled={!url.trim() || !token.trim()} />
          {result ? <Body style={{ color: result.ok ? t.good : t.bad }}>{result.text}</Body> : null}
        </Card>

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

        <Card>
          <Label>Viewing from anywhere</Label>
          <Body style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>
            The bridge runs on a computer at home next to your printer. To reach it away from home, use its Tailscale address
            (install Tailscale on this phone and sign in with the same account) or your Cloudflare Tunnel address. See the README for setup.
          </Body>
        </Card>

        {settings.api ? (
          <Button
            title="Disconnect this device"
            kind="secondary"
            onPress={async () => { if (await confirm('Disconnect?', 'This removes the saved address and token from this device.', 'Disconnect', true)) settings.forget(); }}
          />
        ) : null}

        <View style={{ alignItems: 'center', marginTop: 8 }}>
          <Text style={{ color: t.muted, fontSize: 12 }}>Centauri Anywhere 1.0</Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
});
