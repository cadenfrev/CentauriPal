import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PressScale } from '@/components/motion';
import { Card, Icon, icons } from '@/components/ui';
import { useTheme } from '@/constants/Colors';

type IconName = keyof typeof icons;

// One colour per kind of setting, so each card is easy to spot at a glance.
export const SETTING_COLORS = {
  connection: '#0d9488',
  printers: '#2563eb',
  queue: '#ea580c',
  alerts: '#e5484d',
  pro: '#ca8a04',
  look: '#7c3aed',
  camera: '#0891b2',
  sound: '#db2777',
  updates: '#16a34a',
  projects: '#4f46e5',
} as const;

export function IconBadge({ icon, color, size = 34 }: { icon: IconName; color: string; size?: number }) {
  return (
    <View style={[styles.badge, { width: size, height: size, borderRadius: size * 0.3, backgroundColor: color }]}>
      <Icon name={icon} size={size * 0.52} color="#fff" />
    </View>
  );
}

// Icon + title heading for a settings card that holds controls.
export function CardHeader({ icon, color, title, subtitle, right }: { icon: IconName; color: string; title: string; subtitle?: string; right?: ReactNode }) {
  const t = useTheme();
  return (
    <View style={styles.row}>
      <IconBadge icon={icon} color={color} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>{title}</Text>
        {subtitle ? <Text style={{ color: t.muted, fontSize: 13, lineHeight: 18 }}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}

// A whole-card button that opens another screen.
export function SettingsRow({ icon, color, title, subtitle, onPress, right }: {
  icon: IconName; color: string; title: string; subtitle?: string; onPress: () => void; right?: ReactNode;
}) {
  const t = useTheme();
  return (
    <PressScale onPress={onPress}>
      <Card>
        <CardHeader icon={icon} color={color} title={title} subtitle={subtitle} right={right ?? <Icon name="chevron" size={14} color={t.muted} />} />
      </Card>
    </PressScale>
  );
}

export function SectionLabel({ children }: { children: string }) {
  const t = useTheme();
  return <Text style={[styles.section, { color: t.muted }]}>{children}</Text>;
}

const styles = StyleSheet.create({
  badge: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  section: { fontSize: 13, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 10, marginLeft: 4 },
});
