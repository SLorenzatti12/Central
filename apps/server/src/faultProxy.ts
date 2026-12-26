import net from 'node:net';

/**
 * Sólo para pruebas: se pone delante de un servicio para provocarle fallas.
 * `cut` corta y rechaza; `hang` deja mudas las conexiones, y las que estaban abiertas quedan mudas aunque después vuelva a `ok`.
 */
export async function faultProxy(port: number, target: number): Promise<{ port: number; mode(m: 'ok' | 'cut' | 'hang'): void; close(): void }> {
  type Pair = { a: net.Socket; b: net.Socket; dead: boolean };
  const pairs = new Set<Pair>();
  let mode: 'ok' | 'cut' | 'hang' = 'ok';
  const server = net.createServer(a => {
    if (mode === 'cut') { a.on('error', () => {}); a.destroy(); return; }
    const p: Pair = { a, b: net.connect(target, '127.0.0.1'), dead: mode === 'hang' };
    pairs.add(p);
    for (const [from, to] of [[p.a, p.b], [p.b, p.a]] as const) {
      from.on('data', d => { if (!p.dead) to.write(d); });
      from.on('error', () => {});
      from.on('close', () => { pairs.delete(p); if (!p.dead) to.destroy(); });
    }
  });
  await new Promise<void>((res, rej) => { server.once('error', rej); server.listen(port, '127.0.0.1', res); });
  return {
    port: (server.address() as net.AddressInfo).port,
    mode(m) {
      mode = m;
      for (const p of pairs) { if (m === 'cut') { p.a.destroy(); p.b.destroy(); } else if (m === 'hang') p.dead = true; }
    },
    close() { server.close(); for (const p of pairs) { p.a.destroy(); p.b.destroy(); } },
  };
}
