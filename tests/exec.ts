import { execFileSync as run, type ExecFileSyncOptions } from "node:child_process";

/**
 * `execFileSync` that also finds `npm` and `npx` on Windows, where they are .cmd files and need a shell. The arguments are
 * quoted for that shell. On other systems it is plain `execFileSync`.
 */
export function execFileSync(command: string, args: string[], options: ExecFileSyncOptions & { encoding: BufferEncoding }): string;
export function execFileSync(command: string, args?: string[], options?: ExecFileSyncOptions): Buffer | string;
export function execFileSync(command: string, args: string[] = [], options: ExecFileSyncOptions = {}): Buffer | string {
  if (process.platform !== "win32" || !/^(npm|npx)$/.test(command)) return run(command, args, options);
  const quoted = args.map((a) => (/^[\w./:=@%+-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`));
  return run(command, quoted, { ...options, shell: true });
}
