import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { PressScale, tick } from '@/components/motion';
import { useTheme } from '@/constants/Colors';

// A row of pill chips; the chosen one turns solid.
export function ChipRow<T extends string | number>({
  value, options, onChange, format = String,
}: { value: T; options: T[]; onChange: (v: T) => void; format?: (v: T) => string }) {
  const t = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
      {options.map((o) => {
        const on = o === value;
        return (
          <PressScale key={String(o)} onPress={() => { if (!on) { tick(); onChange(o); } }}>
            <View style={[styles.chip, { backgroundColor: on ? t.ink : t.track }]}>
              <Text style={{ color: on ? t.onInk : t.text, fontSize: 13, fontWeight: '600' }}>{format(o)}</Text>
            </View>
          </PressScale>
        );
      })}
    </ScrollView>
  );
}

// Round − / + buttons around a value.
export function Stepper({
  value, onChange, step = 1, min, max, format = String,
}: { value: number; onChange: (v: number) => void; step?: number; min: number; max: number; format?: (v: number) => string }) {
  const t = useTheme();
  const set = (v: number) => {
    const next = Math.min(max, Math.max(min, Math.round(v * 100) / 100));
    if (next !== value) { tick(); onChange(next); }
  };
  return (
    <View style={styles.stepper}>
      <PressScale onPress={() => set(value - step)} disabled={value <= min} accessibilityLabel="Decrease">
        <View style={[styles.stepBtn, { backgroundColor: t.track }]}><Text style={[styles.stepGlyph, { color: t.text }]}>−</Text></View>
      </PressScale>
      <Text style={{ color: t.text, fontSize: 17, fontWeight: '600', minWidth: 56, textAlign: 'center', fontVariant: ['tabular-nums'] }}>{format(value)}</Text>
      <PressScale onPress={() => set(value + step)} disabled={value >= max} accessibilityLabel="Increase">
        <View style={[styles.stepBtn, { backgroundColor: t.track }]}><Text style={[styles.stepGlyph, { color: t.text }]}>+</Text></View>
      </PressScale>
    </View>
  );
}

export const FILAMENT_COLORS = [
  { hex: '#4f8cff', name: 'Blue' },
  { hex: '#1c1c1e', name: 'Black' },
  { hex: '#f2f2f2', name: 'White' },
  { hex: '#8e8e93', name: 'Grey' },
  { hex: '#e5484d', name: 'Red' },
  { hex: '#ff8a00', name: 'Orange' },
  { hex: '#f5c400', name: 'Yellow' },
  { hex: '#30a46c', name: 'Green' },
  { hex: '#8e4ec6', name: 'Purple' },
  { hex: '#d6409f', name: 'Pink' },
  { hex: '#a5713f', name: 'Wood' },
];

export function ColorSwatches({ value, onChange }: { value: string; onChange: (hex: string) => void }) {
  const t = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingVertical: 4, paddingHorizontal: 2 }}>
      {FILAMENT_COLORS.map((c) => {
        const on = c.hex.toLowerCase() === value.toLowerCase();
        return (
          <Pressable
            key={c.hex}
            accessibilityRole="radio"
            accessibilityLabel={c.name}
            accessibilityState={{ selected: on }}
            onPress={() => { if (!on) { tick(); onChange(c.hex); } }}
            style={[styles.swatchRing, { borderColor: on ? t.ink : 'transparent' }]}>
            <View style={[styles.swatch, { backgroundColor: c.hex, borderColor: t.border }]} />
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function colorName(hex: string) {
  return FILAMENT_COLORS.find((c) => c.hex.toLowerCase() === hex.toLowerCase())?.name || hex;
}

// A filament spool drawn as a colored ring around a hub.
export function SpoolDot({ color, size = 36 }: { color: string; size?: number }) {
  const t = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: t.border }}>
      <View style={{ width: size * 0.38, height: size * 0.38, borderRadius: size, backgroundColor: t.card, borderWidth: StyleSheet.hairlineWidth, borderColor: t.border }} />
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { height: 34, paddingHorizontal: 14, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  stepGlyph: { fontSize: 20, fontWeight: '500', marginTop: -2 },
  swatchRing: { width: 38, height: 38, borderRadius: 19, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 28, height: 28, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
});
