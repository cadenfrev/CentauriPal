// Updates: the computer helper updates itself; the Android app offers the
// new APK (you tap Install); the iPhone web app comes from the computer, so
// it's always current.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';

import { Pill, Toggle } from '@/components/motion';
import { Card } from '@/components/ui';
import { CardHeader, SETTING_COLORS } from '@/components/SettingsRow';
import { useTheme } from '@/constants/Colors';
import type { UpdateInfo } from '@/lib/api';
import { AppUpdate, appVersion, checkAppUpdate, selfUpdates } from '@/lib/appUpdate';
import { notify } from '@/lib/confirm';
import { useSettings } from '@/lib/settings';

function computerLine(u: UpdateInfo) {
  const a = u.available;
  switch (u.status) {
    case 'installing': return `Installing ${a?.version || 'the update'}. Spoolink restarts in about a minute.`;
    case 'downloading': return `Downloading ${a?.version}…`;
    case 'waiting': return `${a?.version} is ready. ${u.busy || 'Waiting until nothing is printing.'} It updates once that's done.`;
    case 'failed': return u.error || 'The last update didn\'t work, so the previous version was kept.';
    default:
      if (a) return u.canSelfUpdate ? `${a.version} is available.${u.auto ? ' It installs by itself when no printer is busy.' : ''}` : `${a.version} is available. Download the new installer from GitHub.`;
      if (u.error) return 'Couldn\'t check for updates just now. It tries again every few hours.';
      return u.lastResult?.ok ? `Up to date. Updated to ${u.lastResult.version}.` : 'Up to date.';
  }
}

export function UpdatesCard() {
  const t = useTheme();
  const { api } = useSettings();
  const extras = api?.extras;
  const [u, setU] = useState<UpdateInfo | null>(null);
  const [app, setApp] = useState<AppUpdate | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    let live = true;
    extras?.update().then((r) => { if (live) setU(r); }).catch(() => {});
    checkAppUpdate().then((r) => { if (live) setApp(r); }).catch(() => {});
    return () => { live = false; };
  }, [extras]));

  const run = async (key: string, fn: () => Promise<UpdateInfo>) => {
    setBusy(key);
    try { setU(await fn()); } catch (e: any) { notify('Update', e.message); } finally { setBusy(null); }
  };

  if (!u && !selfUpdates) return null;

  return (
    <Card>
      <CardHeader icon="update" color={SETTING_COLORS.updates} title="Updates" />
      {u ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }}>Computer helper {u.version}</Text>
              <Text style={{ color: u.status === 'failed' ? t.bad : t.muted, fontSize: 13, lineHeight: 18 }}>{computerLine(u)}</Text>
              {u.error && u.status !== 'failed' && u.available ? <Text style={{ color: t.muted, fontSize: 12 }}>{u.error}</Text> : null}
            </View>
          </View>
          {u.canSelfUpdate ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>Update automatically</Text>
              <Toggle value={u.auto} onChange={(v) => run('auto', () => extras!.updateAuto(v))} />
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Pill small title="Check now" kind="soft" busy={busy === 'check'} disabled={!!busy} onPress={() => run('check', () => extras!.updateCheck())} />
            {u.available && u.canSelfUpdate && u.status !== 'installing' ? (
              <Pill small title={`Update to ${u.available.version}`} busy={busy === 'install'} disabled={!!busy} onPress={() => run('install', () => extras!.updateInstall())} />
            ) : null}
            {u.available && !u.canSelfUpdate ? (
              <Pill small title="Get it on GitHub" kind="soft" onPress={() => Linking.openURL(`https://github.com/cadenfrev/CentauriPal/releases/tag/windows-${u.available!.version}`)} />
            ) : null}
          </View>
          {Platform.OS === 'web' ? <Text style={{ color: t.muted, fontSize: 12, lineHeight: 17 }}>This web app comes from your computer, so it updates along with it.</Text> : null}
        </View>
      ) : null}
      {selfUpdates ? (
        <View style={{ gap: 6, marginTop: u ? 6 : 0 }}>
          <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }}>This app {appVersion}</Text>
          {app ? (
            <>
              <Text style={{ color: t.muted, fontSize: 13, lineHeight: 18 }}>{app.version} is ready. Download it, then tap Install when Android asks. Your printers and projects stay.</Text>
              <View style={{ flexDirection: 'row' }}><Pill small title={`Download ${app.version}`} onPress={() => Linking.openURL(app.url)} /></View>
            </>
          ) : (
            <Text style={{ color: t.muted, fontSize: 13 }}>Up to date.</Text>
          )}
        </View>
      ) : null}
    </Card>
  );
}
