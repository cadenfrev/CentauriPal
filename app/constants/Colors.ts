import { useColorScheme } from '@/components/useColorScheme';

// Look and feel follows the reference dashboard: a soft grey canvas, white
// cards with large radii, one deep-blue hero card, and black pill buttons.
const palette = {
  light: {
    text: '#0b0d12',
    muted: '#8a8f98',
    background: '#eef0f3',
    card: '#ffffff',
    border: '#e6e8ec',
    tint: '#2448d8',
    tabIconDefault: '#a3a8b0',
    tabIconSelected: '#0b0d12',
    track: '#eef0f3',
    good: '#16a34a',
    warn: '#d97706',
    bad: '#e5484d',
    onTint: '#ffffff',
    ink: '#0b0d12', // black pill buttons
    onInk: '#ffffff',
    skeleton: '#e4e7eb',
  },
  dark: {
    text: '#f3f4f6',
    muted: '#868c96',
    background: '#08090c',
    card: '#121419',
    border: '#1e2128',
    tint: '#7b97ff',
    tabIconDefault: '#555b64',
    tabIconSelected: '#f3f4f6',
    track: '#1b1e24',
    good: '#4ade80',
    warn: '#fbbf24',
    bad: '#ff6b6b',
    onTint: '#08090c',
    ink: '#f3f4f6', // pills turn white on dark
    onInk: '#08090c',
    skeleton: '#1d2027',
  },
};

// The hero card: bright royal blue by day, a deeper midnight blue at night.
export const heroGradient = {
  light: ['#1c2f99', '#2147d1', '#2d5cf0'] as const,
  dark: ['#0f1d66', '#1a37b0', '#2a55e8'] as const,
};
export const hero = {
  colors: heroGradient.light,
  text: '#ffffff',
  muted: 'rgba(255,255,255,0.62)',
  chip: 'rgba(255,255,255,0.14)',
  dim: 'rgba(255,255,255,0.28)',
};

export type Theme = typeof palette.light;
export default palette;

export function useTheme(): Theme & { scheme: 'light' | 'dark' } {
  const scheme = useColorScheme();
  return { ...palette[scheme], scheme };
}

export function stateColor(t: Theme, state: string): string {
  switch (state) {
    case 'printing':
    case 'preparing':
      return t.tint;
    case 'complete':
      return t.good;
    case 'paused':
    case 'pausing':
      return t.warn;
    case 'error':
    case 'stopped':
    case 'stopping':
    case 'offline':
      return t.bad;
    default:
      return t.muted;
  }
}
