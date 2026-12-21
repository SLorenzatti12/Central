import { useEffect, useState } from 'react';
import { ApiError, Offline, login, session } from './api';
import { Admin, type PickRequest } from './Admin';
import type { LatLon } from '@central/core';
import { MapView } from './MapView';
import { OrderForm } from './OrderForm';
import { Messages } from './Messages';
import { Orders } from './Orders';
import { QueueConfirm } from './QueueConfirm';
import { Sanctions } from './Sanctions';
import { Shift } from './Shift';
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
  const [tab, setTab] = useState<'ops' | 'admin'>('ops');
  const [adminPick, setAdminPick] = useState<((p: LatLon) => boolean) | null>(null);
  const requestAdminPick: PickRequest = (h) => setAdminPick(() => h);
  return (
    <div className="console">
      {status !== 'online' && (
        <div className={`banner ${status}`} role="status">{status === 'offline' ? 'Sin conexión — reconectando…' : 'Conectando…'}</div>
      )}
      <h1>Central</h1>
      <main>
        <div className="map"><MapView live={live} pick={pick} onPick={adminPick ? (p) => { if (!adminPick(p)) setAdminPick(null); } : picking ? (p) => { setPick(p); setPicking(false); } : undefined} /></div>
        <aside className="panels">
          {session()?.role === 'admin' && (
            <nav>
              <button type="button" aria-pressed={tab === 'ops'} onClick={() => { setTab('ops'); setAdminPick(null); }}>Operación</button>
              <button type="button" aria-pressed={tab === 'admin'} onClick={() => setTab('admin')}>Administración</button>
            </nav>
          )}
          {tab === 'admin' ? <Admin onPickRequest={requestAdminPick} /> : <>
          <OrderForm pick={pick} onPickRequest={() => setPicking(true)} onPickClear={() => { setPick(null); setPicking(false); }} online={status === 'online'} />
          <Orders live={live} now={now} />
          <Messages live={live} />
          <Sanctions live={live} now={now} />
          <Shift />
          </>}
        </aside>
      </main>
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
  return <Console />;
}
