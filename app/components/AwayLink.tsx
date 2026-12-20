import { useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { Button, Card, Icon, Label } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { useSettings } from '@/lib/settings';

// The web app only works at the address it was opened from. Opened on the
// computer's home address (192.168…), it goes black away from home. This
// card moves it to the computer's away-from-home address instead.

function homeOnlyOrigin() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  const h = window.location.hostname;
  return h === 'localhost' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^169\.254\./.test(h) || h.endsWith('.local') || /^\d+\.\d+\.\d+\.\d+$/.test(h);
}

type Conn = { public: string | null; tailscale: { installed: boolean; funnel: boolean } };

export function AwayLink() {
  const t = useTheme();
  const { url, token } = useSettings();
  const [conn, setConn] = useState<Conn | null>(null);
  const show = homeOnlyOrigin() && !!token;

  useEffect(() => {
    if (!show) return;
    let alive = true;
    fetch(`${url}/api/connection`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => { if (alive && c) setConn(c); })
      .catch(() => {});
    return () => { alive = false; };
  }, [show, url, token]);

  if (!show || !conn) return null;
  const pub = conn.public?.replace(/\/+$/, '');
  return (
    <Card style={{ borderColor: t.warn + '88', borderWidth: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="globe" size={18} color={t.warn} />
        <Label style={{ marginBottom: 0 }}>Works on home Wi-Fi only</Label>
      </View>
      {pub ? (
        <>
          <Text style={{ color: t.text, fontSize: 14, lineHeight: 20 }}>
            You opened this from your computer&apos;s home address, so it goes black when you leave home. Open the anywhere version, then add that one to your home screen (Share, then Add to Home Screen) and delete this icon.
          </Text>
          <Button title="Open the anywhere version" icon="globe" onPress={() => { window.location.href = `${pub}/#connect=${encodeURIComponent(token)}`; }} />
        </>
      ) : (
        <Text style={{ color: t.text, fontSize: 14, lineHeight: 20 }}>
          {conn.tailscale.installed
            ? 'To use this away from home, open Centauri Anywhere setup on your computer and press "Turn on" next to Away from home. Then come back here.'
            : 'To use this away from home, install Tailscale on your computer, then open Centauri Anywhere setup there and press "Turn on" next to Away from home. Nothing goes on your phone.'}
        </Text>
      )}
    </Card>
  );
}
