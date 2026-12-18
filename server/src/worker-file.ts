/** Finds a worker beside this file: compiled JavaScript in production, TypeScript under tsx. */
export function workerFile(name: string): URL {
  return new URL(`./${name}${import.meta.url.endsWith('.ts') ? '.ts' : '.js'}`, import.meta.url);
}
