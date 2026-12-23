import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { ChipRow, ColorSwatches, colorName, Stepper } from '@/components/controls';
import { PillTabs, Skeleton } from '@/components/motion';
import { SliceCard } from '@/components/SliceCard';
import { BigNumber, Card, Empty, Label } from '@/components/ui';
import { UpdateComputer } from '@/components/UpdateComputer';
import { Viewer3D } from '@/components/Viewer3D';
import { useTheme } from '@/constants/Colors';
import { Model, ModelSettings, Supports } from '@/lib/api';
import { notify } from '@/lib/confirm';
import { useSettings } from '@/lib/settings';
import { useWebSource } from '@/lib/useWebSource';

const PLATE = 256; // Centauri Carbon build volume, mm
const MATERIALS = ['PLA', 'PETG', 'ABS', 'ASA', 'TPU', 'PLA-CF', 'PETG-CF', 'PA-CF'];
const LAYERS = [0.08, 0.12, 0.16, 0.2, 0.24, 0.28];
const INFILL = [5, 10, 15, 20, 30, 50, 100];
const SCALES = [25, 50, 75, 100, 150, 200];

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export default function ModelScreen() {
  const t = useTheme();
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const { api } = useSettings();
  const [model, setModel] = useState<Model | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [settings, setSettings] = useState<ModelSettings | null>(null);
  const [save, setSave] = useState<SaveState>('idle');
  const [error, setError] = useState<string | null>(null);
  const initial = useRef<{ scale: number; color: string } | null>(null);
  const pending = useRef<Partial<ModelSettings>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const [viewerTick, setViewerTick] = useState(0);
  const [touching, setTouching] = useState(false);
  const viewer = useWebSource(api && id && ready && initial.current ? () => api.viewerSource(String(id), t.scheme, initial.current!).then((v) => (v.uri ? { ...v, uri: `${v.uri}&v=${viewerTick}` } : v)) : null, [api, id, ready, t.scheme, viewerTick]);

  // Coming back from the full-screen slicer: pick up what changed there.
  const [focusTick, setFocusTick] = useState(0);
  const firstFocus = useRef(true);
  useFocusEffect(useCallback(() => {
    if (firstFocus.current) { firstFocus.current = false; return; }
    setFocusTick((n) => n + 1);
  }, []));

  useEffect(() => {
    if (!api || !id) return;
    api.model(String(id))
      .then((r) => {
        initial.current = { scale: r.model.settings.scalePct, color: r.model.settings.color };
        setModel(r.model);
        setProjectId(r.projectId);
        setSettings(r.model.settings);
        setReady(true);
        if (focusTick) setViewerTick((n) => n + 1);
      })
      .catch((e) => setError(e.message));
  }, [api, id, focusTick]);

  const flush = useCallback(async () => {
    if (!api || !projectId || !id) return;
    const patch = pending.current;
    pending.current = {};
    if (!Object.keys(patch).length) return;
    setSave('saving');
    try {
      const r = await api.updateModel(projectId, String(id), { settings: patch });
      setModel(r.model);
      setSave('saved');
    } catch (e: any) {
      setSave('error');
      notify('Could not save settings', e.message);
    }
  }, [api, projectId, id]);

  // Save shortly after the last change, and right away when leaving.
  useEffect(() => () => { clearTimeout(timer.current); flush(); }, [flush]);

  const update = (patch: Partial<ModelSettings>) => {
    setSettings((s) => (s ? { ...s, ...patch } : s));
    pending.current = { ...pending.current, ...patch };
    setSave('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 600);
  };

  if (!api) return <Empty title="Not connected" />;
  if (error) return <View style={{ flex: 1, backgroundColor: t.background }}><Empty title="Could not open this model" body={error} /></View>;

  const s = settings;
  const dims = model?.dims && s ? { x: model.dims.x * s.scalePct / 100, y: model.dims.y * s.scalePct / 100, z: model.dims.z * s.scalePct / 100 } : null;
  const fits = dims ? dims.x <= PLATE && dims.y <= PLATE && dims.z <= PLATE : null;

  const saveLabel = save === 'saving' ? 'Saving…' : save === 'saved' ? 'Saved' : save === 'error' ? 'Not saved' : '';

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen
        options={{
          title: model?.name || (name ? String(name) : '3D preview'),
          headerRight: () => (
            <View style={styles.saveBadge}>
              {save === 'saving' ? <ActivityIndicator size="small" color={t.muted} /> : null}
              <Text style={{ color: save === 'error' ? t.bad : t.muted, fontSize: 13 }}>{saveLabel}</Text>
            </View>
          ),
        }}
      />
      <ScrollView style={{ backgroundColor: t.background }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" scrollEnabled={!touching}>
        <UpdateComputer />
        <Card style={{ padding: 0, overflow: 'hidden', gap: 0 }}>
          {ready ? (
            <Viewer3D
              source={viewer}
              message={s ? { scale: s.scalePct, color: s.color } : undefined}
              onTouching={setTouching}
              open={{ model: String(id), scale: s?.scalePct, color: s?.color }}
              tools={!!api.extras}
            />
          ) : (
            <View style={[styles.viewer, styles.center]}><ActivityIndicator color={t.muted} /></View>
          )}
        </Card>

        {model?.source?.format === '3mf' ? <ThreeMfNote source={model.source} /> : null}

        {!s ? (
          <Card><Skeleton w="40%" h={14} /><Skeleton w="70%" h={36} /><Skeleton w="100%" h={34} r={17} /></Card>
        ) : (
          <>
            <Card>
              <View style={styles.rowBetween}>
                <View style={{ gap: 2 }}>
                  <Label>Scale</Label>
                  <BigNumber value={s.scalePct} decimals={Number.isInteger(s.scalePct) ? 0 : 1} suffix="%" size={34} />
                </View>
                <Stepper value={s.scalePct} min={5} max={1000} step={5} onChange={(v) => update({ scalePct: v })} format={(v) => `${v}%`} />
              </View>
              <ChipRow value={s.scalePct} options={SCALES} onChange={(v) => update({ scalePct: v })} format={(v) => `${v}%`} />
              {dims ? (
                <View style={[styles.sizeRow, { backgroundColor: t.track }]}>
                  <Text style={{ color: t.text, fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
                    {dims.x.toFixed(1)} × {dims.y.toFixed(1)} × {dims.z.toFixed(1)} mm
                  </Text>
                  <Text style={{ color: fits ? t.good : t.bad, fontSize: 13, fontWeight: '600' }}>{fits ? 'Fits the bed' : 'Too big for 256 mm'}</Text>
                </View>
              ) : null}
            </Card>

            <Card>
              <Label>Filament</Label>
              <ChipRow value={s.material} options={MATERIALS} onChange={(v) => update({ material: v })} />
              <View style={styles.rowBetween}>
                <Text style={{ color: t.muted, fontSize: 13 }}>Color</Text>
                <Text style={{ color: t.text, fontSize: 13, fontWeight: '600' }}>{colorName(s.color)}</Text>
              </View>
              <ColorSwatches value={s.color} onChange={(v) => update({ color: v })} />
            </Card>

            <Card>
              <Label>Quality</Label>
              <Text style={{ color: t.muted, fontSize: 13 }}>Layer height</Text>
              <ChipRow value={s.layerHeight} options={LAYERS} onChange={(v) => update({ layerHeight: v })} format={(v) => `${v.toFixed(2)} mm`} />
              <Text style={{ color: t.muted, fontSize: 13, marginTop: 4 }}>Infill</Text>
              <ChipRow value={s.infillPct} options={INFILL} onChange={(v) => update({ infillPct: v })} format={(v) => `${v}%`} />
              <Text style={{ color: t.muted, fontSize: 13, marginTop: 4 }}>Supports</Text>
              <PillTabs<Supports>
                value={s.supports}
                onChange={(v) => update({ supports: v })}
                options={[{ value: 'none', label: 'None' }, { value: 'bed', label: 'Touching bed' }, { value: 'everywhere', label: 'Everywhere' }]}
              />
              <View style={[styles.rowBetween, { marginTop: 6 }]}>
                <Text style={{ color: t.text, fontSize: 15, fontWeight: '500' }}>Copies</Text>
                <Stepper value={s.copies} min={1} max={99} onChange={(v) => update({ copies: v })} />
              </View>
            </Card>

            <SliceCard key={focusTick} modelId={String(id)} color={s.color} onTouching={setTouching} beforeSlice={async () => { clearTimeout(timer.current); await flush(); }} />

            <Card>
              <Label>Notes for this part</Label>
              <TextInput
                value={s.notes}
                onChangeText={(v) => update({ notes: v })}
                multiline
                placeholder="Orientation, brim, anything to remember…"
                placeholderTextColor={t.muted}
                style={[styles.notes, { color: t.text, borderColor: t.border }]}
              />
            </Card>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function ThreeMfNote({ source }: { source: NonNullable<Model['source']> }) {
  const t = useTheme();
  const r = source.ready;
  const lines = [
    source.objects > 1 ? `All ${source.objects} objects, placed where the project had them.` : 'The object, placed where the project had it.',
    source.plates > 1 ? `This project has ${source.plates} plates. Spoolink shows and slices plate 1.` : null,
    r ? `Plate ${r.plates > 1 ? '1' : ''} was already sliced${r.printerModel ? ` for a ${r.printerModel}` : ''}. Print it as it is below, with its own settings${r.filaments.length > 1 ? ' and colours' : ''}.`.replace('Plate  was', 'It was') : 'Not sliced yet. Slice it below with Spoolink\'s settings.',
  ].filter(Boolean) as string[];
  return (
    <Card>
      <Label>3MF project</Label>
      {lines.map((l) => <Text key={l} style={{ color: t.text, fontSize: 14, lineHeight: 20 }}>{l}</Text>)}
    </Card>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
  viewer: { width: '100%', height: 340 },
  center: { alignItems: 'center', justifyContent: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sizeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  saveBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8 },
  notes: { minHeight: 90, textAlignVertical: 'top', fontSize: 15, lineHeight: 21, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 14 },
});
