// The web app (iPhone home screen) can't take Google Play payments; Pro
// bought in the Android app is kept on the computer, so it works here too.
import type { Purchase } from 'expo-iap';

export const PRO_SKU = 'spoolink_pro';
export const billingAvailable = false;
export async function proPrice(): Promise<string | null> { return null; }
export async function buyPro(): Promise<Purchase> { throw new Error('Unlock Spoolink Pro in the Android app. It then works here too.'); }
export async function restorePro(): Promise<Purchase | null> { return null; }
export function closeBilling() {}
