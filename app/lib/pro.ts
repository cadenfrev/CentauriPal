// Spoolink Pro state, shared by every screen that needs it.
import { useCallback, useEffect, useState } from 'react';

import type { BridgeExtras, License } from './api';
import { restorePro } from './billing';

let cached: License | null = null;
const listeners = new Set<(l: License | null) => void>();
export function setLicense(l: License | null) { cached = l; for (const f of listeners) f(l); }

export function usePro(extras: BridgeExtras | undefined) {
  const [license, set] = useState<License | null>(cached);
  useEffect(() => { listeners.add(set); return () => { listeners.delete(set); }; }, []);
  const refresh = useCallback(async () => {
    if (!extras) return null;
    try {
      let l = await extras.license();
      // Bought on this Google account but the computer doesn't know yet
      // (new computer, reinstall): tell it.
      if (!l.pro) {
        const p = await restorePro().catch(() => null);
        if (p?.purchaseToken) l = await extras.unlockPurchase({ productId: p.productId, purchaseToken: p.purchaseToken, orderId: (p as any).transactionId ?? null });
      }
      setLicense(l);
      return l;
    } catch { return null; } // older computer without Pro: leave things open
  }, [extras]);
  useEffect(() => { refresh(); }, [refresh]);
  return { license, refresh };
}

// May this model be sliced right now (Pro, or the free 3DBenchy try)?
export function canSlice(l: License | null, modelId: string) {
  if (!l) return true;
  return l.pro || (!l.freeTry.used && l.freeTry.modelId === modelId);
}
