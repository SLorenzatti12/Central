// hostUri viene de Constants.expoConfig.hostUri ("ip:8081"); override de EXPO_PUBLIC_SERVER_URL.
export function serverUrl(hostUri: string | undefined, override: string | undefined): string {
  if (override) return override.replace(/\/+$/, '');
  const host = hostUri?.split(':')[0];
  return `http://${host || 'localhost'}:3000`;
}

export function wsUrl(base: string, token: string): string {
  return `${base.replace(/^http/, 'ws')}/ws?token=${encodeURIComponent(token)}`;
}
