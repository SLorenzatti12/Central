import { describe, it, expect } from 'vitest';
import { parseDriverMsg } from './protocol.js';

describe('parseDriverMsg', () => {
  it('parses valid fix', () => {
    expect(parseDriverMsg('{"t":"fix","lat":-31.43,"lon":-62.08,"extra":1}')).toEqual({ t: 'fix', lat: -31.43, lon: -62.08 });
  });
  it('rejects fix out of range', () => {
    expect(parseDriverMsg('{"t":"fix","lat":91,"lon":0}')).toBeNull();
    expect(parseDriverMsg('{"t":"fix","lat":0,"lon":-181}')).toBeNull();
    expect(parseDriverMsg('{"t":"fix","lat":"1","lon":0}')).toBeNull();
  });
  it('rejects unknown t', () => {
    expect(parseDriverMsg('{"t":"nope"}')).toBeNull();
    expect(parseDriverMsg('{"x":1}')).toBeNull();
    expect(parseDriverMsg('null')).toBeNull();
  });
  it('rejects non-json', () => {
    expect(parseDriverMsg('not json')).toBeNull();
  });
  it('parses offer_reply', () => {
    expect(parseDriverMsg('{"t":"offer_reply","orderId":"o1","accept":true}')).toEqual({ t: 'offer_reply', orderId: 'o1', accept: true });
    expect(parseDriverMsg('{"t":"offer_reply","orderId":"","accept":true}')).toBeNull();
    expect(parseDriverMsg('{"t":"offer_reply","orderId":"o1","accept":"yes"}')).toBeNull();
  });
  it('parses away', () => {
    expect(parseDriverMsg('{"t":"away","x":1}')).toEqual({ t: 'away' });
  });
  it('parses alert', () => {
    expect(parseDriverMsg('{"t":"alert","agoSec":12.5}')).toEqual({ t: 'alert', agoSec: 12.5 });
    for (const bad of ['-1', '86401', '"1"', 'null']) expect(parseDriverMsg(`{"t":"alert","agoSec":${bad}}`)).toBeNull();
  });
  it('parses state and trip', () => {
    expect(parseDriverMsg('{"t":"state","state":"busy"}')).toEqual({ t: 'state', state: 'busy' });
    expect(parseDriverMsg('{"t":"state","state":"x"}')).toBeNull();
    expect(parseDriverMsg('{"t":"trip","orderId":"o1","step":"pickup"}')).toEqual({ t: 'trip', orderId: 'o1', step: 'pickup' });
    expect(parseDriverMsg('{"t":"trip","orderId":"o1","step":"x"}')).toBeNull();
  });
});
