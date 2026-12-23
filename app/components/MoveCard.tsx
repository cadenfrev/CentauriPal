import { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { Body, Button, Card, ProgressBar } from '@/components/ui';
import { CardHeader, SETTING_COLORS } from '@/components/SettingsRow';
import { useTheme } from '@/constants/Colors';
import { hasLocalData, localCounts, LocalCounts, moveToComputer, MoveResult } from '@/lib/moveToComputer';
import { usePrinters } from '@/lib/printers';
import { useSettings } from '@/lib/settings';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function describe(c: LocalCounts) {
  const parts = [];
  if (c.printers) parts.push(plural(c.printers, 'printer'));
  if (c.projects) parts.push(plural(c.projects, 'project'));
  if (c.spools) parts.push(plural(c.spools, 'spool'));
  return parts.join(', ');
}

// Copies the printers, projects and spools kept on this phone in Home Wi-Fi
// mode to your computer. With auto it starts by itself (right after pairing).
export function MoveCard({ auto = false, onDone }: { auto?: boolean; onDone?: (r: MoveResult | null) => void }) {
  const t = useTheme();
  const settings = useSettings();
  const { reload } = usePrinters();
  const [counts, setCounts] = useState<LocalCounts | null>(null);
  const [step, setStep] = useState<{ text: string; f: number } | null>(null);
  const [result, setResult] = useState<MoveResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  const run = async () => {
    if (!settings.token || !settings.url) return;
    setError(null);
    setResult(null);
    setStep({ text: 'Starting…', f: 0 });
    try {
      const r = await moveToComputer({ url: settings.url, token: settings.token }, (text, f) => setStep({ text, f }));
      setResult(r);
      reload();
      onDone?.(r);
    } catch (e: any) {
      setError(e.message);
      onDone?.(null);
    } finally {
      setStep(null);
    }
  };

  useEffect(() => {
    if (Platform.OS === 'web') { onDone?.(null); return; }
    localCounts().then((c) => {
      setCounts(c);
      if (auto && !started.current) {
        started.current = true;
        if (hasLocalData(c)) run();
        else onDone?.(null);
      }
    }).catch(() => onDone?.(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!counts || !hasLocalData(counts)) return null;

  return (
    <Card>
      <CardHeader icon="folder" color={SETTING_COLORS.projects} title="Home Wi-Fi printers and projects" />
      {step ? (
        <View style={{ gap: 8 }}>
          <Body style={{ fontSize: 14 }}>{step.text}</Body>
          <ProgressBar value={step.f} />
          <Text style={{ color: t.muted, fontSize: 12 }}>Keep the app open until this finishes.</Text>
        </View>
      ) : result ? (
        <View style={{ gap: 6 }}>
          <Body style={{ color: t.good, fontSize: 14, lineHeight: 20 }}>
            Copied to your computer. Everything from Home Wi-Fi mode now works from anywhere too.
          </Body>
          {result.failed.length ? (
            <Body style={{ color: t.bad, fontSize: 13, lineHeight: 18 }}>Some things didn't copy: {result.failed.join('; ')}</Body>
          ) : null}
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          <Body style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>
            This phone has {describe(counts)} from Home Wi-Fi mode. Copy them to your computer so they work from anywhere. Anything already there is skipped.
          </Body>
          <Button title="Copy to my computer" icon="upload" onPress={run} />
        </View>
      )}
      {error ? <Body style={{ color: t.bad, fontSize: 13 }}>{error}</Body> : null}
    </Card>
  );
}
