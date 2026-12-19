// Day/night switch. The sun slides across a blue sky, its rays spin away and a
// shadow sweeps over it to leave a crescent moon in a starry sky. When the
// theme changes, the new background grows out of the switch in a circle and
// the app settles into its new colors underneath.
import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Dimensions, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { tick } from '@/components/motion';
import { useColorScheme } from '@/components/useColorScheme';
import palette from '@/constants/Colors';
import { useSettings } from '@/lib/settings';

type Scheme = 'light' | 'dark';
type Rect = { x: number; y: number; w: number; h: number; size: 'sm' | 'md' };
type Transition = { run: (to: Scheme, origin: Rect) => void; target: Scheme | null };
const Ctx = createContext<Transition>({ run: () => {}, target: null });

export function ThemeTransitionProvider({ children }: { children: ReactNode }) {
  const { setAppearance } = useSettings();
  const [target, setTarget] = useState<Scheme | null>(null);
  const [overlay, setOverlay] = useState<{ color: string; x: number; y: number; r: number; rect: Rect } | null>(null);
  const scale = useSharedValue(0);
  const opacity = useSharedValue(0);
  const busy = useRef(false);

  const finish = useCallback(() => { setOverlay(null); setTarget(null); busy.current = false; }, []);
  const apply = useCallback((to: Scheme) => { setAppearance(to); }, [setAppearance]);

  const run = useCallback((to: Scheme, rect: Rect) => {
    const origin = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
    if (busy.current) return;
    busy.current = true;
    setTarget(to);
    const { width, height } = Dimensions.get('window');
    // Radius that reaches the farthest corner from the switch.
    const r = Math.hypot(Math.max(origin.x, width - origin.x), Math.max(origin.y, height - origin.y)) + 20;
    setOverlay({ color: palette[to].background, x: origin.x, y: origin.y, r, rect });
    scale.value = 0;
    opacity.value = 1;
    scale.value = withTiming(1, { duration: 520, easing: Easing.bezier(0.65, 0, 0.35, 1) }, (done) => {
      if (!done) return;
      scheduleOnRN(apply, to);
      // Give the screens a frame to repaint in the new colors, then lift the veil.
      opacity.value = withDelay(90, withTiming(0, { duration: 380, easing: Easing.out(Easing.quad) }, (ok) => { if (ok) scheduleOnRN(finish); }));
    });
  }, [apply, finish, opacity, scale]);

  const circle = useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ scale: scale.value }] }));

  return (
    <Ctx.Provider value={{ run, target }}>
      <View style={{ flex: 1 }}>
        {children}
        {overlay ? (
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <Animated.View
              style={[
                {
                  position: 'absolute',
                  left: overlay.x - overlay.r,
                  top: overlay.y - overlay.r,
                  width: overlay.r * 2,
                  height: overlay.r * 2,
                  borderRadius: overlay.r,
                  backgroundColor: overlay.color,
                },
                circle,
              ]}
            />
            {/* A copy of the switch rides on top so its sun-to-moon morph stays visible. */}
            <View style={{ position: 'absolute', left: overlay.rect.x, top: overlay.rect.y }}>
              <ToggleArt size={overlay.rect.size} dark={target === 'dark'} startDark={target !== 'dark'} />
            </View>
          </View>
        ) : null}
      </View>
    </Ctx.Provider>
  );
}

const DAY = '#7cc4ff';
const NIGHT = '#1a2147';
const SUN = '#ffcf3f';
const MOON = '#eef1f8';
// Star positions as fractions of the track (left half, where the moon isn't).
const STARS = [
  { x: 0.18, y: 0.26, s: 3 }, { x: 0.34, y: 0.58, s: 2 }, { x: 0.13, y: 0.66, s: 2 }, { x: 0.44, y: 0.22, s: 2.5 }, { x: 0.28, y: 0.36, s: 1.5 }, { x: 0.5, y: 0.7, s: 1.5 },
];

export function ThemeToggle({ size = 'md' }: { size?: 'sm' | 'md' }) {
  const scheme = useColorScheme();
  const { run, target } = useContext(Ctx);
  const shown = target ?? scheme;
  const ref = useRef<any>(null);

  const onPress = () => {
    const to: Scheme = shown === 'dark' ? 'light' : 'dark';
    tick('medium');
    ref.current?.measureInWindow((x: number, y: number, w: number, h: number) => run(to, { x, y, w, h, size }));
  };

  return (
    <Pressable
      ref={ref}
      onPress={onPress}
      accessibilityRole="switch"
      accessibilityLabel="Dark mode"
      accessibilityState={{ checked: shown === 'dark' }}
      hitSlop={8}>
      <ToggleArt size={size} dark={shown === 'dark'} />
    </Pressable>
  );
}

