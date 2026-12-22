// Local failed-print detection.
//
// Uses the open-source failure model from Obico (The Spaghetti Detective),
// run on the bridge with ONNX Runtime. Nothing leaves the bridge. The model
// file (~200 MB) is downloaded from Obico's GitHub releases the first time
// the camera check is turned on; it is not shipped with this app.
//
// Scoring follows Obico's published algorithm: each frame's score is the sum
// of its detection confidences, smoothed with an exponential moving average
// and compared with a long-running baseline so a camera that always shows
// some false positives doesn't keep alerting.
import fs from 'node:fs';
import { replaceFile } from './safeFile.js';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import jpeg from 'jpeg-js';

export const MODEL = {
  url: 'https://github.com/TheSpaghettiDetective/obico-server/releases/download/ml-models-2026-11-23/model-weights-5a6b1be1fa.onnx',
  sha256: '0a6ebd8e30dbf6a450c50f9c0a5406f04ba7eb1c99fd5996e888c78bb383b9aa',
  bytes: 202223918,
};

// Obico's tuned values (backend/config/settings.py).
export const PARAMS = {
  DET_THRESH: 0.08,
  NMS: 0.45,
  EWM_SPAN: 12,
  ROLLING_WIN_SHORT: 310,
  ROLLING_WIN_LONG: 7200,
  THRESHOLD_LOW: 0.38,
  THRESHOLD_HIGH: 0.78,
  INIT_SAFE_FRAME_NUM: 30,
  ROLLING_MEAN_SHORT_MULTIPLE: 3.8,
  ESCALATING_FACTOR: 1.75,
};

function loadOrt() {
  try {
    return createRequire(import.meta.url)('onnxruntime-node');
  } catch {
    return null;
  }
}

// ---------- image prep ----------

// Decode a JPEG and resize it to size x size RGB floats (CHW, 0..1).
export function prepare(jpegBuf, size = 416) {
  const img = jpeg.decode(jpegBuf, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 256 });
  const { width: w, height: h, data } = img;
  const out = new Float32Array(3 * size * size);
  const plane = size * size;
  const sx = w / size, sy = h / size;
  for (let y = 0; y < size; y++) {
    const fy = Math.min(h - 1, (y + 0.5) * sy - 0.5);
    const y0 = Math.max(0, Math.floor(fy)), y1 = Math.min(h - 1, y0 + 1), dy = Math.max(0, fy - y0);
    for (let x = 0; x < size; x++) {
      const fx = Math.min(w - 1, (x + 0.5) * sx - 0.5);
      const x0 = Math.max(0, Math.floor(fx)), x1 = Math.min(w - 1, x0 + 1), dx = Math.max(0, fx - x0);
      const i00 = (y0 * w + x0) * 4, i01 = (y0 * w + x1) * 4, i10 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4;
      for (let c = 0; c < 3; c++) {
        const top = data[i00 + c] * (1 - dx) + data[i01 + c] * dx;
        const bot = data[i10 + c] * (1 - dx) + data[i11 + c] * dx;
        out[c * plane + y * size + x] = (top * (1 - dy) + bot * dy) / 255;
      }
    }
  }
  return { tensor: out, width: w, height: h };
}

// ---------- post-processing (YOLOv4 ONNX export: boxes [1,N,1,4], confs [1,N,C]) ----------

