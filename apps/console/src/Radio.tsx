import { useEffect, useRef, useState } from 'react';
import type { MessageView } from '@central/core';
import { api, audioBlobUrl } from './api';
import { Icon } from './icons';
import type { Live } from './live';
import { canRecord, startRecording } from './record';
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
  const paused = useRef(false);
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
      () => {
        if (t !== turn.current) return;
        setBlocked(false);
        setFailed(false);
      },
      (e: unknown) => {
        if (t !== turn.current) return;
        if (e instanceof DOMException && e.name === 'NotAllowedError') setBlocked(true); // la cola espera a "Activar sonido"
        else fail();
      },
    );
  }
  async function next() {
    const url = queue.current[0];
    if (!url || busy.current || paused.current) return;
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
    if (paused.current) { // se apretó Hablar durante la descarga: queda en la cola
      busy.current = false;
      return URL.revokeObjectURL(blob);
    }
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
    /** En pausa no arranca ningún audio nuevo; el que ya suena sigue. */
    setPaused(on: boolean) {
      paused.current = on;
      if (!on) void next();
    },
    enqueue(url: string) {
      queue.current.push(url);
      void next();
    },
    playNow(url: string) {
      const waiting = src.current && !blocked ? queue.current.slice(1) : queue.current; // la interrumpida no vuelve a sonar sola; la que aún se descarga, sí
      stop();
      setBlocked(false);
      setFailed(false);
      queue.current = [url, ...waiting.filter((u) => u !== url)];
      void next();
    },
  };
}

type Hold = { to: string; recording?: Awaited<ReturnType<typeof startRecording>> };

/** Mantener apretado: graba, y al soltar manda al destinatario que había al apretar. */
function useTalk(to: string | null) {
  const [phase, setPhase] = useState<'idle' | 'starting' | 'recording' | 'sending'>('idle');
  const [micOff, setMicOff] = useState(!canRecord());
  const [failed, setFailed] = useState(false);
  const hold = useRef<Hold | null>(null);

  useEffect(() => () => { hold.current?.recording?.cancel(); hold.current = null; }, []);

  async function press() {
    if (!to || hold.current || phase === 'sending') return;
    const h: Hold = { to };
    hold.current = h;
    setFailed(false);
    setPhase('starting');
    try {
      const recording = await startRecording();
      if (hold.current !== h) return recording.cancel(); // se soltó antes de que arrancara el micrófono
      h.recording = recording;
      setPhase('recording');
    } catch {
      hold.current = null;
      setMicOff(true);
      setPhase('idle');
    }
  }

  async function release() {
    const h = hold.current;
    if (!h) return;
    hold.current = null;
    if (!h.recording) return setPhase('idle');
    setPhase('sending');
    try {
      const { blob, type } = await h.recording.stop();
      await api('POST', `/messages/audio?to=${encodeURIComponent(h.to)}`, undefined, { rawBody: blob, contentType: type });
    } catch {
      setFailed(true);
    }
    setPhase('idle');
  }

  return { phase, micOff, failed, press, release, to: hold.current?.to ?? null };
}

export function Radio({ live, now, online = true }: { live: Live; now: Date; online?: boolean }) {
  const [history, setHistory] = useState<MessageView[] | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [picked, setPicked] = useState<{ from: string; at: string } | null>(null); // at: la llamada más nueva al elegir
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
      player.enqueue(m.audioUrl);
    }
  }, [live.messages]);

  const calls = [...new Map([...(history ?? []), ...live.messages].map((m) => [m.id, m])).values()]
    .filter(isCall)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 10);
  const last = calls[0];
  // una llamada posterior a la elección vuelve a mandar al último que llamó
  const selected = picked && (!last || last.at <= picked.at) ? picked.from : (last?.from ?? null);
  const talk = useTalk(selected);
  useEffect(() => player.setPaused(talk.phase !== 'idle'), [talk.phase]);
  // con el botón apretado no se deshabilita: se perdería el soltar
  const talkOff = talk.phase === 'sending' || (talk.phase === 'idle' && (talk.micOff || !selected || !live.moviles[selected]?.connected));
  const isTalkKey = (key: string) => key === ' ' || key === 'Enter';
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
      <button
        type="button"
        className="radio-talk"
        disabled={talkOff}
        title={talk.micOff ? 'Micrófono no disponible' : undefined}
        onPointerDown={(e) => { if (!e.button) void talk.press(); /* sólo el botón principal */ }}
        onPointerUp={() => void talk.release()}
        onPointerLeave={() => void talk.release()}
        onKeyDown={(e) => { if (isTalkKey(e.key)) { e.preventDefault(); if (!e.repeat) void talk.press(); } }}
        onKeyUp={(e) => { if (isTalkKey(e.key)) void talk.release(); }}
        onBlur={() => void talk.release()}
      >
        <Icon name="mic" />
        <span>{talk.phase === 'recording' && talk.to
          ? `Soltá para enviar a ${name(talk.to)}`
          : selected ? `Hablar a ${name(selected)}` : 'Mantener para hablar'}</span>
      </button>
      {talk.failed && <p className="error" role="alert">No se pudo enviar el audio</p>}
      {player.blocked && <button type="button" onClick={player.resume}>Activar sonido</button>}
      {historyFailed && <p className="error" role="alert">No se pudieron cargar las llamadas</p>}
      {player.failed && <p className="error" role="alert">No se pudo reproducir el audio</p>}
      {last && (
        <ul className="radio-list">
          {calls.map((m) => (
            <li key={m.id}>
              <button type="button" aria-pressed={m.from === selected} onClick={() => { setPicked({ from: m.from, at: last.at }); player.playNow(m.audioUrl); }}>
                <span>{hhmm(m.at)}</span> <span>{name(m.from)}</span> <span aria-hidden="true">▶</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
