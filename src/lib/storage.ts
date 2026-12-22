const memoryFallback = new Map<string, string>();

export function safeSessionGet(key: string): string | null {
  try {
    const val = sessionStorage.getItem(key);
    if (val !== null) return val;
  } catch {
    // Storage blocked or unavailable
  }
  return memoryFallback.get(key) ?? null;
}

export function safeSessionSet(key: string, value: string): boolean {
  try {
    sessionStorage.setItem(key, value);
    memoryFallback.delete(key);
    return true;
  } catch {
    // QuotaExceededError or blocked storage — keep in-memory fallback for current tab
    try {
      memoryFallback.set(key, value);
    } catch {
      // Ignore unexpected failure
    }
    return false;
  }
}

export function safeSessionRemove(key: string): void {
  memoryFallback.delete(key);
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Ignore blocked storage
  }
}
