import { useColorScheme } from '@/components/useColorScheme';

// Spoolink brand: Carbon #111820, Filament #2DD4BF, Slate #64748B and
// Porcelain #F5F7FA. A soft porcelain canvas, white cards with large radii,
// one carbon-to-filament hero card, and carbon pill buttons.
const palette = {
  light: {
    text: '#111820',
    muted: '#7a8594',
    background: '#f5f7fa',
    card: '#ffffff',
    border: '#e4e8ee',
    tint: '#0d9488',
    tabIconDefault: '#9aa4b2',
    tabIconSelected: '#111820',
    track: '#eef1f5',
    good: '#16a34a',
    warn: '#d97706',
    bad: '#e5484d',
    onTint: '#ffffff',
    ink: '#111820', // carbon pill buttons
    onInk: '#f5f7fa',
    skeleton: '#e3e7ed',
  },
  dark: {
    text: '#f5f7fa',
    muted: '#8792a2',
    background: '#0b1016',
    card: '#111820',
    border: '#1c2631',
    tint: '#2dd4bf',
    tabIconDefault: '#56616f',
    tabIconSelected: '#f5f7fa',
    track: '#18222d',
    good: '#4ade80',
    warn: '#fbbf24',
    bad: '#ff6b6b',
    onTint: '#0b1016',
    ink: '#f5f7fa', // pills turn porcelain on dark
    onInk: '#111820',
    skeleton: '#18212b',
  },
};

// The hero card: a fade into filament teal.
// Light mode stays bright filament teal; dark mode starts at a soft slate
// teal instead of near-black, so the fade reads as Spoolink in both.
export const heroGradient = {
  light: ['#0f8a80', '#14a597', '#27c2b0'] as const,
  dark: ['#1c3d45', '#13605c', '#108a80'] as const,
};
export const hero = {
  colors: heroGradient.light,
  text: '#ffffff',
  muted: 'rgba(255,255,255,0.64)',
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
