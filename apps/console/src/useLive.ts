import type { ToOperator } from '@central/core';
import { useCallback, useEffect, useReducer, useState } from 'react';
import { logout, session, type Wire } from './api';
import { apply, EMPTY, type Live } from './live';

type Action = { m: Wire<ToOperator> } | { fn: (s: Live) => Live };
const reduce = (s: Live, a: Action) => ('fn' in a ? a.fn(s) : apply(s, a.m));

const DEAD_MS = 25_000; // el servidor da señal de vida cada 10 s

export function useLive() {
  const [live, dispatch] = useReducer(reduce, EMPTY);
  const [status, setStatus] = useState<'connecting' | 'online' | 'offline'>('connecting');
  const [since, setSince] = useState<number | null>(null); // sin conexión: cuándo se supo algo por última vez
  const dispatchLocal = useCallback((fn: (s: Live) => Live) => dispatch({ fn }), []);

  useEffect(() => {
    const token = session()?.token;
    if (!token) return;
    let ws: WebSocket;
    let timer: ReturnType<typeof setTimeout>;
    let n = 0;
    let stopped = false;
    let dog: ReturnType<typeof setTimeout>;
    let heard = Date.now();
    const drop = () => {
      clearTimeout(dog);
      setStatus('offline');
      setSince((s) => s ?? heard);
      timer = setTimeout(connect, Math.min(1000 * 2 ** n++, 10000));
    };
    // una conexión puede morir sin que el navegador se entere: la pantalla quedaría congelada diciendo que está en línea
    const watch = () => {
      clearTimeout(dog);
      dog = setTimeout(() => {
        ws.onmessage = ws.onclose = null;
        ws.close();
        drop();
      }, DEAD_MS);
    };
    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${window.location.host}/api/ws?token=${encodeURIComponent(token)}`);
      watch();
      ws.onmessage = (e) => {
        heard = Date.now();
        watch();
        let m: Wire<ToOperator>;
        try {
          m = JSON.parse(e.data as string) as Wire<ToOperator>;
        } catch {
          return;
        }
        if (m.t === 'snapshot') {
          n = 0;
          setStatus('online');
          setSince(null);
        }
        dispatch({ m });
      };
      ws.onclose = (e) => {
        if (stopped) return;
        if (e.code === 4401) return logout();
        drop();
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(dog);
      ws.close();
    };
  }, []);

  return { live, status, since, dispatchLocal };
}
