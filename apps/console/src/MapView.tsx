import type { LatLon } from '@central/core';
import L from 'leaflet';
import { Fragment, useEffect, useState } from 'react';
import { CircleMarker, MapContainer, Marker, Polygon, Polyline, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import { api } from './api';
import type { Live } from './live';
import { movilLook, movilTag, type MapTag, type MovilLook } from './movilStatus';

const FILL: Record<MovilLook, string> = { free: '#facc15', no_signal: '#facc15', busy: '#2563eb', offline: '#ffffff' };
const ll = (p: LatLon): [number, number] => [p.lat, p.lon];

const house = (color: string) =>
  L.divIcon({ className: 'order-house', iconSize: [22, 22], iconAnchor: [11, 11], html: `<svg viewBox="0 0 24 24" width="22" height="22" fill="${color}" stroke="#fff" stroke-width="1.5"><path d="M12 2 1 12h3v10h6v-6h4v6h6V12h3z"/></svg>` });
const TAG = 'central.mapTag';
const HOUSE = { manual: house('#16a34a'), other: house('#6b7280') };

function Picker({ onPick }: { onPick: (p: LatLon) => void }) {
  useMapEvents({ click: (e) => onPick({ lat: e.latlng.lat, lon: e.latlng.lng }) });
  return null;
}

function Focus({ to }: { to: LatLon }) {
  const map = useMap();
  useEffect(() => { map.setView(ll(to), 16); }, [map, to]);
  return null;
}

export function MapView({ live, onPick, pick, dropoff, focus }: { live: Live; focus?: LatLon | null; onPick?: (p: LatLon) => void; pick?: LatLon | null; dropoff?: LatLon | null }) {
  const [tag, setTag] = useState<MapTag>(() => (localStorage.getItem(TAG) === 'plate' ? 'plate' : 'number'));
  const pickTag = (t: MapTag) => { localStorage.setItem(TAG, t); setTag(t); };
  const [zone, setZone] = useState<LatLon[]>([]);
  useEffect(() => {
    api<{ centralZone: LatLon[] }>('GET', '/central-zone').then((r) => setZone(r.centralZone), () => {});
  }, []);

  return (
    <>
    <div className="map-tag" role="group" aria-label="Qué mostrar en cada móvil">
      <button type="button" aria-pressed={tag === 'number'} onClick={() => pickTag('number')}>Número</button>
      <button type="button" aria-pressed={tag === 'plate'} onClick={() => pickTag('plate')}>Patente</button>
    </div>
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
              radius={m.alert ? 16 : 9}
              pathOptions={{ fillColor: m.alert ? '#dc2626' : FILL[look], fillOpacity: 1, color: sanctioned ? '#dc2626' : look === 'offline' ? '#9ca3af' : '#374151', weight: sanctioned ? 4 : 1 }}
            >
              <Tooltip permanent direction="bottom" offset={[0, 8]} className="movil-num">{movilTag(m, tag)}</Tooltip>
            </CircleMarker>
            {look === 'no_signal' && <CircleMarker center={pos} radius={3} pathOptions={{ fillColor: '#000', fillOpacity: 1, stroke: false }} interactive={false} />}
          </Fragment>
        );
      })}
      {Object.values(live.orders).map((o) => {
        const from = (o.status === 'assigned' || o.status === 'en_route') && o.driverId ? live.moviles[o.driverId]?.lastFix?.pos : undefined;
        return (
          <Fragment key={o.id}>
            {from && <Polyline positions={[ll(from), ll(o.pickup)]} className="movil-line" pathOptions={{ color: '#2563eb', weight: 2, dashArray: '6 6' }} interactive={false} />}
            <Marker position={ll(o.pickup)} icon={o.status === 'manual' ? HOUSE.manual : HOUSE.other}>
              <Tooltip permanent direction="bottom" offset={[0, 10]} className="order-address">{o.address}</Tooltip>
            </Marker>
          </Fragment>
        );
      })}
      {focus && <Focus to={focus} />}
      {onPick && <Picker onPick={onPick} />}
      {pick && <CircleMarker center={ll(pick)} radius={8} pathOptions={{ fillColor: '#dc2626', fillOpacity: 1, color: '#fff', weight: 2 }} />}
      {dropoff && <CircleMarker center={ll(dropoff)} radius={8} pathOptions={{ fillColor: '#111827', fillOpacity: 1, color: '#fff', weight: 2 }} />}
    </MapContainer>
    </>
  );
}
