import { DependencyList, useEffect, useState } from 'react';

import type { WebSource } from './api';

// Resolves a page source (bridge URL or local HTML) for a WebFrame.
export function useWebSource(load: (() => Promise<WebSource>) | null, deps: DependencyList) {
  const [source, setSource] = useState<WebSource | null>(null);
  useEffect(() => {
    let alive = true;
    setSource(null);
    if (load) load().then((s) => alive && setSource(s)).catch(() => alive && setSource({ html: '<body style="background:#000;color:#9aa0a6;font:14px sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">Could not load this view</body>' }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return source;
}
