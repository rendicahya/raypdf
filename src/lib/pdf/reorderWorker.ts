// Writes reordered PDFs off the main thread (see pageOrder.ts).
import { reorderBytes } from './reorderBytes';

interface Request {
  id: number;
  bytes: ArrayBuffer;
  order: number[];
  turns: number[];
}

self.onmessage = async (event: MessageEvent<Request>) => {
  const { id, bytes, order, turns } = event.data;
  try {
    const result = await reorderBytes(bytes, order, turns);
    const whole = result.byteOffset === 0 && result.byteLength === result.buffer.byteLength;
    const buffer = (whole ? result.buffer : result.slice().buffer) as ArrayBuffer;
    (self as unknown as Worker).postMessage({ id, bytes: buffer }, [buffer]);
  } catch (e) {
    (self as unknown as Worker).postMessage({ id, error: e instanceof Error ? e.message : String(e) });
  }
};
