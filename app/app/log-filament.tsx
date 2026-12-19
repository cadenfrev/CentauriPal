import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { ChipRow } from '@/components/controls';
import { Body, Button, Card, Field, Label } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { grams, spoolLabel, useFilament } from '@/lib/filamentState';
import { useSettings } from '@/lib/settings';

// Take a finished print's filament off a spool.
export default function LogFilamentScreen() {
  const t = useTheme();
  const { printerId, sourceId, label, at } = useLocalSearchParams<{ printerId?: string; sourceId?: string; label?: string; at?: string }>();
  const { api } = useSettings();
  const { data, act } = useFilament();
  const spools = (data?.spools || []).filter((s) => s.remainingG > 0);
  const loaded = spools.find((s) => s.printerId === printerId);
  const [spoolId, setSpoolId] = useState<string>(loaded?.id || spools[0]?.id || '');
  const [g, setG] = useState('');
  const [saving, setSaving] = useState(false);
  const n = Number(g.replace(',', '.'));

  if (!api) return null;

  const save = async () => {
    setSaving(true);
    const ok = await act(() => api.useSpool(spoolId, { grams: n, label: label || 'Print', printerId: printerId || null, at, sourceId }));
    setSaving(false);
    if (ok) router.back();
  };

  return (
    <ScrollView style={{ backgroundColor: t.background }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: 'Log filament' }} />
      <Card>
        <Text style={{ color: t.text, fontSize: 18, fontWeight: '600' }} numberOfLines={2}>{label || 'Print'}</Text>
        {spools.length ? (
          <>
            <View style={{ gap: 6 }}>
              <Label>Spool</Label>
              <ChipRow<string> value={spoolId} options={spools.map((s) => s.id)} onChange={setSpoolId}
                format={(v) => { const s = spools.find((x) => x.id === v); return s ? `${spoolLabel(s)} · ${grams(s.remainingG)}` : 'Spool'; }} />
            </View>
            <Field label="Grams used" value={g} onChangeText={setG} keyboardType="decimal-pad" placeholder="From your slicer" autoFocus />
            <Body style={{ color: t.muted, fontSize: 12 }}>Printers don't report how much filament a job used, so take the number from your slicer. For a failed print, enter roughly what came out.</Body>
            <Button title="Log it" onPress={save} busy={saving} disabled={!spoolId || !(n > 0)} />
          </>
        ) : (
          <>
            <Body style={{ color: t.muted }}>Add a spool first, then log what this print used.</Body>
            <Button title="Add spool" onPress={() => router.replace({ pathname: '/spool/[id]', params: { id: 'new' } })} />
          </>
        )}
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
});
