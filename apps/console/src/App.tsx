import { useEffect, useState } from 'react';
import { ApiError, Offline, login, session } from './api';
import { Admin, type PickRequest } from './Admin';
import type { LatLon } from '@central/core';
import { Alerts } from './Alerts';
import { Finished } from './Finished';
import { Icon } from './icons';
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
import { useDark } from './theme';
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
      <label className="field"><span>Usuario</span><input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} /></label>
      <label className="field"><span>Contraseña</span><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <button type="submit" className="go">Ingresar</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}

type Tab = 'ops' | 'sanctions' | 'admin';

// decorativo: el número también está en el título de cada tabla
const Count = ({ n, urgent }: { n: number; urgent?: boolean }) => (n > 0 ? <b className={urgent ? 'count urgent' : 'count'} aria-hidden="true">{n}</b> : null);

function Console({ dark, onDark }: { dark: boolean; onDark: () => void }) {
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
  const [tab, setTab] = useState<Tab>('ops');
  const [work, setWork] = useState<'orders' | 'finished' | 'messages'>('orders');
  const [focus, setFocus] = useState<LatLon | null>(null); // objeto nuevo en cada clic: vuelve a centrar aunque sea el mismo punto
  const [mapPick, setMapPick] = useState<((p: LatLon) => boolean) | null>(null);
  const [mapWin, setMapWin] = useState<Window | null>(null);
  const mapAway = !!mapWin && !mapWin.closed; // el reloj redibuja cada segundo: al cerrar esa ventana, el mapa vuelve solo
  const marking = picking || mapPick !== null; // para marcar un punto hace falta el mapa acá, aunque haya otro abierto
  const pending = Object.values(live.orders).filter((o) => o.status === 'manual').length;
  const sanctioned = Object.values(live.sanctions).filter((s) => new Date(s.until) > now).length;
  const go = (t: Tab) => { setTab(t); setPick(null); setPicking(false); setMapPick(null); };
  const requestMapPick: PickRequest = (h) => setMapPick(() => h);
  return (
    <div className="console">
      {status !== 'online' && (
        <div className={`banner ${status}`} role="status">{status === 'offline' ? 'Sin conexión — reconectando…' : 'Conectando…'}</div>
      )}
      <Alerts live={live} now={now} onFocus={(p) => { if (mapAway) { mapWin.postMessage({ focus: p }, window.location.origin); mapWin.focus(); } else setFocus({ ...p }); }} />
      <header className="topbar">
        <h1>Central</h1>
        <nav aria-label="Secciones">
          <button type="button" aria-pressed={tab === 'ops'} onClick={() => go('ops')}>Operación{tab !== 'ops' && <Count n={pending} urgent />}</button>
          <button type="button" aria-pressed={tab === 'sanctions'} onClick={() => go('sanctions')}>Sanciones<Count n={sanctioned} /></button>
          {session()?.role === 'admin' && <button type="button" aria-pressed={tab === 'admin'} onClick={() => go('admin')}>Administración</button>}
        </nav>
        <button type="button" className="theme" aria-pressed={dark} aria-label="Modo oscuro" title={dark ? 'Pasar a modo claro' : 'Pasar a modo oscuro'} onClick={onDark}><Icon name={dark ? 'sun' : 'moon'} /></button>
        <Shift />
      </header>
      <main>
        {(!mapAway || marking) && <div className="map">
          {mapAway
            ? <button type="button" className="open-map" onClick={() => { setPicking(false); setMapPick(null); }}>Cancelar marcado</button>
            : <button type="button" className="open-map" onClick={() => { setFocus(null); setMapWin(window.open('/?mapa', 'central-mapa')); }}>Abrir mapa en otra ventana</button>}
          <MapView live={live} focus={focus} pick={tab === 'ops' ? point : null} dropoff={tab === 'ops' ? dropoff : null} onPick={mapPick ? (p) => { if (!mapPick(p)) setMapPick(null); } : picking ? (p) => { setPick(p); setPicking(false); } : undefined} />
        </div>}
        <aside className="panels">
          {tab === 'sanctions' && <Sanctions live={live} now={now} />}
          {tab === 'admin' && <Admin onPickRequest={requestMapPick} />}
          {/* siempre montado: la alarma, el outbox y los mensajes siguen mientras se administra */}
          <div className="ops" hidden={tab !== 'ops'}>
            <div className="entry">
              <Radio live={live} now={now} online={status === 'online'} />
              <OrderForm pick={pick} onPickRequest={() => { setMapPick(null); setPicking(true); }} onPickClear={() => { setPick(null); setPicking(false); setMapPick(null); }} onPickDropoff={(h) => { setPicking(false); requestMapPick(h); }} online={status === 'online'} onPoint={setPoint} onDropoff={setDropoff} />
            </div>
            <div className="work">
              <div className="seg" role="group" aria-label="Qué ver">
                <button type="button" aria-pressed={work === 'orders'} onClick={() => setWork('orders')}>Pedidos{work !== 'orders' && <Count n={pending} urgent />}</button>
                <button type="button" aria-pressed={work === 'finished'} onClick={() => setWork('finished')}>Finalizados</button>
                <button type="button" aria-pressed={work === 'messages'} onClick={() => setWork('messages')}>Mensajes</button>
              </div>
              {/* siempre montado: no se cierra lo que estaba abierto en la tabla */}
              <div className="pane" hidden={work !== 'orders'}><Orders live={live} now={now} /></div>
              {work === 'finished' && <div className="pane"><Finished live={live} now={now} /></div>}
              <div className="pane" hidden={work !== 'messages'}><Messages live={live} online={status === 'online'} /></div>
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
  const [dark, toggleDark] = useDark();
  useEffect(() => {
    const out = () => setLogged(false);
    window.addEventListener('central:logout', out);
    return () => window.removeEventListener('central:logout', out);
  }, []);
  if (!logged) return <Login onDone={() => setLogged(true)} />;
  return new URLSearchParams(window.location.search).has('mapa') ? <MapOnly /> : <Console dark={dark} onDark={toggleDark} />;
}
