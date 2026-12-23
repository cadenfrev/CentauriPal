// Fix it from your phone: pick what went wrong, choose the suggested
// changes, and slice again.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Pill, tick } from '@/components/motion';
import { Card, Empty, Icon, Label } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import type { FixInfo } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { useSettings } from '@/lib/settings';

export default function FixScreen() {
  const t = useTheme();
  const { api } = useSettings();
  const extras = api?.extras;
  const params = useLocalSearchParams<{ alertId?: string; modelId?: string; printerId?: string }>();
  const [info, setInfo] = useState<FixInfo | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!extras) return;
    extras.fixes({ alertId: params.alertId, modelId: params.modelId, printerId: params.printerId, problem: problem || undefined })
      .then((r) => {
        setInfo(r);
        if (!problem && r.problem) setProblem(r.problem);
        setPicked(new Set(r.suggestions.filter((f) => f.patch).map((f) => f.id)));
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, [extras, params.alertId, params.modelId, params.printerId, problem]);

  if (!extras) return <View style={{ flex: 1, backgroundColor: t.background }}><Empty title="Needs your computer" body="Fixes run with the slicer in Spoolink on your computer. Connect through it in Settings." /></View>;

  const apply = async () => {
    if (!info?.modelId || !problem) return;
    setBusy(true);
    try {
      const r = await extras.applyFixes({ modelId: info.modelId, problem, fixIds: [...picked], printerId: info.printerId });
      tick('success');
      if (r.locked) {
        if (await confirm('Changes saved', `${r.applied.join(', ')}. Slicing again needs Spoolink Pro.`, 'See options')) router.push('/pro');
        else router.replace({ pathname: '/model/[id]', params: { id: info.modelId } });
      } else {
        router.replace({ pathname: '/model/[id]', params: { id: info.modelId } });
      }
    } catch (e: any) {
      notify('Could not apply the changes', e.message);
    } finally { setBusy(false); }
  };

  const changes = info?.suggestions.filter((f) => f.patch) || [];
  const tips = info?.suggestions.filter((f) => !f.patch) || [];

  return (
    <View style={{ flex: 1, backgroundColor: t.background }}>
      <Stack.Screen options={{ title: 'Fix the print' }} />
      <ScrollView contentContainerStyle={styles.content}>
        {error ? <Text style={{ color: t.bad }}>{error}</Text> : null}
        <Card>
          <Label>What went wrong?</Label>
          {info?.modelName ? <Text style={{ color: t.muted, fontSize: 13 }}>{info.modelName}</Text> : null}
          <View style={styles.chips}>
            {(info?.problems || []).map((p) => (
              <Pressable key={p.id} onPress={() => setProblem(p.id)} style={[styles.chip, { backgroundColor: problem === p.id ? t.text : t.track }]}>
                <Text style={{ color: problem === p.id ? t.background : t.text, fontSize: 13, fontWeight: '600' }}>{p.label}</Text>
              </Pressable>
            ))}
          </View>
        </Card>

        {problem && changes.length ? (
          <Card>
            <Label>Changes to try</Label>
            {changes.map((f) => {
              const on = picked.has(f.id);
              return (
                <Pressable key={f.id} style={[styles.row, { borderColor: t.border }]} onPress={() => setPicked((s) => { const n = new Set(s); if (on) n.delete(f.id); else n.add(f.id); return n; })}>
                  <View style={[styles.box, { borderColor: on ? t.tint : t.border, backgroundColor: on ? t.tint : 'transparent' }]}>
                    {on ? <Icon name="check" size={13} color="#fff" /> : null}
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }}>{f.title}</Text>
                    <Text style={{ color: t.muted, fontSize: 13, lineHeight: 18 }}>{f.why}</Text>
                  </View>
                </Pressable>
              );
            })}
            <Text style={{ color: t.muted, fontSize: 12, lineHeight: 17 }}>These are common fixes, not a diagnosis. You can see and undo each change in the model's settings.</Text>
            {info?.modelId ? (
              <Pill title={picked.size ? 'Apply and slice again' : 'Pick a change'} icon="layers" busy={busy} disabled={!picked.size || busy} onPress={apply} />
            ) : (
              <Text style={{ color: t.muted, fontSize: 13 }}>Open this from the model's page to apply the changes.</Text>
            )}
          </Card>
        ) : null}

        {problem && tips.length ? (
          <Card>
            <Label>Also check</Label>
            {tips.map((f) => (
              <View key={f.id} style={{ gap: 2, paddingVertical: 4 }}>
                <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }}>{f.title}</Text>
                <Text style={{ color: t.muted, fontSize: 13, lineHeight: 18 }}>{f.why.replace(/ No setting changes\.$/, '')}</Text>
              </View>
            ))}
          </Card>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  box: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
});
