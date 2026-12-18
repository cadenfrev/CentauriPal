import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';

export type PrinterState =
  | 'offline' | 'idle' | 'preparing' | 'printing' | 'pausing' | 'paused'
  | 'stopping' | 'stopped' | 'complete' | 'error' | 'busy' | string;

export type PrinterStatus = {
  connected: boolean;
  lastSeen: number | null;
  printer: { ip: string | null; name: string; model: string; firmware: string | null; cameraAvailable: boolean | null };
  state: PrinterState;
  stateLabel: string;
  job: {
    filename: string | null;
    progress: number | null;
    layer: number | null;
    totalLayers: number | null;
    elapsedSec: number | null;
    totalSec: number | null;
    remainingSec: number | null;
    errorCode: number;
  };
  temps: {
    nozzle: number | null; nozzleTarget: number | null;
    bed: number | null; bedTarget: number | null;
    chamber: number | null; chamberTarget: number | null;
  };
  fans: { model: number | null; auxiliary: number | null; box: number | null };
  lightOn: boolean | null;
  printSpeedPct: number | null;
};

export type ProjectStatus = 'active' | 'later' | 'done';

export type Supports = 'none' | 'bed' | 'everywhere';
export type ModelSettings = {
  scalePct: number;
  material: string;
  color: string;
  layerHeight: number;
  infillPct: number;
  supports: Supports;
  copies: number;
  notes: string;
};
export type Model = {
  id: string;
  name: string;
  size: number;
  dims: { x: number; y: number; z: number } | null;
  settings: ModelSettings;
  uploadedAt: string;
};
export type PrintLog = { filename: string; state: string; progress: number | null; at: string };
export type Project = {
  id: string;
  name: string;
  notes: string;
  status: ProjectStatus;
  models: Model[];
  prints: PrintLog[];
  createdAt: string;
  updatedAt: string;
};

