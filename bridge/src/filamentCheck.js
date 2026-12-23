// "Do I have enough filament?" before a print starts.
//
// Compares what a sliced job needs with what's left: the spool you set on
// that printer in Spoolink, or for Bambu printers with an AMS, what the
// AMS reports for each slot (Bambu spools with RFID only).
const r1 = (n) => Math.round(n * 10) / 10;
// Keep a little margin: purge lines, the prime tower and weigh-ins are rough.
const MARGIN = 1.05;

export function checkFilament({ job, printer, spools = [], trays = [], useAms = false }) {
  const need = job?.summary?.grams || 0;
  if (!need) return { status: 'unknown', needG: 0, message: 'This slice does not say how much filament it uses.' };
  const per = (job.summary.gramsPer || []).filter((g) => g > 0);
  const multi = per.length > 1;

  // Bambu with an AMS that knows its spools.
  if (printer?.brand === 'bambu' && trays.length && (useAms || multi)) {
    const rows = [];
    const list = multi ? per : [need];
    list.forEach((g, i) => {
      const t = trays.find((x) => x.slot === i) || null;
      rows.push({ filament: i + 1, needG: r1(g), haveG: t?.grams ?? null, slot: t ? t.slot + 1 : null, type: t?.type || null, color: t?.color || null });
    });
    return summarize(need, rows, 'ams');
  }
  // Bambu external spool or the active tray, if it reports a weight.
  if (printer?.brand === 'bambu' && trays.length) {
    const t = trays.find((x) => x.active) || trays.find((x) => x.external);
    if (t && t.grams != null) return summarize(need, [{ filament: 1, needG: r1(need), haveG: t.grams, slot: t.external ? null : t.slot + 1, type: t.type, color: t.color }], 'ams');
  }
  // The spool set on this printer in Spoolink.
  const s = spools.find((x) => x.printerId === printer?.id && x.remainingG > 0) || spools.find((x) => x.printerId === printer?.id);
  if (s) {
    const name = [s.brand, s.material, s.colorName].filter(Boolean).join(' ') || s.material;
    return summarize(need, [{ filament: 1, needG: r1(need), haveG: s.remainingG, spoolId: s.id, name, color: s.color }], 'spool');
  }
  return { status: 'unknown', needG: r1(need), rows: [], message: `Needs about ${r1(need)} g. Set the spool on this printer in Filament to get a warning when it would run out.` };
}

function summarize(need, rows, source) {
  const known = rows.filter((r) => r.haveG != null);
  const short = known.filter((r) => r.haveG < r.needG * MARGIN);
  const tight = !short.length && known.some((r) => r.haveG < r.needG * MARGIN + 25);
  const status = short.length ? 'short' : known.length < rows.length ? 'unknown' : tight ? 'tight' : 'ok';
  const describe = (r) => `${r.name || [r.slot ? `slot ${r.slot}` : 'the spool', r.type].filter(Boolean).join(' ')}`;
  let message;
  if (short.length) {
    const r = short[0];
    message = `Not enough filament: this print needs about ${r.needG} g${rows.length > 1 ? ` from ${describe(r)}` : ''}, and ${rows.length > 1 ? 'it' : describe(r)} has about ${Math.round(r.haveG)} g left.`;
  } else if (status === 'unknown') {
    message = `Needs about ${r1(need)} g. The printer doesn't report how much is left on ${rows.length > 1 ? 'every slot' : 'this spool'} (only Bambu spools with RFID do).`;
  } else if (tight) {
    message = `Should be just enough: needs about ${r1(need)} g, with little to spare.`;
  } else {
    message = `Enough filament: needs about ${r1(need)} g${rows.length === 1 ? `, ${Math.round(rows[0].haveG)} g left on ${describe(rows[0])}` : ''}.`;
  }
  return { status, needG: r1(need), rows, source, message };
}
