import { SymbolView } from 'expo-symbols';
import type { ComponentProps, ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, TextInputProps, TextStyle, View, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/constants/Colors';
import Svg, { Path } from 'react-native-svg';
import { iconPaths } from '@/lib/iconPaths';

type SymbolName = ComponentProps<typeof SymbolView>['name'];

// One icon name per platform: SF Symbols on iOS, Material Symbols elsewhere.
export const icons = {
  printer: { ios: 'printer.fill', android: 'print', web: 'print' },
  folder: { ios: 'folder.fill', android: 'folder', web: 'folder' },
  gear: { ios: 'gearshape.fill', android: 'settings', web: 'settings' },
  pause: { ios: 'pause.fill', android: 'pause', web: 'pause' },
  play: { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' },
  stop: { ios: 'stop.fill', android: 'stop', web: 'stop' },
  light: { ios: 'lightbulb.fill', android: 'lightbulb', web: 'lightbulb' },
  plus: { ios: 'plus', android: 'add', web: 'add' },
  cube: { ios: 'cube.fill', android: 'deployed_code', web: 'deployed_code' },
  trash: { ios: 'trash', android: 'delete', web: 'delete' },
  upload: { ios: 'square.and.arrow.up', android: 'upload', web: 'upload' },
  chevron: { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' },
  camera: { ios: 'video.fill', android: 'videocam', web: 'videocam' },
  expand: { ios: 'arrow.up.left.and.arrow.down.right', android: 'open_in_full', web: 'open_in_full' },
  close: { ios: 'xmark', android: 'close', web: 'close' },
  history: { ios: 'clock.arrow.circlepath', android: 'history', web: 'history' },
  rotate: { ios: 'rotate.right', android: 'screen_rotation', web: 'screen_rotation' },
  link: { ios: 'link', android: 'link', web: 'link' },
  calendar: { ios: 'calendar', android: 'calendar_month', web: 'calendar_month' },
  spool: { ios: 'circle.circle.fill', android: 'album', web: 'album' },
  check: { ios: 'checkmark', android: 'check', web: 'check' },
  cart: { ios: 'cart.fill', android: 'shopping_cart', web: 'shopping_cart' },
  sun: { ios: 'sun.max.fill', android: 'light_mode', web: 'light_mode' },
  moon: { ios: 'moon.fill', android: 'dark_mode', web: 'dark_mode' },
  bell: { ios: 'bell.fill', android: 'notifications', web: 'notifications' },
  layers: { ios: 'square.3.layers.3d', android: 'layers', web: 'layers' },
  eye: { ios: 'eye.fill', android: 'visibility', web: 'visibility' },
  warning: { ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' },
  qr: { ios: 'qrcode.viewfinder', android: 'qr_code_scanner', web: 'qr_code_scanner' },
  computer: { ios: 'desktopcomputer', android: 'computer', web: 'computer' },
  wifi: { ios: 'wifi', android: 'wifi', web: 'wifi' },
  globe: { ios: 'globe', android: 'public', web: 'public' },
  pro: { ios: 'rosette', android: 'workspace_premium', web: 'workspace_premium' },
  sound: { ios: 'music.note', android: 'music_note', web: 'music_note' },
  queue: { ios: 'list.number', android: 'format_list_numbered', web: 'format_list_numbered' },
  update: { ios: 'arrow.down.circle.fill', android: 'system_update', web: 'system_update' },
  tune: { ios: 'slider.horizontal.3', android: 'tune', web: 'tune' },
  schedule: { ios: 'calendar.badge.clock', android: 'event_upcoming', web: 'event_upcoming' },
} satisfies Record<string, SymbolName>;

export function Icon({ name, size = 20, color }: { name: keyof typeof icons; size?: number; color?: string }) {
  const t = useTheme();
  if (Platform.OS === 'web') {
    const d = iconPaths[icons[name].web];
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
        <Path d={d} fill={color || t.text} />
      </Svg>
    );
  }
  return <SymbolView name={icons[name] as SymbolName} size={size} tintColor={color || t.text} />;
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const t = useTheme();
  return <View style={[styles.card, { backgroundColor: t.card, borderColor: t.border }, t.scheme === 'light' && styles.cardShadow, style]}>{children}</View>;
}

export function Label({ children, style }: { children: ReactNode; style?: TextStyle }) {
  const t = useTheme();
  return <Text style={[styles.label, { color: t.muted }, style]}>{children}</Text>;
}

export function Body({ children, style, numberOfLines }: { children: ReactNode; style?: TextStyle | TextStyle[]; numberOfLines?: number }) {
  const t = useTheme();
  return <Text numberOfLines={numberOfLines} style={[{ color: t.text, fontSize: 15 }, style]}>{children}</Text>;
}

export function Button({
  title, onPress, icon, kind = 'primary', disabled, busy, style,
}: {
  title: string; onPress: () => void; icon?: keyof typeof icons; kind?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean; busy?: boolean; style?: ViewStyle;
}) {
  const t = useTheme();
  const bg = kind === 'primary' ? t.ink : kind === 'danger' ? t.bad : t.track;
  const fg = kind === 'secondary' ? t.text : kind === 'primary' ? t.onInk : '#ffffff';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [styles.button, { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.75 : 1 }, style]}>
      {busy ? <ActivityIndicator color={fg} /> : icon ? <Icon name={icon} size={17} color={fg} /> : null}
      <Text style={[styles.buttonText, { color: fg }]}>{title}</Text>
    </Pressable>
  );
}

export function Field(props: TextInputProps & { label: string }) {
  const t = useTheme();
  const { label, style, ...rest } = props;
  return (
    <View style={{ gap: 6 }}>
      <Label>{label}</Label>
      <TextInput
        placeholderTextColor={t.muted}
        autoCapitalize="none"
        autoCorrect={false}
        {...rest}
        style={[styles.input, { color: t.text, backgroundColor: t.card, borderColor: t.border }, style]}
      />
    </View>
  );
}

export function ProgressBar({ value, color }: { value: number | null; color?: string }) {
  const t = useTheme();
  return (
    <View style={[styles.track, { backgroundColor: t.track }]}>
      <View style={[styles.fill, { width: `${Math.max(0, Math.min(100, value ?? 0))}%`, backgroundColor: color || t.tint }]} />
    </View>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const t = useTheme();
  return (
    <View style={[styles.segment, { backgroundColor: t.track }]}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} onPress={() => onChange(o.value)} style={[styles.segmentItem, on && { backgroundColor: t.card }]}>
            <Text style={{ color: on ? t.text : t.muted, fontWeight: on ? '600' : '500', fontSize: 14 }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Empty({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  const t = useTheme();
  return (
    <View style={styles.empty}>
      <Text style={{ color: t.text, fontSize: 18, fontWeight: '600', textAlign: 'center' }}>{title}</Text>
      {body ? <Text style={{ color: t.muted, fontSize: 15, textAlign: 'center', lineHeight: 21 }}>{body}</Text> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, padding: 18, gap: 12 },
  cardShadow: { borderWidth: 0, shadowColor: '#0b0d12', shadowOpacity: 0.04, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 1 },
  label: { fontSize: 13, fontWeight: '500' },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 46, paddingHorizontal: 18, borderRadius: 23 },
  buttonText: { fontSize: 15, fontWeight: '600' },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15 },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 4 },
  segment: { flexDirection: 'row', borderRadius: 10, padding: 3 },
  segmentItem: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 8 },
  empty: { alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12, flex: 1 },
});

// Big figure with the decimals dimmed, e.g. 74.3% or 219.6°.
export function BigNumber({
  value, decimals = 1, suffix = '', size = 34, color, dimColor,
}: { value: number | null | undefined; decimals?: number; suffix?: string; size?: number; color?: string; dimColor?: string }) {
  const t = useTheme();
  const c = color || t.text;
  const d = dimColor || t.muted;
  if (value == null) return <Text style={{ color: d, fontSize: size, fontWeight: '500', letterSpacing: -1 }}>--</Text>;
  const [whole, frac] = value.toFixed(decimals).split('.');
  return (
    <Text style={{ color: c, fontSize: size, fontWeight: '500', letterSpacing: -size / 28, fontVariant: ['tabular-nums'] }}>
      {whole}
      {frac ? <Text style={{ color: d }}>.{frac}</Text> : null}
      {suffix ? <Text style={{ color: d, fontSize: size * 0.7 }}>{suffix}</Text> : null}
    </Text>
  );
}

// Screen title block: small muted line, large title, optional action on the right.
export function ScreenHeader({ eyebrow, title, right, noInset }: { eyebrow?: string; title: string; right?: ReactNode; noInset?: boolean }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: noInset ? 4 : insets.top + 12, gap: 4, marginBottom: 4 }}>
      {eyebrow ? <Text style={{ color: t.muted, fontSize: 13 }} numberOfLines={1}>{eyebrow}</Text> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text style={{ color: t.text, fontSize: 30, fontWeight: '600', letterSpacing: -0.8, flex: 1 }} numberOfLines={2}>{title}</Text>
        {right}
      </View>
    </View>
  );
}
