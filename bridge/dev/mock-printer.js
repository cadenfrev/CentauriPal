// A pretend Centauri Carbon for trying the bridge and app without the real
// printer. Run `npm run mock-printer`, then start the bridge with
// PRINTER_IP=127.0.0.1.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import dgram from 'node:dgram';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import Busboy from 'busboy';
import { WebSocketServer } from 'ws';

const here = path.dirname(fileURLToPath(import.meta.url));
const frames = fs.readdirSync(path.join(here, 'frames')).sort().map((f) => fs.readFileSync(path.join(here, 'frames', f)));
const ID = 'MOCK0000CENTAURI';
const TOTAL_LAYERS = 240;
const TOTAL_SEC = 2 * 3600;

const now = Math.floor(Date.now() / 1000);
const HISTORY = [
  ['cable_clip_x8_PETG.gcode', 1, 3 * 3600, 2 * 3600 + 340, 120],
  ['phone_stand_PLA.gcode', 1, 9 * 3600, 3 * 3600 + 1200, 410],
  ['gear_test_PLA-CF.gcode', 3, 26 * 3600, 1500, 380],
  ['benchy_PLA_0.2mm.gcode', 1, 30 * 3600, 2 * 3600, 240],
  ['vase_spiral_PETG.gcode', 2, 50 * 3600, 4000, 900],
].map(([name, status, ago, dur, layers], i) => ({
  TaskId: `mock-hist-${i}`, TaskName: name, TaskStatus: status, BeginTime: now - ago, EndTime: now - ago + dur,
  AlreadyPrintLayer: status === 1 ? layers : Math.round(layers * 0.4), TotalLayer: layers,
  Thumbnail: `http://127.0.0.1:3031/thumb/${i}.jpg`, ErrorStatusReason: status === 2 ? 4 : 0,
}));

const job = { status: process.env.MOCK_IDLE ? 9 : 13, layer: 37, elapsed: 1100, paused: false, light: 1 };
const FILES = new Map([['benchy_PLA_0.2mm.gcode', 1234567], ['phone_stand_PLA.gcode', 2234567]]);

// File upload like the real printer's port 80 (here MOCK_UPLOAD_PORT, default 8081).
const uploads = new Map(); // uuid -> { chunks: [], size }
http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/uploadFile/upload') return res.writeHead(404).end();
  const fields = {}; let data = null; let name = null;
  const bb = Busboy({ headers: req.headers });
  bb.on('field', (k, v) => { fields[k] = v; });
  bb.on('file', (_k, stream, info) => { name = info.filename; const parts = []; stream.on('data', (d) => parts.push(d)); stream.on('end', () => { data = Buffer.concat(parts); }); });
  bb.on('close', () => {
    const reply = (code) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ code, messages: null, data: {}, success: code === '000000' }));
    if (!data || !fields.Uuid || fields['S-File-MD5'] == null) return reply('000001');
    const u = uploads.get(fields.Uuid) || { chunks: [], total: Number(fields.TotalSize) };
    u.chunks.push([Number(fields.Offset), data]); uploads.set(fields.Uuid, u);
    const got = u.chunks.reduce((a, [, d]) => a + d.length, 0);
    if (got >= u.total) {
      const all = Buffer.concat(u.chunks.sort((a, b) => a[0] - b[0]).map(([, d]) => d));
      const md5 = crypto.createHash('md5').update(all).digest('hex');
      uploads.delete(fields.Uuid);
      if (md5 !== fields['S-File-MD5']) { console.log('[mock] upload MD5 mismatch'); return reply('000003'); }
      FILES.set(name, all.length);
      console.log(`[mock] received ${name} (${all.length} bytes)`);
    }
    reply('000000');
  });
  req.pipe(bb);
}).listen(Number(process.env.MOCK_UPLOAD_PORT || 8081), () => console.log('mock upload on http://127.0.0.1:' + (process.env.MOCK_UPLOAD_PORT || 8081)));

function statusMsg() {
  const printing = job.status === 13;
  return {
    Status: {
      CurrentStatus: [job.status === 9 || job.status === 0 || job.status === 8 ? 0 : 1],
      TempOfNozzle: printing ? 219.6 + Math.random() : 40,
      TempTargetNozzle: printing ? 220 : 0,
      TempOfHotbed: printing ? 59.8 + Math.random() * 0.4 : 30,
      TempTargetHotbed: printing ? 60 : 0,
      TempOfBox: 31.5,
      TempTargetBox: 0,
      CurrenCoord: '128.0,128.0,' + (job.layer * 0.2).toFixed(2),
      CurrentFanSpeed: { ModelFan: 100, AuxiliaryFan: 30, BoxFan: 20 },
      LightStatus: { SecondLight: job.light },
      PrintSpeed: 100,
      ZOffset: 0,
      PrintInfo: {
        Status: job.status,
        CurrentLayer: job.layer,
        TotalLayer: TOTAL_LAYERS,
        CurrentTicks: job.elapsed,
        TotalTicks: TOTAL_SEC,
        Filename: job.filename || 'benchy_PLA_0.2mm.gcode',
        TaskId: 'mock-task-1',
        Progress: Math.round((job.elapsed / TOTAL_SEC) * 100),
        ErrorNumber: Number(process.env.MOCK_ERROR || 0),
      },
    },
    MainboardID: ID,
    TimeStamp: Math.floor(Date.now() / 1000),
    Topic: `sdcp/status/${ID}`,
  };
}

