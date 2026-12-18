import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import { client, Client, normalizeUrl } from './api';
import { Appearance, AppearanceContext } from './appearance';
import { loadValue, saveValue } from './storage';

export type CameraMode = 'live' | 'snapshot';

type Settings = {
  ready: boolean;
  url: string;
  token: string;
  cameraMode: CameraMode;
  appearance: Appearance;
  setAppearance: (a: Appearance) => Promise<void>;
  api: Client | null;
  save: (s: { url: string; token: string }) => Promise<void>;
  setCameraMode: (m: CameraMode) => Promise<void>;
  forget: () => Promise<void>;
};

const Ctx = createContext<Settings | null>(null);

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

  useEffect(() => {
    (async () => {
      const [u, t, m, a] = await Promise.all([loadValue('bridgeUrl'), loadValue('bridgeToken'), loadValue('cameraMode'), loadValue('appearance')]);
      setUrl(u || defaultUrl());
      setToken(t || '');
      if (m === 'snapshot' || m === 'live') setMode(m);
      if (a === 'light' || a === 'dark' || a === 'system') setAppearanceState(a);
      setReady(true);
    })();
  }, []);

  const save = useCallback(async (s: { url: string; token: string }) => {
    const u = normalizeUrl(s.url);
    const t = s.token.trim();
    await Promise.all([saveValue('bridgeUrl', u), saveValue('bridgeToken', t)]);
    setUrl(u);
    setToken(t);
  }, []);

  const setCameraMode = useCallback(async (m: CameraMode) => {
    await saveValue('cameraMode', m);
    setMode(m);
  }, []);

  const setAppearance = useCallback(async (a: Appearance) => {
    await saveValue('appearance', a);
    setAppearanceState(a);
  }, []);

  const forget = useCallback(async () => {
    await Promise.all([saveValue('bridgeUrl', null), saveValue('bridgeToken', null)]);
    setUrl(defaultUrl());
    setToken('');
  }, []);

  const api = useMemo(() => (url && token ? client({ url, token }) : null), [url, token]);

  return (
    <Ctx.Provider value={{ ready, url, token, cameraMode, appearance, setAppearance, api, save, setCameraMode, forget }}>
      <AppearanceContext.Provider value={appearance}>{children}</AppearanceContext.Provider>
    </Ctx.Provider>
  );
}

export function useSettings(): Settings {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSettings must be inside SettingsProvider');
  return s;
}
