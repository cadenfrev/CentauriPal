// Turns raw SDCP status/attributes messages into one flat object.
// Kept in step with bridge/src/status.js, used here for local (direct) mode.
import type { HistoryItem, PrinterStatus } from './api';

// Machine-level states (Status.CurrentStatus).
const MACHINE_STATES: Record<number, string> = {
  0: 'idle',
  1: 'printing',
  2: 'transferring',
  3: 'calibrating',
  4: 'testing',
};

// Print job sub-states (Status.PrintInfo.Status) as reported by the
// Centauri Carbon. Codes not listed here are shown as "busy".
const PRINT_STATES: Record<number, { key: string; label: string }> = {
  0: { key: 'idle', label: 'Idle' },
  1: { key: 'preparing', label: 'Homing' },
  2: { key: 'preparing', label: 'Preparing' },
  3: { key: 'printing', label: 'Printing' },
  4: { key: 'printing', label: 'Printing' },
  5: { key: 'pausing', label: 'Pausing' },
  6: { key: 'paused', label: 'Paused' },
  7: { key: 'stopping', label: 'Stopping' },
  8: { key: 'stopped', label: 'Stopped' },
  9: { key: 'complete', label: 'Complete' },
  10: { key: 'preparing', label: 'Checking file' },
  13: { key: 'printing', label: 'Printing' },
  14: { key: 'error', label: 'Error' },
  15: { key: 'preparing', label: 'Resuming' },
  16: { key: 'preparing', label: 'Heating' },
  18: { key: 'preparing', label: 'Loading filament' },
  19: { key: 'preparing', label: 'Calibrating' },
  20: { key: 'preparing', label: 'Leveling bed' },
  21: { key: 'preparing', label: 'Preheating' },
};

const num = (v: any): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : v != null && v !== '' && !isNaN(Number(v)) ? Number(v) : null);

// Ticks are seconds on the Centauri Carbon; some firmwares report milliseconds.
function ticksToSeconds(current: number | null, total: number | null) {
  if (current == null && total == null) return { cur: null, tot: null };
  const big = Math.max(current || 0, total || 0) > 10 * 24 * 3600;
  const f = big ? 1000 : 1;
  return { cur: current != null ? Math.round(current / f) : null, tot: total != null ? Math.round(total / f) : null };
}

export function normalize({ status, attributes, connected, printerIp, lastSeen, videoAvailable }: {
  status: any; attributes: any; connected: boolean; printerIp?: string | null; lastSeen?: number | null; videoAvailable?: boolean;
}): PrinterStatus {
  const s = status || {};
  const a = attributes || {};
  const p = s.PrintInfo || {};

  const machineCodes = Array.isArray(s.CurrentStatus) ? s.CurrentStatus : s.CurrentStatus != null ? [s.CurrentStatus] : [];
  const machineState = machineCodes.length ? MACHINE_STATES[machineCodes[0]] || 'busy' : null;

  const printCode = num(p.Status);
  let job: { key: string; label: string } | null = printCode != null ? PRINT_STATES[printCode] || { key: 'busy', label: `Busy (${printCode})` } : null;
  if (!job && machineState) job = { key: machineState === 'printing' ? 'printing' : machineState, label: machineState.charAt(0).toUpperCase() + machineState.slice(1) };
  // A finished job keeps its "complete" code while the machine itself is idle.
  if (job && machineState === 'idle' && ['printing', 'preparing', 'pausing'].includes(job.key)) job = { key: 'idle', label: 'Idle' };

  const layer = num(p.CurrentLayer);
  const totalLayers = num(p.TotalLayer);
  const { cur: elapsedSec, tot: totalSec } = ticksToSeconds(num(p.CurrentTicks), num(p.TotalTicks));

  let progress = num(p.Progress);
  if (progress == null && layer != null && totalLayers) progress = (layer / totalLayers) * 100;
  if (progress == null && elapsedSec != null && totalSec) progress = (elapsedSec / totalSec) * 100;
  if (progress != null) progress = Math.max(0, Math.min(100, Math.round(progress * 10) / 10));
  if (job?.key === 'complete') progress = 100;

  const remainingSec = totalSec != null && elapsedSec != null ? Math.max(0, totalSec - elapsedSec) : null;

  const fans = s.CurrentFanSpeed || {};
  const light = s.LightStatus || {};

  return {
    connected: !!connected,
    lastSeen: lastSeen || null,
    printer: {
      ip: printerIp || a.MainboardIP || null,
      name: a.Name || a.MachineName || 'Centauri Carbon',
      model: a.MachineName || 'Centauri Carbon',
      firmware: a.FirmwareVersion || null,
      mainboardId: a.MainboardID || null,
      cameraAvailable: videoAvailable ?? (a.CameraStatus != null ? !!a.CameraStatus : null),
    },
    state: job?.key || (connected ? 'idle' : 'offline'),
    stateLabel: job?.label || (connected ? 'Idle' : 'Offline'),
    machineState,
    job: {
      filename: p.Filename || null,
      taskId: p.TaskId || null,
      progress,
      layer,
      totalLayers,
      elapsedSec,
      totalSec,
      remainingSec,
      errorCode: num(p.ErrorNumber) || 0,
    },
    temps: {
      nozzle: num(s.TempOfNozzle),
      nozzleTarget: num(s.TempTargetNozzle),
      bed: num(s.TempOfHotbed),
      bedTarget: num(s.TempTargetHotbed),
      chamber: num(s.TempOfBox),
      chamberTarget: num(s.TempTargetBox),
    },
    fans: {
      model: num(fans.ModelFan),
      auxiliary: num(fans.AuxiliaryFan),
      box: num(fans.BoxFan),
    },
    lightOn: light.SecondLight != null ? !!light.SecondLight : null,
    printSpeedPct: num(s.PrintSpeed ?? s.PrintSpeedPct),
    zOffset: num(s.ZOffset),
    coords: typeof (s.CurrenCoord ?? s.CurrentCoord) === 'string' ? (s.CurrenCoord ?? s.CurrentCoord) : null,
  };
}

const HISTORY_STATUS: Record<number, HistoryItem['status']> = { 1: 'completed', 2: 'failed', 3: 'stopped' };
export function normalizeHistory(t: any): HistoryItem {
  const begin = num(t.BeginTime);
  const end = num(t.EndTime);
  const name = String(t.TaskName || t.Filename || 'Unknown').replace(/^.*\//, '');
  return {
    id: String(t.TaskId ?? `${name}-${begin}`),
    name,
    startedAt: begin ? begin * 1000 : null,
    endedAt: end ? end * 1000 : null,
    durationSec: begin && end && end > begin ? end - begin : null,
    status: HISTORY_STATUS[num(t.TaskStatus) ?? -1] || 'other',
    errorReason: num(t.ErrorStatusReason) || 0,
    layers: num(t.AlreadyPrintLayer),
    totalLayers: num(t.TotalLayer),
    thumbnail: typeof t.Thumbnail === 'string' && t.Thumbnail ? t.Thumbnail : null,
  };
}
