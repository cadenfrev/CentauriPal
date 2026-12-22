// Small interaction pieces modeled on the reference clips: press-scale
// buttons, a sliding pill selector, a squash toggle, hold-to-confirm,
// skeleton placeholders and a button that turns into a progress bar.
import * as Haptics from 'expo-haptics';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, LayoutChangeEvent, Platform, Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import Animated, {
  Easing, interpolate, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withSpring, withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Icon, icons } from '@/components/ui';
import { useTheme } from '@/constants/Colors';

const SPRING = { damping: 18, stiffness: 260, mass: 0.7 };

export function tick(kind: 'light' | 'medium' | 'success' | 'warning' = 'light') {
  if (Platform.OS === 'web') return;
  if (kind === 'success') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  else if (kind === 'warning') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
  else Haptics.impactAsync(kind === 'medium' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

// Anything tappable that should shrink a little under the finger.
export function PressScale({
  children, onPress, disabled, style, scaleTo = 0.97, accessibilityLabel, hitSlop, flex, dimWhenDisabled = true,
}: {
  children: ReactNode; onPress?: () => void; disabled?: boolean; style?: StyleProp<ViewStyle>;
  scaleTo?: number; accessibilityLabel?: string; hitSlop?: number; flex?: boolean; dimWhenDisabled?: boolean;
}) {
  const s = useSharedValue(1);
  const a = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={hitSlop}
      disabled={disabled}
      onPress={onPress}
      style={flex ? { flex: 1 } : undefined}
      onPressIn={() => { s.value = withSpring(scaleTo, SPRING); }}
      onPressOut={() => { s.value = withSpring(1, SPRING); }}>
      <Animated.View style={[a, style, disabled && dimWhenDisabled && { opacity: 0.4 }]}>{children}</Animated.View>
    </Pressable>
  );
}

type PillKind = 'ink' | 'white' | 'soft' | 'glass' | 'danger';

// Pill-shaped button: black ("ink") for the main action, white on the blue hero.
export function Pill({
  title, onPress, icon, kind = 'ink', disabled, busy, style, small,
}: {
  title: string; onPress: () => void; icon?: keyof typeof icons; kind?: PillKind;
  disabled?: boolean; busy?: boolean; style?: StyleProp<ViewStyle>; small?: boolean;
}) {
  const t = useTheme();
  const colors: Record<PillKind, [string, string]> = {
    ink: [t.ink, t.onInk],
    white: ['#ffffff', '#0b0d12'],
    soft: [t.scheme === 'dark' ? '#23262d' : '#ffffff', t.text],
    glass: ['rgba(255,255,255,0.14)', '#ffffff'],
    danger: [t.bad, '#ffffff'],
  };
  const [bg, fg] = colors[kind];
  return (
    <PressScale onPress={onPress} disabled={disabled || busy} style={style}>
      <View style={[
        styles.pill,
        small && styles.pillSmall,
        { backgroundColor: bg },
        kind === 'soft' && { borderWidth: StyleSheet.hairlineWidth, borderColor: t.border },
      ]}>
        {busy ? <ActivityIndicator size="small" color={fg} /> : icon ? <Icon name={icon} size={small ? 13 : 15} color={fg} /> : null}
        <Text style={[styles.pillText, small && { fontSize: 12 }, { color: fg }]}>{title}</Text>
      </View>
    </PressScale>
  );
}

// Segmented selector whose highlight glides to the tapped option.
export function PillTabs<T extends string>({
  value, options, onChange, onHero,
}: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; onHero?: boolean;
}) {
  const t = useTheme();
  const [layouts, setLayouts] = useState<Record<string, { x: number; w: number }>>({});
  const x = useSharedValue(0);
  const w = useSharedValue(0);
  const ready = useRef(false);

  useEffect(() => {
    const l = layouts[value];
    if (!l) return;
    if (!ready.current) { x.value = l.x; w.value = l.w; ready.current = true; return; }
    x.value = withSpring(l.x, SPRING);
    w.value = withSpring(l.w, SPRING);
  }, [value, layouts, x, w]);

  const ind = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }], width: w.value }));
  const trackBg = onHero ? 'rgba(255,255,255,0.14)' : t.scheme === 'dark' ? '#1f2228' : '#ffffff';
  const indBg = onHero ? '#ffffff' : t.ink;

  return (
    <View style={[styles.tabs, { backgroundColor: trackBg }, !onHero && t.scheme === 'light' && styles.shadow]}>
      <Animated.View style={[styles.tabIndicator, { backgroundColor: indBg }, ind, !layouts[value] && { opacity: 0 }]} />
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onLayout={(e: LayoutChangeEvent) => {
              const { x: lx, width } = e.nativeEvent.layout;
              setLayouts((p) => (p[o.value]?.x === lx && p[o.value]?.w === width ? p : { ...p, [o.value]: { x: lx, w: width } }));
            }}
            onPress={() => { if (!on) { tick(); onChange(o.value); } }}
            style={styles.tab}>
            <Text style={[styles.tabText, { color: on ? (onHero ? '#0b0d12' : t.onInk) : onHero ? 'rgba(255,255,255,0.8)' : t.muted }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// Switch whose knob stretches while pressed, then springs across.
export function Toggle({ value, onChange, disabled }: { value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const t = useTheme();
  const W = 52, H = 32, K = 26, P = 3;
  const on = useSharedValue(value ? 1 : 0);
  const stretch = useSharedValue(0);

  useEffect(() => { on.value = withSpring(value ? 1 : 0, SPRING); }, [value, on]);

  const knob = useAnimatedStyle(() => {
    const kw = K + stretch.value * 8;
    return { width: kw, transform: [{ translateX: interpolate(on.value, [0, 1], [P, W - P - kw]) }] };
  });
  const offBg = t.scheme === 'dark' ? '#33363d' : '#d9dce1';
  const track = useAnimatedStyle(() => ({ backgroundColor: on.value > 0.5 ? t.good : offBg }));

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPressIn={() => { stretch.value = withSpring(1, SPRING); }}
      onPressOut={() => { stretch.value = withSpring(0, SPRING); }}
      onPress={() => { tick(); onChange(!value); }}
      style={{ opacity: disabled ? 0.4 : 1 }}>
      <Animated.View style={[{ width: W, height: H, borderRadius: H / 2, justifyContent: 'center' }, track]}>
        <Animated.View style={[{ height: K, borderRadius: K / 2, backgroundColor: '#fff', position: 'absolute' }, styles.knobShadow, knob]} />
      </Animated.View>
    </Pressable>
  );
}

// Press and hold to run a destructive action; letting go early cancels.
export function HoldButton({
  title, holdingTitle = 'Keep holding…', onConfirm, disabled, ms = 1200, icon = 'stop',
}: {
  title: string; holdingTitle?: string; onConfirm: () => void; disabled?: boolean; ms?: number; icon?: keyof typeof icons;
}) {
  const t = useTheme();
  const p = useSharedValue(0);
  const s = useSharedValue(1);
  const [holding, setHolding] = useState(false);

  const done = () => { setHolding(false); tick('warning'); onConfirm(); };
  const fill = useAnimatedStyle(() => ({ width: `${p.value * 100}%` }));
  const scale = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  const soft = t.scheme === 'dark' ? 'rgba(255,107,107,0.14)' : '#fde8e8';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. Press and hold to confirm.`}
      disabled={disabled}
      onPressIn={() => {
        setHolding(true);
        tick();
        s.value = withSpring(0.97, SPRING);
        p.value = withTiming(1, { duration: ms, easing: Easing.linear }, (finished) => {
          if (finished) { p.value = withTiming(0, { duration: 400 }); scheduleOnRN(done); }
        });
      }}
      onPressOut={() => {
        setHolding(false);
        s.value = withSpring(1, SPRING);
        if (p.value < 1) p.value = withTiming(0, { duration: 220 });
      }}
      style={{ opacity: disabled ? 0.4 : 1 }}>
      <Animated.View style={[styles.hold, { backgroundColor: soft }, scale]}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: t.bad }, fill]} />
        <View style={styles.holdInner}>
          <Icon name={icon} size={15} color={holding ? '#fff' : t.bad} />
          <Text selectable={false} style={[styles.pillText, { color: holding ? '#fff' : t.bad }]}>{holding ? holdingTitle : title}</Text>
        </View>
      </Animated.View>
    </Pressable>
  );
}

// Grey placeholder that gently pulses while content loads.
export function Skeleton({ w, h, r = 8, style }: { w: number | `${number}%`; h: number; r?: number; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  const o = useSharedValue(0.55);
  useEffect(() => {
    o.value = withRepeat(withSequence(withTiming(1, { duration: 700 }), withTiming(0.55, { duration: 700 })), -1);
  }, [o]);
  const a = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[{ width: w, height: h, borderRadius: r, backgroundColor: t.skeleton }, a, style]} />;
}

// Fades and lifts content in once it replaces a skeleton.
export function FadeIn({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const v = useSharedValue(0);
  useEffect(() => { v.value = withTiming(1, { duration: 320, easing: Easing.out(Easing.cubic) }); }, [v]);
  const a = useAnimatedStyle(() => ({ opacity: v.value, transform: [{ translateY: (1 - v.value) * 8 }] }));
  return <Animated.View style={[a, style]}>{children}</Animated.View>;
}

// A button that becomes its own progress bar while work runs.
export function ProgressButton({
  title, progress, onPress, icon = 'upload', doneTitle,
}: {
  title: string; progress: number | null; onPress: () => void; icon?: keyof typeof icons; doneTitle?: string;
}) {
  const t = useTheme();
  const active = progress != null;
  const p = useSharedValue(0);
  useEffect(() => { p.value = withTiming(Math.max(0, Math.min(1, progress ?? 0)), { duration: 180 }); }, [progress, p]);
  const fill = useAnimatedStyle(() => ({ width: `${Math.max(4, p.value * 100)}%` }));

  if (!active) return <Pill title={title} icon={icon} onPress={onPress} />;
  const pct = Math.round(Math.max(0, Math.min(1, progress ?? 0)) * 100);
  return (
    <FadeIn>
      <View style={[styles.progressWrap, { backgroundColor: t.track }]}>
        <Animated.View style={[styles.progressFill, { backgroundColor: t.ink }, fill]} />
      </View>
      <View style={styles.progressRow}>
        <Text style={{ color: t.muted, fontSize: 13 }}>{pct >= 100 ? doneTitle || 'Finishing…' : 'Uploading…'}</Text>
        <Text style={{ color: t.text, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{pct}%</Text>
      </View>
    </FadeIn>
  );
}

const styles = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, height: 44, paddingHorizontal: 18, borderRadius: 22 },
  pillSmall: { height: 30, paddingHorizontal: 12, borderRadius: 15, gap: 5 },
  pillText: { fontSize: 14, fontWeight: '600', letterSpacing: -0.1 },
  tabs: { flexDirection: 'row', borderRadius: 22, padding: 4, alignSelf: 'flex-start' },
  tab: { paddingHorizontal: 14, height: 34, alignItems: 'center', justifyContent: 'center', zIndex: 1 },
  tabText: { fontSize: 13, fontWeight: '600' },
  tabIndicator: { position: 'absolute', top: 4, left: 0, height: 34, borderRadius: 17 },
  shadow: { shadowColor: '#0b0d12', shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  knobShadow: { shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  hold: { height: 48, borderRadius: 24, overflow: 'hidden', justifyContent: 'center' },
  holdInner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  progressWrap: { height: 10, borderRadius: 5, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 5 },
  progressRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
});
