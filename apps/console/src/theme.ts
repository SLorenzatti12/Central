import { useEffect, useLayoutEffect, useState } from 'react';

const KEY = 'central.theme';
// sin elección guardada, sigue al sistema
const saved = () => (localStorage.getItem(KEY) ?? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';

/** Modo oscuro, recordado en esta computadora; el mapa en otra ventana cambia junto. */
export function useDark(): [boolean, () => void] {
  const [dark, setDark] = useState(saved);
  useLayoutEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; }, [dark]);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === KEY) setDark(saved()); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  return [dark, () => { localStorage.setItem(KEY, dark ? 'light' : 'dark'); setDark(!dark); }];
}
