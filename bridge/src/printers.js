// The list of printers the bridge talks to, kept in data/printers.json.
// Access codes stay in that file and are never sent back to the app.
import fs from 'node:fs';
import { replaceFile } from './safeFile.js';
import path from 'node:path';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import { ElegooDriver } from './drivers/elegoo.js';
import { BambuDriver } from './drivers/bambu.js';
import { discover as discoverElegoo } from './sdcp.js';

export const BRANDS = {
  elegoo: { label: 'Elegoo', models: ['Centauri Carbon'] },
  bambu: { label: 'Bambu Lab', models: ['A1', 'A1 mini', 'P1S', 'P1P', 'X1C', 'X1E', 'X1', 'H2D', 'H2S', 'P2S'] },
};

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);
const IPV4 = /^(\d{1,3})(\.\d{1,3}){3}$/;
const HOST = /^[a-z0-9.-]{1,253}$/i;

function validate(input, prev = {}) {
  const out = { ...prev };
  if (input.brand !== undefined) {
    if (!BRANDS[input.brand]) throw Object.assign(new Error('Unknown printer brand'), { status: 400 });
    out.brand = input.brand;
  }
  if (input.name !== undefined) out.name = clean(input.name, 60);
  if (input.ip !== undefined) {
    const ip = clean(input.ip, 253);
    if (!IPV4.test(ip) && !HOST.test(ip)) throw Object.assign(new Error('Enter the printer\'s IP address, like 192.168.1.50'), { status: 400 });
    out.ip = ip;
  }
  if (input.model !== undefined) out.model = clean(input.model, 40);
  if (input.serial !== undefined) out.serial = clean(input.serial, 40).toUpperCase();
  if (input.accessCode !== undefined && input.accessCode !== '') out.accessCode = clean(input.accessCode, 40);
  if (input.cameraUrl !== undefined) out.cameraUrl = clean(input.cameraUrl, 500);
  // Ports are only changed for testing against the mock printers.
  for (const k of ['uploadPort', 'ftpPort']) {
    if (input[k] !== undefined) { const n = Number(input[k]); if (Number.isInteger(n) && n > 0 && n < 65536) out[k] = n; else delete out[k]; }
  }
  if (!out.brand) throw Object.assign(new Error('Pick a brand'), { status: 400 });
  if (!out.ip) throw Object.assign(new Error('The printer\'s IP address is required'), { status: 400 });
  if (out.brand === 'bambu') {
    if (!out.serial) throw Object.assign(new Error('Bambu printers need their serial number'), { status: 400 });
    if (!out.accessCode) throw Object.assign(new Error('Bambu printers need the LAN access code'), { status: 400 });
  }
  if (!out.name) out.name = out.brand === 'bambu' ? `Bambu Lab ${out.model || 'A1'}` : 'Centauri Carbon';
  return out;
}

// What the app gets to see. No access code.
export function publicPrinter(p) {
  return {
    id: p.id,
    brand: p.brand,
    name: p.name,
    model: p.model || (p.brand === 'bambu' ? 'A1' : 'Centauri Carbon'),
    ip: p.ip,
    serial: p.serial ? `…${p.serial.slice(-4)}` : null,
    hasAccessCode: !!p.accessCode,
    capabilities: p.brand === 'bambu'
      ? { history: 'bridge', files: false, startPrint: false, controlsNeedDevMode: true }
      : { history: 'printer', files: true, startPrint: true, controlsNeedDevMode: false },
  };
}

