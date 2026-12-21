import { useEffect, useState } from 'react';
import { ApiError, Offline, login, session } from './api';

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

export function App() {
  const [logged, setLogged] = useState(session() !== null);
  useEffect(() => {
    const out = () => setLogged(false);
    window.addEventListener('central:logout', out);
    return () => window.removeEventListener('central:logout', out);
  }, []);
  if (!logged) return <Login onDone={() => setLogged(true)} />;
  return <h1>Central</h1>; // placeholder: la consola real llega en tareas siguientes
}
