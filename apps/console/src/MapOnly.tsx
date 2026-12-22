import { MapView } from './MapView';
import { useLive } from './useLive';

// Página "solo mapa" (?mapa): misma app, conexión useLive propia, sin selección de puntos.
export function MapOnly() {
  const { live, status } = useLive();
  return (
    <div className="map-only" data-testid="map-only">
      {status !== 'online' && (
        <div className={`banner ${status}`} role="status">{status === 'offline' ? 'Sin conexión — reconectando…' : 'Conectando…'}</div>
      )}
      <MapView live={live} />
    </div>
  );
}
