import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(here, '../../node_modules/onnxruntime-web/dist');
const target = resolve(here, '../public/ort');
mkdirSync(target, { recursive: true });

const files = [
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm',
];

for (const file of files) {
  const from = resolve(source, file);
  if (!existsSync(from)) {
    console.warn(`[accord] missing ORT asset ${file}; Whisper transcription may not work`);
    continue;
  }
  copyFileSync(from, resolve(target, file));
  console.log(`[accord] copied ${file}`);
}
