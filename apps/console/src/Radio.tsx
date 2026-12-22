import { useEffect, useRef, useState } from 'react';
import type { MessageView } from '@central/core';
import { api, audioBlobUrl } from './api';
import type { Live } from './live';
import { hhmm } from './time';

const isCall = (m: MessageView): m is MessageView & { audioUrl: string } => m.to === 'operators' && m.audioUrl !== null;

const ago = (at: string, now: Date) => {
  const s = Math.max(0, Math.floor((now.getTime() - Date.parse(at)) / 1000));
  return s < 60 ? `hace ${s} s` : `hace ${Math.floor(s / 60)} min`;
};

/** Cola de reproducción sobre un único elemento de audio. */
function usePlayer() {
  const [audio] = useState(() => new Audio());
  const [blocked, setBlocked] = useState(false);
  const [failed, setFailed] = useState(false);
  const queue = useRef<string[]>([]);
  const turn = useRef(0); // invalida descargas y promesas de un audio ya interrumpido
  const busy = useRef(false);
  const src = useRef<string | null>(null);

  function release() {
    if (!src.current) return;
    audio.pause();
    URL.revokeObjectURL(src.current);
    src.current = null;
  }
  function stop() {
    turn.current++;
    busy.current = false;
    release();
  }
  function advance() {
    stop();
    queue.current.shift();
    void next();
  }
  function fail() {
    setFailed(true);
    advance();
  }
  function start() {
    const t = turn.current;
    audio.play().then(
      () => { if (t === turn.current) setBlocked(false); },
      (e: unknown) => {
        if (t !== turn.current) return;
        if (e instanceof DOMException && e.name === 'NotAllowedError') setBlocked(true); // la cola espera a "Activar sonido"
        else fail();
      },
    );
  }
  async function next() {
    const url = queue.current[0];
    if (!url || busy.current) return;
    busy.current = true;
    const t = turn.current;
    let blob: string;
    try {
      blob = await audioBlobUrl(url);
    } catch {
      if (t === turn.current) fail();
      return;
    }
    if (t !== turn.current) return URL.revokeObjectURL(blob);
    src.current = audio.src = blob;
    audio.onended = () => { if (src.current === blob) advance(); };
    audio.onerror = () => { if (src.current === blob) fail(); };
    start();
  }

  useEffect(() => () => { stop(); queue.current = []; }, []);

  return {
    blocked,
    failed,
    resume: start, // sincrónico: el play() tiene que salir del mismo clic
    enqueue(url: string) {
      queue.current.push(url);
      void next();
    },
    playNow(url: string) {
      const waiting = busy.current && !blocked ? queue.current.slice(1) : queue.current; // la interrumpida no vuelve a sonar sola
      stop();
      setBlocked(false);
      setFailed(false);
      queue.current = [url, ...waiting.filter((u) => u !== url)];
      void next();
    },
  };
}

export function Radio({ live, now, online = true }: { live: Live; now: Date; online?: boolean }) {
  const [history, setHistory] = useState<MessageView[] | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const seen = useRef<Set<string>>(undefined as never);
  seen.current ??= new Set(live.messages.map((m) => m.id));
  const player = usePlayer();

  useEffect(() => {
    if (!online) return;
    const since = new Date(Date.now() - 12 * 3600_000).toISOString();
    api<MessageView[]>('GET', `/messages?since=${encodeURIComponent(since)}`).then(
      (h) => {
        for (const m of h) seen.current.add(m.id); // lo recuperado nunca suena solo
        setHistory(h);
        setHistoryFailed(false);
      },
      () => setHistoryFailed(true),
    );
  }, [online]);

  useEffect(() => {
    for (const m of live.messages.filter(isCall)) {
      if (seen.current.has(m.id)) continue;
      seen.current.add(m.id);
      setPicked(m.from);
      player.enqueue(m.audioUrl);
    }
  }, [live.messages]);

  const calls = [...new Map([...(history ?? []), ...live.messages].map((m) => [m.id, m])).values()]
    .filter(isCall)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 10);
  const last = calls[0];
  const selected = picked ?? last?.from ?? null;
  const name = (driverId: string) => {
    const label = live.moviles[driverId]?.label;
    return label ? `Móvil ${label}` : 'Móvil';
  };

  return (
    <section className="radio">
      <h2>Radio</h2>
      {last ? (
        <p className="radio-last"><strong>{name(last.from)}</strong> <small>{ago(last.at, now)}</small></p>
      ) : (
        !historyFailed && <p role="status">{history ? 'Sin llamadas' : 'Cargando…'}</p>
      )}
      {player.blocked && <button type="button" onClick={player.resume}>Activar sonido</button>}
      {historyFailed && <p className="error" role="alert">No se pudieron cargar las llamadas</p>}
      {player.failed && <p className="error" role="alert">No se pudo reproducir el audio</p>}
      {last && (
        <ul className="radio-list">
          {calls.map((m) => (
            <li key={m.id}>
              <button type="button" aria-pressed={m.from === selected} onClick={() => { setPicked(m.from); player.playNow(m.audioUrl); }}>
                <span>{hhmm(m.at)}</span> <span>{name(m.from)}</span> <span aria-hidden="true">▶</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
