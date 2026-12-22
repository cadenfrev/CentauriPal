// Notifications on this phone for the web app (the iPhone home-screen app):
// Web Push from the computer at home, shown by public/sw.js.
import type { BridgeExtras } from './api';

type Extras = BridgeExtras;

const ios = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => (navigator as any).standalone === true || window.matchMedia?.('(display-mode: standalone)').matches;

export function phoneNotifySupport(): { ok: boolean; reason?: string } {
  if (typeof window === 'undefined') return { ok: false, reason: 'Not available here.' };
  if (!window.isSecureContext) return { ok: false, reason: 'Open Spoolink from its anywhere address (the https:// one) to turn on notifications.' };
  if (ios() && !standalone()) return { ok: false, reason: 'On iPhone, add Spoolink to your Home Screen first (Share, then Add to Home Screen) and open it from there.' };
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return { ok: false, reason: 'This browser cannot show notifications. On iPhone, update to iOS 16.4 or later.' };
  if (Notification.permission === 'denied') return { ok: false, reason: 'Notifications are blocked for Spoolink. Allow them in Settings > Notifications > Spoolink.' };
  return { ok: true };
}

let reg: Promise<ServiceWorkerRegistration | null> | null = null;
function registration() {
  if (!reg) reg = 'serviceWorker' in navigator ? navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).catch(() => null) : Promise.resolve(null);
  return reg;
}

export function startPhoneAlerts() {
  if (typeof window !== 'undefined' && window.isSecureContext) registration();
}

function keyBytes(b64: string) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function phoneNotifyOn(extras: Extras): Promise<boolean> {
  if (!phoneNotifySupport().ok || Notification.permission !== 'granted') return false;
  const r = await registration();
  const sub = await r?.pushManager.getSubscription();
  if (!sub) return false;
  const info = await extras.pushInfo(sub.endpoint).catch(() => null);
  if (info && !info.subscribed) await extras.pushSubscribe(sub.toJSON(), label()).catch(() => {});
  return true;
}

function label() { return ios() ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android browser' : 'Browser'; }

// Call straight from the button press: iPhone only asks for permission
// during a tap.
export async function turnOnPhoneNotify(extras: Extras, publicKey: string): Promise<void> {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications were not allowed. You can allow them in Settings > Notifications > Spoolink.');
  const r = await registration();
  if (!r) throw new Error('This browser cannot show notifications.');
  let sub = await r.pushManager.getSubscription();
  if (!sub) sub = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  await extras.pushSubscribe(sub.toJSON(), label());
}

export async function turnOffPhoneNotify(extras: Extras): Promise<void> {
  const r = await registration();
  const sub = await r?.pushManager.getSubscription();
  if (!sub) return;
  await extras.pushUnsubscribe(sub.endpoint).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}

export const phoneNotifyNote = 'Comes straight from your computer at home, even when Spoolink is closed.';
