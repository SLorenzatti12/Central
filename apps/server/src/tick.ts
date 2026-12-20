import type { Dispatcher } from './dispatcher.js';

/** Arranca el tick periódico; devuelve la función para detenerlo. */
export function startTick(d: Dispatcher, intervalMs = 1000): () => void {
  const h = setInterval(() => void d.runTickOnce(), intervalMs);
  return () => clearInterval(h);
}
