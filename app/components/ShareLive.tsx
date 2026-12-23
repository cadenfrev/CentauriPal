// Share a view-only live link to a printer's camera and progress, so a
// friend can watch. Links run out on their own and can be turned off.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, Share, Text, View } from 'react-native';

import { Pill, PillTabs, tick } from '@/components/motion';
import { Card, Label } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import type { ShareInfo, ShareLink } from '@/lib/api';
import { notify } from '@/lib/confirm';
import { useSettings } from '@/lib/settings';

const HOURS = [{ value: '2', label: '2 hours' }, { value: '8', label: '8 hours' }, { value: '24', label: '1 day' }];

async function shareUrl(url: string, printerName: string) {
  const message = `Watch my print live on ${printerName}: ${url}`;
  if (Platform.OS === 'web') {
    const nav: any = typeof navigator !== 'undefined' ? navigator : null;
    if (nav?.share) { try { await nav.share({ title: 'Live print', url }); return; } catch { /* closed */ return; } }
    if (nav?.clipboard) { await nav.clipboard.writeText(url); notify('Link copied', 'Paste it to whoever you want to watch.'); return; }
    notify('Live link', url);
    return;
  }
  await Share.share({ message, url });
}

export function ShareLive({ printerId, printerName }: { printerId: string; printerName: string }) {
  const t = useTheme();
  const { api } = useSettings();
  const extras = api?.extras;
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [hours, setHours] = useState('8');
  const [busy, setBusy] = useState(false);

  useFocusEffect(useCallback(() => {
    if (!extras) return;
    let live = true;
    extras.shares().then((r) => { if (live) setInfo(r); }).catch(() => {});
    return () => { live = false; };
  }, [extras]));

  if (!extras || !info) return null;
  const mine = info.links.filter((l) => l.printerId === printerId);

  const create = async () => {
    setBusy(true);
    try {
      const r = await extras.shareCreate(printerId, Number(hours));
      setInfo(r);
      tick('success');
      if (r.link.url) await shareUrl(r.link.url, printerName);
    } catch (e: any) { notify('Could not make a link', e.message); } finally { setBusy(false); }
  };
  const revoke = async (l: ShareLink) => {
    setBusy(true);
    try { setInfo(await extras.shareRevoke(l.id)); tick('success'); } catch (e: any) { notify('Could not turn it off', e.message); } finally { setBusy(false); }
  };
  const until = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });

  return (
    <Card>
      <Label>Share live view</Label>
      <Text style={{ color: t.muted, fontSize: 13, lineHeight: 18 }}>
        A link anyone can open to watch the camera and progress. It can't control the printer, and it turns off by itself.
      </Text>
      {!info.base ? (
        <Text style={{ color: t.warn, fontSize: 13, lineHeight: 18 }}>
          Turn on the internet address (Tailscale Funnel) on your computer's Spoolink setup page to share outside your home.
        </Text>
      ) : null}
      {mine.map((l) => (
        <View key={l.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>On until {until(l.expiresAt)}</Text>
          {l.url ? <Pill small title="Share" kind="soft" onPress={() => shareUrl(l.url!, printerName)} /> : null}
          <Pill small title="Turn off" kind="soft" onPress={() => revoke(l)} disabled={busy} />
        </View>
      ))}
      {info.base ? (
        <>
          <PillTabs<string> value={hours} onChange={setHours} options={HOURS} />
          <Pill title={mine.length ? 'Make another link' : 'Make a live link'} icon="link" busy={busy} disabled={busy} onPress={create} />
        </>
      ) : null}
    </Card>
  );
}
