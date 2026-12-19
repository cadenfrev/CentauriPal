import * as ScreenOrientation from 'expo-screen-orientation';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PressScale } from '@/components/motion';
import { Icon } from '@/components/ui';
import { WebFrame } from '@/components/WebFrame';
import { cleanFilename, duration } from '@/lib/format';
import { usePrinter } from '@/lib/printers';
import { useSettings } from '@/lib/settings';
import { useWebSource } from '@/lib/useWebSource';

// Fullscreen camera. Rotating the phone switches to landscape here; the
// rest of the app stays in portrait. Tap anywhere to show or hide the controls.
export default function CameraScreen() {
  const { cameraMode } = useSettings();
  const { printer: id } = useLocalSearchParams<{ printer: string }>();
  const { client, status, info } = usePrinter(id);
  const insets = useSafeAreaInsets();
  const source = useWebSource(client ? () => client.cameraSource(cameraMode) : null, [client, cameraMode]);
  const [controls, setControls] = useState(true);
  const [landscape, setLandscape] = useState(false);
  const fade = useSharedValue(1);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    ScreenOrientation.unlockAsync().catch(() => {});
    const sub = ScreenOrientation.addOrientationChangeListener((e) => {
      const o = e.orientationInfo.orientation;
      setLandscape(o === ScreenOrientation.Orientation.LANDSCAPE_LEFT || o === ScreenOrientation.Orientation.LANDSCAPE_RIGHT);
    });
    return () => {
      ScreenOrientation.removeOrientationChangeListener(sub);
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    };
  }, []);

  // Controls fade away after a few seconds so the picture is unobstructed.
  useEffect(() => {
    fade.value = withTiming(controls ? 1 : 0, { duration: 220 });
    clearTimeout(hideTimer.current);
    if (controls) hideTimer.current = setTimeout(() => setControls(false), 4000);
    return () => clearTimeout(hideTimer.current);
  }, [controls, fade]);

  const overlay = useAnimatedStyle(() => ({ opacity: fade.value }));

  const toggleOrientation = async () => {
    if (Platform.OS === 'web') return;
    await ScreenOrientation.lockAsync(landscape ? ScreenOrientation.OrientationLock.PORTRAIT_UP : ScreenOrientation.OrientationLock.LANDSCAPE);
    // Give the rotation back to the phone's sensor afterwards.
    setTimeout(() => ScreenOrientation.unlockAsync().catch(() => {}), 1500);
  };

  const job = status?.job;
  const working = status && ['printing', 'preparing', 'pausing', 'paused'].includes(status.state);

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ headerShown: false, presentation: 'fullScreenModal', animation: 'fade', orientation: 'all' }} />
      <StatusBar hidden />
      <WebFrame source={source} style={StyleSheet.absoluteFill} interactive={false} />
      <Pressable style={StyleSheet.absoluteFill} onPress={() => setControls((c) => !c)} accessibilityLabel="Show or hide controls" />

      <Animated.View style={[StyleSheet.absoluteFill, overlay]} pointerEvents={controls ? 'box-none' : 'none'}>
        <View style={[styles.top, { paddingTop: insets.top + 10, paddingLeft: insets.left + 16, paddingRight: insets.right + 16 }]} pointerEvents="box-none">
          <PressScale onPress={() => router.back()} accessibilityLabel="Close camera">
            <View style={styles.round}><Icon name="close" size={18} color="#fff" /></View>
          </PressScale>
          {Platform.OS !== 'web' ? (
            <PressScale onPress={toggleOrientation} accessibilityLabel={landscape ? 'Rotate to portrait' : 'Rotate to landscape'}>
              <View style={styles.round}><Icon name="rotate" size={18} color="#fff" /></View>
            </PressScale>
          ) : null}
        </View>

        {status ? (
          <View style={[styles.bottom, { paddingBottom: insets.bottom + 16, paddingLeft: insets.left + 16, paddingRight: insets.right + 16 }]} pointerEvents="none">
            <View style={styles.pill}>
              <View style={[styles.dot, { backgroundColor: status.connected ? (status.state === 'paused' ? '#fbbf24' : '#4ade80') : '#ff6b6b' }]} />
              <Text style={styles.pillText} numberOfLines={1}>
                {info ? `${info.name} · ` : ''}{status.connected ? status.stateLabel : 'Offline'}
                {working && job?.progress != null ? ` · ${Math.round(job.progress)}%` : ''}
                {working && job?.remainingSec ? ` · ${duration(job.remainingSec)} left` : ''}
              </Text>
            </View>
            {working && job?.filename ? <Text style={styles.file} numberOfLines={1}>{cleanFilename(job.filename)}</Text> : null}
          </View>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  top: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', justifyContent: 'space-between' },
  round: { width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  bottom: { position: 'absolute', bottom: 0, left: 0, right: 0, alignItems: 'center', gap: 6 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 18, paddingHorizontal: 14, height: 36, maxWidth: '100%' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  pillText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  file: { color: 'rgba(255,255,255,0.75)', fontSize: 12 },
});
