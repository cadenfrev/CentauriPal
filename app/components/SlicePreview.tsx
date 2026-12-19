// Isometric drawing of a sliced model's toolpaths. Layers up to `upTo`
// are drawn in the filament color; the rest stay as a faint ghost, so the
// same picture shows "what it should look like by now".
import { useMemo } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';
import Svg, { Path, Polygon } from 'react-native-svg';

import { useTheme } from '@/constants/Colors';
import { SlicePreview as Preview } from '@/lib/api';

// Layers get darker toward the bed so the shape reads as 3D.
function shade(hex: string, f: number) {
  const n = parseInt(hex.replace('#', ''), 16);
  if (!Number.isFinite(n)) return hex;
  const ch = (v: number) => Math.round(f <= 1 ? v * f : v + (255 - v) * (f - 1)).toString(16).padStart(2, '0');
  return `#${ch((n >> 16) & 255)}${ch((n >> 8) & 255)}${ch(n & 255)}`;
}

const C = Math.cos(Math.PI / 6);
const S = Math.sin(Math.PI / 6);

type Props = {
  preview: Preview;
  color: string;
  upTo?: number | null; // layer number (1-based) printed so far; null = all
  height?: number;
  style?: StyleProp<ViewStyle>;
  bed?: number; // bed size in mm, drawn underneath
};

export function SlicePreview({ preview, color, upTo = null, height = 260, style, bed = 256 }: Props) {
  const t = useTheme();
  const drawn = useMemo(() => {
    const b = preview.bounds;
    if (!b) return null;
    const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    const span = Math.max(b.maxX - b.minX, b.maxY - b.minY, 1);
    // Exaggerate nothing: true proportions, centred on the part.
    const px = (x: number, y: number) => ((x - cx) - (y - cy)) * C;
    const py = (x: number, y: number, z: number) => ((x - cx) + (y - cy)) * S - z;
    const layers = preview.layers.map((l) => {
      let d = '';
      for (const p of l.paths) {
        for (let i = 0; i < p.length; i += 2) {
          d += `${i ? 'L' : 'M'}${px(p[i], p[i + 1]).toFixed(1)} ${py(p[i], p[i + 1], l.z).toFixed(1)}`;
        }
      }
      return d;
    });
    // Plate under the part: a square a bit wider than the part.
    const pad = span * 0.18;
    const corners = [
      [b.minX - pad, b.minY - pad], [b.maxX + pad, b.minY - pad], [b.maxX + pad, b.maxY + pad], [b.minX - pad, b.maxY + pad],
    ].map(([x, y]) => `${px(x, y).toFixed(1)},${py(x, y, 0).toFixed(1)}`).join(' ');
    const xs = [px(b.minX - pad, b.maxY + pad), px(b.maxX + pad, b.minY - pad)];
    const top = py(b.minX, b.minY, b.maxZ) - 4;
    const bottom = py(b.maxX + pad, b.maxY + pad, 0) + 4;
    const w = xs[1] - xs[0] + 8;
    return { layers, corners, viewBox: `${(xs[0] - 4).toFixed(1)} ${Math.min(top, py(b.minX - pad, b.minY - pad, 0) - 4).toFixed(1)} ${w.toFixed(1)} ${(bottom - Math.min(top, py(b.minX - pad, b.minY - pad, 0) - 4)).toFixed(1)}`, span };
  }, [preview, bed]);

  if (!drawn) return <View style={[{ height }, style]} />;
  const n = drawn.layers.length;
  const done = upTo == null ? n : Math.max(0, Math.min(n, upTo));
  const strokeW = Math.max(0.25, drawn.span / 260);
  // The not-yet-printed part is a light ghost; thin it out so it stays light.
  const ghostStep = Math.max(1, Math.round(n / 60));
  return (
    <View style={[{ height, width: '100%' }, style]}>
      <Svg width="100%" height="100%" viewBox={drawn.viewBox} preserveAspectRatio="xMidYMid meet">
        <Polygon points={drawn.corners} fill={t.track} />
        {drawn.layers.map((d, i) => (i < done ? (
          <Path key={i} d={d} stroke={i === done - 1 && upTo != null ? t.tint : shade(color, 0.45 + 0.75 * (i / Math.max(1, n - 1)) + (i % 4 === 0 ? -0.06 : 0))} strokeWidth={i === done - 1 && upTo != null ? strokeW * 2.2 : strokeW} fill="none" strokeLinejoin="round" />
        ) : (i - done) % ghostStep === 0 ? (
          <Path key={i} d={d} stroke={t.muted} strokeWidth={strokeW * 0.6} fill="none" strokeOpacity={0.07} />
        ) : null))}
      </Svg>
    </View>
  );
}
