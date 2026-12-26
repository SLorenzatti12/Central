import type { LatLon } from '@central/core';
import { useEffect, useState } from 'react';
import { Banner } from './Banner';
import { MapView } from './MapView';
import { useLive } from './useLive';

// Página "solo mapa" (?mapa): misma app, conexión useLive propia, sin selección de puntos.
export function MapOnly() {
  const { live, status, since } = useLive();
  const [focus, setFocus] = useState<LatLon | null>(null);
  useEffect(() => {
    // "Ver en el mapa" de una alerta, enviado por la consola que abrió esta ventana
    const onMessage = (e: MessageEvent) => { if (e.origin === window.location.origin && e.data?.focus) setFocus(e.data.focus); };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  return (
    <div className="map-only" data-testid="map-only">
      <Banner status={status} since={since} />
      <MapView live={live} focus={focus} />
    </div>
  );
}
