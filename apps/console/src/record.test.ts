import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startRecording } from './record';

const stopTrack = vi.fn();
class FakeRecorder {
  static last: FakeRecorder;
  static isTypeSupported = () => false;
  constructor() {
    FakeRecorder.last = this;
  }
  state = 'inactive';
  ondataavailable?: (ev: { data: Blob }) => void;
  onstop?: () => void;
  start() {
    this.state = 'recording';
  }
  stop() {
    if (this.state === 'inactive') throw new Error('InvalidStateError');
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

  it('stop entrega el audio si el grabador ya se había detenido solo', async () => {
    const recording = await startRecording();
    FakeRecorder.last.stop();
    expect((await recording.stop()).blob.size).toBe(3);
  });

  it('cancel libera el micrófono', async () => {
    (await startRecording()).cancel();
    expect(stopTrack).toHaveBeenCalled();
  });
});
