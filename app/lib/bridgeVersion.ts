import { useEffect, useState } from 'react';

import { useSettings } from '@/lib/settings';

// The computer side has to be at least this new for the slicer tools,
// smooth zoom and moving the model on the plate.
export const NEEDED_BRIDGE = '1.8.0';

export function olderThan(a: string, b: string) {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0);
  return false;
}

const cache = new Map<string, string>();

// Which version the paired computer runs. `outdated` is true only when we
// know for sure it is older than this app needs.
export function useBridgeVersion() {
  const { api } = useSettings();
  const key = api?.extras ? api.base : '';
  const [version, setVersion] = useState<string | null>(key ? cache.get(key) ?? null : null);
  useEffect(() => {
    if (!api?.extras) { setVersion(null); return; }
    let alive = true;
    api.health()
      .then((h) => {
        const v = h.version || '1.0.0';
        cache.set(api.base, v);
        if (alive) setVersion(v);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [api]);
  return { version, outdated: !!version && olderThan(version, NEEDED_BRIDGE) };
}
