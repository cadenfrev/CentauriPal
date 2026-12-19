// The web app can't open raw TLS sockets, so Bambu printers need the bridge there.
import type { SocketFactory } from './bambu';

export const directBambuSupported = false;
export const tlsFactory: SocketFactory = () => { throw new Error('Bambu printers need the bridge in the web app'); };
export async function bambuCameraUrl(): Promise<string> { throw new Error('Bambu printers need the bridge in the web app'); }
export function forgetBambuCamera() {}
