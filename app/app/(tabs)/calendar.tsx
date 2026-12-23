import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { SpoolDot } from '@/components/controls';
import { FadeIn, Pill, PressScale, tick } from '@/components/motion';
import { Card, Empty, Icon, Label, ScreenHeader } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import type { HistoryItem, Plan, Project } from '@/lib/api';
import { SETTING_COLORS, SettingsRow } from '@/components/SettingsRow';
import { notify } from '@/lib/confirm';
import { dayKey, grams, spoolLabel, today, useFilament } from '@/lib/filamentState';
import { cleanFilename, duration } from '@/lib/format';
import { usePrinters } from '@/lib/printers';
import { useSettings } from '@/lib/settings';

type Finished = HistoryItem & { printerId: string; printerName: string; day: string };
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

// Planned prints and finished prints by day. Marking a plan done (or logging
// a finished print) takes its filament off the spool.
export default function CalendarScreen() {
  const t = useTheme();
  const { api } = useSettings();
  const { printers } = usePrinters();
  const { data, reload, act } = useFilament();
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [selected, setSelected] = useState(today());
  const [finished, setFinished] = useState<Finished[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const loadHistory = useCallback(async () => {
    if (!api || !printers) return;
    const all = await Promise.all(printers.map(async (p) => {
      try {
        return (await api.printer(p.id).history()).map((h) => ({ ...h, printerId: p.id, printerName: p.name, day: dayKey(new Date(h.endedAt || h.startedAt || 0)) }));
      } catch { return []; }
    }));
    setFinished(all.flat().filter((h) => h.endedAt || h.startedAt));
  }, [api, printers]);

  useFocusEffect(useCallback(() => { loadHistory(); reload(); }, [loadHistory, reload]));

  const plansByDay = useMemo(() => group([...(data?.plans || [])].sort(byStart), (p) => p.date), [data?.plans]);
  const doneByDay = useMemo(() => group(finished, (h) => h.day), [finished]);
  const loggedSources = useMemo(() => new Set((data?.usage || []).map((u) => u.sourceId).filter(Boolean)), [data?.usage]);
  const short = useMemo(() => new Map((data?.shortfalls || []).map((s) => [s.planId, s])), [data?.shortfalls]);

  if (!api) {
    return (
      <View style={{ flex: 1, backgroundColor: t.background, paddingHorizontal: 20 }}>
        <ScreenHeader title="Calendar" />
        <Empty title="Not connected yet" body="Connect in Settings first." />
      </View>
    );
  }

  const cells = monthCells(month);
  const dayPlans = plansByDay[selected] || [];
  const dayDone = doneByDay[selected] || [];
  const upcoming = (data?.plans || []).filter((p) => p.status === 'planned' && p.date >= today()).sort(byStart);
  const overdue = (data?.plans || []).filter((p) => p.status === 'planned' && p.date < today());
  const spoolOf = (id: string | null) => (id ? data?.spools.find((s) => s.id === id) : undefined);
  const printerName = (id: string | null) => (id ? printers?.find((p) => p.id === id)?.name : undefined);
  const selectedDate = new Date(selected + 'T12:00:00');

  return (
    <ScrollView
      style={{ backgroundColor: t.background }}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} tintColor={t.muted} onRefresh={async () => { setRefreshing(true); await Promise.all([loadHistory(), reload()]); setRefreshing(false); }} />}>
      <ScreenHeader
        eyebrow={upcoming.length ? `${upcoming.length} print${upcoming.length === 1 ? '' : 's'} coming up` : 'Plan your prints'}
        title="Calendar"
        right={<Pill title="Plan" icon="plus" kind="soft" small onPress={() => router.push({ pathname: '/plan/[id]', params: { id: 'new', date: selected } })} />}
      />

      {api.extras ? <PlanProject /> : null}

      {overdue.length ? (
        <Card style={{ borderWidth: 1, borderColor: t.warn }}>
          <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }}>{overdue.length} planned print{overdue.length === 1 ? '' : 's'} slipped</Text>
          {overdue.slice(0, 3).map((p) => (
            <PlanRow key={p.id} p={p} spool={spoolOf(p.spoolId)} printer={printerName(p.printerId)} short={short.get(p.id)?.shortG} showDate
              onDone={() => act(() => api.updatePlan(p.id, { status: 'done' }))} />
          ))}
          <Text style={{ color: t.muted, fontSize: 12 }}>Mark them done, or open one to move it to a new day.</Text>
        </Card>
      ) : null}

      <Card style={{ gap: 10 }}>
        <View style={styles.rowBetween}>
          <PressScale onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} accessibilityLabel="Previous month">
            <View style={[styles.navBtn, { backgroundColor: t.track }]}><Text style={{ color: t.text, fontSize: 18 }}>‹</Text></View>
          </PressScale>
          <Text style={{ color: t.text, fontSize: 17, fontWeight: '600' }}>{month.toLocaleDateString([], { month: 'long', year: 'numeric' })}</Text>
          <PressScale onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} accessibilityLabel="Next month">
            <View style={[styles.navBtn, { backgroundColor: t.track }]}><Text style={{ color: t.text, fontSize: 18 }}>›</Text></View>
          </PressScale>
        </View>
        <View style={styles.week}>
          {WEEKDAYS.map((d, i) => <Text key={i} style={[styles.weekday, { color: t.muted }]}>{d}</Text>)}
        </View>
        <View style={styles.grid}>
          {cells.map((d, i) => {
            if (!d) return <View key={i} style={styles.cell} />;
            const key = dayKey(d);
            const on = key === selected;
            const isToday = key === today();
            const plans = plansByDay[key] || [];
            const done = doneByDay[key] || [];
            const dots = [
              ...plans.map((p) => (p.status === 'done' ? t.good : p.status === 'skipped' ? t.muted : t.tint)),
              ...done.map((h) => (h.status === 'completed' ? t.good : h.status === 'failed' ? t.bad : t.warn)),
            ].slice(0, 3);
            return (
              <View key={i} style={styles.cell}>
              <PressScale style={{ alignItems: 'center' }} onPress={() => { tick(); setSelected(key); }} accessibilityLabel={d.toDateString()}>
                <View style={[styles.dayBubble, on && { backgroundColor: t.ink }, !on && isToday && { borderWidth: 1.5, borderColor: t.tint }]}>
                  <Text style={{ color: on ? t.onInk : t.text, fontSize: 15, fontWeight: isToday || on ? '700' : '500' }}>{d.getDate()}</Text>
                </View>
                <View style={styles.dots}>{dots.map((c, j) => <View key={j} style={[styles.dot, { backgroundColor: c }]} />)}</View>
              </PressScale>
              </View>
            );
          })}
        </View>
        <View style={styles.legend}>
          <Legend color={t.tint} text="Planned" />
          <Legend color={t.good} text="Done" />
          <Legend color={t.bad} text="Failed" />
        </View>
      </Card>

      <Card>
        <View style={styles.rowBetween}>
          <Label>{selected === today() ? 'Today' : selectedDate.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}</Label>
          <PressScale onPress={() => router.push({ pathname: '/plan/[id]', params: { id: 'new', date: selected } })}>
            <Text style={{ color: t.tint, fontSize: 13, fontWeight: '600' }}>+ Plan a print</Text>
          </PressScale>
        </View>
        {!dayPlans.length && !dayDone.length ? <Text style={{ color: t.muted, fontSize: 14 }}>Nothing on this day.</Text> : null}
        {dayPlans.map((p) => (
          <FadeIn key={p.id}>
            <PlanRow p={p} spool={spoolOf(p.spoolId)} printer={printerName(p.printerId)} short={short.get(p.id)?.shortG}
              onDone={p.status === 'planned' ? () => act(() => api.updatePlan(p.id, { status: 'done' })) : undefined} />
          </FadeIn>
        ))}
        {dayDone.map((h) => {
          const logged = loggedSources.has(`${h.printerId}:${h.id}`);
          return (
            <View key={`${h.printerId}-${h.id}`} style={styles.item}>
              <View style={[styles.badge, { backgroundColor: h.status === 'completed' ? t.good : h.status === 'failed' ? t.bad : t.warn }]}>
                <Icon name={h.status === 'completed' ? 'check' : 'close'} size={13} color="#fff" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.text, fontSize: 15, fontWeight: '500' }} numberOfLines={1}>{cleanFilename(h.name)}</Text>
                <Text style={{ color: t.muted, fontSize: 12 }} numberOfLines={1}>{[h.printerName, duration(h.durationSec), h.status === 'completed' ? null : h.status].filter(Boolean).join(' · ')}</Text>
              </View>
              {logged ? (
                <Text style={{ color: t.good, fontSize: 12, fontWeight: '600' }}>Logged</Text>
              ) : (
                <Pill title="Log filament" kind="soft" small onPress={() => router.push({
                  pathname: '/log-filament',
                  params: { printerId: h.printerId, sourceId: `${h.printerId}:${h.id}`, label: cleanFilename(h.name), at: new Date(h.endedAt || h.startedAt || Date.now()).toISOString() },
                })} />
              )}
            </View>
          );
        })}
      </Card>

      {upcoming.length ? (
        <Card>
          <Label>Coming up</Label>
          {upcoming.slice(0, 8).map((p) => (
            <PlanRow key={p.id} p={p} spool={spoolOf(p.spoolId)} printer={printerName(p.printerId)} short={short.get(p.id)?.shortG} showDate />
          ))}
        </Card>
      ) : null}
    </ScrollView>
  );
}

