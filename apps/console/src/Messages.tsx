import { useEffect, useRef, useState } from 'react';
import type { MessageView } from '@central/core';
import { api, logout, session } from './api';
import type { Live } from './live';

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });

function Audio({ url }: { url: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);
  async function load() {
    setFailed(false);
    try {
      // <audio src> no manda el bearer: se baja con fetch y se reproduce desde un blob.
      const res = await fetch(`/api${url}`, { headers: { Authorization: `Bearer ${session()?.token}` } });
      if (res.status === 401) logout();
      if (!res.ok) throw new Error(String(res.status));
      setSrc(URL.createObjectURL(await res.blob()));
    } catch {
      setFailed(true);
    }
  }
  if (src) return <audio controls autoPlay src={src} />;
  return <button type="button" onClick={() => void load()}>{failed ? 'Reintentar' : '▶ Escuchar'}</button>;
}

export function Messages({ live }: { live: Live }) {
  const [history, setHistory] = useState<MessageView[]>([]);
  const [to, setTo] = useState('all');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [micOff, setMicOff] = useState(typeof MediaRecorder === 'undefined');
  const rec = useRef<MediaRecorder | null>(null);

  useEffect(() => {
    const since = new Date(Date.now() - 12 * 3600_000).toISOString();
    api<MessageView[]>('GET', `/messages?since=${encodeURIComponent(since)}`).then(setHistory, () => {});
  }, []);

  const all = [...new Map([...history, ...live.messages].map((m) => [m.id, m])).values()].sort((a, b) => a.at.localeCompare(b.at));
  const target = to === 'all' || live.moviles[to]?.connected ? to : 'all'; // el elegido se desconectó: no mandar a ciegas
  const who = (from: string) => live.moviles[from]?.label ?? 'Central';

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    try {
      await api('POST', '/messages', { to: target, text: text.trim() });
      setText('');
      setError('');
    } catch {
      setError('No se pudo enviar');
    } finally {
      setSending(false);
    }
  }

  async function toggleRec() {
    if (rec.current) return rec.current.stop();
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream, { mimeType: 'audio/webm' });
      const chunks: Blob[] = [];
      r.ondataavailable = (ev) => chunks.push(ev.data);
      r.onstop = () => {
        stream?.getTracks().forEach((t) => t.stop());
        rec.current = null;
        setRecording(false);
        const blob = new Blob(chunks, { type: 'audio/webm' });
        api('POST', `/messages/audio?to=${encodeURIComponent(target)}`, undefined, { rawBody: blob, contentType: 'audio/webm' }).then(() => setError(''), () => setError('No se pudo enviar el audio'));
      };
      rec.current = r;
      r.start();
      setRecording(true);
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      setMicOff(true);
    }
  }

  return (
    <section className="messages">
      <h2>Mensajes</h2>
      <ul>
        {all.map((m) => (
          <li key={m.id}>
            <strong>{who(m.from)}</strong> <small>{hhmm(m.at)}</small> {m.text}
            {m.audioUrl && <Audio url={m.audioUrl} />}
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => void send(e)}>
        <select aria-label="Destinatario" value={target} onChange={(e) => setTo(e.target.value)}>
          <option value="all">Todos</option>
          {Object.values(live.moviles).filter((m) => m.connected).map((m) => <option key={m.driverId} value={m.driverId}>{m.label}</option>)}
        </select>
        <input aria-label="Mensaje" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" disabled={sending}>Enviar</button>
        <button type="button" disabled={micOff} title={micOff ? 'Micrófono no disponible' : undefined} onClick={() => void toggleRec()}>
          {recording ? 'Detener y enviar' : 'Grabar'}
        </button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
