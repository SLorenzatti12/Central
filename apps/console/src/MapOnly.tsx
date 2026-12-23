import type { LatLon } from '@central/core';
import { useEffect, useState } from 'react';
import { MapView } from './MapView';
import { useLive } from './useLive';

// Página "solo mapa" (?mapa): misma app, conexión useLive propia, sin selección de puntos.
export function MapOnly() {
  const { live, status } = useLive();
  const [focus, setFocus] = useState<LatLon | null>(null);
  useEffect(() => {
    // "Ver en el mapa" de una alerta, enviado por la consola que abrió esta ventana
    const onMessage = (e: MessageEvent) => { if (e.origin === window.location.origin && e.data?.focus) setFocus(e.data.focus); };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  return (
    <div className="map-only" data-testid="map-only">
      {status !== 'online' && (
        <div className={`banner ${status}`} role="status">{status === 'offline' ? 'Sin conexión — reconectando…' : 'Conectando…'}</div>
      )}
      <MapView live={live} focus={focus} />
    </div>
  );
}
