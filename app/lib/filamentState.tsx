// Spools, usage and planned prints, shared by the Filament and Calendar tabs.
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Linking } from 'react-native';
import * as WebBrowser from 'expo-web-browser';

import type { FilamentSnapshot, Spool } from './api';
import { notify } from './confirm';
import { useSettings } from './settings';

type FilamentState = {
  data: FilamentSnapshot | null;
  error: string | null;
  reload: () => Promise<void>;
  // Run a change; the answer is the new snapshot. Returns false on failure.
  act: (fn: () => Promise<FilamentSnapshot>, failTitle?: string) => Promise<boolean>;
};

const Ctx = createContext<FilamentState | null>(null);

export function FilamentProvider({ children }: { children: ReactNode }) {
  const { api } = useSettings();
  const [data, setData] = useState<FilamentSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const apiRef = useRef(api);
  apiRef.current = api;

  const reload = useCallback(async () => {
    const a = apiRef.current;
    if (!a) return;
    try { const d = await a.filament(); if (apiRef.current === a) { setData(d); setError(null); } } catch (e: any) { setError(e.message); }
  }, []);

  useEffect(() => { setData(null); if (api) reload(); }, [api, reload]);

  const act = useCallback(async (fn: () => Promise<FilamentSnapshot>, failTitle = 'Could not save') => {
    try { setData(await fn()); return true; } catch (e: any) { notify(failTitle, e.message); return false; }
  }, []);

  const value = useMemo(() => ({ data, error, reload, act }), [data, error, reload, act]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useFilament() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useFilament must be inside FilamentProvider');
  return c;
}

export function spoolName(s: Pick<Spool, 'brand' | 'material' | 'colorName'>) {
  return [s.brand, s.material, s.colorName].filter(Boolean).join(' ');
}

export function spoolLabel(s: Pick<Spool, 'material' | 'colorName'>) {
  return [s.colorName, s.material].filter(Boolean).join(' ');
}

export function grams(g: number | null | undefined) {
  if (g == null) return '–';
  return g >= 1000 ? `${(g / 1000).toFixed(g >= 10000 ? 0 : 2).replace(/\.?0+$/, '')} kg` : `${Math.round(g)} g`;
}

// Opens the spool's shop page, or a shopping search for the same filament.
export function reorder(s: Spool) {
  const url = s.reorderUrl ||
    `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(`${spoolName(s)} ${grams(s.totalG)} filament`)}`;
  WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url));
}

export function today() {
  return dayKey(new Date());
}

export function dayKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
