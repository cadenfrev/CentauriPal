import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import * as Network from 'expo-network';
import { AppState, Platform } from 'react-native';
import { client, Client, normalizeUrl } from './api';
import { localClient } from './local';
import { Appearance, AppearanceContext } from './appearance';
import { isBridge, Paired } from './pair';
import { loadValue, saveValue } from './storage';

export type CameraMode = 'live' | 'snapshot';
export type ConnectionMode = 'bridge' | 'local';

type Settings = {
  ready: boolean;
  url: string;
  token: string;
  cameraMode: CameraMode;
  appearance: Appearance;
  mode: ConnectionMode;
  printerIp: string;
  connectLocal: (ip: string) => Promise<void>;
  setConnectionMode: (m: ConnectionMode) => Promise<void>;
  setAppearance: (a: Appearance) => Promise<void>;
  api: Client | null;
  save: (s: { url: string; token: string }) => Promise<void>;
  // Paired with the setup page: home address, public address, and which one is in use.
  lanUrl: string;
  publicUrl: string;
  via: 'home' | 'away' | null;
  applyPairing: (p: Paired) => Promise<void>;
  recheckRoute: () => void;
  setCameraMode: (m: CameraMode) => Promise<void>;
  forget: () => Promise<void>;
};

const Ctx = createContext<Settings | null>(null);

function takeHandoffToken(): string | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const m = window.location.hash.match(/connect=([A-Za-z0-9_-]{8,200})/);
  if (!m) return null;
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  return m[1];
}

// Read once when the app loads, before the router looks at the address.
const HANDOFF = takeHandoffToken();

