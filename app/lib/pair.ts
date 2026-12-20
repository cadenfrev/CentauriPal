// Connecting the app to the bridge on your computer with the 6-digit code
// (or the QR code, which carries the code and the computer's addresses).
import * as Network from 'expo-network';
import { Platform } from 'react-native';

import { normalizeUrl } from './api';

export type PairLink = { code: string; lan: string | null; pub: string | null };
export type Paired = { token: string; lanUrl: string | null; publicUrl: string | null; using: string };

const BRIDGE_PORT = 8787;

async function timed(url: string, init: RequestInit, ms: number): Promise<Response> {
  const c = new AbortController();
  const timer = setTimeout(() => c.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: c.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Reads the code and addresses from a scanned QR code or an opened link:
// https://host/pair?c=123456&l=http://192.168.1.20:8787&u=https://pc.tailnet.ts.net
export function parsePairLink(text: string): PairLink | null {
  const raw = String(text || '').trim();
  if (/^\d{3}\s?\d{3}$/.test(raw)) return { code: raw.replace(/\D/g, ''), lan: null, pub: null };
  const m = raw.match(/[?&]c=(\d{6})/);
  if (!m) return null;
  const get = (k: string) => {
    const v = raw.match(new RegExp(`[?&]${k}=([^&#]+)`))?.[1];
    if (!v) return null;
    try { return normalizeUrl(decodeURIComponent(v)); } catch { return null; }
  };
  return { code: m[1], lan: get('l'), pub: get('u') };
}

// True when a Centauri Anywhere bridge answers at this address.
export async function isBridge(base: string, ms = 1500): Promise<boolean> {
  try {
    const r = await timed(`${normalizeUrl(base)}/api/health`, {}, ms);
    if (!r.ok) return false;
    const j = await r.json();
    return j?.app === 'centauri-anywhere-bridge';
  } catch {
    return false;
  }
}

function isPrivate(base: string): boolean {
  return /^https?:\/\/(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|localhost|127\.)/.test(base);
}

// Sends the code to each address in turn and keeps the first that works.
export async function pair(code: string, candidates: (string | null | undefined)[]): Promise<Paired> {
  const tried = new Set<string>();
  let lastError = 'Could not reach your computer. Is the bridge running, and is this phone on the same Wi-Fi?';
  for (const c of candidates) {
    if (!c) continue;
    const base = normalizeUrl(c);
    if (tried.has(base)) continue;
    tried.add(base);
    let res: Response;
    try {
      res = await timed(`${base}/api/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) }, isPrivate(base) ? 4000 : 12000);
    } catch {
      continue;
    }
    const body: any = await res.json().catch(() => ({}));
    if (res.status === 403) throw new Error(body?.error || 'That code is wrong or expired. Check the code on your computer.');
    if (!res.ok || !body?.token) {
      lastError = body?.error || `Your computer answered with an error (${res.status}).`;
      continue;
    }
    const lanList: string[] = Array.isArray(body.lan) ? body.lan : [];
    const lanUrl = isPrivate(base) ? base : lanList[0] ? normalizeUrl(lanList[0]) : null;
    const publicUrl = body.public ? normalizeUrl(body.public) : !isPrivate(base) ? base : null;
    return { token: String(body.token), lanUrl, publicUrl, using: base };
  }
  throw new Error(lastError);
}

// Looks for the bridge on this phone's Wi-Fi (port 8787 on every address).
export async function findBridgeOnWifi(onProgress?: (fraction: number) => void): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  const ip = await Network.getIpAddressAsync().catch(() => '');
  const m = ip.match(/^(\d+\.\d+\.\d+)\.(\d+)$/);
  if (!m || ip === '0.0.0.0') return null;
  const prefix = m[1];
  const hosts = Array.from({ length: 254 }, (_, i) => i + 1).filter((h) => String(h) !== m[2]);
  let found: string | null = null;
  let done = 0;
  let next = 0;
  const worker = async () => {
    while (!found && next < hosts.length) {
      const base = `http://${prefix}.${hosts[next++]}:${BRIDGE_PORT}`;
      if (await isBridge(base, 1200)) found = found || base;
      onProgress?.(++done / hosts.length);
    }
  };
  await Promise.all(Array.from({ length: 32 }, worker));
  return found;
}
