// Downloads OrcaSlicer next to the bridge, so slicing works without the
// person installing anything by hand. Windows only: the portable zip is
// unpacked with the tar.exe that ships with Windows 10 and 11.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const ORCA_WINDOWS_ZIP = 'https://github.com/SoftFever/OrcaSlicer/releases/download/v2.3.1/OrcaSlicer_Windows_V2.3.1_portable.zip';

export class OrcaInstaller {
  constructor({ home, log = console, onDone = () => {} }) {
    this.home = home;
    this.log = log;
    this.onDone = onDone;
    this.state = { state: 'idle', progress: 0, error: null };
  }

  supported() {
    return process.platform === 'win32';
  }

  start() {
    if (!this.supported()) {
      this.state = { state: 'failed', progress: 0, error: 'Install OrcaSlicer from orcaslicer.com on this computer, then restart the bridge.' };
      return this.state;
    }
    if (this.state.state === 'downloading' || this.state.state === 'unpacking') return this.state;
    this.state = { state: 'downloading', progress: 0, error: null };
    this.run().catch((e) => {
      this.log.info?.(`[slicer] install failed: ${e.message}`);
      this.state = { state: 'failed', progress: 0, error: e.message };
    });
    return this.state;
  }

  async run() {
    fs.mkdirSync(this.home, { recursive: true });
    const zip = path.join(path.dirname(this.home), 'orca-download.zip');
    const res = await fetch(ORCA_WINDOWS_ZIP, { redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`Download failed (${res.status})`);
    const total = Number(res.headers.get('content-length')) || 0;
    let got = 0;
    const body = Readable.fromWeb(res.body);
    body.on('data', (c) => { got += c.length; if (total) this.state.progress = got / total; });
    await pipeline(body, fs.createWriteStream(zip));
    this.state = { state: 'unpacking', progress: 1, error: null };
    await new Promise((resolve, reject) => {
      const tar = spawn('tar.exe', ['-xf', zip, '-C', this.home], { windowsHide: true });
      tar.on('error', reject);
      tar.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Unpacking failed (tar exit ${code})`))));
    });
    fs.rmSync(zip, { force: true });
    this.state = { state: 'done', progress: 1, error: null };
    this.log.info?.('[slicer] OrcaSlicer installed');
    this.onDone();
  }
}
