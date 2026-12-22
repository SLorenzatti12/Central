export const canRecord = () => typeof MediaRecorder !== 'undefined';

export async function startRecording(): Promise<{ stop(): Promise<{ blob: Blob; type: string }>; cancel(): void }> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const release = () => stream.getTracks().forEach((t) => t.stop());
  try {
    // AAC/mp4 when the browser can record it: iPhones can't play webm/opus.
    const type = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) ?? 'audio/webm';
    const r = new MediaRecorder(stream, { mimeType: type });
    const chunks: Blob[] = [];
    r.ondataavailable = (ev) => chunks.push(ev.data);
    const done = new Promise<{ blob: Blob; type: string }>((resolve) => {
      r.onstop = () => {
        release();
        resolve({ blob: new Blob(chunks, { type }), type });
      };
    });
    r.start();
    return {
      stop() {
        if (r.state !== 'inactive') r.stop(); // puede haberse detenido solo (micrófono desenchufado)
        return done;
      },
      cancel() {
        if (r.state !== 'inactive') r.stop();
        release();
      },
    };
  } catch (e) {
    release();
    throw e;
  }
}