const attributes = {
  Attributes: { Name: 'Centauri Carbon (mock)', MachineName: 'Centauri Carbon', BrandName: 'ELEGOO', MainboardIP: '127.0.0.1', MainboardID: ID, FirmwareVersion: 'V1.1.29', CameraStatus: 1 },
  MainboardID: ID,
  Topic: `sdcp/attributes/${ID}`,
};

const server = http.createServer((req, res) => {
  const thumb = req.url.match(/^\/thumb\/(\d+)\.jpg/);
  if (thumb) {
    res.writeHead(200, { 'Content-Type': 'image/jpeg' });
    return res.end(frames[Number(thumb[1]) % frames.length]);
  }
  if (req.url.startsWith('/video')) {
    res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=foo' });
    let i = 0;
    const t = setInterval(() => {
      const f = frames[i++ % frames.length];
      res.write(`--foo\r\nContent-Type: image/jpeg\r\nContent-Length: ${f.length}\r\n\r\n`);
      res.write(f);
      res.write('\r\n');
    }, 250);
    req.on('close', () => clearInterval(t));
    return;
  }
  res.writeHead(404).end();
});
server.listen(3031, () => console.log('mock camera on http://127.0.0.1:3031/video'));

const wsHttp = http.createServer((_, res) => res.writeHead(404).end());
const wss = new WebSocketServer({ server: wsHttp, path: '/websocket' });
wss.on('connection', (ws) => {
  console.log('client connected');
  ws.on('message', (buf) => {
    const text = buf.toString();
    if (text === 'ping') return ws.send('pong');
    const req = JSON.parse(text);
    const cmd = req.Data.Cmd;
    let data = { Ack: 0 };
    if (cmd === 0) ws.send(JSON.stringify(statusMsg()));
    if (cmd === 1) ws.send(JSON.stringify(attributes));
    if (cmd === 129) job.status = 6;
    if (cmd === 131) job.status = 13;
    if (cmd === 130) job.status = 8;
    if (cmd === 128) {
      // Like the real Centauri Carbon: a start request missing fields crashes
      // the printer's program, and the file name must be the bare name.
      const d = req.Data.Data || {};
      const need = ['Filename', 'StartLayer', 'Calibration_switch', 'PrintPlatformType', 'Tlp_Switch', 'slot_map'];
      const missing = need.filter((k) => !(k in d));
      if (missing.length) {
        console.log('[mock] CRASH: start print without', missing.join(', '));
        for (const c of wss.clients) c.terminate();
        return;
      }
      if (!FILES.has(d.Filename)) data = { Ack: 2 };
      else Object.assign(job, { status: 13, layer: 0, elapsed: 0, filename: d.Filename });
    }
    if (cmd === 403) job.light = req.Data.Data?.LightStatus?.SecondLight ? 1 : 0;
    if (cmd === 386) data = { Ack: 0, VideoUrl: '127.0.0.1:3031/video' };
    if (cmd === 320) data = { Ack: 0, HistoryData: HISTORY.map((h) => h.TaskId) };
    if (cmd === 321) data = { Ack: 0, HistoryDetailList: HISTORY.filter((h) => (req.Data.Data?.Id || []).includes(h.TaskId)) };
    if (cmd === 258) data = { Ack: 0, FileList: [...FILES].map(([n, size]) => ({ name: `/local/${n}`, usedSize: size, type: 1 })) };
    ws.send(JSON.stringify({ Id: req.Id, Data: { Cmd: cmd, Data: data, RequestID: req.Data.RequestID, MainboardID: ID, TimeStamp: Math.floor(Date.now() / 1000) }, Topic: `sdcp/response/${ID}` }));
    if (cmd >= 128) ws.send(JSON.stringify(statusMsg()));
  });
});
wsHttp.listen(3030, () => console.log('mock SDCP on ws://127.0.0.1:3030/websocket'));

setInterval(() => {
  if (job.status === 13) {
    job.elapsed = Math.min(TOTAL_SEC, job.elapsed + 30);
    job.layer = Math.min(TOTAL_LAYERS, Math.round((job.elapsed / TOTAL_SEC) * TOTAL_LAYERS));
    if (job.elapsed >= TOTAL_SEC) job.status = 9;
  }
  const msg = JSON.stringify(statusMsg());
  for (const c of wss.clients) if (c.readyState === 1) c.send(msg);
}, 2000);

const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
udp.on('message', (m, r) => {
  if (m.toString() !== 'M99999') return;
  udp.send(JSON.stringify({ Id: 'x', Data: { Name: 'Centauri Carbon (mock)', MachineName: 'Centauri Carbon', MainboardIP: '127.0.0.1', MainboardID: ID, ProtocolVersion: 'V3.0.0', FirmwareVersion: 'V1.1.29' } }), r.port, r.address);
});
udp.bind(3000, () => console.log('mock discovery on udp/3000'));