// When the web version is served by the bridge itself, its address is the
// page's own origin.
function defaultUrl(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && /^https?:/.test(window.location.origin)) {
    return window.location.origin;
  }
  return '';
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [cameraMode, setMode] = useState<CameraMode>('live');
  const [appearance, setAppearanceState] = useState<Appearance>('system');
  const [mode, setModeState] = useState<ConnectionMode>('bridge');
  const [printerIp, setPrinterIp] = useState('');
  const [lanUrl, setLanUrl] = useState('');
  const [publicUrl, setPublicUrl] = useState('');
  const [routeTick, setRouteTick] = useState(0);

  useEffect(() => {
    (async () => {
      const [u, t, m, a, md, ip, lan, pub] = await Promise.all([loadValue('bridgeUrl'), loadValue('bridgeToken'), loadValue('cameraMode'), loadValue('appearance'), loadValue('connectionMode'), loadValue('printerIp'), loadValue('bridgeLan'), loadValue('bridgePublic')]);
      setLanUrl(lan || '');
      setPublicUrl(pub || '');
      // Handed over from the web app on the home address (see AwayLink):
      // the token travels in the link's #fragment, which never leaves the phone.
      const handed = HANDOFF;
      if (handed) {
        await Promise.all([saveValue('bridgeUrl', defaultUrl()), saveValue('bridgeToken', handed), saveValue('connectionMode', 'bridge')]);
        setUrl(defaultUrl());
        setToken(handed);
        // The router can put the address back while it starts; clear it again.
        setTimeout(() => window.history.replaceState(null, '', window.location.pathname + window.location.search), 800);
      } else {
        setUrl(u || defaultUrl());
        setToken(t || '');
      }
      if (m === 'snapshot' || m === 'live') setMode(m);
      if (a === 'light' || a === 'dark' || a === 'system') setAppearanceState(a);
      // Paired with a computer: that handles home and away by itself, so
      // Home Wi-Fi only mode is left for people without one.
      if (md === 'local' && Platform.OS !== 'web' && !(t && (lan || pub))) setModeState('local');
      setPrinterIp(ip || '');
      setReady(true);
    })();
  }, []);

  const save = useCallback(async (s: { url: string; token: string }) => {
    const u = normalizeUrl(s.url);
    const t = s.token.trim();
    // Typed in by hand (Advanced): that one address is used everywhere.
    await Promise.all([saveValue('bridgeUrl', u), saveValue('bridgeToken', t), saveValue('bridgeLan', null), saveValue('bridgePublic', null)]);
    setUrl(u);
    setToken(t);
    setLanUrl('');
    setPublicUrl('');
  }, []);

  const applyPairing = useCallback(async (p: Paired) => {
    await Promise.all([
      saveValue('bridgeUrl', p.using), saveValue('bridgeToken', p.token),
      saveValue('bridgeLan', p.lanUrl), saveValue('bridgePublic', p.publicUrl),
      saveValue('connectionMode', 'bridge'),
    ]);
    setLanUrl(p.lanUrl || '');
    setPublicUrl(p.publicUrl || '');
    setToken(p.token);
    setUrl(p.using);
    setModeState('bridge');
  }, []);

  const recheckRoute = useCallback(() => setRouteTick((n) => n + 1), []);

  // Home or away: use the computer's home address while it answers (faster,
  // and works without internet), otherwise its Tailscale Funnel address.
  // Checked at start, whenever the app comes back to the front, and every
  // couple of minutes. The web app always uses the address it was opened from.
  useEffect(() => {
    if (Platform.OS === 'web' || mode !== 'bridge' || !token || !lanUrl || !publicUrl) return;
    let alive = true;
    const pick = async () => {
      const home = await isBridge(lanUrl, 1500);
      if (!alive) return;
      const want = home ? lanUrl : publicUrl;
      setUrl((cur) => {
        if (cur !== want) saveValue('bridgeUrl', want);
        return want;
      });
    };
    pick();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') pick(); });
    // Joining or leaving Wi-Fi: look again once the new network has settled.
    let netTimer: ReturnType<typeof setTimeout> | undefined;
    const net = Network.addNetworkStateListener(() => {
      clearTimeout(netTimer);
      netTimer = setTimeout(pick, 1500);
    });
    const timer = setInterval(pick, 30_000);
    return () => { alive = false; sub.remove(); net.remove(); clearTimeout(netTimer); clearInterval(timer); };
  }, [mode, token, lanUrl, publicUrl, routeTick]);

  const setCameraMode = useCallback(async (m: CameraMode) => {
    await saveValue('cameraMode', m);
    setMode(m);
  }, []);

  // The new look applies at once (the theme reveal relies on that); saving follows.
  const setAppearance = useCallback(async (a: Appearance) => {
    setAppearanceState(a);
    await saveValue('appearance', a);
  }, []);

  const connectLocal = useCallback(async (ip: string) => {
    const clean = ip.trim();
    await Promise.all([saveValue('printerIp', clean), saveValue('connectionMode', 'local')]);
    setPrinterIp(clean);
    setModeState('local');
  }, []);

  const setConnectionMode = useCallback(async (m: ConnectionMode) => {
    await saveValue('connectionMode', m);
    setModeState(m);
  }, []);

  const forget = useCallback(async () => {
    await Promise.all([saveValue('bridgeUrl', null), saveValue('bridgeToken', null), saveValue('bridgeLan', null), saveValue('bridgePublic', null), saveValue('printerIp', null), saveValue('connectionMode', null)]);
    setUrl(defaultUrl());
    setToken('');
    setLanUrl('');
    setPublicUrl('');
    setPrinterIp('');
    setModeState('bridge');
  }, []);

  const api = useMemo(() => {
    if (mode === 'local') return localClient(printerIp);
    return url && token ? client({ url, token }) : null;
  }, [mode, printerIp, url, token]);

  const via: Settings['via'] = mode !== 'bridge' || !url ? null : lanUrl && url === lanUrl ? 'home' : publicUrl && url === publicUrl ? 'away' : null;

  return (
    <Ctx.Provider value={{ ready, url, token, cameraMode, appearance, setAppearance, mode, printerIp, connectLocal, setConnectionMode, api, save, setCameraMode, forget, lanUrl, publicUrl, via, applyPairing, recheckRoute }}>
      <AppearanceContext.Provider value={appearance}>{children}</AppearanceContext.Provider>
    </Ctx.Provider>
  );
}

export function useSettings(): Settings {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSettings must be inside SettingsProvider');
  return s;
}
