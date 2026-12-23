// New Android app versions from the GitHub releases page. The Google Play
// version (EXPO_PUBLIC_DISTRIBUTION=play) leaves updates to Play, since Play
// doesn't allow apps to download and install themselves.
import { Platform } from 'react-native';

import appJson from '../app.json';

export const REPO = 'cadenfrev/CentauriPal';
export const selfUpdates = Platform.OS === 'android' && process.env.EXPO_PUBLIC_DISTRIBUTION !== 'play';
export const appVersion = appJson.expo.version;
export const appBuild = Number((appJson.expo as any).android?.versionCode || 0);

export type AppUpdate = { version: string; build: number; url: string; page: string };

let cache: { at: number; value: AppUpdate | null } | null = null;

export async function checkAppUpdate(force = false): Promise<AppUpdate | null> {
  if (!selfUpdates) return null;
  if (!force && cache && Date.now() - cache.at < 6 * 3600e3) return cache.value;
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=15`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const list: any[] = await res.json();
  let best: AppUpdate | null = null;
  for (const r of list) {
    const build = Number((String(r.tag_name).match(/^build-(\d+)$/) || [])[1]);
    if (!build || r.draft || build <= appBuild) continue;
    const apk = (r.assets || []).find((a: any) => /\.apk$/i.test(a.name));
    if (!apk) continue;
    const version = (String(apk.name).match(/Spoolink-([\d.]+)-\d+\.apk/) || [])[1] || `build ${build}`;
    if (!best || build > best.build) best = { version, build, url: apk.browser_download_url, page: r.html_url };
  }
  cache = { at: Date.now(), value: best };
  return best;
}