// Planned prints in order of day, then start time.
const byStart = (a: Plan, b: Plan) => a.date.localeCompare(b.date) || (a.start || '').localeCompare(b.start || '');

// "Plan a project": pick a project (or start one) and open its schedule.
function PlanProject() {
  const t = useTheme();
  const { api } = useSettings();
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [making, setMaking] = useState(false);
  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && api) { try { setProjects((await api.projects()).filter((p) => p.status !== 'done')); } catch { setProjects([]); } }
  };
  const go = (p: Project) => { setOpen(false); router.push({ pathname: '/schedule/[id]', params: { id: p.id, name: p.name } }); };
  const fresh = async () => {
    if (!api) return;
    setMaking(true);
    try {
      const n = new Date().toLocaleDateString([], { month: 'short', day: 'numeric' });
      go(await api.createProject({ name: `Project ${n}`, status: 'active' }));
    } catch (e: any) { notify('Could not create project', e.message); } finally { setMaking(false); }
  };
  return (
    <View style={{ gap: 8 }}>
      <SettingsRow icon="schedule" color={SETTING_COLORS.queue} title="Plan a project" subtitle="Add its STL or 3MF files and get a suggested schedule" onPress={toggle}
        right={<Icon name={open ? 'close' : 'chevron'} size={14} color={t.muted} />} />
      {open ? (
        <FadeIn>
          <Card>
            <Label>Which project?</Label>
            {!projects ? <Text style={{ color: t.muted, fontSize: 14 }}>Loading…</Text> : null}
            {projects?.map((p) => (
              <PressScale key={p.id} onPress={() => go(p)}>
                <View style={styles.item}>
                  <View style={[styles.badge, { backgroundColor: SETTING_COLORS.projects, width: 30, height: 30, borderRadius: 9 }]}><Icon name="folder" size={14} color="#fff" /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.text, fontSize: 15, fontWeight: '500' }} numberOfLines={1}>{p.name}</Text>
                    <Text style={{ color: t.muted, fontSize: 12 }}>{p.models.length} {p.models.length === 1 ? 'model' : 'models'}</Text>
                  </View>
                  <Icon name="chevron" size={14} color={t.muted} />
                </View>
              </PressScale>
            ))}
            <Pill title="New project" icon="plus" kind="soft" small busy={making} onPress={fresh} />
          </Card>
        </FadeIn>
      ) : null}
    </View>
  );
}

