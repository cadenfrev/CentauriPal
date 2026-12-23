import * as DocumentPicker from 'expo-document-picker';
import * as WebBrowser from 'expo-web-browser';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Pill, PillTabs, ProgressButton, PressScale } from '@/components/motion';
import { Body, Card, Empty, Icon, Label } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { Model, Project, ProjectLink, ProjectStatus } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { bytes, cleanFilename, relativeDate } from '@/lib/format';
import { usePrinters } from '@/lib/printers';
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
  const [logging, setLogging] = useState<string | null>(null);
  const [linkUrl, setLinkUrl] = useState('');
  const [addingLink, setAddingLink] = useState(false);
  const { printers, statuses } = usePrinters();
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
      // Phones (iPhone Files especially) don't know an STL type and grey the
      // files out when the picker asks for one, so allow any file and check
      // the name afterwards.
      type: '*/*',
      multiple: true,
      copyToCacheDirectory: true,
    });
    if (res.canceled) return;
    const files = res.assets.filter((a) => /\.(stl|3mf)$/i.test(a.name));
    if (!files.length) return notify('Not a model file', 'Pick a file that ends in .stl or .3mf.');
    if (api.kind === 'local' && files.some((f) => /\.3mf$/i.test(f.name))) {
      return notify('3MF needs your computer', 'Opening 3MF projects runs in Spoolink on your computer. Connect through it in Settings, or pick an STL file.');
    }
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
    if (!(await confirm('Delete project?', `"${project.name}" and its model files will be deleted for good.`, 'Delete project', true))) return;
    try {
      await api.deleteProject(project.id);
      router.back();
    } catch (e: any) {
      notify('Could not delete', e.message);
    }
  };

  const logCurrentPrint = async (printerId?: string) => {
    setLogging(printerId || 'any');
    try {
      setProject(await api.logPrint(project.id, printerId));
    } catch (e: any) {
      notify('Could not add print', e.message);
    } finally {
      setLogging(null);
    }
  };

  const addLink = async () => {
    if (!linkUrl.trim()) return;
    setAddingLink(true);
    try {
      const r = await api.addLink(project.id, linkUrl);
      setProject(r.project);
      setLinkUrl('');
    } catch (e: any) {
      notify('Could not add link', e.message);
    } finally {
      setAddingLink(false);
    }
  };

  const removeLink = async (l: ProjectLink) => {
    if (!(await confirm('Remove link?', `${l.title} will be removed from this project.`, 'Remove', true))) return;
    try {
      setProject((await api.removeLink(project.id, l.id)).project);
    } catch (e: any) {
      notify('Could not remove link', e.message);
    }
  };

  // Printers with a job on them, to log the right one.
  const busyPrinters = (printers || []).filter((p) => ['printing', 'preparing', 'pausing', 'paused', 'complete'].includes(statuses[p.id]?.state));
  const logTargets = busyPrinters.length ? busyPrinters : (printers || []).slice(0, 1);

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
            <Label style={{ flex: 1 }}>Models</Label>
          </View>
          {project.models.length === 0 ? (
            <Body style={{ color: t.muted }}>No models yet. Upload STL files or 3MF projects to preview them in 3D and print them.</Body>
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
          <ProgressButton title="Upload STL or 3MF" progress={upload} onPress={pickAndUpload} doneTitle="Uploaded" />
        </Card>

        <Card>
          <Label>Model links</Label>
          {project.links?.length ? (
            project.links.map((l) => <LinkRow key={l.id} link={l} onRemove={() => removeLink(l)} />)
          ) : (
            <Body style={{ color: t.muted, fontSize: 14 }}>Save model pages from Printables, MakerWorld, Thingiverse, Thangs or Cults to come back to them.</Body>
          )}
          <View style={styles.linkInput}>
            <TextInput
              value={linkUrl}
              onChangeText={setLinkUrl}
              onSubmitEditing={addLink}
              placeholder="Paste a link to a model page"
              placeholderTextColor={t.muted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="done"
              style={[styles.linkField, { color: t.text, backgroundColor: t.card, borderColor: t.border }]}
            />
            <Pill title="Add" icon="link" busy={addingLink} disabled={!linkUrl.trim()} onPress={addLink} />
          </View>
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
                <Text style={{ color: t.muted, fontSize: 12 }}>{p.printerName && (printers?.length || 0) > 1 ? `${p.printerName} · ` : ''}{p.state}{p.progress != null ? ` ${Math.round(p.progress)}%` : ''} · {relativeDate(p.at)}</Text>
              </View>
            ))
          ) : (
            <Body style={{ color: t.muted }}>Add the printer's current job here to keep a record of what you printed for this project.</Body>
          )}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {logTargets.length > 1 || (logTargets.length === 1 && (printers?.length || 0) > 1) ? (
              logTargets.map((p) => (
                <Pill key={p.id} title={`Add from ${p.name}`} kind="soft" busy={logging === p.id} onPress={() => logCurrentPrint(p.id)} />
              ))
            ) : (
              <Pill title="Add current print" kind="soft" busy={logging != null} onPress={() => logCurrentPrint(logTargets[0]?.id)} />
            )}
          </View>
        </Card>

        <Pill title="Delete project" kind="soft" icon="trash" onPress={removeProject} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const SITE_COLORS: Record<string, string> = {
  Printables: '#fa6831', MakerWorld: '#00ae42', Thingiverse: '#248bfb', Thangs: '#6f4cff', Cults: '#e0245e', MyMiniFactory: '#0b8bd7',
};

