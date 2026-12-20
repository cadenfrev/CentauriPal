import type { HistoryItem, PrinterClient } from './api';
import { confirm, notify } from './confirm';

// Starts a past job again, if its file is still stored on the printer.
// Tapping a recent print asks first and sends nothing to the printer until
// you say yes. It no longer reads the printer's file list beforehand: that
// command made some printers drop the connection. If the file is gone, the
// printer simply says so.
export async function printAgain(api: PrinterClient, item: HistoryItem): Promise<boolean> {
  if (!(await confirm('Print this again?', `${item.name} will start printing right away. Make sure the bed is clear.`, 'Start print'))) return false;
  try {
    await api.startPrint(item.name);
    return true;
  } catch (e: any) {
    if (/not found|code 2\b/i.test(e.message || '')) {
      notify('File not on the printer', `${item.name} is no longer stored on the printer, so it can't be printed again from here.`);
    } else notify('Could not start the print', e.message);
    return false;
  }
}

export function historyStatusLabel(s: HistoryItem['status']) {
  return s === 'completed' ? 'Completed' : s === 'failed' ? 'Failed' : s === 'stopped' ? 'Stopped' : 'Ended';
}

export function historyWhen(ms: number | null) {
  if (!ms) return '';
  const d = new Date(ms);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `Today ${time}`;
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday ${time}`;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
}
