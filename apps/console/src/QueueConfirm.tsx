import { useEffect, useState } from 'react';
import { api } from './api';
import { clearQueueConfirm, type Live } from './live';

export function QueueConfirm({ live, dispatchLocal }: { live: Live; dispatchLocal: (fn: (s: Live) => Live) => void }) {
  const q = live.queueConfirm;
  const stale = q !== null && !(q.orderId in live.orders); // el snapshot de una reconexión pudo cerrar el pedido
  const [error, setError] = useState('');
  useEffect(() => {
    if (stale) dispatchLocal(clearQueueConfirm);
  }, [stale, dispatchLocal]);
  if (!q || stale) return null;

  async function answer(present: boolean) {
    try {
      await api('POST', `/orders/${q!.orderId}/queue-confirm`, { driverId: q!.driverId, present });
      dispatchLocal(clearQueueConfirm);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'error');
    }
  }

  return (
    <div className="modal" role="dialog" aria-modal="true">
      <p>¿El móvil {live.moviles[q.driverId]?.label ?? q.driverId} sigue en la central?</p>
      <button onClick={() => void answer(true)}>Sí</button>
      <button onClick={() => void answer(false)}>No</button>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
