import { spyOn } from 'bun:test';

// stand-in for vitest's vi.stubGlobal('fetch', fn); undone by mock.restore()
export function stubFetch<T>(fn: T): T {
  spyOn(globalThis, 'fetch').mockImplementation(fn as unknown as typeof fetch);
  return fn;
}
