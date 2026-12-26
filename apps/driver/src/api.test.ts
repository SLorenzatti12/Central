import { describe, expect, it, vi } from 'vitest';
import { api, ApiError, errorText, login } from './api';

const reply = (status: number, body: unknown) =>
  vi.fn(async () => ({ status, ok: status < 400, json: async () => body }) as Response);

describe('login', () => {
  it('200 devuelve token y auto', async () => {
    const f = reply(200, { token: 't', vehicleId: 'v1' });
    expect(await login('http://x', 'u', 'p', undefined, f)).toEqual({ ok: true, token: 't', vehicleId: 'v1' });
  });

  it('409 choose_vehicle devuelve la lista de autos', async () => {
    const f = reply(409, { error: 'choose_vehicle', vehicles: [{ id: 'v1', label: 'Auto 1', plate: 'X' }] });
    expect(await login('http://x', 'u', 'p', undefined, f)).toEqual({
      ok: false,
      chooseVehicle: [{ id: 'v1', label: 'Auto 1' }],
    });
  });

  it.each([
    [401, 'invalid_credentials', 'Usuario o contraseña incorrectos'],
    [409, 'vehicle_in_use', 'Ese auto ya está en uso'],
    [409, 'no_vehicle', 'No tenés autos habilitados, hablá con la central'],
    [409, 'vehicle_not_allowed', 'No estás habilitado para ese auto'],
  ])('%i %s se traduce', async (status, error, text) => {
    expect(await login('http://x', 'u', 'p', undefined, reply(status, { error }))).toEqual({ ok: false, error: text });
    expect(errorText(error)).toBe(text);
  });

  it('si fetch lanza, sin conexión', async () => {
    const f = vi.fn(async () => {
      throw new Error('red');
    });
    expect(await login('http://x', 'u', 'p', undefined, f as unknown as typeof fetch)).toEqual({
      ok: false,
      error: 'Sin conexión con la central',
    });
  });

  it('con vehicleId lo envía en el body', async () => {
    const f = reply(200, { token: 't', vehicleId: 'v2' });
    await login('http://x', 'u', 'p', 'v2', f);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://x/auth/driver/login');
    expect(JSON.parse(init.body as string)).toEqual({ username: 'u', password: 'p', vehicleId: 'v2' });
  });
});

describe('api', () => {
  it('manda el token y devuelve el JSON', async () => {
    const f = reply(200, { a: 1 });
    expect(await api('http://x', 'tok', 'GET', '/driver/me', undefined, f)).toEqual({ a: 1 });
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });

  it('lanza ApiError con status y code', async () => {
    const err = await api('http://x', 't', 'GET', '/x', undefined, reply(401, { error: 'unauthorized' })).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 401, code: 'unauthorized' });
  });
});

describe('sin respuesta', () => {
  it('a los 10 s deja de esperar', async () => {
    vi.useFakeTimers();
    const f = ((_u: string, i: RequestInit) => new Promise((_, rej) => { i.signal!.addEventListener('abort', () => rej(new Error('abortado'))); })) as unknown as typeof fetch;
    const r = expect(api('http://x', 't', 'GET', '/driver/me', undefined, f)).rejects.toThrow('abortado');
    const l = login('http://x', 'u', 'p', undefined, f);
    await vi.advanceTimersByTimeAsync(10_000);
    await r;
    expect(await l).toEqual({ ok: false, error: 'Sin conexión con la central' });
    vi.useRealTimers();
  });
});
