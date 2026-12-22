// Spoolink Pro: the one-time unlock for the slicer, the free 3DBenchy try,
// and (hidden) developer mode for testing.
import { router, Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Pill, PressScale } from '@/components/motion';
import { Card, Icon, Label } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { billingAvailable, buyPro, proPrice, restorePro } from '@/lib/billing';
import { notify } from '@/lib/confirm';
import { setLicense, usePro } from '@/lib/pro';
import { useSettings } from '@/lib/settings';
import appJson from '../app.json';

const PERKS: [string, string][] = [
  ['layers', 'Slice any model right in the app, then print it'],
  ['gear', 'Every slicer setting: layers, walls, infill, speed and more'],
  ['cube', 'Paint supports, tree or normal'],
  ['rotate', 'Cut, rotate, lay flat, move and scale models'],
];

export default function ProScreen() {
  const t = useTheme();
  const { api } = useSettings();
  const extras = api?.extras;
  const { license, refresh } = usePro(extras);
  const [price, setPrice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [taps, setTaps] = useState(0);
  const [code, setCode] = useState('');

  useEffect(() => { proPrice().then(setPrice).catch(() => {}); }, []);

  if (!extras) {
    return <View style={{ flex: 1, backgroundColor: t.background, padding: 20 }}><Text style={{ color: t.muted, fontSize: 15 }}>Spoolink Pro works with Spoolink on your computer. Connect to it first in Settings.</Text></View>;
  }

  const report = async (p: { productId: string; purchaseToken?: string | null; transactionId?: string | null }) => {
    if (!p.purchaseToken) throw new Error('Google Play did not confirm the purchase.');
    setLicense(await extras.unlockPurchase({ productId: p.productId, purchaseToken: p.purchaseToken, orderId: p.transactionId ?? null }));
  };

  const buy = async () => {
    setBusy('buy');
    try { await report(await buyPro()); notify('Spoolink Pro unlocked', 'Thank you! The slicer is yours on every phone paired with this computer.'); }
    catch (e: any) { if (!e.cancelled) notify('Not unlocked', e.message); }
    finally { setBusy(null); }
  };
  const restore = async () => {
    setBusy('restore');
    try {
      const p = await restorePro();
      if (!p) notify('Nothing to restore', 'This Google account has not bought Spoolink Pro yet.');
      else { await report(p); notify('Restored', 'Spoolink Pro is unlocked again.'); }
    } catch (e: any) { notify('Could not restore', e.message); }
    finally { setBusy(null); }
  };
  const tryIt = async () => {
    setBusy('try');
    try {
      const r = await extras.tryBenchy();
      setLicense(r.license);
      router.push({ pathname: '/viewer3d', params: { model: r.modelId, panel: '1' } });
    } catch (e: any) { notify('Could not open the 3DBenchy', e.message); }
    finally { setBusy(null); }
  };
  const dev = async (on: boolean) => {
    setBusy('dev');
    try { setLicense(await extras.setDevMode(code.trim(), on)); setCode(''); notify(on ? 'Developer mode on' : 'Developer mode off', on ? 'Everything is unlocked for testing on this computer.' : 'Back to the normal app.'); }
    catch (e: any) { notify('Developer mode', e.message); }
    finally { setBusy(null); }
  };

  const pro = !!license?.pro;
  const free = license && !license.pro && !license.freeTry.used;

  return (
    <ScrollView style={{ backgroundColor: t.background }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: 'Spoolink Pro' }} />
      <Card style={{ gap: 14 }}>
        <Text style={[styles.title, { color: t.text }]}>{pro ? 'Spoolink Pro is on' : 'Slice and print from your phone'}</Text>
        {PERKS.map(([icon, text]) => (
          <View key={text} style={styles.perk}>
            <Icon name={icon as any} size={20} color={t.tint} />
            <Text style={{ color: t.text, fontSize: 15, flex: 1 }}>{text}</Text>
          </View>
        ))}
        {pro ? (
          <Text style={{ color: t.good, fontSize: 14 }}>{license?.dev && !license?.unlocked ? 'Unlocked by developer mode.' : 'Unlocked. Thank you!'}</Text>
        ) : (
          <>
            <Text style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>One payment, no subscription. It unlocks every phone paired with your computer.</Text>
            {billingAvailable ? (
              <>
                <Pill title={`Unlock for ${price || '$4.99'}`} onPress={buy} busy={busy === 'buy'} />
                <Pill kind="soft" title="Restore purchase" onPress={restore} busy={busy === 'restore'} />
              </>
            ) : (
              <Text style={{ color: t.text, fontSize: 14, lineHeight: 20 }}>Unlock it in the Spoolink Android app. Once it's unlocked there, it works here too.</Text>
            )}
          </>
        )}
      </Card>

      {free ? (
        <Card>
          <Label>Try it first</Label>
          <Text style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>Slice the built-in 3DBenchy once for free, and print it if you like. Settings, supports and all the tools work.</Text>
          <Pill kind="soft" title="Try it on a 3DBenchy" icon="play" onPress={tryIt} busy={busy === 'try'} />
        </Card>
      ) : null}

      {taps >= 7 || license?.dev ? (
        <Card>
          <Label>Developer mode</Label>
          {license?.dev ? (
            <Pill kind="soft" title="Turn off developer mode" onPress={() => dev(false)} busy={busy === 'dev'} />
          ) : (
            <>
              <TextInput value={code} onChangeText={setCode} placeholder="Developer code" placeholderTextColor={t.muted} autoCapitalize="characters" autoCorrect={false}
                style={[styles.input, { color: t.text, borderColor: t.border }]} />
              <Pill title="Turn on" onPress={() => dev(true)} busy={busy === 'dev'} disabled={code.trim().length < 6} />
            </>
          )}
        </Card>
      ) : null}

      <PressScale onPress={() => setTaps((n) => n + 1)} accessibilityLabel="Version">
        <Text style={{ color: t.muted, fontSize: 12, textAlign: 'center', paddingVertical: 10 }}>
          Spoolink {appJson.expo.version}{Platform.OS === 'web' ? ' (web)' : ''}{' · '}3DBenchy by Creative Tools, 3DBenchy.com
        </Text>
      </PressScale>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 14, paddingBottom: 40 },
  title: { fontSize: 22, fontWeight: '700', letterSpacing: -0.4 },
  perk: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, letterSpacing: 2 },
});
