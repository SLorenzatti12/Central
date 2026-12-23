import { useEffect, useRef, useState } from 'react';
import type { MessageView } from '@central/core';
import { api, audioBlobUrl } from './api';
import type { Live } from './live';
import { canRecord, startRecording } from './record';
import { hhmm } from './time';


function Audio({ url }: { url: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);
  async function load() {
    setFailed(false);
    try {
      setSrc(await audioBlobUrl(url));
    } catch {
      setFailed(true);
    }
  }
  if (src) return <audio controls autoPlay src={src} />;
  return <button type="button" onClick={() => void load()}>{failed ? 'Reintentar' : '▶ Escuchar'}</button>;
}

export function Messages({ live, online = true }: { live: Live; online?: boolean }) {
  const [history, setHistory] = useState<MessageView[]>([]);
  const [to, setTo] = useState('all');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [micOff, setMicOff] = useState(!canRecord());
  const rec = useRef<{ recording: Awaited<ReturnType<typeof startRecording>>; to: string } | null>(null);

  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!online) return;
    const since = new Date(Date.now() - 12 * 3600_000).toISOString();
    api<MessageView[]>('GET', `/messages?since=${encodeURIComponent(since)}`).then(setHistory, () => {}); // al volver de un corte recupera lo perdido
  }, [online]);

  const all = [...new Map([...history, ...live.messages].map((m) => [m.id, m])).values()].sort((a, b) => a.at.localeCompare(b.at));
  useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [all.length]);
  const gone = to !== 'all' && !live.moviles[to]?.connected; // un privado nunca pasa a ser para todos
  const who = (m: MessageView) => live.moviles[m.from]?.label ?? (m.to === 'operators' ? 'Móvil' : 'Central');

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || sending || gone) return;
    setSending(true);
    try {
      await api('POST', '/messages', { to, text: text.trim() });
      setText('');
      setError('');
    } catch {
      setError('No se pudo enviar');
    } finally {
      setSending(false);
    }
  }

  async function toggleRec() {
    const current = rec.current;
    if (current) {
      rec.current = null;
      const { blob, type } = await current.recording.stop();
      setRecording(false);
      api('POST', `/messages/audio?to=${encodeURIComponent(current.to)}`, undefined, { rawBody: blob, contentType: type }).then(() => setError(''), () => setError('No se pudo enviar el audio'));
      return;
    }
    try {
      rec.current = { recording: await startRecording(), to }; // el destinatario es el elegido al empezar a grabar
      setRecording(true);
    } catch {
      setMicOff(true);
    }
  }

  return (
    <section className="messages" aria-label="Mensajes">
      {all.length === 0 && <p className="empty">Sin mensajes en este turno</p>}
      <ul ref={list}>
        {all.map((m) => (
          <li key={m.id}>
            <strong>{who(m)}</strong> <small>{hhmm(m.at)}</small> {m.text}
            {m.audioUrl && <Audio url={m.audioUrl} />}
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => void send(e)}>
        <select aria-label="Destinatario" value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="all">Todos</option>
          {Object.values(live.moviles).filter((m) => m.connected).map((m) => <option key={m.driverId} value={m.driverId}>{m.label}</option>)}
          {gone && <option value={to}>{live.moviles[to]?.label ?? 'Móvil'}</option>}
        </select>
        <input aria-label="Mensaje" placeholder="Escribí un mensaje" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="go" disabled={sending || gone}>Enviar</button>
        <button type="button" disabled={micOff || gone} title={micOff ? 'Micrófono no disponible' : undefined} onClick={() => void toggleRec()}>
          {recording ? 'Detener y enviar' : 'Grabar'}
        </button>
      </form>
      {gone && <p role="status">El móvil se desconectó</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
