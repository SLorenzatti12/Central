import { describe, expect, it } from 'vitest';
import { serverUrl, wsUrl } from './serverUrl';

describe('serverUrl', () => {
  it('usa el host de Expo con el puerto 3000', () => {
    expect(serverUrl('192.168.1.5:8081', undefined)).toBe('http://192.168.1.5:3000');
  });
  it('el override gana y pierde la barra final', () => {
    expect(serverUrl('192.168.1.5:8081', 'https://x.example/api/')).toBe('https://x.example/api');
  });
  it('sin nada cae a localhost', () => {
    expect(serverUrl(undefined, undefined)).toBe('http://localhost:3000');
  });
});

describe('wsUrl', () => {
  it('http pasa a ws y codifica el token', () => {
    expect(wsUrl('http://h:3000', 'a b')).toBe('ws://h:3000/ws?token=a%20b');
  });
  it('https pasa a wss', () => {
    expect(wsUrl('https://h', 't')).toBe('wss://h/ws?token=t');
  });
});
