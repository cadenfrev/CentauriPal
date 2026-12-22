// Notifications on this phone for the Android app. The app checks the
// computer at home for new alerts and shows them as normal notifications:
// every 30 seconds while Spoolink is open or was just used, and in the
// background whenever Android lets it run (about every 15 minutes or more).
// Instant alerts with the app fully closed would need Google's push service.
import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import type { AlertEvent, BridgeExtras } from './api';
import { loadValue, saveValue } from './storage';

const TASK = 'spoolink-alerts';
const CHANNEL = 'printer-alerts';

export function phoneNotifySupport(): { ok: boolean; reason?: string } {
  return Platform.OS === 'android' ? { ok: true } : { ok: false, reason: 'Not available here.' };
}

async function fetchEvents(): Promise<AlertEvent[] | null> {
  const [url, token, lan, pub] = await Promise.all([loadValue('bridgeUrl'), loadValue('bridgeToken'), loadValue('bridgeLan'), loadValue('bridgePublic')]);
  if (!token) return null;
  const bases = [...new Set([lan, pub, url].filter(Boolean) as string[])];
  for (const base of bases) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(`${base.replace(/\/+$/, '')}/api/alerts`, { headers: { Authorization: `Bearer ${token}` }, signal: ctrl.signal });
      if (res.ok) return ((await res.json()).events || []) as AlertEvent[];
    } catch { /* try the next address */ } finally { clearTimeout(timer); }
  }
  return null;
}

let checking = false;
// Shows alerts that arrived since the last check. The first check only
// remembers where things stand, so old alerts don't pop up.
export async function checkPhoneAlerts(): Promise<void> {
  if (checking || (await loadValue('phoneAlerts')) !== 'on') return;
  checking = true;
  try {
    const events = await fetchEvents();
    if (!events) return;
    const seen = await loadValue('alertsSeen');
    const newest = events[0]?.id || '';
    if (seen == null) { await saveValue('alertsSeen', newest); return; }
    const idx = seen ? events.findIndex((e) => e.id === seen) : events.length;
    const fresh = (idx < 0 ? events.slice(0, 1) : events.slice(0, idx)).slice(0, 3).reverse();
    for (const e of fresh) {
      await Notifications.scheduleNotificationAsync({
        content: { title: e.title, body: e.message, data: { url: '/alerts', id: e.id }, sound: true, priority: e.kind === 'done' ? 'default' : 'max' },
        trigger: { channelId: CHANNEL } as any,
      });
    }
    if (newest !== seen) await saveValue('alertsSeen', newest);
  } finally {
    checking = false;
  }
}

TaskManager.defineTask(TASK, async () => {
  try {
    await checkPhoneAlerts();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

let started = false;
export function startPhoneAlerts() {
  if (started || Platform.OS !== 'android') return;
  started = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
  Notifications.addNotificationResponseReceivedListener((r) => {
    const url = (r.notification.request.content.data as any)?.url;
    if (typeof url === 'string') setTimeout(() => router.push(url as any), 300);
  });
  loadValue('phoneAlerts').then((v) => { if (v === 'on') register().catch(() => {}); });
  checkPhoneAlerts().catch(() => {});
  setInterval(() => checkPhoneAlerts().catch(() => {}), 30_000);
}

async function register() {
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Printer alerts',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 250, 150, 250],
    lightColor: '#2DD4BF',
  });
  if (!(await TaskManager.isTaskRegisteredAsync(TASK))) await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 15 });
}

export async function phoneNotifyOn(_extras: BridgeExtras): Promise<boolean> {
  if ((await loadValue('phoneAlerts')) !== 'on') return false;
  const p = await Notifications.getPermissionsAsync();
  return p.granted;
}

export async function turnOnPhoneNotify(_extras: BridgeExtras, _publicKey: string): Promise<void> {
  const p = await Notifications.requestPermissionsAsync();
  if (!p.granted) throw new Error('Notifications were not allowed. Allow them for Spoolink in Android Settings > Apps > Spoolink > Notifications.');
  await saveValue('phoneAlerts', 'on');
  await saveValue('alertsSeen', null);
  await register();
  await checkPhoneAlerts();
}

export async function turnOffPhoneNotify(_extras: BridgeExtras): Promise<void> {
  await saveValue('phoneAlerts', null);
  if (await TaskManager.isTaskRegisteredAsync(TASK)) await BackgroundTask.unregisterTaskAsync(TASK).catch(() => {});
}

export const phoneNotifyNote = 'Spoolink checks your computer every 30 seconds while it is open or was just used, and in the background whenever Android allows (about every 15 minutes).';
