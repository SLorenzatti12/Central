import type { ToOperator } from '@central/core';
import { useCallback, useEffect, useReducer, useState } from 'react';
import { logout, session, type Wire } from './api';
import { apply, EMPTY, type Live } from './live';

type Action = { m: Wire<ToOperator> } | { fn: (s: Live) => Live };
const reduce = (s: Live, a: Action) => ('fn' in a ? a.fn(s) : apply(s, a.m));

export function useLive() {
  const [live, dispatch] = useReducer(reduce, EMPTY);
  const [status, setStatus] = useState<'connecting' | 'online' | 'offline'>('connecting');
  const dispatchLocal = useCallback((fn: (s: Live) => Live) => dispatch({ fn }), []);

  useEffect(() => {
    const token = session()?.token;
    if (!token) return;
    let ws: WebSocket;
    let timer: ReturnType<typeof setTimeout>;
    let n = 0;
    let stopped = false;
    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${window.location.host}/api/ws?token=${encodeURIComponent(token)}`);
      ws.onmessage = (e) => {
        let m: Wire<ToOperator>;
        try {
          m = JSON.parse(e.data as string) as Wire<ToOperator>;
        } catch {
          return;
        }
        if (m.t === 'snapshot') {
          n = 0;
          setStatus('online');
        }
        dispatch({ m });
      };
      ws.onclose = (e) => {
        if (stopped) return;
        if (e.code === 4401) return logout();
        setStatus('offline');
        timer = setTimeout(connect, Math.min(1000 * 2 ** n++, 10000));
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      ws.close();
    };
  }, []);

  return { live, status, dispatchLocal };
}
