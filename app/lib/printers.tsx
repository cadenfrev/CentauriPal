// Every printer and its live status, shared by the home screen and the
// printer screens. Status is pushed by the bridge (or the printers
// themselves in Home Wi-Fi mode), with polling as a fallback and a fresh
// load whenever the app comes back to the foreground.
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import type { PrinterEntry, PrinterStatus } from './api';
import { useSettings } from './settings';

type Printers = {
  printers: PrinterEntry[] | null;
  statuses: Record<string, PrinterStatus>;
  live: boolean;
  error: string | null;
  reload: () => Promise<void>;
};

const Ctx = createContext<Printers | null>(null);

export function PrintersProvider({ children }: { children: ReactNode }) {
  const { api } = useSettings();
  const [printers, setPrinters] = useState<PrinterEntry[] | null>(null);
  const [statuses, setStatuses] = useState<Record<string, PrinterStatus>>({});
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const liveRef = useRef(false);
  const apiRef = useRef(api);
  apiRef.current = api;

  const reload = useCallback(async () => {
    const a = apiRef.current;
    if (!a) return;
    try {
      const list = await a.printers();
      if (apiRef.current !== a) return;
      setPrinters(list);
      setStatuses((prev) => {
        const next: Record<string, PrinterStatus> = {};
        for (const p of list) { const st = p.status || prev[p.id]; if (st) next[p.id] = st; }
        return next;
      });
      setError(null);
    } catch (e: any) {
      if (apiRef.current === a) setError(e.message);
    }
  }, []);

  useEffect(() => {
    setPrinters(null);
    setStatuses({});
    setError(null);
    setLive(false);
    if (api) reload();
  }, [api, reload]);

  // Re-subscribe when printers are added or removed.
  const ids = printers?.map((p) => p.id).join(',') ?? '';
  useEffect(() => {
    if (!api || printers == null) return;
    const handle = api.livePrinters(
      (id, s) => setStatuses((prev) => ({ ...prev, [id]: s })),
      (l) => { liveRef.current = l; setLive(l); },
    );
    const poll = setInterval(() => { if (!liveRef.current && api.kind === 'bridge') reload(); }, 10_000);
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') { reload(); handle.wake(); }
    });
    return () => { clearInterval(poll); sub.remove(); handle.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, ids]);

  const value = useMemo(() => ({ printers, statuses, live, error, reload }), [printers, statuses, live, error, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePrinters(): Printers {
  const c = useContext(Ctx);
  if (!c) throw new Error('usePrinters must be inside PrintersProvider');
  return c;
}

// One printer: its saved details, live status and a client for commands.
export function usePrinter(id: string | undefined) {
  const { api } = useSettings();
  const { printers, statuses, live, error, reload } = usePrinters();
  const info = printers?.find((p) => p.id === id) || null;
  const client = useMemo(() => (api && id ? api.printer(id) : null), [api, id]);
  return { info, status: (id && statuses[id]) || info?.status || null, client, live, error, reload, loading: printers == null };
}
