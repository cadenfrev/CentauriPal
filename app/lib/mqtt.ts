// A very small MQTT 3.1.1 client: connect, subscribe, publish (QoS 0) and
// keep-alive. Enough to talk to a Bambu Lab printer's built-in broker over
// a TLS socket, without pulling in a full MQTT library that needs Node.
import { Buffer } from 'buffer';

export type ByteSocket = {
  write: (data: Buffer) => void;
  destroy: () => void;
  on: (event: 'data' | 'close' | 'error', fn: (arg?: any) => void) => void;
};

type Handlers = {
  onConnect?: () => void;
  onMessage?: (topic: string, payload: Buffer) => void;
  onClose?: (reason: string) => void;
};

function encodeLength(n: number) {
  const out: number[] = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return Buffer.from(out);
}

const str = (s: string) => {
  const b = Buffer.from(s, 'utf8');
  const len = Buffer.alloc(2);
  len.writeUInt16BE(b.length, 0);
  return Buffer.concat([len, b]);
};

const packet = (type: number, body: Buffer) => Buffer.concat([Buffer.from([type]), encodeLength(body.length), body]);

export function connectPacket({ clientId, username, password, keepalive }: { clientId: string; username?: string; password?: string; keepalive: number }) {
  let flags = 0x02; // clean session
  if (username != null) flags |= 0x80;
  if (password != null) flags |= 0x40;
  const ka = Buffer.alloc(2);
  ka.writeUInt16BE(keepalive, 0);
  const parts = [str('MQTT'), Buffer.from([0x04, flags]), ka, str(clientId)];
  if (username != null) parts.push(str(username));
  if (password != null) parts.push(str(password));
  return packet(0x10, Buffer.concat(parts));
}

export function subscribePacket(id: number, topic: string) {
  const pid = Buffer.alloc(2);
  pid.writeUInt16BE(id, 0);
  return packet(0x82, Buffer.concat([pid, str(topic), Buffer.from([0])]));
}

export function publishPacket(topic: string, payload: string | Buffer) {
  return packet(0x30, Buffer.concat([str(topic), typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload]));
}

export const PINGREQ = Buffer.from([0xc0, 0x00]);
export const DISCONNECT = Buffer.from([0xe0, 0x00]);

// Splits a byte stream into MQTT packets.
export class PacketReader {
  private buf = Buffer.alloc(0);
  push(chunk: Buffer, onPacket: (type: number, flags: number, body: Buffer) => void) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    for (;;) {
      if (this.buf.length < 2) return;
      let mult = 1, len = 0, i = 1, b: number;
      do {
        if (i >= this.buf.length) return;
        b = this.buf[i++];
        len += (b & 0x7f) * mult;
        mult *= 128;
        if (i > 5) throw new Error('Bad MQTT packet length');
      } while (b & 0x80);
      if (this.buf.length < i + len) return;
      const head = this.buf[0];
      const body = this.buf.slice(i, i + len);
      this.buf = this.buf.slice(i + len);
      onPacket(head >> 4, head & 0x0f, Buffer.from(body));
    }
  }
}

const CONNACK_TEXT: Record<number, string> = {
  1: 'The printer refused the protocol version',
  2: 'The printer refused the connection',
  3: 'The printer is not accepting connections',
  4: 'The access code is wrong',
  5: 'The access code is wrong',
};

export class MiniMqtt {
  private reader = new PacketReader();
  private ping: ReturnType<typeof setInterval> | undefined;
  private nextId = 1;
  connected = false;
  private closed = false;

  constructor(private sock: ByteSocket, private opts: { clientId: string; username?: string; password?: string; keepalive?: number }, private h: Handlers) {
    sock.on('data', (d: any) => {
      try {
        this.reader.push(Buffer.isBuffer(d) ? d : Buffer.from(d), (type, flags, body) => this.onPacket(type, flags, body));
      } catch (e: any) { this.close(e.message); }
    });
    sock.on('close', () => this.close('Connection closed'));
    sock.on('error', (e: any) => this.close(e?.message || 'Connection error'));
  }

  // Call once the (TLS) socket is connected.
  start() {
    const keepalive = this.opts.keepalive ?? 30;
    this.sock.write(connectPacket({ ...this.opts, keepalive }));
    this.ping = setInterval(() => { if (this.connected) this.sock.write(PINGREQ); }, keepalive * 1000 * 0.8);
  }

  private onPacket(type: number, flags: number, body: Buffer) {
    if (type === 2) { // CONNACK
      const code = body[1];
      if (code !== 0) return this.close(CONNACK_TEXT[code] || `Refused (${code})`);
      this.connected = true;
      this.h.onConnect?.();
    } else if (type === 3) { // PUBLISH
      const tlen = body.readUInt16BE(0);
      const topic = body.slice(2, 2 + tlen).toString('utf8');
      const qos = (flags >> 1) & 3;
      const start = 2 + tlen + (qos > 0 ? 2 : 0);
      if (qos === 1) this.sock.write(Buffer.from([0x40, 0x02, body[2 + tlen], body[3 + tlen]])); // PUBACK
      this.h.onMessage?.(topic, body.slice(start));
    }
  }

  subscribe(topic: string) { this.sock.write(subscribePacket(this.nextId++ & 0xffff || 1, topic)); }
  publish(topic: string, payload: string) { this.sock.write(publishPacket(topic, payload)); }

  close(reason = 'Closed') {
    if (this.closed) return;
    this.closed = true;
    this.connected = false;
    clearInterval(this.ping);
    try { this.sock.write(DISCONNECT); } catch {}
    try { this.sock.destroy(); } catch {}
    this.h.onClose?.(reason);
  }
}
