// A pretend Bambu Lab A1 for trying multi-printer support without the real
// printer. It runs an MQTT broker over TLS on 8883 and the camera socket on
// 6000, like the real printer. Run `npm run mock-bambu`, then add a Bambu
// printer in the app with IP 127.0.0.1, serial MOCKA1SERIAL01 and access
// code 12345678.
import tls from 'node:tls';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Aedes } from 'aedes';
import { FtpSrv } from 'ftp-srv';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERIAL = process.env.SERIAL || 'MOCKA1SERIAL01';
const CODE = process.env.ACCESS_CODE || '12345678';
const certDir = path.join(here, '.certs');
fs.mkdirSync(certDir, { recursive: true });
const keyFile = path.join(certDir, 'key.pem');
const certFile = path.join(certDir, 'cert.pem');
if (!fs.existsSync(certFile)) {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyFile, '-out', certFile, '-days', '365', '-subj', `/CN=${SERIAL}`], { stdio: 'ignore' });
}
const tlsOpts = { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile), maxVersion: 'TLSv1.2' };
const frames = fs.readdirSync(path.join(here, 'frames')).sort().map((f) => fs.readFileSync(path.join(here, 'frames', f)));

const job = { state: process.env.MOCK_IDLE ? 'IDLE' : 'RUNNING', percent: 62, layer: 88, total: 142, light: 'on', name: 'Desk organizer' };
const start = Math.floor(Date.now() / 1000) - 3200;

function report(full) {
  const p = {
    command: 'push_status',
    gcode_state: job.state,
    mc_percent: job.percent,
    mc_remaining_time: Math.round((100 - job.percent) * 0.9),
    layer_num: job.layer,
    nozzle_temper: job.state === 'RUNNING' ? 219.8 + Math.random() * 0.4 : 38,
    bed_temper: job.state === 'RUNNING' ? 64.9 + Math.random() * 0.2 : 28,
  };
  if (full) Object.assign(p, {
    total_layer_num: job.total,
    nozzle_target_temper: job.state === 'RUNNING' ? 220 : 0,
    bed_target_temper: job.state === 'RUNNING' ? 65 : 0,
    chamber_temper: 0,
    subtask_name: job.name,
    gcode_file: `/data/Metadata/${job.name}.gcode`,
    gcode_start_time: String(start),
    cooling_fan_speed: '15',
    big_fan1_speed: '10',
    big_fan2_speed: '0',
    spd_lvl: 2,
    print_error: 0,
    lights_report: [{ node: 'chamber_light', mode: job.light }],
  });
  return { print: p };
}

// SD card over implicit FTPS on 990 (MOCK_FTP_PORT to change).
const sdDir = path.join(certDir, 'sdcard');
fs.mkdirSync(sdDir, { recursive: true });
const ftpPort = Number(process.env.MOCK_FTP_PORT || 990);
const ftp = new FtpSrv({ url: `ftps://127.0.0.1:${ftpPort}`, pasv_url: '127.0.0.1', pasv_min: 50000, pasv_max: 50100, tls: tlsOpts, anonymous: false, greeting: 'mock A1' });
ftp.on('login', ({ username, password }, resolve, reject) => (username === 'bblp' && password === CODE ? resolve({ root: sdDir }) : reject(new Error('530 Login incorrect'))));
ftp.on('client-error', ({ error }) => console.log('[mock-bambu] ftp error', error?.message));
await ftp.listen();
console.log(`[mock-bambu] FTPS on ${ftpPort}`);

const broker = await Aedes.createBroker();
broker.authenticate = (_client, user, pass, cb) => cb(null, user === 'bblp' && pass?.toString() === CODE);
broker.authorizeSubscribe = (_client, sub, cb) => cb(sub.topic === `device/${SERIAL}/report` ? null : new Error('bad topic'), sub);
const publish = (obj) => broker.publish({ topic: `device/${SERIAL}/report`, payload: Buffer.from(JSON.stringify(obj)), qos: 0, retain: false }, () => {});

broker.on('publish', (packet, client) => {
  if (!client || packet.topic !== `device/${SERIAL}/request`) return;
  let msg; try { msg = JSON.parse(packet.payload.toString()); } catch { return; }
  console.log('[mock-bambu] request', JSON.stringify(msg));
  if (msg.pushing?.command === 'pushall') return publish(report(true));
  const cmd = msg.print?.command;
  if (cmd === 'pause') job.state = 'PAUSE';
  if (cmd === 'resume') job.state = 'RUNNING';
  if (cmd === 'stop') job.state = 'FAILED';
  if (cmd === 'project_file') {
    const file = path.join(sdDir, path.basename(String(msg.print.url || '').replace(/^file:\/\/\/sdcard\//, '')));
    if (!fs.existsSync(file)) { console.log('[mock-bambu] project_file: no such file', file); job.state = 'FAILED'; }
    else Object.assign(job, { state: 'RUNNING', percent: 0, layer: 0, name: msg.print.subtask_name || 'job' });
  }
  if (msg.system?.command === 'ledctrl') job.light = msg.system.led_mode;
  publish(report(true));
});

setInterval(() => {
  if (job.state === 'RUNNING') {
    job.percent = Math.min(100, job.percent + 1);
    job.layer = Math.min(job.total, job.layer + 1);
    if (job.percent >= 100) job.state = 'FINISH';
  }
  publish(report(false));
}, 2000);

tls.createServer(tlsOpts, broker.handle).listen(8883, () => console.log('[mock-bambu] MQTT over TLS on 8883'));

// Camera: 80-byte login, then 16-byte header + JPEG per frame.
tls.createServer(tlsOpts, (sock) => {
  let timer;
  sock.once('data', (auth) => {
    const user = auth.subarray(16, 48).toString('ascii').replace(/\0+$/, '');
    const code = auth.subarray(48, 80).toString('ascii').replace(/\0+$/, '');
    if (auth.readUInt32LE(0) !== 0x40 || user !== 'bblp' || code !== CODE) return sock.destroy();
    let i = 0;
    timer = setInterval(() => {
      const f = frames[i++ % frames.length];
      const h = Buffer.alloc(16);
      h.writeUInt32LE(f.length, 0);
      sock.write(Buffer.concat([h, f]));
    }, 500);
  });
  sock.on('close', () => clearInterval(timer));
  sock.on('error', () => clearInterval(timer));
}).listen(6000, () => console.log('[mock-bambu] camera on 6000'));
