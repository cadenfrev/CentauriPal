// Web: browsers block sound until the page has been tapped, so a cold open
// is usually silent. It plays when the browser allows it.
import { loadValue, saveValue } from './storage';

const KEY = 'launchSound';
let audio: HTMLAudioElement | null = null;

export async function launchSoundOn() { return (await loadValue(KEY)) !== 'off'; }
export async function setLaunchSound(on: boolean) { await saveValue(KEY, on ? 'on' : 'off'); }

export async function playLaunchSound() {
  if (!(await launchSoundOn())) return;
  try {
    const src = require('../assets/sounds/launch.m4a');
    audio = new Audio(typeof src === 'string' ? src : src?.uri || src?.default || '');
    audio.volume = 0.8;
    await audio.play();
  } catch { audio = null; /* blocked until a tap */ }
}

export function fadeOutLaunchSound(ms = 220) {
  const a = audio;
  if (!a) return;
  const start = a.volume, t0 = Date.now();
  const id = setInterval(() => {
    const k = Math.min(1, (Date.now() - t0) / ms);
    a.volume = Math.max(0, start * (1 - k));
    if (k >= 1) { clearInterval(id); a.pause(); audio = null; }
  }, 30);
}
