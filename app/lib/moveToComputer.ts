// Copies what Home Wi-Fi mode kept on this phone (printers, projects with
// their STL files and settings, spools and the print calendar) to the bridge
// on your computer, so the Anywhere side has all of it. Safe to run again:
// the bridge remembers what it already got and only takes what's missing.
import { Platform } from 'react-native';

import { ApiError, client, normalizeUrl, PrinterEntry } from './api';
import { exportLocalData } from './local';
import { loadValue } from './storage';

export type LocalCounts = { printers: number; projects: number; models: number; spools: number };
export type MoveResult = { printers: number; projects: number; models: number; spools: number; failed: string[] };

export async function localCounts(): Promise<LocalCounts> {
  if (Platform.OS === 'web') return { printers: 0, projects: 0, models: 0, spools: 0 };
  const seed = (await loadValue('printerIp')) || '';
  const d = await exportLocalData(seed);
  return {
    printers: d.printers.length,
    projects: d.projects.length,
    models: d.projects.reduce((n, p) => n + p.models.length, 0),
    spools: d.filament.spools.length,
  };
}

export function hasLocalData(c: LocalCounts) {
  return c.printers + c.projects + c.spools > 0;
}

function upload(base: string, token: string, projectId: string, sourceId: string, uri: string, name: string, onProgress: (f: number) => void) {
  return new Promise<{ models: { id: string }[] }>((resolve, reject) => {
    const form = new FormData();
    form.append('file', { uri, name: /\.stl$/i.test(name) ? name : `${name}.stl`, type: 'model/stl' } as any);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${base}/api/projects/${projectId}/models?from=${encodeURIComponent(sourceId)}`);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && e.total > 0) onProgress(Math.max(0, Math.min(1, e.loaded / e.total))); };
    xhr.onload = () => {
      let body: any = null;
      try { body = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(body);
      else reject(new ApiError(body?.error || `Upload failed (${xhr.status})`, xhr.status));
    };
    xhr.onerror = () => reject(new ApiError('Upload failed. Check the connection to your computer.', 0));
    xhr.send(form);
  });
}

export async function moveToComputer(
  conn: { url: string; token: string },
  onStep: (text: string, fraction: number) => void = () => {},
): Promise<MoveResult> {
  const base = normalizeUrl(conn.url);
  const api = client(conn);
  const post = async <T>(path: string, body: unknown): Promise<T> => {
    const r = await fetch(base + path, { method: 'POST', headers: { Authorization: `Bearer ${conn.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiError(j?.error || `Request failed (${r.status})`, r.status);
    return j as T;
  };

  const seed = (await loadValue('printerIp')) || '';
  const data = await exportLocalData(seed);
  const result: MoveResult = { printers: 0, projects: 0, models: 0, spools: 0, failed: [] };
  const totalModels = Math.max(1, data.projects.reduce((n, p) => n + p.models.length, 0));
  let modelsDone = 0;

  // Printers: add the ones the computer doesn't know yet (matched by address).
  onStep('Copying printers…', 0.02);
  const printerMap: Record<string, string> = {};
  let onBridge: PrinterEntry[] = await api.printers();
  for (const p of data.printers) {
    const same = onBridge.find((b) => b.ip === p.ip);
    if (same) { printerMap[p.id] = same.id; continue; }
    try {
      const added = await api.addPrinter(p.brand === 'bambu'
        ? { brand: 'bambu', ip: p.ip, name: p.name, serial: p.serial, model: p.model, accessCode: p.accessCode || undefined }
        : { brand: 'elegoo', ip: p.ip, name: p.name });
      printerMap[p.id] = added.id;
      onBridge = [...onBridge, added];
      result.printers++;
    } catch (e: any) {
      result.failed.push(`${p.name}: ${e.message}`);
    }
  }

  // Projects, then each STL file and its print settings.
  for (const [i, p] of data.projects.entries()) {
    onStep(`Copying ${p.name}…`, 0.05 + 0.85 * (modelsDone / totalModels));
    try {
      const r = await post<{ project: { id: string }; models: { sourceId: string; id: string | null; needsFile: boolean }[] }>('/api/import/project', {
        sourceId: p.id, name: p.name, notes: p.notes, status: p.status, createdAt: p.createdAt, updatedAt: p.updatedAt,
        links: p.links, prints: p.prints, models: p.models.map((m) => ({ sourceId: m.id })),
      });
      result.projects++;
      for (const m of p.models) {
        const want = r.models.find((x) => x.sourceId === m.id);
        const uri = data.modelUri(m.id);
        if (want?.needsFile && uri) {
          const up = await upload(base, conn.token, r.project.id, m.id, uri, m.name, (f) =>
            onStep(`Copying ${m.name}…`, 0.05 + 0.85 * ((modelsDone + f) / totalModels)));
          const newId = up.models?.[0]?.id;
          if (newId) {
            await api.updateModel(r.project.id, newId, { name: m.name, settings: m.settings });
            result.models++;
          }
        }
        modelsDone++;
      }
    } catch (e: any) {
      result.failed.push(`${p.name}: ${e.message}`);
    }
    if (i === data.projects.length - 1) onStep('Copying spools and calendar…', 0.92);
  }

  // Spools, filament use and the calendar.
  if (data.filament.spools.length || data.filament.plans.length) {
    try {
      const r = await post<{ added: number }>('/api/import/filament', { filament: data.filament, printerMap });
      result.spools = r.added;
    } catch (e: any) {
      result.failed.push(`Spools: ${e.message}`);
    }
  }
  onStep('Done', 1);
  return result;
}
