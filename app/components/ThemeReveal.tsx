// Native theme reveal: take a screenshot in the old colors, switch the theme
// underneath, then cut a growing circle out of the screenshot so the live app
// in its new colors shows through from the switch outward. Text, cards and
// the camera stay on screen the whole time.
import RNMaskedView from '@react-native-masked-view/masked-view';
import { ComponentType, ReactNode, useCallback, useRef, useState } from 'react';
import { Dimensions, Image, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { captureScreen } from 'react-native-view-shot';

type Origin = { x: number; y: number };
// The package's class typings predate React 19's JSX types.
const MaskedView = RNMaskedView as unknown as ComponentType<any>;

export function useThemeReveal(apply: () => void, done: () => void) {
  const [shot, setShot] = useState<{ uri: string; x: number; y: number; R: number } | null>(null);
  const r = useSharedValue(0);
  const pending = useRef<null | (() => void)>(null);

  const start = useCallback(async ({ x, y }: Origin) => {
    const { width, height } = Dimensions.get('window');
    const R = Math.hypot(Math.max(x, width - x), Math.max(y, height - y)) + 24;
    let uri: string;
    try {
      uri = await captureScreen({ format: 'jpg', quality: 0.92, result: 'tmpfile' });
    } catch {
      // No screenshot (some devices refuse): just switch.
      apply();
      done();
      return;
    }
    r.value = 0;
    // Switch only once the screenshot is on screen, so nothing flashes.
    pending.current = () => {
      apply();
      r.value = withTiming(R, { duration: 720, easing: Easing.bezier(0.65, 0, 0.35, 1) }, (ok) => {
        if (ok) scheduleOnRN(finish);
      });
    };
    setShot({ uri, x, y, R });
  }, [apply, done, r]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = useCallback(() => { setShot(null); done(); }, [done]);

  // An opaque ring with a transparent middle: the screenshot shows where the
  // ring is (outside the circle) and the live app shows in the middle.
  const ring = useAnimatedStyle(() => {
    if (!shot) return {};
    const outer = r.value + shot.R;
    return {
      position: 'absolute',
      left: shot.x - outer,
      top: shot.y - outer,
      width: outer * 2,
      height: outer * 2,
      borderRadius: outer,
      borderWidth: shot.R,
      borderColor: 'black',
    };
  }, [shot]);

  const overlay: ReactNode = shot ? (
    <MaskedView style={StyleSheet.absoluteFill} pointerEvents="none" maskElement={<View style={StyleSheet.absoluteFill}><Animated.View style={ring} /></View>}>
      <Image
        source={{ uri: shot.uri }}
        style={StyleSheet.absoluteFill}
        resizeMode="cover"
        fadeDuration={0}
        onLoad={() => { const go = pending.current; pending.current = null; requestAnimationFrame(() => go?.()); }}
      />
    </MaskedView>
  ) : null;

  return { start, overlay };
}
