// Print queue: sliced jobs lined up per printer. Each one starts only after
// you confirm the plate is clear, and after a filament check.
import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Pill, tick } from '@/components/motion';
import { Card, Empty, Icon, Label } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import type { QueueItem } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { duration } from '@/lib/format';
import { usePrinters } from '@/lib/printers';
import { useSettings } from '@/lib/settings';

const READY = ['idle', 'complete', 'stopped'];

export default function QueueScreen() {
  const t = useTheme();
  const { api } = useSettings();
  const extras = api?.extras;
  const { printers, statuses } = usePrinters();
  const [items, setItems] = useState<QueueItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!extras) return;
    try { setItems((await extras.queue()).items); setError(null); } catch (e: any) { setError(e.message); }
  }, [extras]);
  useFocusEffect(useCallback(() => {
    load();
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, [load]));

  const act = async (id: string, fn: () => Promise<{ items: QueueItem[] }>) => {
    setBusy(id);
    try { setItems((await fn()).items); } catch (e: any) { notify('Could not do that', e.message); } finally { setBusy(null); }
  };

  const start = async (it: QueueItem) => {
    if (!extras) return;
    const printer = printers?.find((p) => p.id === it.printerId);
    const name = printer?.name || 'the printer';
    let warning = '';
    try {
      const f = await extras.sliceFilament(it.sliceId, it.printerId);
      if (f.status === 'short') warning = `\n\n${f.message}`;
    } catch { /* older bridge or slice gone */ }
    const ok = await confirm(
      warning ? 'Not enough filament' : 'Is the plate clear?',
      `Start "${it.name}" on ${name}. Make sure the last print is off the bed and the right filament is loaded.${warning}`,
      warning ? 'Plate is clear, print anyway' : 'Plate is clear, start',
      !!warning,
    );
    if (!ok) return;
    await act(it.id, () => extras.queueStart(it.id));
    tick('success');
  };

  if (!extras) {
    return <View style={{ flex: 1, backgroundColor: t.background }}><Empty title="Queue needs your computer" body="The print queue runs in Spoolink on your computer. Connect through it in Settings." /></View>;
  }

  const groups = (printers || []).map((p) => ({ printer: p, waiting: (items || []).filter((x) => x.printerId === p.id && x.state === 'waiting') }));
  const history = (items || []).filter((x) => x.state !== 'waiting').slice(-8).reverse();

  return (
    <View style={{ flex: 1, backgroundColor: t.background }}>
      <Stack.Screen options={{ title: 'Print queue' }} />
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
        <Text style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>
          Line up sliced models for each printer. When a print finishes, you'll get a reminder. Clear the plate, then tap Start next.
        </Text>
        {error ? <Text style={{ color: t.bad }}>{error}</Text> : null}
        {items && !items.some((x) => x.state === 'waiting') ? (
          <Card>
            <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }}>Nothing queued</Text>
            <Text style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>Slice a model in a project, then tap Add to queue.</Text>
            <Pill title="Open projects" kind="soft" icon="folder" onPress={() => router.push('/(tabs)/projects' as any)} />
          </Card>
        ) : null}

        {groups.filter((g) => g.waiting.length).map(({ printer, waiting }) => {
          const st = statuses[printer.id]?.state || printer.status?.state || 'offline';
          const ready = READY.includes(st);
          return (
            <Card key={printer.id}>
              <View style={styles.rowBetween}>
                <Label>{printer.name}</Label>
                <Text style={{ color: ready ? t.good : t.muted, fontSize: 13, fontWeight: '600' }}>{ready ? 'Ready' : st === 'offline' ? 'Offline' : 'Busy'}</Text>
              </View>
              {waiting.map((it, i) => (
                <View key={it.id} style={[styles.item, { borderColor: t.border }]}>
                  <Pressable style={{ flex: 1, gap: 2 }} onPress={() => it.slice && router.push({ pathname: '/model/[id]', params: { id: it.slice.modelId } })}>
                    <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{i + 1}. {it.name}</Text>
                    <Text style={{ color: t.muted, fontSize: 12 }}>
                      {it.slice?.summary ? [it.slice.summary.seconds ? duration(it.slice.summary.seconds) : null, it.slice.summary.grams ? `${it.slice.summary.grams} g` : null].filter(Boolean).join(' · ') : it.slice ? '' : 'Slice was deleted'}
                    </Text>
                  </Pressable>
                  <View style={styles.tools}>
                    <Pressable hitSlop={6} disabled={i === 0 || !!busy} onPress={() => act(it.id, () => extras.queueMove(it.id, 'up'))} style={{ opacity: i === 0 ? 0.3 : 1, transform: [{ rotate: '-90deg' }] }}>
                      <Icon name="chevron" size={14} color={t.text} />
                    </Pressable>
                    <Pressable hitSlop={6} disabled={i === waiting.length - 1 || !!busy} onPress={() => act(it.id, () => extras.queueMove(it.id, 'down'))} style={{ opacity: i === waiting.length - 1 ? 0.3 : 1, transform: [{ rotate: '90deg' }] }}>
                      <Icon name="chevron" size={14} color={t.text} />
                    </Pressable>
                    <Pressable hitSlop={6} disabled={!!busy} onPress={() => act(it.id, () => extras.queueRemove(it.id))}>
                      <Icon name="trash" size={16} color={t.muted} />
                    </Pressable>
                  </View>
                </View>
              ))}
              <Pill
                title={ready ? `Start next: ${waiting[0].name}` : 'Start next when the printer is free'}
                icon="play"
                busy={busy === waiting[0].id}
                disabled={!ready || !!busy}
                onPress={() => start(waiting[0])}
              />
            </Card>
          );
        })}

        {history.length ? (
          <Card>
            <Label>Sent from the queue</Label>
            {history.map((it) => {
              const p = it.slice?.print;
              const failed = it.state === 'failed' || p?.state === 'failed';
              return (
                <View key={it.id} style={[styles.item, { borderColor: t.border }]}>
                  <Icon name={failed ? 'warning' : 'check'} size={16} color={failed ? t.bad : t.good} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.text, fontSize: 14 }} numberOfLines={1}>{it.name}</Text>
                    <Text style={{ color: t.muted, fontSize: 12 }} numberOfLines={2}>
                      {failed ? it.error || p?.error || 'Did not start' : p?.state === 'uploading' || p?.state === 'starting' ? 'Sending…' : `Started on ${printers?.find((x) => x.id === it.printerId)?.name || 'printer'}`}
                    </Text>
                  </View>
                  <Pressable hitSlop={6} onPress={() => act(it.id, () => extras.queueRemove(it.id))}><Icon name="close" size={14} color={t.muted} /></Pressable>
                </View>
              );
            })}
          </Card>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 14 },
});
