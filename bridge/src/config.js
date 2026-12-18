import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const bridgeDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(bridgeDir, 'data');
fs.mkdirSync(path.join(dataDir, 'models'), { recursive: true });

// The access token protects every API route. If it is not given in the
// environment we create one on first start and keep it in the data folder,
// so it stays the same across restarts.
function loadToken() {
  if (process.env.ACCESS_TOKEN) return process.env.ACCESS_TOKEN.trim();
  const file = path.join(dataDir, 'access-token.txt');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const token = crypto.randomBytes(24).toString('base64url');
  fs.writeFileSync(file, token + '\n', { mode: 0o600 });
  return token;
}

export const config = {
  port: Number(process.env.PORT || 8787),
  host: process.env.HOST || '0.0.0.0',
  printerIp: process.env.PRINTER_IP || '',
  // Override the camera URL if your firmware serves it somewhere else.
  cameraUrl: process.env.CAMERA_URL || '',
  dataDir,
  token: loadToken(),
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 200),
  appDir: process.env.APP_DIR ? path.resolve(process.env.APP_DIR) : path.join(bridgeDir, 'app-web'),
};
