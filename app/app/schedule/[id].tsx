// Plan a project: how long each part takes, how fast to finish, and a
// suggested timetable across the printers that can go on the calendar.
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Stepper } from '@/components/controls';
import { FadeIn, Pill, PillTabs, ProgressButton, Toggle } from '@/components/motion';
import { CardHeader, SETTING_COLORS } from '@/components/SettingsRow';
import { Body, Button, Card, Empty, Icon, Label } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import type { Plan, ScheduleItem, SchedulePart, SchedulePrinter, ScheduleSource, ScheduleSuggestion } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { duration } from '@/lib/format';
import { pickAndUploadModels } from '@/lib/pickModels';
import { useSettings } from '@/lib/settings';

type Pace = 'asap' | 'days';

const SOURCE: Record<ScheduleSource, string> = {
  file: 'from the 3MF file',
  slice: 'from its slice',
  similar: 'from a slice for another printer',
  estimate: 'rough guess from its size',
};

const hourLabel = (h: number) => {
  const hh = Math.floor(h) % 24;
  const mm = Math.round((h % 1) * 60);
  const d = new Date(2000, 0, 1, hh, mm);
  return h >= 24 ? 'Midnight' : d.toLocaleTimeString([], { hour: 'numeric', minute: mm ? '2-digit' : undefined });
};
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const whenLabel = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function ScheduleScreen() {
  const t = useTheme();
  const { api } = useSettings();
  const extras = api?.extras;
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const [parts, setParts] = useState<SchedulePart[] | null>(null);
  const [printers, setPrinters] = useState<SchedulePrinter[]>([]);
  const [planned, setPlanned] = useState<Plan[]>([]);
  const [copies, setCopies] = useState<Record<string, number>>({});
  const [use, setUse] = useState<Record<string, boolean>>({});
  const [pace, setPace] = useState<Pace>('asap');
  const [days, setDays] = useState(3);
  const [startHour, setStartHour] = useState(8);
  const [endHour, setEndHour] = useState(22);
  const [plan, setPlan] = useState<ScheduleSuggestion | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [upload, setUpload] = useState<number | null>(null);
  const [queueToo, setQueueToo] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!extras || !id) return;
    try {
      const r = await extras.schedule(String(id));
      setParts(r.parts);
      setPrinters(r.printers);
      setPlanned(r.planned);
      setCopies((c) => Object.fromEntries(r.parts.map((p) => [p.modelId, c[p.modelId] ?? p.copies])));
      setUse((u) => Object.fromEntries(r.printers.map((p) => [p.id, u[p.id] ?? true])));
      setError(null);
    } catch (e: any) { setError(e.message); }
  }, [extras, id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!api || !extras) {
    return (
      <View style={{ flex: 1, backgroundColor: t.background, padding: 16 }}>
        <Empty title="Needs your computer" body="Scheduling runs in Spoolink on your computer. Connect through it in Settings." />
      </View>
    );
  }

  const changed = () => setPlan(null);
  const addFiles = async () => {
    try {
      if (await pickAndUploadModels(api, String(id), setUpload)) { await load(); changed(); }
    } catch (e: any) { notify('Upload failed', e.message); } finally { setUpload(null); }
  };

  const suggest = async () => {
    setBusy('suggest');
    try {
      const r = await extras.scheduleSuggest(String(id), {
        parts: (parts || []).filter((p) => (copies[p.modelId] ?? 0) > 0).map((p) => ({ modelId: p.modelId, copies: copies[p.modelId] })),
        printerIds: printers.filter((p) => use[p.id]).map((p) => p.id),
        days: pace === 'days' ? days : null,
        startHour, endHour,
      });
      setPlan(r);
    } catch (e: any) { notify('Could not plan it', e.message); } finally { setBusy(null); }
  };

  const save = async () => {
    if (!plan) return;
    if (planned.length && !(await confirm('Replace the current schedule?', `This project already has ${planned.length} planned ${planned.length === 1 ? 'print' : 'prints'} on the calendar. They'll be swapped for this plan.`, 'Replace'))) return;
    setBusy('save');
    try {
      const r = await extras.scheduleSave(String(id), plan.items, queueToo);
      setPlanned(r.planned);
      setPlan(null);
      notify('On your calendar', `${r.planned.length} ${r.planned.length === 1 ? 'print is' : 'prints are'} planned.${r.queued ? ` ${r.queued} lined up in the print queue.` : ''} Spoolink lets you know when each next part is ready to start.`);
    } catch (e: any) { notify('Could not save', e.message); } finally { setBusy(null); }
  };

  const clear = async () => {
    if (!(await confirm('Clear the schedule?', 'Removes this project\'s planned prints from the calendar. Prints already in the queue stay there.', 'Clear', true))) return;
    try { const r = await extras.scheduleClear(String(id)); setPlanned(r.planned); } catch (e: any) { notify('Could not clear', e.message); }
  };

  const totalCopies = (parts || []).reduce((s, p) => s + (copies[p.modelId] ?? 0), 0);
  const totalSec = (parts || []).reduce((s, p) => s + (p.seconds ?? 0) * (copies[p.modelId] ?? 0), 0);
  const chosenPrinters = printers.filter((p) => use[p.id]);
  const exactSlices = plan?.items.filter((i) => i.sliceId).length ?? 0;
  const byDay = groupByDay(plan?.items || []);

  return (
    <ScrollView style={{ backgroundColor: t.background }} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: name ? `Schedule: ${name}` : 'Schedule' }} />

      {planned.length ? (
        <Card>
          <CardHeader icon="calendar" color={SETTING_COLORS.queue} title={`${planned.length} ${planned.length === 1 ? 'print' : 'prints'} on the calendar`} subtitle={`Next: ${nextPlanned(planned)}`} />
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Pill small title="Open calendar" icon="calendar" kind="soft" onPress={() => router.push('/calendar')} />
            <Pill small title="Clear schedule" kind="soft" onPress={clear} />
          </View>
        </Card>
      ) : null}

      <Card>
        <CardHeader icon="cube" color={SETTING_COLORS.projects} title="Parts to print" subtitle={parts?.length ? `${totalCopies} ${totalCopies === 1 ? 'print' : 'prints'} · about ${duration(totalSec)} of printing` : undefined} />
        {!parts ? <ActivityIndicator color={t.muted} /> : null}
        {parts && !parts.length ? <Body style={{ color: t.muted, fontSize: 14 }}>Add the STL files or 3MF projects that make up this project. Spoolink reads how long each one takes.</Body> : null}
        {parts?.map((p) => (
          <View key={p.modelId} style={[styles.part, { borderColor: t.border }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{p.name}</Text>
              <Text style={{ color: p.source === 'estimate' ? t.warn : t.muted, fontSize: 12, lineHeight: 16 }}>
                {p.seconds ? `${duration(p.seconds)} each, ${SOURCE[p.source!]}` : p.presliced ? 'Sliced for a printer you haven\'t added' : 'No print time yet'}
                {p.source === 'estimate' ? '. Slice it for the real time.' : ''}
              </Text>
            </View>
            <Stepper value={copies[p.modelId] ?? 0} min={0} max={50} onChange={(v) => { setCopies((c) => ({ ...c, [p.modelId]: v })); changed(); }} format={(v) => (v ? `×${v}` : 'Skip')} />
          </View>
        ))}
        <ProgressButton title="Add STL or 3MF" progress={upload} onPress={addFiles} doneTitle="Added" />
      </Card>

      <Card>
        <CardHeader icon="printer" color={SETTING_COLORS.printers} title="Printers to use" />
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {printers.map((p) => (
            <Pill key={p.id} small title={p.name} icon={use[p.id] ? 'check' : undefined} kind={use[p.id] ? 'ink' : 'soft'} onPress={() => { setUse((u) => ({ ...u, [p.id]: !u[p.id] })); changed(); }} />
          ))}
        </View>
        {!printers.length ? <Body style={{ color: t.muted, fontSize: 13 }}>Add a printer in Settings first.</Body> : null}
        {printers.some((p) => use[p.id] && p.busyUntil) ? (
          <Text style={{ color: t.muted, fontSize: 12 }}>Printers busy right now join in once their current print is done.</Text>
        ) : null}
      </Card>

      <Card>
        <CardHeader icon="schedule" color={SETTING_COLORS.queue} title="How fast?" />
        <PillTabs<Pace> value={pace} onChange={(v) => { setPace(v); changed(); }} options={[{ value: 'asap', label: 'As soon as possible' }, { value: 'days', label: 'Spread out' }]} />
        {pace === 'days' ? (
          <View style={styles.between}>
            <Text style={{ color: t.text, fontSize: 15, flex: 1 }}>Finish within</Text>
            <Stepper value={days} min={1} max={60} onChange={(v) => { setDays(v); changed(); }} format={(v) => `${v} ${v === 1 ? 'day' : 'days'}`} />
          </View>
        ) : null}
        <Label style={{ marginTop: 4 }}>When someone can clear the plate</Label>
        <View style={styles.between}>
          <Text style={{ color: t.text, fontSize: 15, flex: 1 }}>From</Text>
          <Stepper value={startHour} min={0} max={endHour - 1} step={1} onChange={(v) => { setStartHour(v); changed(); }} format={hourLabel} />
        </View>
        <View style={styles.between}>
          <Text style={{ color: t.text, fontSize: 15, flex: 1 }}>Until</Text>
          <Stepper value={endHour} min={startHour + 1} max={24} step={1} onChange={(v) => { setEndHour(v); changed(); }} format={hourLabel} />
        </View>
        <Text style={{ color: t.muted, fontSize: 12, lineHeight: 17 }}>Prints can keep running overnight. Each one only starts inside these hours, with 15 minutes to clear the plate between prints.</Text>
        {error ? <Body style={{ color: t.bad }}>{error}</Body> : null}
        <Button title={plan ? 'Plan it again' : 'Suggest a schedule'} icon="schedule" busy={busy === 'suggest'} disabled={!totalCopies || !chosenPrinters.length} onPress={suggest} />
      </Card>

      {plan ? (
        <FadeIn>
          <Card>
            <CardHeader
              icon={plan.fits ? 'check' : 'warning'}
              color={plan.fits ? SETTING_COLORS.updates : SETTING_COLORS.alerts}
              title={plan.finish ? `Done by ${whenLabel(plan.finish)}` : 'Nothing to plan'}
              subtitle={plan.deadline && !plan.fits
                ? `That's later than ${days} ${days === 1 ? 'day' : 'days'}. Add a printer, widen the hours or allow more days.`
                : `${plan.items.length} ${plan.items.length === 1 ? 'print' : 'prints'} on ${new Set(plan.items.map((i) => i.printerId)).size} ${new Set(plan.items.map((i) => i.printerId)).size === 1 ? 'printer' : 'printers'}`}
            />
            {plan.estimated ? <Text style={{ color: t.warn, fontSize: 12, lineHeight: 17 }}>Some times are guesses. Slicing those parts makes the plan exact.</Text> : null}
            {plan.skipped.map((s) => (
              <Text key={s.modelId} style={{ color: t.warn, fontSize: 12 }}>Left out {s.name}: {s.reason}</Text>
            ))}
            {byDay.map(([day, items]) => (
              <View key={day} style={{ gap: 6, marginTop: 4 }}>
                <Text style={{ color: t.muted, fontSize: 13, fontWeight: '600' }}>{dayLabel(items[0].start)}</Text>
                {items.map((it, i) => (
                  <View key={i} style={[styles.slot, { backgroundColor: t.track }]}>
                    <Text style={{ color: t.text, fontSize: 13, fontWeight: '700', width: 70, fontVariant: ['tabular-nums'] }}>{timeLabel(it.start)}</Text>
                    <View style={{ flex: 1, gap: 1 }}>
                      <Text style={{ color: t.text, fontSize: 14, fontWeight: '600' }} numberOfLines={1}>{it.name}</Text>
                      <Text style={{ color: t.muted, fontSize: 12 }} numberOfLines={1}>{it.printerName} · {duration(it.seconds)} · done {timeLabel(it.end)}</Text>
                    </View>
                    {it.sliceId ? <Icon name="check" size={14} color={t.good} /> : null}
                  </View>
                ))}
              </View>
            ))}
            {exactSlices ? (
              <View style={[styles.between, { marginTop: 6 }]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ color: t.text, fontSize: 15, fontWeight: '500' }}>Line them up in the print queue</Text>
                  <Text style={{ color: t.muted, fontSize: 12, lineHeight: 17 }}>{exactSlices} of these are sliced and ready (ticked). Each still starts only when you confirm the plate is clear.</Text>
                </View>
                <Toggle value={queueToo} onChange={setQueueToo} />
              </View>
            ) : null}
            <Button title="Add to calendar" icon="calendar" busy={busy === 'save'} disabled={!plan.items.length} onPress={save} />
            <Text style={{ color: t.muted, fontSize: 12, lineHeight: 17 }}>Spoolink sends an alert when each next part is ready to start.</Text>
          </Card>
        </FadeIn>
      ) : null}
    </ScrollView>
  );
}

function groupByDay(items: ScheduleItem[]): [string, ScheduleItem[]][] {
  const m = new Map<string, ScheduleItem[]>();
  for (const it of items) {
    const k = new Date(it.start).toDateString();
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(it);
  }
  return [...m.entries()];
}

function nextPlanned(plans: Plan[]) {
  const p = plans.filter((x) => x.start).sort((a, b) => a.start!.localeCompare(b.start!))[0];
  return p ? `${p.title}, ${whenLabel(p.start!)}` : plans[0]?.title || '';
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
  part: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  between: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  slot: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 12, paddingVertical: 9, paddingHorizontal: 12 },
});
