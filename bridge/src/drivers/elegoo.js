// Elegoo Centauri Carbon (and other SDCP v3 printers).
import { EventEmitter } from 'node:events';
import { SdcpPrinter, CMD } from '../sdcp.js';
import { normalize, normalizeHistory } from '../status.js';
import { CameraRelay, mjpegSource } from '../camera.js';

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
    if (r && r.Ack != null && r.Ack !== 0) throw Object.assign(new Error(`Printer refused the command (code ${r.Ack})`), { status: 409 });
    return r;
  }

  pause() { return this.cmd(CMD.PAUSE); }
  resume() { return this.cmd(CMD.RESUME); }
  stopPrint() { return this.cmd(CMD.STOP); }
  async setLight(on) {
    if (!this.sdcp.connected) throw Object.assign(new Error('Printer is offline'), { status: 503 });
    await this.sdcp.setLight(on);
    this.sdcp.request(CMD.STATUS).catch(() => {});
  }
  async files(path = '/local/') { return (await this.cmd(CMD.LIST_FILES, { Url: path })).FileList || []; }
  startPrint(filename) { return this.cmd(CMD.START_PRINT, { Filename: filename, StartLayer: 0 }); }

  async history(thumbUrl) {
    const ids = (await this.cmd(CMD.HISTORY)).HistoryData || [];
    if (!ids.length) return [];
    const detail = await this.cmd(CMD.HISTORY_DETAIL, { Id: ids.slice(-30) });
    return (detail.HistoryDetailList || []).map((t) => normalizeHistory(t, thumbUrl));
  }

  // Thumbnails are served by the printer itself.
  allowsImage(url) { return url.protocol === 'http:' && url.hostname === this.cfg.ip; }
}
