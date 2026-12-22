// Google Play billing for the one-time Spoolink Pro unlock.
import { Platform } from 'react-native';
import {
  endConnection, fetchProducts, finishTransaction, getAvailablePurchases, initConnection,
  purchaseErrorListener, purchaseUpdatedListener, requestPurchase, type Purchase,
} from 'expo-iap';

export const PRO_SKU = 'spoolink_pro';
export const billingAvailable = Platform.OS === 'android';

let connected: Promise<boolean> | null = null;
function connect() {
  if (!connected) connected = initConnection().then(() => true).catch(() => { connected = null; return false; });
  return connected;
}

export async function proPrice(): Promise<string | null> {
  if (!(await connect())) return null;
  try {
    const list: any[] = (await fetchProducts({ skus: [PRO_SKU], type: 'in-app' })) as any[];
    return list?.[0]?.displayPrice ?? null;
  } catch { return null; }
}

const owned = (p: Purchase) => p.productId === PRO_SKU && p.purchaseState === 'purchased' && !!p.purchaseToken;

// Starts the Play purchase sheet and resolves with the finished purchase.
export async function buyPro(): Promise<Purchase> {
  if (!(await connect())) throw new Error('Google Play is not available. Install Spoolink from Google Play to unlock Pro.');
  return new Promise<Purchase>((resolve, reject) => {
    const done = () => { ok.remove(); bad.remove(); };
    const ok = purchaseUpdatedListener(async (p) => {
      if (p.productId !== PRO_SKU) return;
      if (p.purchaseState === 'pending') { done(); reject(new Error('Your payment is pending. Pro unlocks as soon as Google Play confirms it.')); return; }
      if (!owned(p)) return;
      done();
      try { await finishTransaction({ purchase: p, isConsumable: false }); } catch { /* Play retries */ }
      resolve(p);
    });
    const bad = purchaseErrorListener((e: any) => {
      done();
      if (e?.code === 'user-cancelled') reject(Object.assign(new Error('Cancelled'), { cancelled: true }));
      else if (e?.code === 'already-owned') restorePro().then((p) => (p ? resolve(p) : reject(new Error('You already own Pro. Tap Restore purchase.')))).catch(reject);
      else reject(new Error(e?.message || 'The purchase did not go through.'));
    });
    requestPurchase({ request: { google: { skus: [PRO_SKU] } }, type: 'in-app' } as any).catch((e: any) => { done(); reject(new Error(e?.message || 'Could not open Google Play.')); });
  });
}

// Finds an earlier Pro purchase on this Google account.
export async function restorePro(): Promise<Purchase | null> {
  if (!(await connect())) return null;
  const list = await getAvailablePurchases();
  const p = (list || []).find(owned) || null;
  if (p) { try { await finishTransaction({ purchase: p, isConsumable: false }); } catch { /* already done */ } }
  return p;
}

export function closeBilling() { if (connected) { endConnection().catch(() => {}); connected = null; } }
