export function duration(sec: number | null | undefined): string {
  if (sec == null) return '--';
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m.toString().padStart(2, '0')}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

export function finishTime(remainingSec: number | null | undefined): string | null {
  if (remainingSec == null || remainingSec <= 0) return null;
  const d = new Date(Date.now() + remainingSec * 1000);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return sameDay ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

export function temp(v: number | null | undefined): string {
  return v == null ? '--' : `${Math.round(v)}°`;
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function relativeDate(iso: string): string {
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  if (diff < 7 * 86400) return `${Math.floor(diff / 86400)} d ago`;
  return d.toLocaleDateString();
}

export function cleanFilename(name: string | null | undefined): string {
  if (!name) return 'No file';
  return name.replace(/^.*\//, '').replace(/\.(gcode|goo|3mf)$/i, '');
}

// Whether a plate sliced for `printerModel` suits this printer
// (A1 and A1 mini, or A1 and P1S, are different machines).
export function sameMachine(printer: { brand: string; model?: string | null }, printerModel?: string | null) {
  const norm = (v?: string | null) => String(v || '').toLowerCase().replace(/bambu\s*lab|elegoo|\(.*?\)|nozzle|[\d.]+\s*mm/g, '').replace(/\s+/g, ' ').trim();
  const want = norm(printerModel);
  const have = norm(printer.model || (printer.brand === 'elegoo' ? 'Centauri Carbon' : ''));
  return !want || !have || want === have;
}
