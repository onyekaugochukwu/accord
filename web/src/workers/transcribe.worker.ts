/// <reference lib="webworker" />
import { env, pipeline } from '@huggingface/transformers';
import type { TranscriptSegment } from '../lib/text';

const runtime = env as unknown as {
  allowLocalModels: boolean;
  allowRemoteModels: boolean;
  useBrowserCache: boolean;
  backends: { onnx: { wasm: { numThreads: number; wasmPaths: unknown } } };
};
runtime.allowLocalModels = false;
runtime.allowRemoteModels = true;
runtime.useBrowserCache = true;
runtime.backends.onnx.wasm.numThreads = 1;
runtime.backends.onnx.wasm.wasmPaths = '/ort/';

interface Transcriber {
  (audio: Float32Array, options: Record<string, unknown>): Promise<{
    text?: string;
    chunks?: { text: string; timestamp?: [number | null, number | null] }[];
  }>;
}

let cached: { model: string; pipe: Transcriber } | null = null;

self.onmessage = async (event: MessageEvent) => {
  const { audio, model } = event.data as { audio: Float32Array; model?: string };
  const modelId = model || 'onnx-community/whisper-tiny.en';
  try {
    if (!cached || cached.model !== modelId) {
      self.postMessage({
        type: 'status',
        text: 'Loading Whisper model — the first run downloads about 40 MB…',
      });
      let lastProgress = -1;
      const pipe = (await pipeline('automatic-speech-recognition', modelId, {
        dtype: 'q8',
        progress_callback: (info: unknown) => {
          const data = info as { status?: string; progress?: number };
          if (data?.status === 'progress' && typeof data.progress === 'number') {
            const progress = Math.round(data.progress);
            if (progress !== lastProgress) {
              lastProgress = progress;
              self.postMessage({ type: 'progress', progress });
            }
          } else if (data?.status === 'done') {
            self.postMessage({ type: 'status', text: 'Model ready. Transcribing…' });
          }
        },
      })) as unknown as Transcriber;
      cached = { model: modelId, pipe };
    }

    self.postMessage({ type: 'status', text: 'Transcribing audio…' });
    const result = await cached.pipe(audio, {
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: true,
    });

    const segments: TranscriptSegment[] = (result.chunks ?? []).map((chunk) => ({
      text: chunk.text,
      start: chunk.timestamp?.[0] ?? undefined,
      end: chunk.timestamp?.[1] ?? undefined,
    }));
    if (!segments.length && result.text) segments.push({ text: result.text });

    self.postMessage({
      type: 'done',
      text: result.text ?? segments.map((segment) => segment.text).join(' '),
      segments,
    });
  } catch (error) {
    self.postMessage({ type: 'error', error: (error as Error).message || 'Transcription failed' });
  }
};
