import * as DocumentPicker from 'expo-document-picker';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Pill, PillTabs, ProgressButton, PressScale } from '@/components/motion';
import { Body, Card, Empty, Icon, Label } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { Model, Project, ProjectStatus } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { bytes, cleanFilename, relativeDate } from '@/lib/format';
import { useSettings } from '@/lib/settings';

export default function ProjectScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api } = useSettings();
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [name, setName] = useState('');
  const [upload, setUpload] = useState<number | null>(null);
  const [logging, setLogging] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async () => {
    if (!api || !id) return;
    try {
      const p = await api.project(String(id));
      setProject(p);
      setNotes(p.notes);
      setName(p.name);
    } catch (e: any) {
      setError(e.message);
    }
  }, [api, id]);

  // Reload when coming back from a model, so its saved settings show here.
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => () => clearTimeout(saveTimer.current), []);

  if (!api) return <Empty title="Not connected" />;
  if (error && !project) return <View style={{ flex: 1, backgroundColor: t.background }}><Empty title="Could not open project" body={error} /></View>;
  if (!project) return <View style={[styles.center, { backgroundColor: t.background }]}><ActivityIndicator color={t.muted} /></View>;

  const patch = async (p: Partial<Pick<Project, 'name' | 'notes' | 'status'>>) => {
    try {
      setProject(await api.updateProject(project.id, p));
    } catch (e: any) {
      notify('Could not save', e.message);
    }
  };

  // Notes save themselves a moment after you stop typing.
  const onNotes = (v: string) => {
    setNotes(v);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => patch({ notes: v }), 800);
  };

  const pickAndUpload = async () => {
    const res = await DocumentPicker.getDocumentAsync({
      // Many phones don't know an STL MIME type, so allow any file and check the name.
      type: Platform.OS === 'web' ? ['.stl', 'model/stl', 'application/sla'] : '*/*',
      multiple: true,
      copyToCacheDirectory: true,
    });
    if (res.canceled) return;
    const files = res.assets.filter((a) => /\.stl$/i.test(a.name));
    if (!files.length) return notify('Not an STL file', 'Pick a file that ends in .stl.');
    setUpload(0);
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const r = await api.uploadModel(project.id, { uri: f.uri, name: f.name, mimeType: f.mimeType, file: f.file }, (x) =>
          setUpload((i + x) / files.length),
        );
        setProject(r.project);
      }
      setUpload(1);
      await new Promise((r) => setTimeout(r, 450));
    } catch (e: any) {
      notify('Upload failed', e.message);
    } finally {
      setUpload(null);
    }
  };

  const removeModel = async (modelId: string, modelName: string) => {
    if (!(await confirm('Delete model?', `${modelName} will be removed from this project.`, 'Delete', true))) return;
    try {
      await api.deleteModel(project.id, modelId);
      await load();
    } catch (e: any) {
      notify('Could not delete', e.message);
    }
  };

  const removeProject = async () => {
    if (!(await confirm('Delete project?', `"${project.name}" and its STL files will be deleted for good.`, 'Delete project', true))) return;
    try {
      await api.deleteProject(project.id);
      router.back();
    } catch (e: any) {
      notify('Could not delete', e.message);
    }
  };

  const logCurrentPrint = async () => {
    setLogging(true);
    try {
      setProject(await api.logPrint(project.id));
    } catch (e: any) {
      notify('Could not add print', e.message);
    } finally {
      setLogging(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ title: project.name }} />
      <ScrollView style={{ backgroundColor: t.background }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Card>
          <TextInput
            value={name}
            onChangeText={setName}
            onBlur={() => name.trim() && name !== project.name && patch({ name })}
            style={[styles.title, { color: t.text }]}
            placeholder="Project name"
            placeholderTextColor={t.muted}
          />
          <PillTabs<ProjectStatus>
            value={project.status}
            onChange={(status) => patch({ status })}
            options={[{ value: 'active', label: 'Active' }, { value: 'later', label: 'Later' }, { value: 'done', label: 'Done' }]}
          />
        </Card>

        <Card>
          <View style={styles.row}>
            <Label style={{ flex: 1 }}>STL models</Label>
          </View>
          {project.models.length === 0 ? (
            <Body style={{ color: t.muted }}>No models yet. Upload STL files to preview them in 3D.</Body>
          ) : (
            project.models.map((m) => (
              <View key={m.id} style={[styles.modelRow, { borderColor: t.border }]}>
                <PressScale
                  flex
                  style={styles.modelMain}
                  onPress={() => router.push({ pathname: '/model/[id]', params: { id: m.id, name: m.name } })}>
                  <View style={[styles.swatch, { backgroundColor: m.settings?.color || t.tint, borderColor: t.border }]}>
                    <Icon name="cube" size={16} color="#ffffff" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.text, fontSize: 15, fontWeight: '500' }} numberOfLines={1}>{m.name}</Text>
                    <Text style={{ color: t.muted, fontSize: 12 }} numberOfLines={2}>{modelSummary(m)}</Text>
                  </View>
                  <View style={[styles.viewPill, { backgroundColor: t.track }]}>
                    <Text style={{ color: t.text, fontSize: 12, fontWeight: '600' }}>Open</Text>
                  </View>
                </PressScale>
                <Pressable hitSlop={10} onPress={() => removeModel(m.id, m.name)} accessibilityLabel={`Delete ${m.name}`}>
                  <Icon name="trash" size={18} color={t.muted} />
                </Pressable>
              </View>
            ))
          )}
          <ProgressButton title="Upload STL" progress={upload} onPress={pickAndUpload} doneTitle="Uploaded" />
        </Card>

        <Card>
          <Label>Notes</Label>
          <TextInput
            value={notes}
            onChangeText={onNotes}
            multiline
            placeholder="Filament, settings, what's left to do…"
            placeholderTextColor={t.muted}
            style={[styles.notes, { color: t.text, borderColor: t.border }]}
          />
        </Card>

        <Card>
          <Label>Prints</Label>
          {project.prints?.length ? (
            project.prints.map((p, i) => (
              <View key={i} style={styles.row}>
                <Body style={{ flex: 1 }} numberOfLines={1}>{cleanFilename(p.filename)}</Body>
                <Text style={{ color: t.muted, fontSize: 12 }}>{p.state}{p.progress != null ? ` ${Math.round(p.progress)}%` : ''} · {relativeDate(p.at)}</Text>
              </View>
            ))
          ) : (
            <Body style={{ color: t.muted }}>Add the printer's current job here to keep a record of what you printed for this project.</Body>
          )}
          <Pill title="Add current print" kind="soft" busy={logging} onPress={logCurrentPrint} />
        </Card>

        <Pill title="Delete project" kind="soft" icon="trash" onPress={removeProject} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function modelSummary(m: Model) {
  const st = m.settings;
  if (!st) return bytes(m.size);
  const parts = [`${st.scalePct}%`, st.material, `${st.layerHeight.toFixed(2)} mm`];
  if (m.dims) {
    const k = st.scalePct / 100;
    parts.push(`${Math.round(m.dims.x * k)}×${Math.round(m.dims.y * k)}×${Math.round(m.dims.z * k)} mm`);
  }
  if (st.copies > 1) parts.push(`×${st.copies}`);
  return parts.join(' · ');
}

const styles = StyleSheet.create({
  swatch: { width: 34, height: 34, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
  title: { fontSize: 26, fontWeight: '600', letterSpacing: -0.6, paddingVertical: 4 },
  viewPill: { paddingHorizontal: 10, height: 26, borderRadius: 13, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modelRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  modelMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  notes: { minHeight: 120, textAlignVertical: 'top', fontSize: 15, lineHeight: 21, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 14 },
});
