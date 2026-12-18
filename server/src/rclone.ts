import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { env } from './env.js';

// Everything is stored through an rclone "crypt" remote layered over the school's Drive or OneDrive,
// so file contents and names are encrypted before they leave the server. Layout inside it:
//   current/state   the newest database, plus secret.key and vapid.json when they exist
//   current/files   every stored file
//   history/<run>/  whatever that run replaced or removed, in the same layout
const CRYPT = 'accordoffsite';
export const CURRENT = `${CRYPT}:current`;
export const HISTORY = `${CRYPT}:history`;
export const CRYPT_ROOT = `${CRYPT}:`;

/** Why off-site backup cannot run, or null when it is set up. 'off' means nobody has configured it. */
export function offsiteProblem(): 'off' | string | null {
  const { remote, key } = env.offsite;
  if (!remote && !key) return 'off';
  if (!remote) return 'OFFSITE_REMOTE is not set.';
  if (!key) return 'OFFSITE_KEY is not set.';
  if (!/^[\w][\w .+@-]*:/.test(remote)) return 'OFFSITE_REMOTE must look like name:folder, for example school:AccordBackup.';
  if (key.length < 20) return 'OFFSITE_KEY is too short. Generate one with: openssl rand -base64 32';
  return null;
}

const running = new Set<ChildProcess>();
process.on('exit', () => {
  for (const child of running) child.kill();
});

function run(args: string[], extraEnv: NodeJS.ProcessEnv, input?: string): Promise<string> {
  const { ACCORD_SECRET: _secret, OFFSITE_KEY: _key, ...inherited } = process.env;
  return new Promise((resolve, reject) => {
    const child = spawn(env.offsite.rcloneBin, args, {
      env: {
        ...inherited,
        RCLONE_CONFIG: process.env.RCLONE_CONFIG || join(env.dataDir, 'rclone', 'rclone.conf'),
        RCLONE_ASK_PASSWORD: 'false',
        ...extraEnv,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    running.add(child);
    const output: Buffer[] = [];
    let errors = '';
    child.stdout.on('data', (chunk: Buffer) => output.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      errors = (errors + chunk.toString()).slice(-4000);
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      running.delete(child);
      reject(error.code === 'ENOENT' ? new Error('rclone is not installed on this server.') : error);
    });
    child.on('close', (code) => {
      running.delete(child);
      if (code === 0) return resolve(Buffer.concat(output).toString());
      const lines = errors
        .split('\n')
        .map((line) => line.replace(/^[\d/]+ [\d:]+ (?:ERROR|NOTICE|CRITICAL|Failed)\s*:?\s*/, '').trim())
        .filter(Boolean);
      reject(new Error((lines.at(-1) ?? `rclone stopped with code ${code}`).slice(0, 500)));
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(input ?? '');
  });
}

let cryptEnv: Promise<NodeJS.ProcessEnv> | null = null;

export async function rclone(...args: string[]): Promise<string> {
  cryptEnv ??= run(['obscure', '-'], {}, env.offsite.key).then((password) => ({
    RCLONE_CONFIG_ACCORDOFFSITE_TYPE: 'crypt',
    RCLONE_CONFIG_ACCORDOFFSITE_REMOTE: env.offsite.remote,
    RCLONE_CONFIG_ACCORDOFFSITE_PASSWORD: password.trim(),
  }));
  try {
    return await run(args, await cryptEnv);
  } catch (error) {
    cryptEnv = null;
    throw error;
  }
}
