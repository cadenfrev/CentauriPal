import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { ChipRow, ColorSwatches, colorName, SpoolDot } from '@/components/controls';
import { Pill } from '@/components/motion';
import { Body, Button, Card, Field, Icon, Label } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import type { SpoolInput } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { grams, reorder, spoolLabel, useFilament } from '@/lib/filamentState';
import { relativeDate } from '@/lib/format';
import { usePrinters } from '@/lib/printers';
import { useSettings } from '@/lib/settings';

const MATERIALS = ['PLA', 'PLA+', 'PLA Silk', 'PLA-CF', 'PETG', 'PETG-CF', 'ABS', 'ASA', 'TPU', 'PA-CF', 'PC', 'Other'];
const SIZES = [250, 500, 750, 1000, 2000, 3000];

const numOrNull = (s: string) => { const n = Number(s.replace(',', '.')); return s.trim() && Number.isFinite(n) ? n : null; };

// Add a spool (id "new") or see and edit one: what's left, log use, reorder.
export default function SpoolScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const { api } = useSettings();
  const { data, act } = useFilament();
  const { printers } = usePrinters();
  const spool = !isNew ? data?.spools.find((s) => s.id === id) || null : null;

  const [brand, setBrand] = useState('');
  const [material, setMaterial] = useState('PLA');
  const [color, setColor] = useState('#1c1c1e');
  const [colorLabel, setColorLabel] = useState('Black');
  const [totalG, setTotalG] = useState(1000);
  const [remaining, setRemaining] = useState('1000');
  const [price, setPrice] = useState('');
  const [url, setUrl] = useState('');
  const [lowAt, setLowAt] = useState('150');
  const [printerId, setPrinterId] = useState<string | null>(null);
  const [useG, setUseG] = useState('');
  const [useLabel, setUseLabel] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!spool) return;
    setBrand(spool.brand || '');
    setMaterial(spool.material);
    setColor(spool.color);
    setColorLabel(spool.colorName || '');
    setTotalG(spool.totalG);
    setRemaining(String(spool.remainingG));
    setPrice(spool.price != null ? String(spool.price) : '');
    setUrl(spool.reorderUrl || '');
    setLowAt(String(spool.lowAtG));
    setPrinterId(spool.printerId);
  }, [spool?.id, spool?.remainingG]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!api) return null;
  if (!isNew && data && !spool) {
    return <View style={{ flex: 1, backgroundColor: t.background, padding: 20 }}><Body>This spool was removed.</Body></View>;
  }

  const input = (): SpoolInput => ({
    brand, material, color, colorName: colorLabel, totalG,
    remainingG: numOrNull(remaining) ?? totalG,
    price: numOrNull(price), reorderUrl: url, lowAtG: numOrNull(lowAt) ?? 150, printerId,
  });

  const save = async () => {
    setSaving(true);
    const ok = await act(() => (isNew ? api.addSpool(input()) : api.updateSpool(id, input())));
    setSaving(false);
    if (ok) router.back();
  };

  const logUse = async () => {
    const g = numOrNull(useG);
    if (!g || !spool) return;
    if (await act(() => api.useSpool(spool.id, { grams: g, label: useLabel || 'Print', printerId: spool.printerId }))) { setUseG(''); setUseLabel(''); }
  };

  const remove = async () => {
    if (!spool) return;
    if (!(await confirm('Delete this spool?', 'Its usage history goes with it. To keep the history, leave it in Used up instead.', 'Delete', true))) return;
    if (await act(() => api.removeSpool(spool.id))) router.back();
  };

  const usage = spool ? data?.usage.filter((u) => u.spoolId === spool.id).slice(0, 20) || [] : [];
  const pct = spool ? Math.max(0, Math.min(100, (spool.remainingG / spool.totalG) * 100)) : 0;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ title: isNew ? 'Add spool' : spoolLabel(spool || { material, colorName: colorLabel }) || 'Spool' }} />
      <ScrollView style={{ backgroundColor: t.background }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {spool ? (
          <Card>
            <View style={styles.row}>
              <SpoolDot color={spool.color} size={56} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.text, fontSize: 30, fontWeight: '600', letterSpacing: -0.6 }}>{grams(spool.remainingG)}</Text>
                <Text style={{ color: t.muted, fontSize: 13 }}>left of {grams(spool.totalG)}{spool.price ? ` · $${((spool.price / spool.totalG) * spool.remainingG).toFixed(2)} worth` : ''}</Text>
              </View>
            </View>
            <View style={[styles.track, { backgroundColor: t.track }]}>
              <View style={[styles.fill, { width: `${pct}%`, backgroundColor: spool.remainingG <= spool.lowAtG ? t.warn : t.tint }]} />
            </View>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <Pill title="Reorder" icon="cart" small onPress={() => reorder(spool)} />
              <Pill title="New roll arrived" icon="plus" kind="soft" small onPress={() => act(() => api.restockSpool(spool.id)).then((ok) => { if (ok) router.back(); })} />
            </View>
          </Card>
        ) : null}

        {spool && spool.remainingG > 0 ? (
          <Card>
            <Label>Log filament used</Label>
            <View style={styles.useRow}>
              <TextInput value={useG} onChangeText={setUseG} placeholder="Grams" keyboardType="decimal-pad" placeholderTextColor={t.muted} style={[styles.input, { width: 96, color: t.text, borderColor: t.border, backgroundColor: t.card }]} />
              <TextInput value={useLabel} onChangeText={setUseLabel} placeholder="What you printed" placeholderTextColor={t.muted} style={[styles.input, { flex: 1, minWidth: 0, color: t.text, borderColor: t.border, backgroundColor: t.card }]} />
            </View>
            <Button title="Take it off this spool" kind="secondary" onPress={logUse} disabled={!numOrNull(useG)} />
            <Body style={{ color: t.muted, fontSize: 12 }}>Your slicer shows the grams for each print. You can also log finished prints from the Calendar.</Body>
          </Card>
        ) : null}

        <Card>
          <Label>{isNew ? 'Filament' : 'Details'}</Label>
          <Field label="Brand" value={brand} onChangeText={setBrand} placeholder="Elegoo, Bambu Lab, Polymaker…" autoCapitalize="words" />
          <View style={{ gap: 6 }}>
            <Label>Material</Label>
            <ChipRow value={material} options={MATERIALS} onChange={setMaterial} />
          </View>
          <View style={{ gap: 6 }}>
            <Label>Color</Label>
            <ColorSwatches value={color} onChange={(hex) => { setColor(hex); setColorLabel(colorName(hex)); }} />
          </View>
          <Field label="Color name" value={colorLabel} onChangeText={setColorLabel} placeholder="Galaxy Black" autoCapitalize="words" />
          <View style={{ gap: 6 }}>
            <Label>Spool size</Label>
            <ChipRow value={totalG} options={SIZES} onChange={(g) => { if (isNew || numOrNull(remaining) === totalG) setRemaining(String(g)); setTotalG(g); }} format={(g) => grams(g)} />
          </View>
          <Field label="Grams left" value={remaining} onChangeText={setRemaining} keyboardType="decimal-pad" />
          <View style={styles.useRow}>
            <View style={{ flex: 1 }}><Field label="Price ($)" value={price} onChangeText={setPrice} keyboardType="decimal-pad" placeholder="16.99" /></View>
            <View style={{ flex: 1 }}><Field label="Warn me at (g)" value={lowAt} onChangeText={setLowAt} keyboardType="number-pad" /></View>
          </View>
          <Field label="Reorder link" value={url} onChangeText={setUrl} keyboardType="url" placeholder="Paste the shop page for this filament" />
          {printers && printers.length ? (
            <View style={{ gap: 6 }}>
              <Label>Loaded on</Label>
              <ChipRow<string> value={printerId || ''} options={['', ...printers.map((p) => p.id)]} onChange={(v) => setPrinterId(v || null)} format={(v) => (v ? printers.find((p) => p.id === v)?.name || 'Printer' : 'Not loaded')} />
            </View>
          ) : null}
          <Button title={isNew ? 'Add spool' : 'Save changes'} onPress={save} busy={saving} />
        </Card>

        {usage.length ? (
          <Card>
            <Label>Recent use</Label>
            {usage.map((u) => (
              <View key={u.id} style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: t.text, fontSize: 14, fontWeight: '500' }} numberOfLines={1}>{u.label}</Text>
                  <Text style={{ color: t.muted, fontSize: 12 }}>{relativeDate(u.at)}</Text>
                </View>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: '600' }}>{grams(u.grams)}</Text>
                <Pressable hitSlop={10} accessibilityLabel={`Undo ${u.label}`} onPress={async () => { if (await confirm('Undo this?', `${grams(u.grams)} goes back on the spool.`, 'Undo')) act(() => api.undoUse(u.id)); }}>
                  <Icon name="close" size={14} color={t.muted} />
                </Pressable>
              </View>
            ))}
          </Card>
        ) : null}

        {spool ? <Pill title="Delete spool" kind="soft" icon="trash" onPress={remove} /> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  useRow: { flexDirection: 'row', gap: 8 },
  input: { height: 48, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, fontSize: 15 },
  track: { height: 10, borderRadius: 5, overflow: 'hidden' },
  fill: { height: 10, borderRadius: 5 },
});