function PlanRow({ p, spool, printer, short, showDate, onDone }: {
  p: Plan; spool?: { color: string; material: string; colorName: string }; printer?: string; short?: number; showDate?: boolean; onDone?: () => void;
}) {
  const t = useTheme();
  const sub = [
    showDate ? new Date(p.date + 'T12:00:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) : null,
    p.start ? new Date(p.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null,
    printer,
    p.grams ? grams(p.grams) : null,
    p.hours ? `${p.hours} h` : null,
    p.status === 'done' ? 'Done' : p.status === 'skipped' ? 'Skipped' : null,
  ].filter(Boolean).join(' · ');
  return (
    <PressScale onPress={() => router.push({ pathname: '/plan/[id]', params: { id: p.id } })}>
      <View style={[styles.item, { opacity: p.status === 'skipped' ? 0.5 : 1 }]}>
        {spool ? <SpoolDot color={spool.color} size={30} /> : <View style={[styles.badge, { backgroundColor: t.tint, width: 30, height: 30, borderRadius: 15 }]}><Icon name="calendar" size={14} color="#fff" /></View>}
        <View style={{ flex: 1 }}>
          <Text style={{ color: t.text, fontSize: 15, fontWeight: '500', textDecorationLine: p.status === 'done' ? 'line-through' : 'none' }} numberOfLines={1}>{p.title}</Text>
          <Text style={{ color: t.muted, fontSize: 12 }} numberOfLines={1}>{sub || (spool ? spoolLabel(spool) : ' ')}</Text>
          {short ? <Text style={{ color: t.warn, fontSize: 12, fontWeight: '600' }}>Needs {grams(short)} more filament than the spool has</Text> : null}
        </View>
        {onDone ? <Pill title="Done" icon="check" small kind="soft" onPress={onDone} /> : null}
      </View>
    </PressScale>
  );
}

function Legend({ color, text }: { color: string; text: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={{ color: t.muted, fontSize: 12 }}>{text}</Text>
    </View>
  );
}

function group<T>(items: T[], key: (x: T) => string) {
  const out: Record<string, T[]> = {};
  for (const x of items) (out[key(x)] ||= []).push(x);
  return out;
}

// Days of the month laid out Monday-first, with blanks before the 1st.
function monthCells(first: Date): (Date | null)[] {
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = Array(lead).fill(null);
  for (let d = 1; d <= days; d++) cells.push(new Date(first.getFullYear(), first.getMonth(), d));
  while (cells.length % 7) cells.push(null);
  return cells;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  navBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  week: { flexDirection: 'row' },
  weekday: { width: `${100 / 7}%`, textAlign: 'center', fontSize: 12, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, alignItems: 'center', paddingVertical: 3 },
  dayBubble: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  dots: { flexDirection: 'row', gap: 3, height: 6, marginTop: 2 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  legend: { flexDirection: 'row', gap: 14, justifyContent: 'center' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  badge: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
});
