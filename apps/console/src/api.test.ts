import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, Offline, api, errorText, login, logout, session } from './api';

const reply = (status: number, body: unknown) =>
  vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body });

beforeEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe('api', () => {
  it('manda bearer y parsea JSON', async () => {
    sessionStorage.setItem('central.token', 'tok');
    sessionStorage.setItem('central.role', 'operator');
    const f = reply(200, { ok: 1 });
    vi.stubGlobal('fetch', f);
    expect(await api('POST', '/orders', { a: 1 })).toEqual({ ok: 1 });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('/api/orders');
    expect(init.headers.Authorization).toBe('Bearer tok');
    expect(init.body).toBe('{"a":1}');
  });

  it('401 borra la sesión y emite central:logout', async () => {
    sessionStorage.setItem('central.token', 'tok');
    sessionStorage.setItem('central.role', 'operator');
    vi.stubGlobal('fetch', reply(401, { error: 'unauthorized' }));
    const onLogout = vi.fn();
    window.addEventListener('central:logout', onLogout);
    await expect(api('GET', '/orders')).rejects.toBeInstanceOf(ApiError);
    window.removeEventListener('central:logout', onLogout);
    expect(onLogout).toHaveBeenCalled();
    expect(session()).toBeNull();
  });

  it('logout borra el usuario guardado', async () => {
    sessionStorage.setItem('central.token', 'tok');
    sessionStorage.setItem('central.role', 'operator');
    sessionStorage.setItem('central.user', 'ana');
    vi.stubGlobal('fetch', reply(200, {}));
    logout();
    expect(sessionStorage.getItem('central.user')).toBeNull();
  });

  it('login guarda el usuario en la sesión', async () => {
    vi.stubGlobal('fetch', reply(200, { token: 'tok', role: 'operator' }));
    await login('ana', 'x');
    expect(session()?.username).toBe('ana');
  });

  it('fetch rechazado lanza Offline', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('down')));
    await expect(api('GET', '/orders')).rejects.toBeInstanceOf(Offline);
  });

  it('el servidor no contesta: a los 10 s es Offline', async () => {
    const t = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    vi.stubGlobal('fetch', vi.fn((_u: string, i: RequestInit) => (i.signal!.aborted ? Promise.reject(i.signal!.reason) : new Promise(() => {}))));
    await expect(api('POST', '/orders', {})).rejects.toBeInstanceOf(Offline);
    expect(t).toHaveBeenCalledWith(10_000);
    await expect(api('POST', '/messages/audio', undefined, { rawBody: new Blob() })).rejects.toBeInstanceOf(Offline);
    expect(t).toHaveBeenLastCalledWith(30_000);
    t.mockRestore();
  });

  it('4xx lanza ApiError con code del body', async () => {
    vi.stubGlobal('fetch', reply(422, { error: 'outside_city' }));
    await expect(api('POST', '/orders', {})).rejects.toMatchObject({ status: 422, code: 'outside_city' });
  });
});

describe('errorText', () => {
  it('traduce a español rioplatense', () => {
    expect(errorText(new Offline())).toBe('Sin conexión');
    expect(errorText(new ApiError(409, 'already_lifted'))).toBe('La sanción ya estaba levantada');
    expect(errorText(new ApiError(400, 'reason_required'))).toBe('Indicá el motivo');
    expect(errorText(new ApiError(404, 'not_found'))).toBe('No existe (puede que ya se haya resuelto)');
    expect(errorText(new ApiError(409, 'otra'))).toBe('El pedido ya cambió de estado');
    expect(errorText(new ApiError(422, 'outside_city'))).toBe('El punto está fuera de San Francisco');
    expect(errorText(new ApiError(500, 'x'))).toBe('No se pudo completar la acción');
  });

  it('movil_unavailable tiene texto propio', () => {
    expect(errorText(new ApiError(409, 'movil_unavailable'))).toBe('El móvil ya no está libre');
  });
});
