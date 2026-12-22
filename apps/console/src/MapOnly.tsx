import { MapView } from './MapView';
import { useLive } from './useLive';

// Página "solo mapa" (?mapa): misma app, conexión useLive propia, sin selección de puntos.
export function MapOnly() {
  const { live } = useLive();
  return <div className="map-only"><MapView live={live} /></div>;
}
