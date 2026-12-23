import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ChipRow } from '@/components/controls';
import { PillTabs, PressScale, tick } from '@/components/motion';
import { Body, Button, Card, Field, Icon, Label, ProgressBar } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { Brand, BRAND_LABEL, FoundPrinter } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { usePrinters } from '@/lib/printers';
import { useSettings } from '@/lib/settings';

const BAMBU_MODELS = ['A1', 'A1 mini', 'P1S', 'P1P', 'X1C', 'X1E', 'X1', 'H2D', 'H2S', 'P2S'];
const IP = /^\d{1,3}(\.\d{1,3}){3}$/;

// Add a printer, or edit one when opened with ?id=.
export default function AddPrinterScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { api } = useSettings();
  const { printers, reload } = usePrinters();
  const editing = id ? printers?.find((p) => p.id === id) || null : null;

  const [brand, setBrand] = useState<Brand>(editing?.brand || 'elegoo');
  const [name, setName] = useState(editing?.name || '');
  const [ip, setIp] = useState(editing?.ip || '');
  const [model, setModel] = useState(editing?.brand === 'bambu' ? editing.model : 'A1');
  const [serial, setSerial] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [saving, setSaving] = useState(false);
  const [scan, setScan] = useState<number | null>(null);
  const [found, setFound] = useState<FoundPrinter[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!editing) return;
    setBrand(editing.brand);
    setName(editing.name);
    setIp(editing.ip);
    if (editing.brand === 'bambu') setModel(editing.model);
  }, [editing?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!api) {
    return (
      <View style={{ flex: 1, backgroundColor: t.background, padding: 20 }}>
        <Body>Connect first in Settings, then add printers here.</Body>
      </View>
    );
  }

  const bambuBlocked = brand === 'bambu' && !api.brands.includes('bambu');
  const needsSecrets = brand === 'bambu' && !editing;
  const valid = IP.test(ip.trim()) && (!needsSecrets || (serial.trim().length >= 6 && accessCode.trim().length >= 4));

  const search = async () => {
    setFound(null);
    setMsg(null);
    setScan(api.kind === 'local' ? 0 : -1);
    try {
      const hits = await api.discoverPrinters((f) => setScan(f));
      setFound(hits);
      if (!hits.length) setMsg('Nothing answered. Make sure the printer is on the same network, or type its IP address below.');
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setScan(null);
    }
  };

  const pick = (f: FoundPrinter) => {
    tick();
    setBrand(f.brand);
    setIp(f.ip);
    if (!name) setName(f.name);
    if (f.serial) setSerial(f.serial);
    if (f.model && f.brand === 'bambu') setModel(BAMBU_MODELS.includes(f.model) ? f.model : 'A1');
  };

  const save = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const input = {
        brand,
        name: name.trim() || undefined,
        ip: ip.trim(),
        ...(brand === 'bambu' ? { model, serial: serial.trim() || undefined, accessCode: accessCode.trim() || undefined } : {}),
      };
      const saved = editing ? await api.updatePrinter(editing.id, input) : await api.addPrinter(input);
      await reload();
      tick('success');
      if (editing) router.back();
      else router.replace({ pathname: '/printer/[id]', params: { id: saved.id } });
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!editing) return;
    if (!(await confirm(`Remove ${editing.name}?`, 'It disappears from the app. Prints and projects are kept. You can add it again any time.', 'Remove', true))) return;
    try {
      await api.removePrinter(editing.id);
      await reload();
      router.back();
    } catch (e: any) {
      notify('Could not remove the printer', e.message);
    }
  };

  const shown = found?.filter((f) => f.brand === brand) || [];

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: editing ? 'Edit printer' : 'Add printer' }} />
      <ScrollView style={{ backgroundColor: t.background }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {!editing ? (
          <Card>
            <Label>Brand</Label>
            <PillTabs<Brand>
              value={brand}
              onChange={(b) => { setBrand(b); setMsg(null); }}
              options={[{ value: 'elegoo', label: 'Elegoo' }, { value: 'bambu', label: 'Bambu Lab' }]}
            />
            <Body style={{ color: t.muted, fontSize: 13, lineHeight: 19 }}>
              {brand === 'elegoo'
                ? 'Centauri Carbon and other printers that use Elegoo\'s SDCP protocol.'
                : 'A1, A1 mini, P1S and P1P. The printer needs LAN mode, which you turn on from its screen.'}
            </Body>
          </Card>
        ) : null}

        {bambuBlocked ? (
          <Card>
            <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>Bambu Lab needs the bridge</Text>
            <Body style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>
              The web app can't open the encrypted connection Bambu printers use. Install the Android app to connect at home directly, or run the bridge
              and switch to Anywhere in Settings. Your Elegoo printers keep working the same way.
            </Body>
            <Button title="Open Settings" kind="secondary" icon="gear" onPress={() => router.push('/settings')} />
          </Card>
        ) : (
          <>
            {!editing ? (
              <Card>
                <Label>Find it on your network</Label>
                {scan != null ? (
                  <View style={{ gap: 8 }}>
                    {scan >= 0 ? <ProgressBar value={scan * 100} color={t.ink} /> : null}
                    <Text style={{ color: t.muted, fontSize: 13 }}>Searching{scan >= 0 ? `… ${Math.round(scan * 100)}%` : ' for a few seconds…'}</Text>
                  </View>
                ) : (
                  <Button title="Search my network" icon="printer" kind="secondary" onPress={search} />
                )}
                {shown.map((f) => (
                  <PressScale key={f.ip + f.serial} onPress={() => pick(f)} disabled={f.added}>
                    <View style={[styles.found, { backgroundColor: t.track, opacity: f.added ? 0.55 : 1 }]}>
                      <Icon name="printer" size={18} color={t.tint} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }}>{f.name}</Text>
                        <Text style={{ color: t.muted, fontSize: 12 }}>{[f.model, f.ip].filter(Boolean).join(' · ')}</Text>
                      </View>
                      <Text style={{ color: ip === f.ip ? t.good : t.text, fontSize: 13, fontWeight: '600' }}>{f.added ? 'Added' : ip === f.ip ? 'Selected' : 'Use this'}</Text>
                    </View>
                  </PressScale>
                ))}
                {found && found.length > 0 && !shown.length ? (
                  <Text style={{ color: t.muted, fontSize: 13 }}>Found {found.length} printer{found.length === 1 ? '' : 's'}, but none from {BRAND_LABEL[brand]}.</Text>
                ) : null}
              </Card>
            ) : null}

            <Card>
              <Label>Details</Label>
              <Field label="Name" value={name} onChangeText={setName} placeholder={brand === 'bambu' ? `Bambu Lab ${model}` : 'Centauri Carbon'} autoCapitalize="words" />
              <Field label="IP address" value={ip} onChangeText={setIp} placeholder="192.168.1.50" keyboardType="numbers-and-punctuation" />
              {brand === 'bambu' ? (
                <>
                  <View style={{ gap: 6 }}>
                    <Label>Model</Label>
                    <ChipRow value={model} options={BAMBU_MODELS} onChange={setModel} />
                  </View>
                  <Field
                    label={editing ? 'Serial number (leave blank to keep)' : 'Serial number'}
                    value={serial}
                    onChangeText={(v) => setSerial(v.toUpperCase())}
                    placeholder={editing?.serial ? `Ends in ${editing.serial.replace('…', '')}` : '03919C4xxxxxxxx'}
                    autoCapitalize="characters"
                  />
                  <Field
                    label={editing ? 'Access code (leave blank to keep)' : 'LAN access code'}
                    value={accessCode}
                    onChangeText={setAccessCode}
                    placeholder="8 characters"
                    secureTextEntry
                  />
                  <Body style={{ color: t.muted, fontSize: 13, lineHeight: 19 }}>
                    On the printer's screen, open Settings, then Network (WLAN) to see the IP address and access code. The serial number is under the
                    device info, or in Bambu Handy. {api.kind === 'local' ? "In Home Wi-Fi mode the access code stays in this phone's secure storage." : 'The access code is stored only on your bridge and never sent back to the app.'}
                  </Body>
                  <View style={[styles.note, { backgroundColor: t.track }]}>
                    <Text style={{ color: t.text, fontSize: 13, fontWeight: '600' }}>For pause, stop and the light</Text>
                    <Text style={{ color: t.muted, fontSize: 13, lineHeight: 18 }}>
                      Recent Bambu firmware only accepts these from other apps when LAN Only mode and Developer mode are both on. Live status and the
                      camera work without them.
                    </Text>
                  </View>
                </>
              ) : null}
              <Button title={editing ? 'Save changes' : 'Add printer'} onPress={save} busy={saving} disabled={!valid} />
              {msg ? <Body style={{ color: t.bad, fontSize: 14 }}>{msg}</Body> : null}
            </Card>
          </>
        )}

        {editing ? <Button title="Remove printer" kind="secondary" onPress={remove} /> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
  found: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16, padding: 14 },
  note: { borderRadius: 14, padding: 12, gap: 4 },
});