export class PrinterRegistry extends EventEmitter {
  constructor({ dataDir, log }) {
    super();
    this.dataDir = dataDir;
    this.log = log;
    this.file = path.join(dataDir, 'printers.json');
    this.list = [];
    this.drivers = new Map();
    if (fs.existsSync(this.file)) {
      try { this.list = JSON.parse(fs.readFileSync(this.file, 'utf8')).printers || []; } catch (e) {
        fs.copyFileSync(this.file, this.file + '.broken-' + Date.now());
      }
    }
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ printers: this.list }, null, 2), { mode: 0o600 });
    replaceFile(tmp, this.file);
  }

  startAll() { for (const p of this.list) this.startDriver(p); }
  stopAll() { for (const d of this.drivers.values()) d.stop(); this.drivers.clear(); }

  startDriver(p) {
    const Driver = p.brand === 'bambu' ? BambuDriver : ElegooDriver;
    const d = new Driver(p, { log: this.log, dataDir: this.dataDir });
    d.on('status', () => this.emit('status', p.id));
    this.drivers.set(p.id, d);
    d.start();
  }

  first() { return this.list[0] || null; }
  get(id) { return this.list.find((p) => p.id === id) || null; }
  driver(id) { return this.drivers.get(id) || null; }

  add(input) {
    const p = { id: crypto.randomUUID().slice(0, 8), ...validate(input), addedAt: new Date().toISOString() };
    this.list.push(p);
    this.save();
    this.startDriver(p);
    this.emit('status', p.id);
    return p;
  }

  update(id, input) {
    const prev = this.get(id);
    if (!prev) return null;
    const { brand, ...rest } = input; // brand can't change; remove and re-add instead
    const next = { ...validate(rest, prev), id };
    Object.assign(prev, next);
    this.save();
    this.drivers.get(id)?.stop();
    this.startDriver(prev);
    this.emit('status', id);
    return prev;
  }

  remove(id) {
    const before = this.list.length;
    this.list = this.list.filter((p) => p.id !== id);
    if (this.list.length === before) return false;
    this.drivers.get(id)?.stop();
    this.drivers.delete(id);
    this.save();
    this.emit('status', id);
    return true;
  }

  move(id, toIndex) {
    const i = this.list.findIndex((p) => p.id === id);
    if (i < 0) return false;
    const [p] = this.list.splice(i, 1);
    this.list.splice(Math.max(0, Math.min(this.list.length, toIndex)), 0, p);
    this.save();
    return true;
  }

  status(id) {
    const p = this.get(id);
    const d = this.driver(id);
    if (!p || !d) return null;
    return { ...d.status(), id: p.id, brand: p.brand, name: p.name };
  }

  statuses() { return this.list.map((p) => this.status(p.id)).filter(Boolean); }
}

// Bambu printers announce themselves with SSDP NOTIFY packets on UDP 2021.
export function discoverBambu(timeoutMs = 6000) {
  return new Promise((resolve) => {
    const found = new Map();
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const finish = () => { try { sock.close(); } catch {} resolve([...found.values()]); };
    sock.on('message', (msg, rinfo) => {
      const text = msg.toString();
      if (!/bambu/i.test(text)) return;
      const h = {};
      for (const line of text.split(/\r?\n/)) {
        const m = line.match(/^([^:]+):\s*(.*)$/);
        if (m) h[m[1].trim().toLowerCase()] = m[2].trim();
      }
      const serial = h.usn || '';
      found.set(serial || rinfo.address, {
        brand: 'bambu',
        ip: h.location || rinfo.address,
        serial,
        name: h['devname.bambu.com'] || 'Bambu Lab printer',
        model: { N2S: 'A1', N1: 'A1 mini', C11: 'P1P', C12: 'P1S', C13: 'X1E', BL_P001: 'X1C' }[h['devmodel.bambu.com']] || h['devmodel.bambu.com'] || '',
      });
    });
    sock.on('error', () => finish());
    sock.bind(2021, () => { try { sock.addMembership('239.255.255.250'); } catch {} });
    setTimeout(finish, timeoutMs);
  });
}

export async function discoverAll() {
  const [elegoo, bambu] = await Promise.all([
    discoverElegoo().catch(() => []),
    discoverBambu().catch(() => []),
  ]);
  return [
    ...elegoo.map((p) => ({ brand: 'elegoo', ip: p.ip, name: p.name || 'Centauri Carbon', model: p.model || 'Centauri Carbon', serial: '' })),
    ...bambu,
  ];
}