function nms(boxes, scores, thresh) {
  const order = scores.map((s, i) => [s, i]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
  const keep = [];
  const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  while (order.length) {
    const i = order.shift();
    keep.push(i);
    for (let k = order.length - 1; k >= 0; k--) {
      const a = boxes[i], b = boxes[order[k]];
      const iw = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
      const ih = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
      const inter = iw * ih;
      if (inter / (area(a) + area(b) - inter) > thresh) order.splice(k, 1);
    }
  }
  return keep;
}

export function postProcess(boxesT, confsT, { thresh = PARAMS.DET_THRESH, nmsThresh = PARAMS.NMS } = {}) {
  const n = confsT.dims[1], classes = confsT.dims[2];
  const bx = boxesT.data, cf = confsT.data;
  const boxes = [], scores = [];
  for (let i = 0; i < n; i++) {
    let best = 0;
    for (let c = 0; c < classes; c++) best = Math.max(best, cf[i * classes + c]);
    if (best > thresh) {
      boxes.push([bx[i * 4], bx[i * 4 + 1], bx[i * 4 + 2], bx[i * 4 + 3]]);
      scores.push(best);
    }
  }
  return nms(boxes, scores, nmsThresh).map((i) => ({ confidence: scores[i], box: boxes[i].map((v) => Math.max(0, Math.min(1, v))) }));
}

// ---------- the model ----------

export class Detector {
  constructor({ dataDir, log = console }) {
    this.log = log;
    this.file = path.join(dataDir, 'models', 'failure-detector.onnx');
    this.session = null;
    this.download = null; // { progress, error }
    this.ort = loadOrt();
  }

  state() {
    if (!this.ort) return { ready: false, reason: 'ONNX Runtime isn\'t installed on the bridge (npm install onnxruntime-node).' };
    if (this.download && !this.download.error && this.download.progress < 1) return { ready: false, downloading: true, progress: this.download.progress };
    if (this.download?.error) return { ready: false, reason: this.download.error };
    if (!fs.existsSync(this.file)) return { ready: false, needsDownload: true, sizeMb: Math.round(MODEL.bytes / 1e6) };
    return { ready: true };
  }

  // Fetch the model in the background, checking its SHA-256.
  ensure() {
    if (fs.existsSync(this.file) || (this.download && !this.download.error)) return;
    this.download = { progress: 0, error: null };
    (async () => {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.part`;
      const res = await fetch(MODEL.url, { redirect: 'follow' });
      if (!res.ok || !res.body) throw new Error(`Model download failed (HTTP ${res.status})`);
      const hash = crypto.createHash('sha256');
      const out = fs.createWriteStream(tmp);
      let got = 0;
      for await (const chunk of res.body) {
        hash.update(chunk);
        got += chunk.length;
        this.download.progress = Math.min(0.99, got / MODEL.bytes);
        if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      }
      await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
      if (hash.digest('hex') !== MODEL.sha256) { fs.rmSync(tmp, { force: true }); throw new Error('The downloaded model failed its checksum'); }
      replaceFile(tmp, this.file);
      this.download.progress = 1;
      this.log.info?.('[watch] failure model downloaded');
    })().catch((e) => {
      this.download.error = e.message;
      this.log.warn?.(`[watch] model download: ${e.message}`);
    });
  }

  async load() {
    if (this.session) return this.session;
    if (!this.ort) throw new Error('ONNX Runtime is not installed');
    if (!fs.existsSync(this.file)) throw new Error('The failure model has not been downloaded yet');
    this.session = await this.ort.InferenceSession.create(this.file, { intraOpNumThreads: 2, graphOptimizationLevel: 'all' });
    return this.session;
  }

  // Returns [{confidence, box:[x1,y1,x2,y2] in 0..1}].
  async detect(jpegBuf) {
    const s = await this.load();
    const { tensor } = prepare(jpegBuf, 416);
    const out = await s.run({ [s.inputNames[0]]: new this.ort.Tensor('float32', tensor, [1, 3, 416, 416]) });
    return postProcess(out[s.outputNames[0]], out[s.outputNames[1]]);
  }
}

// ---------- scoring over time ----------

export function newPrediction() {
  return { currentP: 0, frames: 0, lifetimeFrames: 0, ewm: 0, shortMean: 0, longMean: 0 };
}

const rolling = (p, mean, count, win) => mean + (p - mean) / (win <= count ? win : count + 1);

export function updatePrediction(pred, detections, params = PARAMS) {
  const p = detections.reduce((a, d) => a + d.confidence, 0);
  const alpha = 2 / (params.EWM_SPAN + 1);
  pred.currentP = p;
  pred.frames += 1;
  pred.lifetimeFrames += 1;
  pred.ewm = p * alpha + pred.ewm * (1 - alpha);
  pred.shortMean = rolling(p, pred.shortMean, pred.frames, params.ROLLING_WIN_SHORT);
  pred.longMean = rolling(p, pred.longMean, pred.lifetimeFrames, params.ROLLING_WIN_LONG);
  return pred;
}

// sensitivity: 1 normal, higher is more eager. escalate=true asks "pause?".
export function isFailing(pred, sensitivity = 1, escalate = false, params = PARAMS) {
  if (pred.frames < params.INIT_SAFE_FRAME_NUM) return false;
  const adjusted = (pred.ewm - pred.longMean) * sensitivity / (escalate ? params.ESCALATING_FACTOR : 1);
  if (adjusted < params.THRESHOLD_LOW) return false;
  if (adjusted > params.THRESHOLD_HIGH) return true;
  return adjusted > (pred.shortMean - pred.longMean) * params.ROLLING_MEAN_SHORT_MULTIPLE;
}

// 0..1 for the app's "how worried" meter.
export function riskLevel(pred, sensitivity = 1, params = PARAMS) {
  const adjusted = Math.max(0, (pred.ewm - pred.longMean) * sensitivity);
  return Math.min(1, adjusted / (params.THRESHOLD_HIGH * params.ESCALATING_FACTOR));
}