export type Connection = { url: string; token: string };

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export function normalizeUrl(input: string): string {
  let u = input.trim().replace(/\/+$/, '');
  if (u && !/^https?:\/\//i.test(u)) u = `http://${u}`;
  return u;
}

export function client(conn: Connection) {
  const base = normalizeUrl(conn.url);

  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    let res: Response;
    try {
      res = await fetch(base + path, {
        ...init,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${conn.token}`,
          ...(init.body && typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
          ...(init.headers || {}),
        },
      });
    } catch (e: any) {
      throw new ApiError(e?.name === 'AbortError' ? 'The bridge took too long to answer.' : 'Could not reach the bridge. Check the address and that you are on your VPN or tunnel.', 0);
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    let body: any = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    if (!res.ok) {
      const msg = res.status === 401 ? 'The access token is wrong.' : body?.error || `Request failed (${res.status})`;
      throw new ApiError(msg, res.status);
    }
    return body as T;
  }

  const json = (method: string, body?: unknown): RequestInit => ({ method, body: body === undefined ? undefined : JSON.stringify(body) });
  const tokenQ = `token=${encodeURIComponent(conn.token)}`;

  return {
    base,
    health: () => call<{ ok: boolean; printerConnected: boolean }>('/api/health'),
    status: () => call<PrinterStatus>('/api/status'),
    pause: () => call('/api/print/pause', json('POST', {})),
    resume: () => call('/api/print/resume', json('POST', {})),
    stop: () => call('/api/print/stop', json('POST', {})),
    setLight: (on: boolean) => call('/api/light', json('POST', { on })),
    files: () => call<{ files: { name: string; usedSize?: number }[] }>('/api/files'),
    startPrint: (filename: string) => call('/api/print/start', json('POST', { filename })),

    projects: () => call<{ projects: Project[] }>('/api/projects').then((r) => r.projects),
    project: (id: string) => call<Project>(`/api/projects/${id}`),
    createProject: (p: { name: string; notes?: string; status?: ProjectStatus }) => call<Project>('/api/projects', json('POST', p)),
    updateProject: (id: string, patch: Partial<Pick<Project, 'name' | 'notes' | 'status'>>) => call<Project>(`/api/projects/${id}`, json('PATCH', patch)),
    deleteProject: (id: string) => call(`/api/projects/${id}`, json('DELETE')),
    model: (modelId: string) => call<{ model: Model; projectId: string }>(`/api/models/${modelId}`),
    updateModel: (projectId: string, modelId: string, patch: { name?: string; settings?: Partial<ModelSettings> }) =>
      call<{ model: Model; project: Project }>(`/api/projects/${projectId}/models/${modelId}`, json('PATCH', patch)),
    deleteModel: (projectId: string, modelId: string) => call(`/api/projects/${projectId}/models/${modelId}`, json('DELETE')),
    logPrint: (projectId: string) => call<Project>(`/api/projects/${projectId}/prints`, json('POST', {})),
    // Uses XMLHttpRequest so the app can show upload progress.
    uploadModel: (
      projectId: string,
      file: { uri: string; name: string; mimeType?: string; file?: File },
      onProgress?: (fraction: number) => void,
    ) =>
      new Promise<{ project: Project }>((resolve, reject) => {
        const form = new FormData();
        if (Platform.OS === 'web' && file.file) form.append('file', file.file, file.name);
        // React Native's FormData takes a { uri, name, type } object for files.
        else form.append('file', { uri: file.uri, name: file.name, type: file.mimeType || 'model/stl' } as any);
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${base}/api/projects/${projectId}/models`);
        xhr.setRequestHeader('Authorization', `Bearer ${conn.token}`);
        xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
        xhr.onload = () => {
          let body: any = null;
          try { body = JSON.parse(xhr.responseText); } catch {}
          if (xhr.status >= 200 && xhr.status < 300) resolve(body);
          else reject(new ApiError(body?.error || `Upload failed (${xhr.status})`, xhr.status));
        };
        xhr.onerror = () => reject(new ApiError('Upload failed. Check your connection to the bridge.', 0));
        xhr.send(form);
      }),

    cameraPageUrl: (mode: 'live' | 'snapshot') => `${base}/camera?${tokenQ}&mode=${mode}`,
    viewerUrl: (modelId: string, theme: 'light' | 'dark', init?: { scale?: number; color?: string }) =>
      `${base}/viewer?${tokenQ}&model=${modelId}&theme=${theme}` +
      (init?.scale ? `&scale=${init.scale}` : '') +
      (init?.color ? `&color=${encodeURIComponent(init.color)}` : ''),
    liveUrl: () => `${base.replace(/^http/i, 'ws')}/api/live?${tokenQ}`,
  };
}

export type Client = ReturnType<typeof client>;

// Live printer status: a WebSocket that pushes updates, with polling as a
// fallback and automatic reconnects when the app returns to the foreground.
export function useLiveStatus(api: Client | null) {
  const [status, setStatus] = useState<PrinterStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const apiRef = useRef(api);
  apiRef.current = api;

  useEffect(() => {
    if (!api) return;
    let ws: WebSocket | null = null;
    let stopped = false;
    let retry = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setInterval> | undefined;

    const poll = async () => {
      try {
        setStatus(await api.status());
        setError(null);
      } catch (e: any) {
        setError(e.message);
      }
    };

    const open = () => {
      if (stopped) return;
      clearTimeout(retryTimer);
      try { ws?.close(); } catch {}
      ws = new WebSocket(api.liveUrl());
      ws.onopen = () => { retry = 0; setLive(true); setError(null); };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.type === 'status') setStatus(msg.data);
        } catch {}
      };
      ws.onclose = () => {
        setLive(false);
        if (stopped) return;
        retryTimer = setTimeout(open, Math.min(30_000, 1000 * 2 ** retry++));
      };
      ws.onerror = () => { /* onclose follows */ };
    };

    poll();
    open();
    // Polling every 10 s covers networks that block WebSockets.
    pollTimer = setInterval(() => { if (!ws || ws.readyState !== 1) poll(); }, 10_000);

    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') { poll(); if (!ws || ws.readyState !== 1) { retry = 0; open(); } }
    });

    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      clearInterval(pollTimer);
      sub.remove();
      try { ws?.close(); } catch {}
    };
  }, [api]);

  const refresh = async () => {
    if (!apiRef.current) return;
    try { setStatus(await apiRef.current.status()); setError(null); } catch (e: any) { setError(e.message); }
  };

  return { status, error, live, refresh };
}
