// The opening sound: a note for each layer of the L, then a chime. It
// follows the iPhone's silent switch, and can be turned off in Settings.
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';

import { loadValue, saveValue } from './storage';

const KEY = 'launchSound';
let player: AudioPlayer | null = null;

export async function launchSoundOn() { return (await loadValue(KEY)) !== 'off'; }
export async function setLaunchSound(on: boolean) { await saveValue(KEY, on ? 'on' : 'off'); }

export async function playLaunchSound() {
  if (!(await launchSoundOn())) return;
  try {
    // Silent switch on: no sound. Other apps' audio keeps playing.
    await setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers' });
    player = createAudioPlayer(require('../assets/sounds/launch.m4a'));
    player.volume = 0.8;
    const p = player;
    p.addListener('playbackStatusUpdate', (s) => { if (s.didJustFinish) stop(); });
    p.play();
  } catch { /* no sound is fine */ }
}

// Skipping the animation fades the sound out quickly.
export function fadeOutLaunchSound(ms = 220) {
  const p = player;
  if (!p) return;
  const start = p.volume, t0 = Date.now();
  const id = setInterval(() => {
    const k = Math.min(1, (Date.now() - t0) / ms);
    try { p.volume = start * (1 - k); } catch { /* gone */ }
    if (k >= 1) { clearInterval(id); stop(); }
  }, 30);
}

function stop() {
  const p = player;
  player = null;
  try { p?.pause(); p?.remove(); } catch { /* already gone */ }
}
