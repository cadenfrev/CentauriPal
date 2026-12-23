import { useEffect } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import Animated, {
  Easing,
  interpolate,
  runOnJS,
  SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

import { WORDMARK } from '@/constants/wordmark';
import { fadeOutLaunchSound, playLaunchSound } from '@/lib/launchSound';

// Spoolink's opening: on a carbon screen a nozzle prints the "L" layer by
// layer, bottom to top. Then the nozzle lifts away, the L shrinks into the
// wordmark "spoo L ink" and the tagline fades in. Tap to skip.

const CARBON = '#111820';
const PORCELAIN = '#F5F7FA';
const SLATE = '#64748B';
const TEAL = '#2DD4BF';
const TEAL_HI = '#5EEAD4';

// The L in design units (the same shapes as the app icon), 300 x 346.
const LW = 300, LH = 346;
const PILL = { w: 120, h: 34, gap: 9 };
// Printed bottom-up: the two wide base layers, then the six upright layers.
const LAYERS = [
  { x: 0, y: 306, w: 300, h: 40 },
  { x: 0, y: 258, w: 300, h: 40 },
  ...[5, 4, 3, 2, 1, 0].map((i) => ({ x: 0, y: i * (PILL.h + PILL.gap), w: PILL.w, h: PILL.h })),
];
const N = LAYERS.length;

const BIG = 0.62; // L while printing, as a share of the screen's short side

function Layer({ i, p, s }: { i: number; p: SharedValue<number>; s: number }) {
  const l = LAYERS[i];
  const style = useAnimatedStyle(() => {
    const f = Math.min(1, Math.max(0, p.value - i));
    return { width: l.w * s * f, opacity: f > 0 ? 1 : 0 };
  });
  return (
    <Animated.View
      style={[{ position: 'absolute', left: l.x * s, top: l.y * s, height: l.h * s, borderRadius: (l.h * s) / 2, backgroundColor: i < 2 ? TEAL : i % 2 ? TEAL_HI : TEAL }, style]}
    />
  );
}

export function OpeningAnimation({ onDone }: { onDone: () => void }) {
  const { width, height } = useWindowDimensions();
  // The wordmark is drawn from fixed shapes, so the L's place in it is known.
  const W = Math.min(width * 0.78, 360);
  const f = W / WORDMARK.box.w;
  const H = WORDMARK.box.h * f;
  const top0 = height / 2 - H / 2 - 14;
  const left0 = (width - W) / 2;
  const slot = { x: left0 + (WORDMARK.L.x - WORDMARK.box.x) * f, y: top0 + (WORDMARK.L.y - WORDMARK.box.y) * f };
  const p = useSharedValue(0); // layers printed, 0..N
  const q = useSharedValue(0); // printing (0) to wordmark (1)
  const tag = useSharedValue(0);
  const fade = useSharedValue(1);

  const s = (WORDMARK.L.h * f) / LH; // L drawn at wordmark size, scaled up while printing
  const big = (Math.min(width, height) * BIG) / (LH * s);
  const lw = LW * s, lh = LH * s;

  const finish = () => onDone();

  useEffect(() => {
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (cancelled) return;
      if (reduce) {
        p.value = N; q.value = 1; tag.value = 1;
        fade.value = withDelay(700, withTiming(0, { duration: 250 }, (done) => { if (done) runOnJS(finish)(); }));
        return;
      }
      // The sound starts at time 0; its notes are timed to the layers below.
      playLaunchSound();
      p.value = withDelay(150, withTiming(N, { duration: 1100, easing: Easing.inOut(Easing.quad) }));
      q.value = withDelay(1350, withTiming(1, { duration: 550, easing: Easing.out(Easing.cubic) }));
      tag.value = withDelay(1700, withTiming(1, { duration: 400 }));
      fade.value = withDelay(2800, withTiming(0, { duration: 360, easing: Easing.in(Easing.quad) }, (done) => { if (done) runOnJS(finish)(); }));
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const skip = () => {
    fadeOutLaunchSound();
    fade.value = withTiming(0, { duration: 200 }, (done) => { if (done) runOnJS(finish)(); });
  };

  const root = useAnimatedStyle(() => ({ opacity: fade.value }));

  // The big L sits centred on screen, then flies into its place in the wordmark.
  const lStyle = useAnimatedStyle(() => {
    const k = q.value;
    const dx = width / 2 - (slot.x + lw / 2);
    const dy = height / 2 - (slot.y + lh / 2) + lh * big * 0.08;
    return {
      opacity: 1,
      transform: [{ translateX: dx * (1 - k) }, { translateY: dy * (1 - k) }, { scale: 1 + (big - 1) * (1 - k) }],
    };
  });

  // The nozzle rides along the layer being printed, then lifts away.
  const nozzle = useAnimatedStyle(() => {
    const v = Math.min(p.value, N - 0.0001);
    const k = Math.floor(v), f = v - k;
    const l = LAYERS[k];
    const x = (l.x + Math.min(l.w, l.w * f + 4)) * s;
    const top = l.y * s;
    const lift = interpolate(q.value, [0, 0.5], [0, -lh * 0.6], 'clamp');
    return {
      opacity: interpolate(q.value, [0, 0.35], [1, 0], 'clamp') * interpolate(p.value, [0, 0.15], [0, 1], 'clamp'),
      transform: [{ translateX: x - 66 * s }, { translateY: top - 186 * s + lift }],
    };
  });

  const left = useAnimatedStyle(() => ({ opacity: q.value, transform: [{ translateX: (1 - q.value) * 24 }] }));
  const right = useAnimatedStyle(() => ({ opacity: q.value, transform: [{ translateX: (q.value - 1) * 24 }] }));
  const tagline = useAnimatedStyle(() => ({ opacity: tag.value, transform: [{ translateY: (1 - tag.value) * 8 }] }));

  return (
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: CARBON, zIndex: 1000 }, root]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={skip} accessibilityLabel="Spoolink. Tap to continue." accessibilityRole="button">
        <View pointerEvents="none" style={{ position: 'absolute', left: left0, top: top0, width: W, height: H }}>
          <Animated.View style={[StyleSheet.absoluteFill, left]}>
            <Svg width={W} height={H} viewBox={`${WORDMARK.box.x} ${WORDMARK.box.y} ${WORDMARK.box.w} ${WORDMARK.box.h}`}>
              <Path d={WORDMARK.spoo} fill={PORCELAIN} />
            </Svg>
          </Animated.View>
          <Animated.View style={[StyleSheet.absoluteFill, right]}>
            <Svg width={W} height={H} viewBox={`${WORDMARK.box.x} ${WORDMARK.box.y} ${WORDMARK.box.w} ${WORDMARK.box.h}`}>
              <Path d={WORDMARK.ink} fill={PORCELAIN} />
            </Svg>
          </Animated.View>
        </View>
        <Animated.Text pointerEvents="none" style={[styles.tag, { position: 'absolute', left: 0, right: 0, top: top0 + H + 18, textAlign: 'center' }, tagline]}>Every printer. One connection.</Animated.Text>
        {(
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: slot.x, top: slot.y, width: lw, height: lh }, lStyle]}>
            {LAYERS.map((_, i) => <Layer key={i} i={i} p={p} s={s} />)}
            <Animated.View style={[{ position: 'absolute', left: 0, top: 0 }, nozzle]}>
              <Nozzle s={s} />
            </Animated.View>
          </Animated.View>
        )}
      </Pressable>
    </Animated.View>
  );
}

function Nozzle({ s }: { s: number }) {
  // Cap, body tapering to the tip, and a drop of filament.
  return (
    <View style={{ width: 132 * s, alignItems: 'center' }}>
      <View style={{ width: 68 * s, height: 44 * s, borderRadius: 12 * s, backgroundColor: SLATE }} />
      <View style={{ width: 132 * s, height: 64 * s, marginTop: 6 * s, backgroundColor: PORCELAIN, borderTopLeftRadius: 6 * s, borderTopRightRadius: 6 * s, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 76 * s, height: 12 * s, borderRadius: 6 * s, backgroundColor: SLATE, opacity: 0.9 }} />
      </View>
      <View style={{ width: 0, height: 0, borderLeftWidth: 32 * s, borderRightWidth: 32 * s, borderTopWidth: 52 * s, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: PORCELAIN, transform: [{ scaleX: 2.06 }] }} />
      <View style={{ width: 22 * s, height: 20 * s, borderRadius: 11 * s, backgroundColor: TEAL, marginTop: -2 * s }} />
    </View>
  );
}

const styles = StyleSheet.create({
  tag: { color: '#9AA5B4', fontSize: 14, letterSpacing: 2.2, fontWeight: '500' },
});
