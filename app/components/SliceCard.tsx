// Slice a model on the bridge, look at the result, and send it to a printer.
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { Pill, PillTabs, tick } from '@/components/motion';
import { Viewer3D } from '@/components/Viewer3D';
import { useWebSource } from '@/lib/useWebSource';
import { Card, Icon, Label, ProgressBar } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { BRAND_LABEL, FilamentCheck, SliceJob, SlicerInfo } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { duration, sameMachine } from '@/lib/format';
import { usePrinters } from '@/lib/printers';
import { useSettings } from '@/lib/settings';
import { usePro } from '@/lib/pro';
import { ProPopup } from '@/components/ProPopup';

type Props = { modelId: string; color: string; beforeSlice: () => Promise<void>; onTouching?: (on: boolean) => void };

export function SliceCard({ modelId, color, beforeSlice, onTouching }: Props) {
  const t = useTheme();
  const { api } = useSettings();
  const { printers, statuses } = usePrinters();
  const extras = api?.extras;
  const [info, setInfo] = useState<SlicerInfo | null>(null);
  const [printerId, setPrinterId] = useState<string | null>(null);
  const [job, setJob] = useState<SliceJob | null>(null);
  const [busy, setBusy] = useState(false);
  const poll = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; clearTimeout(poll.current); }, []);

  // Last slice of this model, if any.
  useEffect(() => {
    if (!extras) return;
    extras.slices(modelId).then((r) => {
      if (!mounted.current) return;
      setInfo(r.slicer);
      const last = r.slices[0];
      if (last) { setJob(last); setPrinterId(last.printerId); }
    }).catch(() => setInfo({ ok: false, reason: 'This bridge is too old for slicing. Update the bridge to 1.5.' }));
  }, [extras, modelId]);

  useEffect(() => {
    if (!printerId && printers?.length) setPrinterId(printers[0].id);
  }, [printers, printerId]);

  // Follow a running slice or upload.
  const follow = useCallback((id: string) => {
    clearTimeout(poll.current);
    const step = async () => {
      if (!extras || !mounted.current) return;
      try {
        const j = await extras.slice(id);
        if (!mounted.current) return;
        setJob(j);
        const running = j.state === 'queued' || j.state === 'slicing' || (j.print && ['uploading', 'starting'].includes(j.print.state));
        if (running) poll.current = setTimeout(step, 900);
        else if (j.print?.state === 'started') tick('success');
        else if (j.print?.state === 'failed') tick('warning');
      } catch { poll.current = setTimeout(step, 2500); }
    };
    step();
  }, [extras]);

  useEffect(() => {
    if (job && (job.state === 'queued' || job.state === 'slicing' || (job.print && ['uploading', 'starting'].includes(job.print.state)))) follow(job.id);
  }, [job?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const doneId = job?.state === 'done' ? job.id : null;
  // Enough filament for this slice on the chosen printer?
  const [fil, setFil] = useState<FilamentCheck | null>(null);
  const [offer, setOffer] = useState(false);
  const { license } = usePro(extras);
  useEffect(() => {
    setFil(null);
    if (!extras || !doneId || !printerId) return;
    let live = true;
    extras.sliceFilament(doneId, printerId).then((r) => { if (live) setFil(r); }).catch(() => {});
    return () => { live = false; };
  }, [extras, doneId, printerId]);
  const printerName = printers?.find((p) => p.id === job?.printerId)?.name;
  const view = useWebSource(api && doneId ? () => api.viewerSource(modelId, t.scheme, { slice: doneId, color, plateName: printerName }) : null, [api, doneId, t.scheme, printerName]);

  if (!api) return null;
  if (!extras) {
    return (
      <Card>
        <Label>Slice and print</Label>
        <Text style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>Slicing runs on the bridge. Connect through the bridge in Settings to slice and print from here.</Text>
      </Card>
    );
  }

  const printer = printers?.find((p) => p.id === printerId) || null;
  // A plate sliced in another slicer suits any printer of the same model.
  const stale = job && printer && (job.presliced ? !(printer.brand === job.brand && sameMachine(printer, job.printerModel)) : job.printerId !== printer.id);
  const slicing = job && (job.state === 'queued' || job.state === 'slicing');
  const sending = job?.print && ['uploading', 'starting'].includes(job.print.state);
  const pState = printer ? statuses[printer.id]?.state || printer.status?.state : null;
  const ready = pState && ['idle', 'complete', 'stopped'].includes(pState);

  const slice = async () => {
    if (!printer) return;
    setBusy(true);
    try {
      await beforeSlice();
      const j = await extras.sliceModel(modelId, printer.id);
      setJob(j);
      follow(j.id);
    } catch (e: any) {
      if (e.status === 402) {
        setOffer(true);
      } else notify('Could not slice', e.message);
    } finally { setBusy(false); }
  };

  const print = async () => {
    if (!job || !printer) return;
    let check = fil;
    try { check = await extras.sliceFilament(job.id, printer.id); setFil(check); } catch { /* older bridge */ }
    const ok = check?.status === 'short'
      ? await confirm('Not enough filament', `${check.message} The print would likely run out. Print on ${printer.name} anyway?`, 'Print anyway', true)
      : await confirm(`Print on ${printer.name}?`, 'Make sure the bed is clear and the right filament is loaded.', 'Start print');
    if (!ok) return;
    setBusy(true);
    try {
      const j = await extras.printSlice(job.id, { printerId: printer.id });
      setJob(j);
      follow(j.id);
    } catch (e: any) {
      notify('Could not start the print', e.message);
    } finally { setBusy(false); }
  };

  const addToQueue = async () => {
    if (!job || !printer) return;
    setBusy(true);
    try {
      await extras.queueAdd(job.id, printer.id);
      tick('success');
      if (await confirm('Added to the queue', `${job.modelName} is lined up for ${printer.name}. It starts when you confirm the plate is clear.`, 'Open queue')) router.push('/queue');
    } catch (e: any) {
      notify('Could not add it', e.message);
    } finally { setBusy(false); }
  };

  const s = job?.summary;
  return (
    <Card>
      <View style={styles.rowBetween}>
        <Label>Slice and print</Label>
        <Icon name="layers" size={18} color={t.muted} />
      </View>

      {info && !info.ok ? (
        <Text style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>{info.reason}</Text>
      ) : (
        <>
          {printers && printers.length > 1 ? (
            <PillTabs<string>
              value={printerId || ''}
              onChange={setPrinterId}
              options={printers.map((p) => ({ value: p.id, label: p.name }))}
            />
          ) : printer ? (
            <Text style={{ color: t.muted, fontSize: 13 }}>For {printer.name} ({BRAND_LABEL[printer.brand]})</Text>
          ) : (
            <Text style={{ color: t.muted, fontSize: 14 }}>Add a printer first.</Text>
          )}

          {slicing ? (
            <View style={{ gap: 8 }}>
              <ProgressBar value={Math.round((job!.progress || 0) * 100)} />
              <Text style={{ color: t.muted, fontSize: 13 }}>{job!.message}…</Text>
            </View>
          ) : null}

          {job?.state === 'failed' ? (
            <View style={[styles.note, { backgroundColor: t.track }]}>
              <Icon name="warning" size={16} color={t.bad} />
              <Text style={{ color: t.text, fontSize: 13, flex: 1, lineHeight: 18 }}>{job.error}</Text>
            </View>
          ) : null}

          {job?.state === 'done' && !stale ? (
            <View style={{ gap: 10 }}>
              <View style={[styles.previewBox, { backgroundColor: t.background, borderColor: t.border }]}>
                <Viewer3D source={view} height={300} onTouching={onTouching} tools open={{ model: modelId, slice: job.id, color, plateName: printerName, printer: job.printerId }} />
              </View>
              <View style={styles.stats}>
                <Stat label="Print time" value={s?.seconds ? duration(s.seconds) : '–'} />
                <Stat label="Filament" value={s ? `${s.grams} g` : '–'} />
                <Stat label="Layers" value={s?.layers ? String(s.layers) : '–'} />
              </View>
              {job.presliced ? (
                <View style={{ gap: 6 }}>
                  <Text style={{ color: t.muted, fontSize: 12, lineHeight: 17 }}>
                    Sliced in the 3MF project{job.printerModel ? ` for a ${job.printerModel}` : ''}. It prints exactly as it was saved, with its own settings.
                  </Text>
                  {job.filaments && job.filaments.length ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {job.filaments.map((f) => (
                        <View key={f.id} style={[styles.fil, { borderColor: t.border }]}>
                          <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: /^#[0-9a-f]{6}/i.test(f.color) ? f.color.slice(0, 7) : t.muted }} />
                          <Text style={{ color: t.text, fontSize: 12 }}>{job.brand === 'bambu' && job.filaments!.length > 1 ? `Slot ${f.id} · ` : ''}{f.type || 'Filament'}</Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  {job.brand === 'bambu' && job.filaments && job.filaments.length > 1 ? (
                    <Text style={{ color: t.muted, fontSize: 12, lineHeight: 17 }}>Uses the AMS. Filament 1 comes from slot 1, filament 2 from slot 2, and so on, so load the colours in that order.</Text>
                  ) : null}
                </View>
              ) : null}
              {job.profiles && job.settings ? (
                <Text style={{ color: t.muted, fontSize: 12, lineHeight: 17 }}>
                  {job.profiles.filament}{job.profiles.exactFilament ? '' : ' (closest match)'} · {job.settings.layerHeight} mm layers · {job.settings.infillPct}% infill{job.settings.scalePct !== 100 ? ` · ${job.settings.scalePct}%` : ''}{job.settings.copies > 1 ? ` · ${job.settings.copies} copies` : ''}
                </Text>
              ) : null}
              {fil && !stale ? (
                <View style={[styles.note, { backgroundColor: t.track }]}>
                  <Icon name={fil.status === 'short' ? 'warning' : fil.status === 'ok' ? 'check' : 'spool'} size={16} color={fil.status === 'short' ? t.bad : fil.status === 'tight' ? t.warn : fil.status === 'ok' ? t.good : t.muted} />
                  <Text style={{ color: t.text, fontSize: 13, flex: 1, lineHeight: 18 }}>{fil.message}</Text>
                  {fil.status === 'unknown' && fil.source == null ? <Pill small title="Filament" kind="soft" onPress={() => router.push('/(tabs)/filament' as any)} /> : null}
                </View>
              ) : null}
              {job.warning ? <Text style={{ color: t.warn, fontSize: 12 }}>{job.warning}</Text> : null}

              {sending ? (
                <View style={{ gap: 8 }}>
                  <ProgressBar value={Math.round((job.print!.progress || 0) * 100)} />
                  <Text style={{ color: t.muted, fontSize: 13 }}>{job.print!.state === 'uploading' ? `Sending to ${job.print!.printerName}…` : 'Starting the print…'}</Text>
                </View>
              ) : job.print?.state === 'started' ? (
                <View style={[styles.note, { backgroundColor: t.track }]}>
                  <Icon name="check" size={16} color={t.good} />
                  <Text style={{ color: t.text, fontSize: 13, flex: 1 }}>Printing on {job.print.printerName}.</Text>
                  <Pill small title="Watch" onPress={() => router.push({ pathname: '/printer/[id]', params: { id: job.print!.printerId } })} />
                </View>
              ) : job.print?.state === 'failed' ? (
                <View style={[styles.note, { backgroundColor: t.track }]}>
                  <Icon name="warning" size={16} color={t.bad} />
                  <Text style={{ color: t.text, fontSize: 13, flex: 1, lineHeight: 18 }}>{job.print.error}</Text>
                </View>
              ) : null}
              {job.print?.state === 'started' ? (
                <Pill title="Print didn't come out right? Fix it" icon="layers" kind="soft" onPress={() => router.push({ pathname: '/fix', params: { modelId, printerId: job.print!.printerId } })} />
              ) : null}
            </View>
          ) : null}

          {printer ? (
            <View style={styles.actions}>
              <Pill
                title={job?.state === 'done' && !stale ? 'Slice again' : 'Slice'}
                icon="layers"
                kind={job?.state === 'done' && !stale ? 'soft' : 'ink'}
                onPress={slice}
                disabled={busy || !!slicing || !!sending}
              />
              {job?.state === 'done' && !stale ? (
                <Pill title={ready ? 'Print now' : pState === 'offline' ? 'Printer offline' : 'Printer busy'} icon="printer" onPress={print} disabled={busy || !!sending || !ready} />
              ) : null}
              {job?.state === 'done' && !stale ? (
                <Pill title="Add to queue" icon="history" kind="soft" onPress={addToQueue} disabled={busy} />
              ) : null}
            </View>
          ) : null}
          {printer?.brand === 'bambu' && job?.state === 'done' && !stale ? (
            <Text style={{ color: t.muted, fontSize: 12, lineHeight: 17 }}>Bambu printers need LAN Only mode with Developer mode on to accept prints from here. It prints from the external spool.</Text>
          ) : null}
        </>
      )}
      <ProPopup visible={offer} license={license} onClose={() => setOffer(false)} />
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={{ color: t.muted, fontSize: 12 }}>{label}</Text>
      <Text style={{ color: t.text, fontSize: 18, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fil: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: StyleSheet.hairlineWidth, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  center: { alignItems: 'center', justifyContent: 'center' },
  previewBox: { borderRadius: 16, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  stats: { flexDirection: 'row', gap: 12 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 14, padding: 12 },
  actions: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
});
