import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import 'react-native-reanimated';

import { OpeningAnimation } from '@/components/OpeningAnimation';
import { ThemeTransitionProvider } from '@/components/ThemeToggle';
import { useColorScheme } from '@/components/useColorScheme';
import palette from '@/constants/Colors';
import { FilamentProvider } from '@/lib/filamentState';
import { PrintersProvider } from '@/lib/printers';
import { SettingsProvider, useSettings } from '@/lib/settings';
import '@/lib/noHoldSelect';
import { startPhoneAlerts } from '@/lib/phoneNotify';

export { ErrorBoundary } from 'expo-router';

export const unstable_settings = {
  anchor: '(tabs)',
};

SplashScreen.preventAutoHideAsync();

// Portrait everywhere except the fullscreen camera, which unlocks rotation.
if (Platform.OS !== 'web') ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});

export default function RootLayout() {
  const [loaded, error] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
  });

  // The opening animation plays once each time the app starts.
  const [opening, setOpening] = useState(true);

  useEffect(() => {
    if (error) throw error;
  }, [error]);

  // The animation starts on the same carbon colour as the launch screen.
  useEffect(() => { SplashScreen.hideAsync().catch(() => {}); startPhoneAlerts(); }, []);

  return (
    <View style={{ flex: 1, backgroundColor: '#111820' }}>
      <SettingsProvider>
        <PrintersProvider>
          <FilamentProvider>
            <RootLayoutNav fontsLoaded={loaded} />
          </FilamentProvider>
        </PrintersProvider>
      </SettingsProvider>
      {opening ? <OpeningAnimation onDone={() => setOpening(false)} /> : null}
    </View>
  );
}

function RootLayoutNav({ fontsLoaded }: { fontsLoaded: boolean }) {
  const scheme = useColorScheme();
  const { ready } = useSettings();
  const p = palette[scheme];

  useEffect(() => {
    if (fontsLoaded && ready) SplashScreen.hideAsync();
  }, [fontsLoaded, ready]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.body.style.backgroundColor = p.background;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', p.background);
  }, [p.background]);

  if (!fontsLoaded || !ready) return null;

  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: { ...base.colors, primary: p.tint, background: p.background, card: p.card, text: p.text, border: p.border },
  };

  return (
    <ThemeProvider value={theme}>
      <ThemeTransitionProvider>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShadowVisible: false, headerStyle: { backgroundColor: p.background }, headerTintColor: p.text, headerBackButtonDisplayMode: 'minimal' }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="project/[id]" options={{ title: 'Project' }} />
        <Stack.Screen name="model/[id]" options={{ title: '3D preview' }} />
        <Stack.Screen name="printer/[id]" options={{ title: 'Printer' }} />
        <Stack.Screen name="printers/index" options={{ title: 'Printers' }} />
        <Stack.Screen name="printers/add" options={{ title: 'Add printer', presentation: 'modal' }} />
        <Stack.Screen name="viewer3d" options={{ title: '3D preview' }} />
        <Stack.Screen name="pair" options={{ title: 'Connect' }} />
        <Stack.Screen name="history" options={{ title: 'Recent prints' }} />
        <Stack.Screen name="alerts" options={{ title: 'Alerts' }} />
        <Stack.Screen name="pro" options={{ title: 'Spoolink Pro' }} />
        <Stack.Screen name="queue" options={{ title: 'Print queue' }} />
        <Stack.Screen name="schedule/[id]" options={{ title: 'Schedule' }} />
        <Stack.Screen name="fix" options={{ title: 'Fix the print' }} />
        <Stack.Screen name="alert/[id]" options={{ title: 'Alert' }} />
        <Stack.Screen name="watch/[id]" options={{ title: 'Print watch' }} />
        <Stack.Screen name="spool/[id]" options={{ title: 'Spool' }} />
        <Stack.Screen name="plan/[id]" options={{ title: 'Planned print', presentation: 'modal' }} />
        <Stack.Screen name="log-filament" options={{ title: 'Log filament', presentation: 'modal' }} />
        <Stack.Screen name="camera" options={{ headerShown: false, presentation: 'fullScreenModal', animation: 'fade' }} />
      </Stack>
      </ThemeTransitionProvider>
    </ThemeProvider>
  );
}