function ToggleArt({ size, dark, startDark }: { size: 'sm' | 'md'; dark: boolean; startDark?: boolean }) {
  const shown = dark ? 'dark' : 'light';
  const W = size === 'sm' ? 64 : 84;
  const H = size === 'sm' ? 34 : 44;
  const P = 4;
  const K = H - P * 2;

  const p = useSharedValue((startDark ?? dark) ? 1 : 0);
  const press = useSharedValue(0);
  const first = useRef(true);
  useEffect(() => {
    if (first.current && startDark === undefined) { first.current = false; return; }
    first.current = false;
    press.value = withSequence(withTiming(1, { duration: 90 }), withSpring(0));
    p.value = withTiming(shown === 'dark' ? 1 : 0, { duration: 700, easing: Easing.bezier(0.65, 0, 0.35, 1) });
  }, [shown, p]);

  const track = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(p.value, [0, 1], [DAY, NIGHT]) }));
  // The disc is a small sun with rays by day and grows into a full moon at night.
  const core = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(p.value, [0, 1], [SUN, MOON]),
    shadowOpacity: interpolate(p.value, [0, 1], [0.6, 0.35]),
    shadowColor: p.value < 0.5 ? '#ffb300' : '#c9d4ff',
    transform: [{ scale: interpolate(p.value, [0, 1], [0.58, 1]) }],
  }));
  const knob = useAnimatedStyle(() => ({
    transform: [
      { translateX: interpolate(p.value, [0, 1], [P, W - P - K]) },
      { rotate: `${interpolate(p.value, [0, 1], [0, 360])}deg` },
      { scale: 1 - press.value * 0.08 },
    ],
  }));
  const rays = useAnimatedStyle(() => ({
    opacity: interpolate(p.value, [0, 0.45], [1, 0], 'clamp'),
    transform: [{ rotate: `${interpolate(p.value, [0, 1], [0, 180])}deg` }, { scale: interpolate(p.value, [0, 0.5], [1, 0.4], 'clamp') }],
  }));
  // The shadow that bites into the sun to make the crescent.
  const bite = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(p.value, [0, 1], [DAY, NIGHT]),
    transform: [
      { translateX: interpolate(p.value, [0, 1], [K * 1.1, K * 0.4]) },
      { translateY: interpolate(p.value, [0, 1], [-K * 0.7, -K * 0.3]) },
    ],
  }));
  const craters = useAnimatedStyle(() => ({ opacity: interpolate(p.value, [0.6, 1], [0, 1], 'clamp') }));
  const stars = useAnimatedStyle(() => ({
    opacity: interpolate(p.value, [0.4, 1], [0, 1], 'clamp'),
    transform: [{ translateY: interpolate(p.value, [0, 1], [8, 0]) }],
  }));
  const clouds = useAnimatedStyle(() => ({
    opacity: interpolate(p.value, [0, 0.5], [1, 0], 'clamp'),
    transform: [{ translateY: interpolate(p.value, [0, 1], [0, 14]) }],
  }));


  const R = K * 0.2; // ray length
  return (
      <Animated.View style={[{ width: W, height: H, borderRadius: H / 2, overflow: 'hidden' }, track]}>
        <Animated.View style={[StyleSheet.absoluteFill, stars]} pointerEvents="none">
          {STARS.map((s, i) => (
            <View key={i} style={{ position: 'absolute', left: s.x * W, top: s.y * H, width: s.s, height: s.s, borderRadius: s.s, backgroundColor: '#fff' }} />
          ))}
        </Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, clouds]} pointerEvents="none">
          <View style={[styles.cloud, { right: W * 0.1, bottom: -H * 0.12, width: H * 0.7, height: H * 0.7 }]} />
          <View style={[styles.cloud, { right: W * 0.26, bottom: -H * 0.28, width: H * 0.62, height: H * 0.62 }]} />
          <View style={[styles.cloud, { right: -H * 0.1, bottom: H * 0.05, width: H * 0.55, height: H * 0.55 }]} />
        </Animated.View>

        <Animated.View style={[{ position: 'absolute', top: P, left: 0, width: K, height: K, alignItems: 'center', justifyContent: 'center' }, knob]}>
          <Animated.View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }, rays]} pointerEvents="none">
            {Array.from({ length: 8 }, (_, i) => (
              <View
                key={i}
                style={{
                  position: 'absolute',
                  width: 2.5,
                  height: R,
                  borderRadius: 2,
                  backgroundColor: SUN,
                  transform: [{ rotate: `${i * 45}deg` }, { translateY: -K * 0.4 }],
                }}
              />
            ))}
          </Animated.View>
          <Animated.View style={[{ width: K, height: K, borderRadius: K / 2, overflow: 'hidden', shadowRadius: 8, shadowOffset: { width: 0, height: 0 } }, core]}>
            <Animated.View style={[craters, StyleSheet.absoluteFill]}>
              <View style={[styles.crater, { left: K * 0.2, top: K * 0.52, width: K * 0.2, height: K * 0.2 }]} />
              <View style={[styles.crater, { left: K * 0.42, top: K * 0.72, width: K * 0.12, height: K * 0.12 }]} />
            </Animated.View>
            <Animated.View style={[{ position: 'absolute', width: K * 0.86, height: K * 0.86, borderRadius: K, left: 0, top: K * 0.07 }, bite]} />
          </Animated.View>
        </Animated.View>
      </Animated.View>
  );
}


const styles = StyleSheet.create({
  cloud: { position: 'absolute', borderRadius: 100, backgroundColor: 'rgba(255,255,255,0.85)' },
  crater: { position: 'absolute', borderRadius: 100, backgroundColor: 'rgba(160,170,195,0.55)' },
});
