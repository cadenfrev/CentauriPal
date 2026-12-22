// Elegoo Centauri Carbon (and other SDCP v3 printers).
import { EventEmitter } from 'node:events';
import { SdcpPrinter, CMD, startPrintData, READY_STATES } from '../sdcp.js';
import { normalize, normalizeHistory } from '../status.js';
import { CameraRelay, mjpegSource } from '../camera.js';
import { uploadElegoo } from '../upload.js';

const ACK_TEXT = {
  1: 'The printer is busy',
  2: 'The file was not found on the printer',
  3: 'The file failed its checksum',
  4: 'The printer could not read the file',
  5: 'The file format is not supported',
  6: 'The file was sliced for a different printer',
};

export class ElegooDriver extends EventEmitter {
  constructor(cfg, { log }) {
    super();
    this.cfg = cfg;
    this.log = log;
    this.brand = 'elegoo';
    this.sdcp = new SdcpPrinter({ ip: cfg.ip, log });
    this.sdcp.on('status', () => this.emit('status'));
    this.sdcp.on('connection', () => this.emit('status'));
    this.camera = new CameraRelay({
      log,
      open: async ({ onFrame, onEnd }) => {
        let url = cfg.cameraUrl;
        if (!url) {
          if (!this.sdcp.videoUrl && this.sdcp.connected) {
            try { await this.sdcp.enableVideo(); } catch (e) { log.warn?.(`[camera] enable video: ${e.message}`); }
          }
          // The Centauri Carbon serves MJPEG on port 3031 at /video.
          url = this.sdcp.videoUrl || `http://${cfg.ip}:3031/video`;
        }
        log.info?.(`[camera] ${cfg.name}: opening ${url}`);
        return mjpegSource(url, { onFrame, onEnd, log });
      },
    });
  }

  get connected() { return this.sdcp.connected; }
  start() { this.sdcp.start(); }
  stop() { this.sdcp.stop(); this.camera.teardown(); }

  status() {
    return normalize({ status: this.sdcp.status, attributes: this.sdcp.attributes, connected: this.sdcp.connected, printerIp: this.cfg.ip, lastSeen: this.sdcp.lastSeen });
  }

  async cmd(cmd, data = {}) {
    if (!this.sdcp.connected) throw Object.assign(new Error('Printer is offline'), { status: 503 });
    const r = await this.sdcp.request(cmd, data);
    if (r && r.Ack != null && r.Ack !== 0) throw Object.assign(new Error(ACK_TEXT[r.Ack] ? `${ACK_TEXT[r.Ack]} (code ${r.Ack})` : `Printer refused the command (code ${r.Ack})`), { status: 409 });
    return r;
  }

  pause() { this.userPausedAt = Date.now(); return this.cmd(CMD.PAUSE); }
  resume() { return this.cmd(CMD.RESUME); }
  stopPrint() { return this.cmd(CMD.STOP); }
  async setLight(on) {
    if (!this.sdcp.connected) throw Object.assign(new Error('Printer is offline'), { status: 503 });
    await this.sdcp.setLight(on);
    this.sdcp.request(CMD.STATUS).catch(() => {});
  }
  // Onboard storage is "/local/" (USB is "/usb/"), with the trailing slash,
  // as the SDCP docs give it.
  async files(path = '/local/') { return (await this.cmd(CMD.LIST_FILES, { Url: `${String(path).replace(/\/+$/, '') || '/local'}/` })).FileList || []; }

  async startPrint(filename) {
    const state = this.status().state;
    if (!READY_STATES.includes(state)) {
      throw Object.assign(new Error('The printer is busy. Wait until the current job is finished and the bed is clear.'), { status: 409 });
    }
    const data = startPrintData(filename);
    this.log.info?.(`[printer] ${this.cfg.name}: starting ${data.Filename}`);
    return this.cmd(CMD.START_PRINT, data);
  }

  // Send a sliced file, then start it. Refuses before uploading if busy.
  async sendAndPrint(file, remoteName, { onProgress, onStage } = {}) {
    if (!this.sdcp.connected) throw Object.assign(new Error('Printer is offline'), { status: 503 });
    if (!READY_STATES.includes(this.status().state)) {
      throw Object.assign(new Error('The printer is busy. Wait until the current job is finished and the bed is clear.'), { status: 409 });
    }
    onStage?.('uploading');
    await uploadElegoo({ ip: this.cfg.ip, port: this.cfg.uploadPort || 80, file, remoteName, onProgress });
    onStage?.('starting');
    // The printer can take a moment to list a fresh upload.
    for (let i = 0; ; i++) {
      try { return await this.startPrint(remoteName); } catch (e) {
        if (i < 3 && /not found/i.test(e.message)) { await new Promise((r) => setTimeout(r, 1500)); continue; }
        throw e;
      }
    }
  }

  async history(thumbUrl) {
    const ids = (await this.cmd(CMD.HISTORY)).HistoryData || [];
    if (!ids.length) return [];
    const detail = await this.cmd(CMD.HISTORY_DETAIL, { Id: ids.slice(-30) });
    return (detail.HistoryDetailList || []).map((t) => normalizeHistory(t, thumbUrl));
  }

  // Thumbnails are served by the printer itself.
  allowsImage(url) { return url.protocol === 'http:' && url.hostname === this.cfg.ip; }
}
