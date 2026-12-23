import { Platform } from 'react-native';

export type PrinterState =
  | 'offline' | 'idle' | 'preparing' | 'printing' | 'pausing' | 'paused'
  | 'stopping' | 'stopped' | 'complete' | 'error' | 'busy' | string;

export type PrinterStatus = {
  connected: boolean;
  lastSeen: number | null;
  printer: { ip: string | null; name: string; model: string; firmware: string | null; mainboardId?: string | null; cameraAvailable: boolean | null };
  state: PrinterState;
  stateLabel: string;
  machineState?: string | null;
  zOffset?: number | null;
  coords?: string | null;
  job: {
    filename: string | null;
    taskId?: string | null;
    progress: number | null;
    layer: number | null;
    totalLayers: number | null;
    elapsedSec: number | null;
    totalSec: number | null;
    remainingSec: number | null;
    errorCode: number;
    // What went wrong, in the printer's own words (newer computers only).
    problems?: { code: string | null; text: string; url: string | null }[];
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
  // Set for 3MF projects. `ready` is a plate already sliced in Bambu
  // Studio, OrcaSlicer or ElegooSlicer, kept so it prints as it is.
  source?: {
    format: '3mf';
    objects: number;
    plates: number;
    ready: { printerModel: string | null; brand: Brand | null; plates: number; filaments: SliceFilament[]; sliceId?: string } | null;
  };
};
// "Enough filament?" before a print.
export type FilamentCheck = {
  status: 'ok' | 'tight' | 'short' | 'unknown';
  needG: number;
  message: string;
  source?: 'spool' | 'ams';
  rows?: { filament: number; needG: number; haveG: number | null; slot?: number | null; name?: string; type?: string | null; color?: string | null }[];
};
export type FixSuggestion = { id: string; title: string; why: string; patch: object | null };
export type FixInfo = { problems: { id: string; label: string }[]; problem: string | null; suggestions: FixSuggestion[]; modelId: string | null; modelName: string | null; projectId: string | null; printerId: string | null };
export type UpdateInfo = {
  version: string;
  canSelfUpdate: boolean;
  auto: boolean;
  lastCheck: string | null;
  available: { version: string; notes: string; publishedAt: string } | null;
  status: 'idle' | 'available' | 'downloading' | 'ready' | 'waiting' | 'installing' | 'failed';
  error: string | null;
  busy: string | null;
  lastResult: { ok: boolean; version: string; at: string } | null;
};
export type ShareLink = { id: string; printerId: string; printerName: string; createdAt: string; expiresAt: string; url: string | null };
export type ShareInfo = { base: string | null; links: ShareLink[] };
export type QueueItem = {
  id: string;
  sliceId: string;
  printerId: string;
  name: string;
  state: 'waiting' | 'started' | 'failed';
  addedAt: string;
  startedAt: string | null;
  error: string | null;
  slice: { state: SliceJob['state']; summary: SliceSummary | null; modelId: string; modelName: string; brand: Brand; presliced: boolean; print: SliceJob['print'] | null } | null;
};
export type SliceFilament = { id: number; type: string; color: string };
export type PrintLog = { filename: string; state: string; progress: number | null; at: string; printerName?: string | null };
export type ProjectLink = {
  id: string;
  url: string;
  title: string;
  site: string;
  image: string | null;
  description: string | null;
  addedAt: string;
};
export type Project = {
  id: string;
  name: string;
  notes: string;
  status: ProjectStatus;
  models: Model[];
  links?: ProjectLink[];
  prints: PrintLog[];
  createdAt: string;
  updatedAt: string;
};

export type HistoryItem = {
  id: string;
  name: string;
  startedAt: number | null;
  endedAt: number | null;
  durationSec: number | null;
  status: 'completed' | 'failed' | 'stopped' | 'other';
  errorReason: number;
  layers: number | null;
  totalLayers: number | null;
  thumbnail: string | null;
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

// What a WebView/iframe shows: a page on the bridge, or inline HTML (local mode).
// What the 3D viewer opens with: print scale and colour, a slice to show
// instead of the plain model, and the build plate (mm, "256x256x256").
export type ViewerInit = { scale?: number; color?: string; slice?: string; plate?: string; plateName?: string; edit?: boolean; printer?: string; panel?: boolean };

export type WebSource = { uri?: string; html?: string; baseUrl?: string; afterLoad?: string };

export type LiveHandle = { close: () => void; wake: () => void };

export type Brand = 'elegoo' | 'bambu';
export const BRAND_LABEL: Record<Brand, string> = { elegoo: 'Elegoo', bambu: 'Bambu Lab' };
export type PrinterCaps = { history: 'printer' | 'bridge'; files: boolean; startPrint: boolean; controlsNeedDevMode: boolean };
export type PrinterInfo = {
  id: string;
  brand: Brand;
  name: string;
  model: string;
  ip: string;
  serial: string | null;
  hasAccessCode: boolean;
  capabilities: PrinterCaps;
};
export type PrinterEntry = PrinterInfo & { status: PrinterStatus | null };
export type PrinterInput = { brand?: Brand; name?: string; ip?: string; model?: string; serial?: string; accessCode?: string };
export type FoundPrinter = { brand: Brand; ip: string; name: string; model: string; serial: string; added?: boolean };

// Everything you can do with one printer.
export type PrinterClient = {
  id: string;
  status: () => Promise<PrinterStatus>;
  pause: () => Promise<unknown>;
  resume: () => Promise<unknown>;
  stop: () => Promise<unknown>;
  setLight: (on: boolean) => Promise<unknown>;
  files: () => Promise<{ files: { name: string; usedSize?: number }[] }>;
  startPrint: (filename: string) => Promise<unknown>;
  history: () => Promise<HistoryItem[]>;
  cameraSource: (mode: 'live' | 'snapshot') => Promise<WebSource>;
};

export type SliceSummary = { layers: number | null; heightMm: number | null; grams: number; filamentMm: number; seconds: number | null };
export type SliceJob = {
  id: string;
  projectId: string;
  modelId: string;
  modelName: string;
  printerId: string;
  printerName: string;
  brand: Brand;
  // null for a plate sliced in another slicer (presliced)
  settings: ModelSettings | null;
  presliced?: boolean;
  printerModel?: string | null;
  filaments?: SliceFilament[];
  fileName: string;
  state: 'queued' | 'slicing' | 'done' | 'failed';
  progress: number;
  message: string;
  createdAt: string;
  summary: SliceSummary | null;
  error: string | null;
  warning?: string;
  profiles: { process: string; filament: string; exactFilament: boolean } | null;
  print?: { state: 'uploading' | 'starting' | 'started' | 'failed'; progress: number; printerId: string; printerName: string; at: string; error: string | null };
};
// Spoolink Pro: slicing is a one-time unlock, kept on the computer.
export type License = { pro: boolean; unlocked: boolean; dev: boolean; productId: string; freeTry: { used: boolean; modelId: string | null; projectId: string | null } };
export type SlicerInfo = { ok: boolean; reason?: string; profiles?: Brand[] };
export type SlicePreview = { layers: { z: number; paths: number[][] }[]; bounds: { minX: number; minY: number; maxX: number; maxY: number; maxZ: number } | null };

export type AlertSettings = {
  ntfyServer: string;
  ntfyTopic: string;
  notifyErrors: boolean;
  notifyDone: boolean;
  notifyFailures: boolean;
  aiWatch: boolean;
  autoPause: boolean;
  sensitivity: number;
  intervalSec: number;
};
export type Detection = { c: number; box: number[] };
export type AlertEvent = {
  id: string;
  kind: 'error' | 'done' | 'failure' | 'paused' | 'next';
  title: string;
  message: string;
  printerId: string;
  printerName: string;
  at: string;
  hasSnapshot: boolean;
  detections: Detection[] | null;
  layer: number | null;
  sliceId: string | null;
};
export type WatchLive = { risk: number; frames: number; warned: boolean; paused: boolean; detections: Detection[]; checkedAt: number | null };
export type ModelState = { ready: boolean; downloading?: boolean; progress?: number; needsDownload?: boolean; sizeMb?: number; reason?: string };
export type AlertsSnapshot = { settings: AlertSettings; model: ModelState; events: AlertEvent[]; live: Record<string, WatchLive> };
export type PrinterWatch = {
  live: WatchLive | null;
  settings: AlertSettings;
  model: ModelState;
  slice: { id: string; fileName: string; summary: SliceSummary | null; settings: ModelSettings } | null;
  events: AlertEvent[];
};

// Slicing and alerts run on the bridge only.
export type BridgeExtras = {
  slicer: () => Promise<SlicerInfo>;
  sliceModel: (modelId: string, printerId: string) => Promise<SliceJob>;
  license: () => Promise<License>;
  unlockPurchase: (p: { productId: string; purchaseToken: string; orderId?: string | null }) => Promise<License>;
  setDevMode: (code: string, on: boolean) => Promise<License>;
  tryBenchy: () => Promise<{ projectId: string; modelId: string; license: License }>;
  slices: (modelId?: string) => Promise<{ slicer: SlicerInfo; slices: SliceJob[] }>;
  slice: (id: string) => Promise<SliceJob>;
  slicePreview: (id: string) => Promise<SlicePreview>;
  printSlice: (id: string, opts?: { printerId?: string; useAms?: boolean }) => Promise<SliceJob>;
  sliceFilament: (id: string, printerId: string) => Promise<FilamentCheck>;
  fixes: (q: { alertId?: string; modelId?: string; problem?: string; printerId?: string }) => Promise<FixInfo>;
  applyFixes: (b: { modelId: string; problem: string; fixIds: string[]; printerId?: string | null }) => Promise<{ model: Model; job: SliceJob | null; locked: string | null; applied: string[] }>;
  update: () => Promise<UpdateInfo>;
  updateCheck: () => Promise<UpdateInfo>;
  updateInstall: () => Promise<UpdateInfo>;
  updateAuto: (auto: boolean) => Promise<UpdateInfo>;
  shares: () => Promise<ShareInfo>;
  shareCreate: (printerId: string, hours: number) => Promise<ShareInfo & { link: ShareLink }>;
  shareRevoke: (id: string) => Promise<ShareInfo>;
  queue: () => Promise<{ items: QueueItem[] }>;
  schedule: (projectId: string) => Promise<{ parts: SchedulePart[]; printers: SchedulePrinter[]; planned: Plan[] }>;
  scheduleSuggest: (projectId: string, req: ScheduleRequest) => Promise<ScheduleSuggestion>;
  scheduleSave: (projectId: string, items: ScheduleItem[], queue: boolean) => Promise<{ planned: Plan[]; queued: number }>;
  scheduleClear: (projectId: string) => Promise<{ planned: Plan[] }>;
  queueAdd: (sliceId: string, printerId: string) => Promise<{ items: QueueItem[] }>;
  queueRemove: (id: string) => Promise<{ items: QueueItem[] }>;
  queueMove: (id: string, dir: 'up' | 'down') => Promise<{ items: QueueItem[] }>;
  queueStart: (id: string) => Promise<{ items: QueueItem[] }>;
  deleteSlice: (id: string) => Promise<unknown>;
  alerts: () => Promise<AlertsSnapshot>;
  updateAlerts: (patch: Partial<AlertSettings>) => Promise<AlertsSnapshot>;
  testAlert: () => Promise<unknown>;
  pushInfo: (endpoint?: string) => Promise<{ publicKey: string; phones: number; subscribed: boolean }>;
  pushSubscribe: (subscription: unknown, label: string) => Promise<{ ok: boolean; phones: number }>;
  pushUnsubscribe: (endpoint: string) => Promise<{ ok: boolean; phones: number }>;
  pushTest: () => Promise<unknown>;
  clearAlerts: () => Promise<AlertsSnapshot>;
  alertSnapshotUrl: (id: string) => string;
  printerWatch: (printerId: string) => Promise<PrinterWatch>;
  cameraSnapshotUrl: (printerId: string) => string;
};

export type Client = {
  kind: 'bridge' | 'local';
  // Present when connected through the bridge.
  extras?: BridgeExtras;
  base: string;
  health: () => Promise<{ ok: boolean; printerConnected: boolean; version?: string }>;
  // Brands this connection can talk to. Bambu needs the bridge.
  brands: Brand[];
  printers: () => Promise<PrinterEntry[]>;
  livePrinters: (onStatus: (id: string, s: PrinterStatus) => void, onLive: (live: boolean) => void) => LiveHandle;
  printer: (id: string) => PrinterClient;
  addPrinter: (input: PrinterInput) => Promise<PrinterEntry>;
  updatePrinter: (id: string, input: PrinterInput) => Promise<PrinterEntry>;
  removePrinter: (id: string) => Promise<unknown>;
  discoverPrinters: (onProgress?: (fraction: number) => void) => Promise<FoundPrinter[]>;
  projects: () => Promise<Project[]>;
  project: (id: string) => Promise<Project>;
  createProject: (p: { name: string; notes?: string; status?: ProjectStatus }) => Promise<Project>;
  updateProject: (id: string, patch: Partial<Pick<Project, 'name' | 'notes' | 'status'>>) => Promise<Project>;
  deleteProject: (id: string) => Promise<unknown>;
  model: (modelId: string) => Promise<{ model: Model; projectId: string }>;
  updateModel: (projectId: string, modelId: string, patch: { name?: string; settings?: Partial<ModelSettings> }) => Promise<{ model: Model; project: Project }>;
  deleteModel: (projectId: string, modelId: string) => Promise<unknown>;
  logPrint: (projectId: string, printerId?: string) => Promise<Project>;
  addLink: (projectId: string, url: string) => Promise<{ link: ProjectLink; project: Project }>;
  removeLink: (projectId: string, linkId: string) => Promise<{ project: Project }>;
  uploadModel: (
    projectId: string,
    file: { uri: string; name: string; mimeType?: string; file?: File },
    onProgress?: (fraction: number) => void,
  ) => Promise<{ project: Project }>;
  viewerSource: (modelId: string, theme: 'light' | 'dark', init?: ViewerInit) => Promise<WebSource>;
} & FilamentApi;

export type Spool = {
  id: string;
  brand: string;
  material: string;
  colorName: string;
  color: string;
  totalG: number;
  remainingG: number;
  price: number | null;
  reorderUrl: string;
  lowAtG: number;
  printerId: string | null;
  notes: string;
  addedAt: string;
  emptiedAt: string | null;
};
export type SpoolInput = Partial<Omit<Spool, 'id' | 'addedAt' | 'emptiedAt'>>;
export type FilamentUse = { id: string; spoolId: string; grams: number; label: string; printerId: string | null; planId: string | null; sourceId?: string | null; at: string };
export type PlanStatus = 'planned' | 'done' | 'skipped';
export type Plan = {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  printerId: string | null;
  spoolId: string | null;
  projectId: string | null;
  grams: number | null;
  hours: number | null;
  notes: string;
  status: PlanStatus;
  // Set when a project schedule made it.
  start?: string | null;
  end?: string | null;
  modelId?: string | null;
  sliceId?: string | null;
  scheduleId?: string | null;
  usageId: string | null;
  createdAt: string;
};
export type ScheduleSource = 'file' | 'slice' | 'similar' | 'estimate';
export type ScheduleEstimate = { seconds: number; grams: number | null; sliceId: string | null; source: ScheduleSource };
export type SchedulePart = {
  modelId: string; name: string; copies: number; presliced: boolean;
  seconds: number | null; grams: number | null; source: ScheduleSource | null;
  printers: Record<string, ScheduleEstimate>;
};
export type SchedulePrinter = { id: string; name: string; brand: string; model: string | null; state: string; busyUntil: number | null };
export type ScheduleItem = {
  modelId: string; name: string; printerId: string; printerName: string; start: string; end: string;
  seconds: number; grams: number | null; sliceId: string | null; source: ScheduleSource;
};
export type ScheduleSuggestion = {
  items: ScheduleItem[]; skipped: { modelId: string; name: string; reason: string }[];
  finish: string | null; deadline: string | null; fits: boolean; printSeconds: number; estimated: boolean;
};
export type ScheduleRequest = { parts: { modelId: string; copies: number }[]; printerIds: string[]; days: number | null; startHour: number; endHour: number; gapMin?: number };
export type PlanInput = Partial<Omit<Plan, 'id' | 'usageId' | 'createdAt'>>;
export type FilamentStats = {
  monthG: number;
  monthCost: number;
  allG: number;
  onHandG: number;
  spoolCount: number;
  low: string[];
  empty: string[];
  weeks: { start: string; grams: number }[];
  byMaterial: { material: string; grams: number }[];
};
export type FilamentSnapshot = {
  spools: Spool[];
  usage: FilamentUse[];
  plans: Plan[];
  stats: FilamentStats;
  shortfalls: { planId: string; spoolId: string; shortG: number }[];
};

export type FilamentApi = {
  filament: () => Promise<FilamentSnapshot>;
  addSpool: (input: SpoolInput) => Promise<FilamentSnapshot>;
  updateSpool: (id: string, input: SpoolInput) => Promise<FilamentSnapshot>;
  removeSpool: (id: string) => Promise<FilamentSnapshot>;
  useSpool: (id: string, use: { grams: number; label?: string; printerId?: string | null; at?: string; sourceId?: string }) => Promise<FilamentSnapshot>;
  restockSpool: (id: string) => Promise<FilamentSnapshot>;
  undoUse: (usageId: string) => Promise<FilamentSnapshot>;
  addPlan: (input: PlanInput) => Promise<FilamentSnapshot>;
  updatePlan: (id: string, input: PlanInput) => Promise<FilamentSnapshot>;
  removePlan: (id: string) => Promise<FilamentSnapshot>;
};

// Bridges older than 1.3 only know one printer; it shows up with this id.
export const LEGACY_ID = 'default';

export function client(conn: Connection): Client {
  const base = normalizeUrl(conn.url);

  async function call<T>(path: string, init: RequestInit = {}, timeoutMs = 20_000): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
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
      throw new ApiError(e?.name === 'AbortError' ? 'Your computer took too long to answer.' : 'Could not reach your computer. Check that it is on and Spoolink is running there.', 0);
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    let body: any = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    if (!res.ok) {
      const msg = res.status === 401 ? 'This phone is no longer connected. Open Settings and tap Connect again.' : body?.error || `Request failed (${res.status})`;
      throw new ApiError(msg, res.status);
    }
    return body as T;
  }

  const json = (method: string, body?: unknown): RequestInit => ({ method, body: body === undefined ? undefined : JSON.stringify(body) });
  const tokenQ = `token=${encodeURIComponent(conn.token)}`;

  const liveUrl = () => `${base.replace(/^http/i, 'ws')}/api/live?${tokenQ}`;

  // Live status: a WebSocket that pushes updates, with polling as a fallback.
  const live = (onStatus: (id: string, s: PrinterStatus) => void, onLive: (l: boolean) => void): LiveHandle => {
    let multi = false;
    let ws: WebSocket | null = null;
    let stopped = false;
    let retry = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const open = () => {
      if (stopped) return;
      clearTimeout(retryTimer);
      try { ws?.close(); } catch {}
      ws = new WebSocket(liveUrl());
      ws.onopen = () => { retry = 0; onLive(true); };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.type === 'printers' && Array.isArray(msg.data)) {
            multi = true;
            for (const st of msg.data) if (st?.id) onStatus(st.id, st);
          } else if (msg.type === 'status' && !multi && msg.data) onStatus(LEGACY_ID, msg.data);
        } catch {}
      };
      ws.onclose = () => {
        onLive(false);
        if (!stopped) retryTimer = setTimeout(open, Math.min(30_000, 1000 * 2 ** retry++));
      };
      ws.onerror = () => {};
    };
    open();
    return {
      close: () => { stopped = true; clearTimeout(retryTimer); try { ws?.close(); } catch {} },
      wake: () => { if (!ws || ws.readyState !== 1) { retry = 0; open(); } },
    };
  };

  // Per-printer routes; an old bridge has the single-printer routes only.
  const printer = (id: string): PrinterClient => {
    const pre = id === LEGACY_ID ? '/api' : `/api/printers/${encodeURIComponent(id)}`;
    return {
      id,
      status: () => call<PrinterStatus>(`${pre}/status`),
      pause: () => call(`${pre}/print/pause`, json('POST', {})),
      resume: () => call(`${pre}/print/resume`, json('POST', {})),
      stop: () => call(`${pre}/print/stop`, json('POST', {})),
      setLight: (on: boolean) => call(`${pre}/light`, json('POST', { on })),
      files: () => call<{ files: { name: string; usedSize?: number }[] }>(`${pre}/files`),
      startPrint: (filename: string) => call(`${pre}/print/start`, json('POST', { filename })),
      history: async () => {
        const r = await call<{ items: HistoryItem[] }>(`${pre}/history`);
        return r.items.map((h) => ({ ...h, thumbnail: h.thumbnail ? `${base}${h.thumbnail}&${tokenQ}` : null }));
      },
      cameraSource: async (mode) => ({ uri: `${base}/camera?${tokenQ}&mode=${mode}${id === LEGACY_ID ? '' : `&printer=${encodeURIComponent(id)}`}` }),
    };
  };

  const printers = async (): Promise<PrinterEntry[]> => {
    try {
      return (await call<{ printers: PrinterEntry[] }>('/api/printers')).printers;
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 404) throw e;
      const status = await call<PrinterStatus>('/api/status');
      return [{
        id: LEGACY_ID, brand: 'elegoo', name: status.printer.name, model: status.printer.model, ip: status.printer.ip || '',
        serial: null, hasAccessCode: false, status,
        capabilities: { history: 'printer', files: true, startPrint: true, controlsNeedDevMode: false },
      }];
    }
  };

  const extras: BridgeExtras = {
    slicer: () => call<SlicerInfo>('/api/slicer'),
    sliceModel: (modelId, printerId) => call<SliceJob>(`/api/models/${modelId}/slice`, json('POST', { printerId })),
    license: () => call<License>('/api/license'),
    unlockPurchase: (p) => call<License>('/api/license/unlock', json('POST', p)),
    setDevMode: (code, on) => call<License>('/api/license/dev', json('POST', { code, on })),
    tryBenchy: () => call('/api/license/benchy', json('POST', {})),
    slices: (modelId) => call<{ slicer: SlicerInfo; slices: SliceJob[] }>(`/api/slices${modelId ? `?modelId=${encodeURIComponent(modelId)}` : ''}`),
    slice: (id) => call<SliceJob>(`/api/slices/${id}`),
    slicePreview: (id) => call<SlicePreview>(`/api/slices/${id}/preview`, undefined, 60_000),
    printSlice: (id, opts = {}) => call<SliceJob>(`/api/slices/${id}/print`, json('POST', opts)),
    fixes: (q) => call(`/api/fixes?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString()}`),
    applyFixes: (b) => call(`/api/fixes/apply`, json('POST', b)),
    update: () => call(`/api/update`),
    updateCheck: () => call(`/api/update/check`, json('POST', {}), 30_000),
    updateInstall: () => call(`/api/update/install`, json('POST', {}), 120_000),
    updateAuto: (auto) => call(`/api/update`, json('PATCH', { auto })),
    shares: () => call(`/api/share`),
    shareCreate: (printerId, hours) => call(`/api/share`, json('POST', { printerId, hours })),
    shareRevoke: (id) => call(`/api/share/${id}`, { method: 'DELETE' }),
    queue: () => call(`/api/queue`),
    schedule: (id) => call(`/api/projects/${id}/schedule`),
    scheduleSuggest: (id, req) => call(`/api/projects/${id}/schedule/suggest`, json('POST', req)),
    scheduleSave: (id, items, queue) => call(`/api/projects/${id}/schedule`, json('POST', { items, queue })),
    scheduleClear: (id) => call(`/api/projects/${id}/schedule`, json('DELETE')),
    queueAdd: (sliceId, printerId) => call(`/api/queue`, json('POST', { sliceId, printerId })),
    queueRemove: (id) => call(`/api/queue/${id}`, { method: 'DELETE' }),
    queueMove: (id, dir) => call(`/api/queue/${id}/move`, json('POST', { dir })),
    // Only after the person confirmed the plate is clear.
    queueStart: (id) => call(`/api/queue/${id}/start`, json('POST', { plateClear: true })),
    sliceFilament: (id, printerId) => call<FilamentCheck>(`/api/slices/${id}/filament?printerId=${encodeURIComponent(printerId)}`),
    deleteSlice: (id) => call(`/api/slices/${id}`, json('DELETE')),
    alerts: () => call<AlertsSnapshot>('/api/alerts'),
    updateAlerts: (patch) => call<AlertsSnapshot>('/api/alerts/settings', json('PATCH', patch)),
    testAlert: () => call('/api/alerts/test', json('POST', {})),
    pushInfo: (endpoint) => call(`/api/alerts/push${endpoint ? `?endpoint=${encodeURIComponent(endpoint)}` : ''}`),
    pushSubscribe: (subscription, label) => call('/api/alerts/push', json('POST', { subscription, label })),
    pushUnsubscribe: (endpoint) => call('/api/alerts/push', json('DELETE', { endpoint })),
    pushTest: () => call('/api/alerts/push/test', json('POST', {})),
    clearAlerts: () => call<AlertsSnapshot>('/api/alerts', json('DELETE')),
    alertSnapshotUrl: (id) => `${base}/api/alerts/${id}/snapshot?${tokenQ}`,
    printerWatch: (printerId) => call<PrinterWatch>(`/api/printers/${encodeURIComponent(printerId)}/watch`),
    cameraSnapshotUrl: (printerId) => `${base}/api/printers/${encodeURIComponent(printerId)}/camera/snapshot?${tokenQ}&t=${Date.now()}`,
  };

  return {
    kind: 'bridge',
    base,
    extras,
    brands: ['elegoo', 'bambu'],
    livePrinters: live,
    printer,
    printers,
    addPrinter: (input) => call<PrinterEntry>('/api/printers', json('POST', input)),
    updatePrinter: (id, input) => call<PrinterEntry>(`/api/printers/${encodeURIComponent(id)}`, json('PATCH', input)),
    removePrinter: (id) => call(`/api/printers/${encodeURIComponent(id)}`, json('DELETE')),
    discoverPrinters: async () => (await call<{ found: FoundPrinter[] }>('/api/printers/discover')).found,
    viewerSource: async (modelId, theme, init) => ({
      uri: `${base}/viewer?${tokenQ}&model=${modelId}&theme=${theme}` +
        (init?.scale ? `&scale=${init.scale}` : '') +
        (init?.color ? `&color=${encodeURIComponent(init.color)}` : '') +
        (init?.slice ? `&slice=${encodeURIComponent(init.slice)}` : '') +
        (init?.plate ? `&plate=${encodeURIComponent(init.plate)}` : '') +
        (init?.plateName ? `&plateName=${encodeURIComponent(init.plateName)}` : '') +
        (init?.edit ? '&edit=1' : '') +
        (init?.panel ? '&panel=1' : '') +
        (init?.printer ? `&printer=${encodeURIComponent(init.printer)}` : ''),
    }),
    health: () => call<{ ok: boolean; printerConnected: boolean; version?: string }>('/api/health'),
    filament: () => call<FilamentSnapshot>('/api/filament'),
    addSpool: (input) => call<FilamentSnapshot>('/api/spools', json('POST', input)),
    updateSpool: (id, input) => call<FilamentSnapshot>(`/api/spools/${id}`, json('PATCH', input)),
    removeSpool: (id) => call<FilamentSnapshot>(`/api/spools/${id}`, json('DELETE')),
    useSpool: (id, use) => call<FilamentSnapshot>(`/api/spools/${id}/use`, json('POST', use)),
    restockSpool: (id) => call<FilamentSnapshot>(`/api/spools/${id}/restock`, json('POST', {})),
    undoUse: (usageId) => call<FilamentSnapshot>(`/api/usage/${usageId}`, json('DELETE')),
    addPlan: (input) => call<FilamentSnapshot>('/api/plans', json('POST', input)),
    updatePlan: (id, input) => call<FilamentSnapshot>(`/api/plans/${id}`, json('PATCH', input)),
    removePlan: (id) => call<FilamentSnapshot>(`/api/plans/${id}`, json('DELETE')),
    addLink: (projectId, url) => call<{ link: ProjectLink; project: Project }>(`/api/projects/${projectId}/links`, json('POST', { url })),
    removeLink: (projectId, linkId) => call<{ project: Project }>(`/api/projects/${projectId}/links/${linkId}`, json('DELETE')),

    projects: () => call<{ projects: Project[] }>('/api/projects').then((r) => r.projects),
    project: (id: string) => call<Project>(`/api/projects/${id}`),
    createProject: (p: { name: string; notes?: string; status?: ProjectStatus }) => call<Project>('/api/projects', json('POST', p)),
    updateProject: (id: string, patch: Partial<Pick<Project, 'name' | 'notes' | 'status'>>) => call<Project>(`/api/projects/${id}`, json('PATCH', patch)),
    deleteProject: (id: string) => call(`/api/projects/${id}`, json('DELETE')),
    model: (modelId: string) => call<{ model: Model; projectId: string }>(`/api/models/${modelId}`),
    updateModel: (projectId: string, modelId: string, patch: { name?: string; settings?: Partial<ModelSettings> }) =>
      call<{ model: Model; project: Project }>(`/api/projects/${projectId}/models/${modelId}`, json('PATCH', patch)),
    deleteModel: (projectId: string, modelId: string) => call(`/api/projects/${projectId}/models/${modelId}`, json('DELETE')),
    logPrint: (projectId: string, printerId?: string) => call<Project>(`/api/projects/${projectId}/prints`, json('POST', { printerId })),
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
        // Android can count the form's extra bytes in `loaded` but not in `total`,
        // which once showed 200%: keep it between 0 and 1.
        xhr.upload.onprogress = (e) => { if (e.lengthComputable && e.total > 0 && onProgress) onProgress(Math.max(0, Math.min(1, e.loaded / e.total))); };
        xhr.onload = () => {
          let body: any = null;
          try { body = JSON.parse(xhr.responseText); } catch {}
          if (xhr.status >= 200 && xhr.status < 300) resolve(body);
          else reject(new ApiError(body?.error || `Upload failed (${xhr.status})`, xhr.status));
        };
        xhr.onerror = () => reject(new ApiError('Upload failed. Check your connection to the bridge.', 0));
        xhr.send(form);
      }),

  };
}
