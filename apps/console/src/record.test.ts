import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startRecording } from './record';

const stopTrack = vi.fn();
class FakeRecorder {
  static isTypeSupported = () => false;
  state = 'inactive';
  ondataavailable?: (ev: { data: Blob }) => void;
  onstop?: () => void;
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['abc']) });
    this.onstop?.();
  }
}

beforeEach(() => {
  stopTrack.mockReset();
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: stopTrack }] }) } });
});
afterEach(() => vi.unstubAllGlobals());

describe('startRecording', () => {
  it('stop entrega el audio y libera el micrófono', async () => {
    const { blob, type } = await (await startRecording()).stop();
    expect(type).toBe('audio/webm');
    expect(blob.size).toBe(3);
    expect(stopTrack).toHaveBeenCalled();
  });

  it('cancel libera el micrófono', async () => {
    (await startRecording()).cancel();
    expect(stopTrack).toHaveBeenCalled();
  });
});
