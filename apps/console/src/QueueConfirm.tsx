import { useEffect, useState } from 'react';
import { ApiError, api, errorText } from './api';
import { clearQueueConfirm, type Live } from './live';

export function QueueConfirm({ live, dispatchLocal }: { live: Live; dispatchLocal: (fn: (s: Live) => Live) => void }) {
  const q = live.queueConfirm;
  const stale = q !== null && live.orders[q.orderId]?.status !== 'pending'; // ya no está pendiente (snapshot, despacho manual, cancelación…)
  const [error, setError] = useState('');
  useEffect(() => {
    if (stale) dispatchLocal(clearQueueConfirm);
  }, [stale, dispatchLocal]);
  if (!q || stale) return null;

  async function answer(present: boolean) {
    setError('');
    try {
      await api('POST', `/orders/${q!.orderId}/queue-confirm`, { driverId: q!.driverId, present });
      dispatchLocal(clearQueueConfirm);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 409)) return dispatchLocal(clearQueueConfirm); // el pedido ya no espera confirmación
      setError(errorText(e));
    }
  }

  return (
    <div className="modal" role="dialog" aria-modal="true">
      <p>¿El móvil {live.moviles[q.driverId]?.label ?? q.driverId} sigue en la central?</p>
      <button className="go" onClick={() => void answer(true)}>Sí</button>
      <button onClick={() => void answer(false)}>No</button>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
