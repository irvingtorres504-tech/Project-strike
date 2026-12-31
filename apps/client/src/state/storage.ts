/**
 * Browser storage that never throws. Browsers can block it for a site, and then even
 * reading `localStorage` is an error; values are kept in memory until the page closes instead.
 */
type Where = 'local' | 'session';
const memory = new Map<string, string>();
const area = (w: Where): Storage => (w === 'local' ? localStorage : sessionStorage);

export function read(w: Where, key: string): string | undefined {
  try { return area(w).getItem(key) ?? undefined; } catch { return memory.get(`${w}:${key}`); }
}

export function write(w: Where, key: string, value: string): void {
  try { area(w).setItem(key, value); } catch { memory.set(`${w}:${key}`, value); }
}

export function forget(w: Where, key: string): void {
  memory.delete(`${w}:${key}`);
  try { area(w).removeItem(key); } catch { /* it was only in memory */ }
}
