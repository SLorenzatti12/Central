import type { LatLon } from '@central/core';
import { Fragment, useEffect, useState } from 'react';
import { CircleMarker, MapContainer, Polygon, TileLayer, Tooltip, useMapEvents } from 'react-leaflet';
import { api } from './api';
import type { Live } from './live';
import { movilLook, movilShort, type MovilLook } from './movilStatus';

const FILL: Record<MovilLook, string> = { free: '#facc15', no_signal: '#facc15', busy: '#2563eb', offline: '#ffffff' };
const ll = (p: LatLon): [number, number] => [p.lat, p.lon];

function Picker({ onPick }: { onPick: (p: LatLon) => void }) {
  useMapEvents({ click: (e) => onPick({ lat: e.latlng.lat, lon: e.latlng.lng }) });
  return null;
}

export function MapView({ live, onPick, pick }: { live: Live; onPick?: (p: LatLon) => void; pick?: LatLon | null }) {
  const [zone, setZone] = useState<LatLon[]>([]);
  useEffect(() => {
    api<{ centralZone: LatLon[] }>('GET', '/central-zone').then((r) => setZone(r.centralZone), () => {});
  }, []);

  return (
    <MapContainer center={[-31.43, -62.08]} zoom={14} style={{ height: '100%', width: '100%' }}>
      <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="© OpenStreetMap" />
      {zone.length > 0 && <Polygon positions={zone.map(ll)} pathOptions={{ color: '#6b7280', weight: 2, fillOpacity: 0.05 }} />}
      {Object.values(live.moviles).map((m) => {
        if (!m.lastFix) return null;
        const { look, sanctioned } = movilLook(m);
        const pos = ll(m.lastFix.pos);
        return (
          <Fragment key={m.driverId}>
            <CircleMarker
              center={pos}
              radius={9}
              pathOptions={{ fillColor: FILL[look], fillOpacity: 1, color: sanctioned ? '#dc2626' : look === 'offline' ? '#9ca3af' : '#374151', weight: sanctioned ? 4 : 1 }}
            >
              <Tooltip permanent direction="bottom" offset={[0, 8]} className="movil-num">{movilShort(m.label)}</Tooltip>
            </CircleMarker>
            {look === 'no_signal' && <CircleMarker center={pos} radius={3} pathOptions={{ fillColor: '#000', fillOpacity: 1, stroke: false }} interactive={false} />}
          </Fragment>
        );
      })}
      {Object.values(live.orders).map((o) => (
        <CircleMarker key={o.id} center={ll(o.pickup)} radius={7} pathOptions={{ fillColor: o.status === 'manual' ? '#16a34a' : '#6b7280', fillOpacity: 1, color: '#fff', weight: 2 }}>
          <Tooltip>{o.address}</Tooltip>
        </CircleMarker>
      ))}
      {onPick && <Picker onPick={onPick} />}
      {pick && <CircleMarker center={ll(pick)} radius={8} pathOptions={{ fillColor: '#dc2626', fillOpacity: 1, color: '#fff', weight: 2 }} />}
    </MapContainer>
  );
}
