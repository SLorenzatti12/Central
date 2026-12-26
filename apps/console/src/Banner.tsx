import { hhmm } from './time';

export function Banner({ status, since, saved = 0 }: { status: 'connecting' | 'online' | 'offline'; since: number | null; saved?: number }) {
  if (status === 'online' && saved === 0) return null;
  return (
    <div className={`banner ${status}`} role="status">
      {status === 'offline' && <span>Sin conexión{since !== null && ` desde las ${hhmm(new Date(since).toISOString())}`} — reconectando…</span>}
      {status === 'connecting' && <span>Conectando…</span>}
      {saved > 0 && <span>{saved === 1 ? '1 pedido guardado en esta computadora: se manda solo al volver' : `${saved} pedidos guardados en esta computadora: se mandan solos al volver`}</span>}
    </div>
  );
}
