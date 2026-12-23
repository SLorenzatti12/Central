import { useEffect, useState } from 'react';
import { ApiError, Offline, login, session } from './api';
import { Admin, type PickRequest } from './Admin';
import type { LatLon } from '@central/core';
import { Alerts } from './Alerts';
import { Finished } from './Finished';
import { MapOnly } from './MapOnly';
import { MapView } from './MapView';
import { OrderForm } from './OrderForm';
import { Messages } from './Messages';
import { Orders } from './Orders';
import { QueueConfirm } from './QueueConfirm';
import { Radio } from './Radio';
import { Sanctions } from './Sanctions';
import { Shift } from './Shift';
import { StatusBar } from './StatusBar';
import { useLive } from './useLive';

function Login({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await login(username, password);
      onDone();
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'invalid_credentials'
          ? 'Usuario o contraseña incorrectos'
          : err instanceof Offline
            ? 'Sin conexión'
            : 'No se pudo ingresar',
      );
    }
  }

  return (
    <form className="login" onSubmit={submit}>
      <h1>Central</h1>
      <label>Usuario <input value={username} onChange={(e) => setUsername(e.target.value)} /></label>
      <label>Contraseña <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <button type="submit">Ingresar</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}

function Console() {
  const { live, status, dispatchLocal } = useLive();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const [picking, setPicking] = useState(false);
  const [pick, setPick] = useState<LatLon | null>(null);
  const [point, setPoint] = useState<LatLon | null>(null); // punto elegido en el formulario (mapa, búsqueda o dirección anterior)
  const [dropoff, setDropoff] = useState<LatLon | null>(null);
  const [tab, setTab] = useState<'ops' | 'admin'>('ops');
  const [focus, setFocus] = useState<LatLon | null>(null); // objeto nuevo en cada clic: vuelve a centrar aunque sea el mismo punto
  const [mapPick, setMapPick] = useState<((p: LatLon) => boolean) | null>(null);
  const [mapWin, setMapWin] = useState<Window | null>(null);
  const mapAway = !!mapWin && !mapWin.closed; // el reloj redibuja cada segundo: al cerrar esa ventana, el mapa vuelve solo
  const marking = picking || mapPick !== null; // para marcar un punto hace falta el mapa acá, aunque haya otro abierto
  const go = (t: 'ops' | 'admin') => { setTab(t); setPick(null); setPicking(false); setMapPick(null); };
  const requestMapPick: PickRequest = (h) => setMapPick(() => h);
  return (
    <div className="console">
      {status !== 'online' && (
        <div className={`banner ${status}`} role="status">{status === 'offline' ? 'Sin conexión — reconectando…' : 'Conectando…'}</div>
      )}
      <Alerts live={live} now={now} onFocus={(p) => { if (mapAway) { mapWin.postMessage({ focus: p }, window.location.origin); mapWin.focus(); } else setFocus({ ...p }); }} />
      <h1>Central</h1>
      <main>
        {(!mapAway || marking) && <div className="map">
          {mapAway
            ? <button type="button" className="open-map" onClick={() => { setPicking(false); setMapPick(null); }}>Cancelar marcado</button>
            : <button type="button" className="open-map" onClick={() => { setFocus(null); setMapWin(window.open('/?mapa', 'central-mapa')); }}>Abrir mapa en otra ventana</button>}
          <MapView live={live} focus={focus} pick={tab === 'ops' ? point : null} dropoff={tab === 'ops' ? dropoff : null} onPick={mapPick ? (p) => { if (!mapPick(p)) setMapPick(null); } : picking ? (p) => { setPick(p); setPicking(false); } : undefined} />
        </div>}
        <aside className="panels">
          {session()?.role === 'admin' && (
            <nav>
              <button type="button" aria-pressed={tab === 'ops'} onClick={() => go('ops')}>Operación</button>
              <button type="button" aria-pressed={tab === 'admin'} onClick={() => go('admin')}>Administración</button>
            </nav>
          )}
          {tab === 'admin' && <Admin onPickRequest={requestMapPick} />}
          {/* siempre montado: la alarma, el outbox y los mensajes siguen mientras se administra */}
          <div className="ops" hidden={tab !== 'ops'}>
            <div>
              <Radio live={live} now={now} online={status === 'online'} />
              <OrderForm pick={pick} onPickRequest={() => { setMapPick(null); setPicking(true); }} onPickClear={() => { setPick(null); setPicking(false); setMapPick(null); }} onPickDropoff={(h) => { setPicking(false); requestMapPick(h); }} online={status === 'online'} onPoint={setPoint} onDropoff={setDropoff} />
            </div>
            <div>
              <Orders live={live} now={now} />
              <Finished live={live} now={now} />
              <Messages live={live} online={status === 'online'} />
              <Sanctions live={live} now={now} />
              <Shift />
            </div>
          </div>
        </aside>
      </main>
      <StatusBar live={live} now={now} />
      <QueueConfirm live={live} dispatchLocal={dispatchLocal} />
    </div>
  );
}

export function App() {
  const [logged, setLogged] = useState(session() !== null);
  useEffect(() => {
    const out = () => setLogged(false);
    window.addEventListener('central:logout', out);
    return () => window.removeEventListener('central:logout', out);
  }, []);
  if (!logged) return <Login onDone={() => setLogged(true)} />;
  return new URLSearchParams(window.location.search).has('mapa') ? <MapOnly /> : <Console />;
}
