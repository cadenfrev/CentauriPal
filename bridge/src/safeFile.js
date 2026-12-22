// Replacing a file on Windows fails with EPERM/EBUSY/EACCES while anything
// has it open for a moment: antivirus scanning it, the search indexer, a
// backup tool, or the slicer still reading it. Try again for a few
// seconds, then fall back to copying over it.
import fs from 'node:fs';

const RETRY = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function replaceFile(tmp, dest, { tries = 12 } = {}) {
  let wait = 40;
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, dest); return; } catch (e) {
      if (!RETRY.has(e.code)) throw e;
      if (i >= tries) break;
      sleep(wait); wait = Math.min(wait * 1.6, 600);
    }
  }
  // Last resort: write over the file in place.
  try {
    fs.copyFileSync(tmp, dest);
    fs.rmSync(tmp, { force: true });
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw Object.assign(new Error('Windows would not let Spoolink save the file because another program has it open (often antivirus). Wait a moment and try again.'), { status: 409, cause: e });
  }
}
