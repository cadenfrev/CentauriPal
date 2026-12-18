export async function loadValue(key: string): Promise<string | null> {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export async function saveValue(key: string, value: string | null): Promise<void> {
  if (value == null) globalThis.localStorage?.removeItem(key);
  else globalThis.localStorage?.setItem(key, value);
}
