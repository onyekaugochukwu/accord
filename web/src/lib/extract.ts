import { chunkText, groupTranscript, type TextChunk, type TranscriptSegment } from './text';

export async function extractPdf(
  file: File,
  onProgress: (percent: number) => void,
): Promise<TextChunk[]> {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const data = new Uint8Array(await file.arrayBuffer());
  const loading = pdfjs.getDocument({ data });
  const doc = await loading.promise;
  const chunks: TextChunk[] = [];
  try {
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      let text = '';
      for (const item of content.items) {
        if (!('str' in item)) continue;
        text += item.str;
        text += item.hasEOL ? '\n' : ' ';
      }
      const pageChunks = chunkText(text);
      for (const pageChunk of pageChunks) chunks.push({ text: pageChunk, page: pageNumber });
      onProgress(Math.round((pageNumber / doc.numPages) * 100));
    }
  } finally {
    void loading.destroy();
  }
  return chunks;
}

async function decodeToMono16k(file: File): Promise<Float32Array> {
  const buffer = await file.arrayBuffer();
  const ctx = new AudioContext({ sampleRate: 16_000 });
  try {
    if (ctx.state === 'suspended') await ctx.resume();
    const audio = await ctx.decodeAudioData(buffer);
    if (audio.numberOfChannels === 1) return new Float32Array(audio.getChannelData(0));
    const mono = new Float32Array(audio.length);
    for (let channel = 0; channel < audio.numberOfChannels; channel += 1) {
      const data = audio.getChannelData(channel);
      for (let i = 0; i < data.length; i += 1) mono[i] = (mono[i] ?? 0) + data[i]! / audio.numberOfChannels;
    }
    return mono;
  } finally {
    void ctx.close();
  }
}

export interface TranscriptionResult {
  chunks: TextChunk[];
  text: string;
  segments: TranscriptSegment[];
}

export async function transcribeMedia(
  file: File,
  onStatus: (status: string) => void,
  onProgress: (percent: number) => void,
  model = (import.meta.env.VITE_WHISPER_MODEL as string | undefined) || 'onnx-community/whisper-tiny.en',
): Promise<TranscriptionResult> {
  onStatus('Reading audio track…');
  let audio: Float32Array;
  try {
    audio = await decodeToMono16k(file);
  } catch {
    throw new Error(
      'This browser could not decode the audio track. Try an MP3, WAV, M4A, or WebM/MP4 file with a readable audio track.',
    );
  }

  const worker = new Worker(new URL('../workers/transcribe.worker.ts', import.meta.url), {
    type: 'module',
  });

  return new Promise<TranscriptionResult>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent) => {
      const data = event.data as
        | { type: 'status'; text: string }
        | { type: 'progress'; progress: number }
        | { type: 'done'; text: string; segments: TranscriptSegment[] }
        | { type: 'error'; error: string };
      if (data.type === 'status') onStatus(data.text);
      else if (data.type === 'progress') onProgress(Math.round(data.progress));
      else if (data.type === 'done') {
        worker.terminate();
        const chunks = groupTranscript(data.segments);
        onProgress(100);
        resolve({ chunks, text: data.text, segments: data.segments });
      } else if (data.type === 'error') {
        worker.terminate();
        reject(new Error(data.error));
      }
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || 'Transcription worker failed'));
    };
    worker.postMessage({ audio, model }, [audio.buffer]);
  });
}
