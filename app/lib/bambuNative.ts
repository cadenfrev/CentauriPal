// Native pieces for talking to Bambu printers from the phone: TLS sockets,
// and a tiny MJPEG server on 127.0.0.1 so the camera page (a WebView) can
// show the printer's camera like any other stream.
import { Buffer } from 'buffer';
import TcpSocket from 'react-native-tcp-socket';

import type { ByteSocket } from './mqtt';
import { cameraAuth, FrameReader, type SocketFactory } from './bambu';

export const directBambuSupported = true;

export const tlsFactory: SocketFactory = (host, port, onConnect) => {
  const s: any = TcpSocket.connectTLS({ host, port, rejectUnauthorized: false } as any, onConnect);
  return s as ByteSocket;
};

type Viewer = { write: (b: Buffer) => void; destroy: () => void };

class CameraRelay {
  private sock: any = null;
  private viewers = new Set<Viewer>();
  private closeTimer: any;
  last: Buffer | null = null;
  constructor(private ip: string, private accessCode: () => string) {}

  add(v: Viewer) {
    clearTimeout(this.closeTimer);
    this.viewers.add(v);
    if (this.last) this.send(v, this.last);
    if (!this.sock) this.open();
  }
  remove(v: Viewer) {
    this.viewers.delete(v);
    if (!this.viewers.size) this.closeTimer = setTimeout(() => this.close(), 5000);
  }
  private open() {
    const reader = new FrameReader();
    const s: any = TcpSocket.connectTLS({ host: this.ip, port: 6000, rejectUnauthorized: false } as any, () => s.write(cameraAuth(this.accessCode())));
    this.sock = s;
    s.on('data', (d: any) => reader.push(Buffer.isBuffer(d) ? d : Buffer.from(d), (jpeg) => {
      this.last = jpeg;
      this.viewers.forEach((v) => this.send(v, jpeg));
    }));
    const gone = () => {
      if (this.sock !== s) return;
      this.sock = null;
      // Try again while someone is still watching.
      if (this.viewers.size) setTimeout(() => { if (this.viewers.size && !this.sock) this.open(); }, 3000);
    };
    s.on('close', gone);
    s.on('error', gone);
  }
  private send(v: Viewer, jpeg: Buffer) {
    try {
      v.write(Buffer.concat([Buffer.from(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`), jpeg, Buffer.from('\r\n')]));
    } catch { this.remove(v); }
  }
  close() {
    try { this.sock?.destroy(); } catch {}
    this.sock = null;
  }
}

const relays = new Map<string, CameraRelay>();
let server: any = null;
let serverPort: Promise<number> | null = null;

function startServer(): Promise<number> {
  if (serverPort) return serverPort;
  serverPort = new Promise((resolve, reject) => {
    server = TcpSocket.createServer((conn: any) => {
      let head = '';
      let viewer: Viewer | null = null;
      let relay: CameraRelay | undefined;
      conn.on('data', (d: any) => {
        if (viewer) return;
        head += Buffer.isBuffer(d) ? d.toString('latin1') : String(d);
        if (!head.includes('\r\n\r\n')) return;
        const m = head.match(/^GET \/cam\/([\w-]+)/);
        relay = m ? relays.get(m[1]) : undefined;
        if (!relay) { conn.write(Buffer.from('HTTP/1.0 404 Not Found\r\n\r\n')); conn.destroy(); return; }
        conn.write(Buffer.from('HTTP/1.0 200 OK\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Type: multipart/x-mixed-replace; boundary=frame\r\n\r\n'));
        viewer = { write: (b) => conn.write(b), destroy: () => conn.destroy() };
        relay.add(viewer);
      });
      const end = () => { if (viewer && relay) relay.remove(viewer); viewer = null; };
      conn.on('close', end);
      conn.on('error', end);
    });
    server.on('error', (e: any) => { serverPort = null; reject(e); });
    server.listen({ port: 0, host: '127.0.0.1' }, () => resolve(server.address().port));
  });
  return serverPort;
}

// URL the camera page can load for this printer.
export async function bambuCameraUrl(id: string, ip: string, accessCode: () => string) {
  if (!relays.has(id)) relays.set(id, new CameraRelay(ip, accessCode));
  const port = await startServer();
  return `http://127.0.0.1:${port}/cam/${id}`;
}

export function forgetBambuCamera(id: string) {
  relays.get(id)?.close();
  relays.delete(id);
}
