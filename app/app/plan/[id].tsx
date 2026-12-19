import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ChipRow } from '@/components/controls';
import { PillTabs, Pill, PressScale, tick } from '@/components/motion';
import { Body, Button, Card, Field, Label } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import type { PlanStatus, Project } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { dayKey, grams, spoolLabel, today, useFilament } from '@/lib/filamentState';
import { usePrinters } from '@/lib/printers';
import { useSettings } from '@/lib/settings';

const numOrNull = (s: string) => { const n = Number(s.replace(',', '.')); return s.trim() && Number.isFinite(n) ? n : null; };

// Plan a print for a day (id "new"), or edit one.
export default function PlanScreen() {
  const t = useTheme();
  const params = useLocalSearchParams<{ id: string; date?: string }>();
  const isNew = params.id === 'new';
  const { api } = useSettings();
  const { data, act } = useFilament();
  const { printers } = usePrinters();
  const plan = !isNew ? data?.plans.find((p) => p.id === params.id) || null : null;

  const [title, setTitle] = useState('');
  const [date, setDate] = useState(params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : today());
  const [printerId, setPrinterId] = useState<string | null>(null);
  const [spoolId, setSpoolId] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [gramsText, setGrams] = useState('');
  const [hours, setHours] = useState('');
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState<PlanStatus>('planned');
  const [projects, setProjects] = useState<Project[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => { api?.projects().then((p) => setProjects(p.filter((x) => x.status !== 'done'))).catch(() => {}); }, [api]);
  useEffect(() => {
    if (!plan) return;
    setTitle(plan.title); setDate(plan.date); setPrinterId(plan.printerId); setSpoolId(plan.spoolId); setProjectId(plan.projectId);
    setGrams(plan.grams != null ? String(plan.grams) : ''); setHours(plan.hours != null ? String(plan.hours) : ''); setNotes(plan.notes || ''); setStatus(plan.status);
  }, [plan?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Picking a printer picks the spool loaded on it.
  const choosePrinter = (id: string | null) => {
    setPrinterId(id);
    const loaded = id ? data?.spools.find((s) => s.printerId === id && s.remainingG > 0) : null;
    if (loaded && !spoolId) setSpoolId(loaded.id);
  };

  if (!api) return null;

  const save = async () => {
    setSaving(true);
    const input = { title, date, printerId, spoolId, projectId, grams: numOrNull(gramsText), hours: numOrNull(hours), notes, status };
    const ok = await act(() => (isNew ? api.addPlan(input) : api.updatePlan(params.id, input)));
    setSaving(false);
    if (ok) router.back();
  };

  const remove = async () => {
    if (!plan) return;
    if (!(await confirm('Delete this plan?', plan.usageId ? 'The filament it used goes back on the spool.' : 'It comes off your calendar.', 'Delete', true))) return;
    if (await act(() => api.removePlan(plan.id))) router.back();
  };

  const spools = (data?.spools || []).filter((s) => s.remainingG > 0 || s.id === spoolId);
  const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return dayKey(d); });
  if (!days.includes(date)) days.unshift(date);

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ title: isNew ? 'Plan a print' : 'Planned print' }} />
      <ScrollView style={{ backgroundColor: t.background }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Card>
          <Field label="What are you printing?" value={title} onChangeText={setTitle} placeholder="Desk organizer" autoCapitalize="sentences" />
          <View style={{ gap: 6 }}>
            <Label>Day</Label>
            <ChipRow<string> value={date} options={days} onChange={setDate} format={(d) => {
              if (d === today()) return 'Today';
              const dt = new Date(d + 'T12:00:00');
              return dt.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: d.slice(5, 7) === today().slice(5, 7) ? undefined : 'short' });
            }} />
          </View>
          {printers && printers.length ? (
            <View style={{ gap: 6 }}>
              <Label>Printer</Label>
              <ChipRow<string> value={printerId || ''} options={['', ...printers.map((p) => p.id)]} onChange={(v) => choosePrinter(v || null)} format={(v) => (v ? printers.find((p) => p.id === v)?.name || 'Printer' : 'Any')} />
            </View>
          ) : null}
          <View style={{ gap: 6 }}>
            <Label>Filament</Label>
            {spools.length ? (
              <ChipRow<string> value={spoolId || ''} options={['', ...spools.map((s) => s.id)]} onChange={(v) => setSpoolId(v || null)}
                format={(v) => { if (!v) return 'None'; const s = spools.find((x) => x.id === v); return s ? `${spoolLabel(s)} · ${grams(s.remainingG)}` : 'Spool'; }} />
            ) : (
              <PressScale onPress={() => router.push({ pathname: '/spool/[id]', params: { id: 'new' } })}>
                <Text style={{ color: t.tint, fontSize: 14, fontWeight: '600' }}>Add a spool first</Text>
              </PressScale>
            )}
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Field label="Filament (g)" value={gramsText} onChangeText={setGrams} keyboardType="decimal-pad" placeholder="From your slicer" /></View>
            <View style={{ flex: 1 }}><Field label="Print time (h)" value={hours} onChangeText={setHours} keyboardType="decimal-pad" placeholder="3.5" /></View>
          </View>
          {projects.length ? (
            <View style={{ gap: 6 }}>
              <Label>Project</Label>
              <ChipRow<string> value={projectId || ''} options={['', ...projects.map((p) => p.id)]} onChange={(v) => setProjectId(v || null)} format={(v) => (v ? projects.find((p) => p.id === v)?.name || 'Project' : 'None')} />
            </View>
          ) : null}
          <Field label="Notes" value={notes} onChangeText={setNotes} placeholder="Plate, settings, who it's for…" />
          {!isNew ? (
            <View style={{ gap: 6 }}>
              <Label>Status</Label>
              <PillTabs<PlanStatus> value={status} onChange={(s) => { tick(); setStatus(s); }} options={[{ value: 'planned', label: 'Planned' }, { value: 'done', label: 'Done' }, { value: 'skipped', label: 'Skipped' }]} />
            </View>
          ) : null}
          <Body style={{ color: t.muted, fontSize: 12 }}>When you mark it done, its grams come off the chosen spool.</Body>
          <Button title={isNew ? 'Add to calendar' : 'Save'} onPress={save} busy={saving} disabled={!title.trim()} />
        </Card>
        {plan ? <Pill title="Delete plan" kind="soft" icon="trash" onPress={remove} /> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
});
