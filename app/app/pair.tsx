import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { PressScale } from '@/components/motion';
import { MoveCard } from '@/components/MoveCard';
import { QrScanner, qrScannerSupported } from '@/components/QrScanner';
import { Body, Button, Card, Field, Icon, Label, ScreenHeader } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { findBridgeOnWifi, pair, parsePairLink, PairLink } from '@/lib/pair';
import { useSettings } from '@/lib/settings';

type Phase = 'idle' | 'scanning' | 'connecting' | 'done';

const isWeb = Platform.OS === 'web';
const isAndroidBrowser = isWeb && typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
const pageOrigin = isWeb && typeof window !== 'undefined' ? window.location.origin : null;

// Connect the app to the bridge on your computer: scan the QR code on the
// setup page, open its link, or type the 6-digit code.
export default function PairScreen() {
  const t = useTheme();
  const settings = useSettings();
  const params = useLocalSearchParams<{ c?: string; l?: string; u?: string }>();
  const fromLink = params.c ? parsePairLink(`?c=${params.c}&l=${encodeURIComponent(params.l || '')}&u=${encodeURIComponent(params.u || '')}`) : null;

  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [found, setFound] = useState<string | null>(null);
  const [search, setSearch] = useState<number | null>(null); // 0..1 while looking
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [address, setAddress] = useState('');
  const [handoff, setHandoff] = useState<PairLink | null>(isAndroidBrowser ? fromLink : null);
  const started = useRef(false);

  const connect = async (link: PairLink) => {
    setPhase('connecting');
    setError(null);
    try {
      const candidates = isWeb ? [pageOrigin] : [link.lan, found, address.trim() || null, link.pub];
      if (!candidates.some(Boolean)) throw new Error('Your computer was not found on this Wi-Fi. Scan the QR code on its setup page instead.');
      const result = await pair(link.code, candidates);
      await settings.applyPairing(result);
      setPhase('done');
    } catch (e: any) {
      setError(e.message);
      setPhase('idle');
    }
  };

  // Opened from the QR code's link: connect straight away. (In Android's
  // browser, offer the installed app first, so the code isn't used up here.)
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (fromLink && !isAndroidBrowser) { connect(fromLink); return; }
    if (!isWeb && !fromLink) {
      setSearch(0);
      findBridgeOnWifi((f) => setSearch(f)).then((b) => { setFound(b); setSearch(null); }).catch(() => setSearch(null));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onScan = (text: string) => {
    const link = parsePairLink(text);
    if (!link) { setError('That QR code is not from the Centauri Anywhere setup page.'); setPhase('idle'); return; }
    connect(link);
  };

  const digits = code.replace(/\D/g, '');

  if (phase === 'done') {
    return (
      <View style={[styles.center, { backgroundColor: t.background }]}>
        <View style={[styles.bigCheck, { backgroundColor: t.good }]}><Icon name="check" size={40} color="#fff" /></View>
        <Text style={{ color: t.text, fontSize: 24, fontWeight: '700' }}>Connected</Text>
        <Body style={{ color: t.muted, textAlign: 'center' }}>Your phone is paired with your computer.</Body>
        <View style={{ alignSelf: 'stretch', marginTop: 12 }}>
          <MoveCard auto onDone={(r) => setTimeout(() => router.replace('/'), r && r.failed.length ? 6000 : r ? 2000 : 1200)} />
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={{ backgroundColor: t.background }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <ScreenHeader eyebrow="One-time setup" title="Connect to your computer" />

        {handoff ? (
          <Card>
            <Label>Open the app</Label>
            <Body style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>If the Centauri Anywhere app is installed on this phone, open it there.</Body>
            <Button title="Open in the app" icon="expand" onPress={() => {
              const q = new URLSearchParams({ c: handoff.code });
              if (handoff.lan) q.set('l', handoff.lan);
              if (handoff.pub) q.set('u', handoff.pub);
              window.location.href = `centaurianywhere://pair?${q}`;
            }} />
            <Button title="Use it in this browser" kind="secondary" onPress={() => { const l = handoff; setHandoff(null); connect(l); }} />
          </Card>
        ) : phase === 'scanning' ? (
          <QrScanner onScan={onScan} onCancel={() => setPhase('idle')} />
        ) : (
          <>
            <Card>
              <View style={styles.step}>
                <View style={[styles.num, { backgroundColor: t.track }]}><Text style={[styles.numText, { color: t.text }]}>1</Text></View>
                <Body style={styles.stepText}>On your computer, open <Text style={{ fontWeight: '700' }}>Centauri Anywhere setup</Text> (the shortcut on the desktop).</Body>
              </View>
              <View style={styles.step}>
                <View style={[styles.num, { backgroundColor: t.track }]}><Text style={[styles.numText, { color: t.text }]}>2</Text></View>
                <Body style={styles.stepText}>{qrScannerSupported ? 'Scan the QR code it shows, or type its 6-digit code below.' : 'Type the 6-digit code it shows.'}</Body>
              </View>
              {qrScannerSupported ? (
                <Button title="Scan QR code" icon="qr" onPress={() => { setError(null); setPhase('scanning'); }} disabled={phase === 'connecting'} />
              ) : null}
            </Card>

            <Card>
              <Label>6-digit code</Label>
              <TextInput
                value={code}
                onChangeText={(v) => { const d = v.replace(/\D/g, '').slice(0, 6); setCode(d.length > 3 ? `${d.slice(0, 3)} ${d.slice(3)}` : d); }}
                placeholder="123 456"
                placeholderTextColor={t.muted}
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                maxLength={7}
                style={[styles.code, { color: t.text, backgroundColor: t.track }]}
                onSubmitEditing={() => digits.length === 6 && connect({ code: digits, lan: null, pub: null })}
              />
              <Button
                title={phase === 'connecting' ? 'Connecting…' : 'Connect'}
                busy={phase === 'connecting'}
                disabled={digits.length !== 6 || (!isWeb && search != null && !address.trim())}
                onPress={() => connect({ code: digits, lan: null, pub: null })}
              />
              {!isWeb ? (
                <View style={styles.statusRow}>
                  <Icon name="wifi" size={15} color={found ? t.good : t.muted} />
                  <Text style={{ color: found ? t.good : t.muted, fontSize: 13, flex: 1 }}>
                    {search != null
                      ? `Looking for your computer on this Wi-Fi… ${Math.round(search * 100)}%`
                      : found
                      ? `Found your computer at ${found.replace(/^https?:\/\//, '').replace(/:\d+$/, '')}`
                      : 'Your computer is not on this Wi-Fi. Away from home, scan the QR code instead.'}
                  </Text>
                </View>
              ) : null}
            </Card>
          </>
        )}

        {error ? (
          <Card style={{ borderColor: t.bad, borderWidth: 1 }}>
            <View style={styles.statusRow}>
              <Icon name="warning" size={16} color={t.bad} />
              <Body style={{ color: t.bad, flex: 1, fontSize: 14 }}>{error}</Body>
            </View>
          </Card>
        ) : null}

        {!isWeb && !handoff && phase !== 'scanning' ? (
          <PressScale onPress={() => setShowAdvanced((v) => !v)}>
            <Text style={{ color: t.muted, fontSize: 13, textAlign: 'center', paddingVertical: 8 }}>{showAdvanced ? 'Hide' : 'Show'} advanced</Text>
          </PressScale>
        ) : null}
        {showAdvanced && !isWeb ? (
          <Card>
            <Field label="Computer address (optional)" value={address} onChangeText={setAddress} placeholder="https://my-pc.tail1234.ts.net" keyboardType="url" />
            <Body style={{ color: t.muted, fontSize: 12, lineHeight: 17 }}>Only needed if scanning doesn't work. It's shown on the setup page under "Away from home".</Body>
            <Button title="Enter address and token by hand" kind="secondary" onPress={() => router.push({ pathname: '/settings', params: { advanced: '1' } })} />
          </Card>
        ) : null}

        {settings.mode === 'bridge' && settings.token ? (
          <Body style={{ color: t.muted, fontSize: 12, textAlign: 'center' }}>Already connected. Pairing again replaces the old connection.</Body>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, paddingBottom: 60, gap: 14 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 30 },
  bigCheck: { width: 84, height: 84, borderRadius: 42, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  step: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  num: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  numText: { fontSize: 14, fontWeight: '700' },
  stepText: { flex: 1, fontSize: 15, lineHeight: 21 },
  code: { fontSize: 34, fontWeight: '700', letterSpacing: 8, textAlign: 'center', borderRadius: 18, paddingVertical: 14, fontVariant: ['tabular-nums'] },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
