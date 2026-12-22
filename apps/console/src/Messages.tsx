import { useEffect, useRef, useState } from 'react';
import type { MessageView } from '@central/core';
import { api, logout, session } from './api';
import type { Live } from './live';
import { hhmm } from './time';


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

export function Messages({ live, online = true }: { live: Live; online?: boolean }) {
  const [history, setHistory] = useState<MessageView[]>([]);
  const [to, setTo] = useState('all');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [micOff, setMicOff] = useState(typeof MediaRecorder === 'undefined');
  const rec = useRef<MediaRecorder | null>(null);

  useEffect(() => {
    if (!online) return;
    const since = new Date(Date.now() - 12 * 3600_000).toISOString();
    api<MessageView[]>('GET', `/messages?since=${encodeURIComponent(since)}`).then(setHistory, () => {}); // al volver de un corte recupera lo perdido
  }, [online]);

  const all = [...new Map([...history, ...live.messages].map((m) => [m.id, m])).values()].sort((a, b) => a.at.localeCompare(b.at));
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
    if (rec.current) return rec.current.stop();
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // AAC/mp4 when the browser can record it: iPhones can't play webm/opus.
      const type = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) ?? 'audio/webm';
      const r = new MediaRecorder(stream, { mimeType: type });
      const chunks: Blob[] = [];
      r.ondataavailable = (ev) => chunks.push(ev.data);
      r.onstop = () => {
        stream?.getTracks().forEach((t) => t.stop());
        rec.current = null;
        setRecording(false);
        const blob = new Blob(chunks, { type });
        api('POST', `/messages/audio?to=${encodeURIComponent(to)}`, undefined, { rawBody: blob, contentType: type }).then(() => setError(''), () => setError('No se pudo enviar el audio'));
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
        <input aria-label="Mensaje" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" disabled={sending || gone}>Enviar</button>
        <button type="button" disabled={micOff || gone} title={micOff ? 'Micrófono no disponible' : undefined} onClick={() => void toggleRec()}>
          {recording ? 'Detener y enviar' : 'Grabar'}
        </button>
      </form>
      {gone && <p role="status">El móvil se desconectó</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