function LinkRow({ link, onRemove }: { link: ProjectLink; onRemove: () => void }) {
  const t = useTheme();
  const [broken, setBroken] = useState(false);
  const color = SITE_COLORS[link.site] || t.tint;
  return (
    <View style={[styles.modelRow, { borderColor: t.border }]}>
      <PressScale flex style={styles.modelMain} onPress={() => WebBrowser.openBrowserAsync(link.url).catch(() => notify('Could not open link', link.url))}>
        <View style={[styles.linkThumb, { backgroundColor: color }]}>
          {link.image && !broken ? (
            <Image source={{ uri: link.image }} style={StyleSheet.absoluteFill} resizeMode="cover" onError={() => setBroken(true)} />
          ) : (
            <Text style={styles.linkInitial}>{(link.site || '?').slice(0, 1).toUpperCase()}</Text>
          )}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: t.text, fontSize: 15, fontWeight: '500' }} numberOfLines={2}>{link.title}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={[styles.siteDot, { backgroundColor: color }]} />
            <Text style={{ color: t.muted, fontSize: 12 }} numberOfLines={1}>{link.site}</Text>
          </View>
        </View>
        <View style={[styles.viewPill, { backgroundColor: t.track }]}>
          <Text style={{ color: t.text, fontSize: 12, fontWeight: '600' }}>Visit</Text>
        </View>
      </PressScale>
      <Pressable hitSlop={10} onPress={onRemove} accessibilityLabel={`Remove ${link.title}`}>
        <Icon name="trash" size={18} color={t.muted} />
      </Pressable>
    </View>
  );
}

function modelSummary(m: Model) {
  const st = m.settings;
  if (!st) return bytes(m.size);
  const parts = [`${st.scalePct}%`, st.material, `${st.layerHeight.toFixed(2)} mm`];
  const src = m.source;
  if (src?.format === '3mf') {
    parts.unshift(src.ready ? `3MF, sliced for ${src.ready.printerModel || 'printing'}` : `3MF${src.objects > 1 ? `, ${src.objects} objects` : ''}`);
  }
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
  linkInput: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  linkField: { flex: 1, minWidth: 0, height: 46, borderRadius: 23, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, fontSize: 15 },
  linkThumb: { width: 52, height: 52, borderRadius: 14, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  linkInitial: { color: '#fff', fontSize: 20, fontWeight: '700' },
  siteDot: { width: 6, height: 6, borderRadius: 3 },
  notes: { minHeight: 120, textAlignVertical: 'top', fontSize: 15, lineHeight: 21, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 14 },
});
